import pool from '../db/connection';

// Stage 3: model router + cost ledger.
// One row per AI call in `ai_usage_events`; pricing comes from `model_prices`
// (super-admin editable) with a built-in default table so cost is never guessed
// from model names at the call site.

export interface UsageEventInput {
  tenantId: string;
  agentId?: string | null;
  conversationId?: string | null;
  runId?: string | null;
  provider?: string | null;
  model?: string | null;
  tokensIn?: number;
  tokensOut?: number;
  latencyMs?: number;
  status?: 'success' | 'failed' | 'blocked';
  fallbackFrom?: string | null;
  costUsd?: number;
}

export const DEFAULT_MODEL_PRICES: Record<string, { input: number; output: number }> = {
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'gpt-4o': { input: 2.5, output: 10 },
  'llama-3.3-70b-versatile': { input: 0.59, output: 0.79 },
  'llama-3.1-8b-instant': { input: 0.05, output: 0.08 },
  'gemini-2.0-flash': { input: 0.1, output: 0.4 },
  'qwen3:8b': { input: 0, output: 0 },
};

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

export function calculateCost(
  tokensIn: number,
  tokensOut: number,
  price: { input?: number; output?: number; input_per_1m?: number; output_per_1m?: number } | null | undefined
): number {
  const inRate = Number(price?.input ?? price?.input_per_1m ?? 0);
  const outRate = Number(price?.output ?? price?.output_per_1m ?? 0);
  const ti = Math.max(0, Number(tokensIn) || 0);
  const to = Math.max(0, Number(tokensOut) || 0);
  return round6((ti / 1_000_000) * inRate + (to / 1_000_000) * outRate);
}

export async function getModelPrices(): Promise<
  { model: string; provider: string | null; input_per_1m: number; output_per_1m: number }[]
> {
  try {
    const res = await pool.query(
      'SELECT model, provider, input_per_1m, output_per_1m FROM model_prices ORDER BY provider NULLS LAST, model'
    );
    return res.rows.map((r) => ({
      model: r.model,
      provider: r.provider,
      input_per_1m: Number(r.input_per_1m || 0),
      output_per_1m: Number(r.output_per_1m || 0),
    }));
  } catch {
    return Object.entries(DEFAULT_MODEL_PRICES).map(([model, p]) => ({
      model,
      provider: model.startsWith('gpt')
        ? 'openai'
        : model.startsWith('llama')
          ? 'groq'
          : model.startsWith('gemini')
            ? 'gemini'
            : 'ollama',
      input_per_1m: p.input,
      output_per_1m: p.output,
    }));
  }
}

export async function setModelPrice(input: {
  model: string;
  provider?: string | null;
  input_per_1m: number;
  output_per_1m: number;
}): Promise<void> {
  await pool.query(
    `INSERT INTO model_prices (model, provider, input_per_1m, output_per_1m, updated_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (model) DO UPDATE SET
       provider = EXCLUDED.provider,
       input_per_1m = EXCLUDED.input_per_1m,
       output_per_1m = EXCLUDED.output_per_1m,
       updated_at = NOW()`,
    [input.model, input.provider || null, input.input_per_1m, input.output_per_1m]
  );
}

export async function recordUsageEvent(input: UsageEventInput): Promise<void> {
  if (!input.tenantId) return;
  try {
    const tokensIn = Math.max(0, Math.round(Number(input.tokensIn) || 0));
    const tokensOut = Math.max(0, Math.round(Number(input.tokensOut) || 0));
    let costUsd = input.costUsd;
    if (costUsd === undefined) {
      const prices = await getModelPrices();
      const key = String(input.model || '');
      const exact = prices.find((p) => p.model === key);
      const fallback = DEFAULT_MODEL_PRICES[key] || { input: 0, output: 0 };
      costUsd = calculateCost(tokensIn, tokensOut, exact || fallback);
    }
    await pool.query(
      `INSERT INTO ai_usage_events
         (tenant_id, agent_id, conversation_id, run_id, provider, model, tokens_in, tokens_out,
          cost_usd, latency_ms, status, fallback_from)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        input.tenantId,
        input.agentId || null,
        input.conversationId || null,
        input.runId || null,
        input.provider || null,
        input.model || null,
        tokensIn,
        tokensOut,
        costUsd,
        Math.max(0, Math.round(Number(input.latencyMs) || 0)),
        input.status || 'success',
        input.fallbackFrom || null,
      ]
    );
  } catch (err: any) {
    console.error('AI usage event failed:', err?.message || err);
  }
}

export interface BudgetState {
  allowed: boolean;
  hasBudget: boolean;
  spentUsd: number;
  budgetUsd: number | null;
  pct: number;
  hardStop: boolean;
  alertThresholdPct: number;
  alertDue: boolean;
}

export async function getBudgetState(tenantId: string): Promise<BudgetState> {
  const empty: BudgetState = {
    allowed: true,
    hasBudget: false,
    spentUsd: 0,
    budgetUsd: null,
    pct: 0,
    hardStop: true,
    alertThresholdPct: 80,
    alertDue: false,
  };
  try {
    const [budgetRes, spendRes] = await Promise.all([
      pool.query('SELECT monthly_budget_usd, alert_threshold_pct, hard_stop, alert_sent_at FROM tenant_budgets WHERE tenant_id = $1', [
        tenantId,
      ]),
      pool.query(
        `SELECT COALESCE(SUM(cost_usd), 0)::float AS spent
         FROM ai_usage_events
         WHERE tenant_id = $1 AND status = 'success' AND created_at >= date_trunc('month', NOW())`,
        [tenantId]
      ),
    ]);
    const spentUsd = Number(spendRes.rows[0]?.spent || 0);
    const row = budgetRes.rows[0];
    if (!row) return { ...empty, spentUsd };
    const budgetUsd = Number(row.monthly_budget_usd);
    const pct = budgetUsd > 0 ? Math.round((spentUsd / budgetUsd) * 1000) / 10 : 0;
    const hardStop = row.hard_stop !== false;
    const alertThresholdPct = Number(row.alert_threshold_pct || 80);
    const alertDue = pct >= alertThresholdPct && !row.alert_sent_at;
    return {
      allowed: !(hardStop && budgetUsd > 0 && spentUsd >= budgetUsd),
      hasBudget: true,
      spentUsd,
      budgetUsd,
      pct,
      hardStop,
      alertThresholdPct,
      alertDue,
    };
  } catch {
    return empty;
  }
}

// Called before an AI request. Returns false when a hard budget stop applies.
export async function checkBudget(tenantId: string): Promise<{ allowed: boolean; state: BudgetState }> {
  const state = await getBudgetState(tenantId);
  if (!state.allowed) {
    void recordUsageEvent({ tenantId, status: 'blocked', provider: 'budget', model: 'budget-stop', latencyMs: 0 });
  }
  return { allowed: state.allowed, state };
}

export async function saveBudget(
  tenantId: string,
  input: { monthly_budget_usd: number; alert_threshold_pct?: number; hard_stop?: boolean }
): Promise<void> {
  await pool.query(
    `INSERT INTO tenant_budgets (tenant_id, monthly_budget_usd, alert_threshold_pct, hard_stop, updated_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (tenant_id) DO UPDATE SET
       monthly_budget_usd = EXCLUDED.monthly_budget_usd,
       alert_threshold_pct = EXCLUDED.alert_threshold_pct,
       hard_stop = EXCLUDED.hard_stop,
       alert_sent_at = NULL,
       updated_at = NOW()`,
    [tenantId, input.monthly_budget_usd, input.alert_threshold_pct ?? 80, input.hard_stop !== false]
  );
}

export interface RoutingPolicy {
  allowed_providers?: string[];
  preferred_provider?: string;
  max_output_tokens?: number;
  disallow_platform?: boolean;
}

export function normalizeRoutingPolicy(raw: any): RoutingPolicy {
  const source = raw && typeof raw === 'object' ? raw : {};
  const providers = Array.isArray(source.allowed_providers)
    ? Array.from(
        new Set<string>(
          source.allowed_providers.map((p: any) => String(p || '').trim().toLowerCase()).filter(Boolean)
        )
      ).slice(0, 12)
    : undefined;
  const maxTokens = Number.parseInt(String(source.max_output_tokens ?? ''), 10);
  return {
    allowed_providers: providers && providers.length > 0 ? providers : undefined,
    preferred_provider: source.preferred_provider ? String(source.preferred_provider).trim().toLowerCase().slice(0, 40) : undefined,
    max_output_tokens: Number.isFinite(maxTokens) ? Math.min(Math.max(maxTokens, 50), 2000) : undefined,
    disallow_platform: source.disallow_platform === true,
  };
}

export interface RoutableProvider {
  provider: string;
  apiKey: string;
  baseUrl: string;
  model: string;
  source: string;
}

// Applies the tenant/agent routing policy to the provider chain. Never adds
// providers; only filters/re-orders what the existing chain resolves.
export function applyRoutingPolicy<T extends RoutableProvider>(
  chain: T[],
  policy: RoutingPolicy | null | undefined
): T[] {
  const p = normalizeRoutingPolicy(policy);
  let out = chain.filter((c) => {
    if (p.allowed_providers && !p.allowed_providers.includes(String(c.provider).toLowerCase())) return false;
    if (p.disallow_platform && c.source === 'platform') return false;
    return true;
  });
  if (p.preferred_provider) {
    out = [
      ...out.filter((c) => String(c.provider).toLowerCase() === p.preferred_provider),
      ...out.filter((c) => String(c.provider).toLowerCase() !== p.preferred_provider),
    ];
  }
  return out;
}

export async function getUsageSummary(tenantId: string) {
  const [budget, monthly, daily, byProvider] = await Promise.all([
    getBudgetState(tenantId),
    pool
      .query(
        `SELECT COUNT(*)::int AS calls,
                COALESCE(SUM(tokens_in), 0)::bigint AS tokens_in,
                COALESCE(SUM(tokens_out), 0)::bigint AS tokens_out,
                COALESCE(SUM(cost_usd), 0)::float AS cost_usd,
                COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
                COUNT(*) FILTER (WHERE status = 'blocked')::int AS blocked
         FROM ai_usage_events
         WHERE tenant_id = $1 AND created_at >= date_trunc('month', NOW())`,
        [tenantId]
      )
      .catch(() => ({ rows: [{}] })),
    pool
      .query(
        `SELECT COUNT(*)::int AS calls,
                COALESCE(SUM(tokens_in), 0)::bigint AS tokens_in,
                COALESCE(SUM(tokens_out), 0)::bigint AS tokens_out,
                COALESCE(SUM(cost_usd), 0)::float AS cost_usd
         FROM ai_usage_events
         WHERE tenant_id = $1 AND created_at >= date_trunc('day', NOW())`,
        [tenantId]
      )
      .catch(() => ({ rows: [{}] })),
    pool
      .query(
        `SELECT COALESCE(provider, 'unknown') AS provider,
                COUNT(*)::int AS calls,
                COUNT(*) FILTER (WHERE status = 'success')::int AS successes,
                COUNT(*) FILTER (WHERE status = 'failed')::int AS failures,
                COALESCE(SUM(cost_usd), 0)::float AS cost_usd,
                COALESCE(AVG(latency_ms) FILTER (WHERE status = 'success'), 0)::float AS avg_latency_ms
         FROM ai_usage_events
         WHERE tenant_id = $1 AND created_at >= NOW() - INTERVAL '24 hours'
         GROUP BY COALESCE(provider, 'unknown')
         ORDER BY calls DESC`,
        [tenantId]
      )
      .catch(() => ({ rows: [] as any[] })),
  ]);
  return {
    budget,
    month: monthly.rows[0] || {},
    today: daily.rows[0] || {},
    providers24h: byProvider.rows,
  };
}

export async function getRecentUsage(tenantId: string, limit = 50) {
  try {
    const res = await pool.query(
      `SELECT id, provider, model, tokens_in, tokens_out, cost_usd, latency_ms, status,
              fallback_from, agent_id, conversation_id, created_at
       FROM ai_usage_events WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [tenantId, Math.min(Math.max(limit, 1), 200)]
    );
    return res.rows;
  } catch {
    return [];
  }
}
