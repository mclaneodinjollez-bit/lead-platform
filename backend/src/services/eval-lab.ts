import pool from '../db/connection';
import { getTenantSettings } from './tenant-settings';
import { getAiResponseForWorkflowDetailed } from './workflow-ai';
import { estimateTokens } from './knowledge-retrieval';
import { DEFAULT_MODEL_PRICES, calculateCost } from './model-router';

// Stage 11: AI Lab / evaluation. A case is an input + rubric stored per tenant;
// a run calls the workspace's configured AI provider once, scores the output
// deterministically (no LLM judge), and records score/latency/cost.
//
// Rubric shape (all optional):
//   { must_include: string[], must_not_include: string[], match: 'contains'|'exact'|'regex',
//     expected: string, pass_threshold: 0-100 }
// When `expected` is set and no explicit rules exist, output must contain it.

export interface EvalRubric {
  must_include?: string[];
  must_not_include?: string[];
  match?: 'contains' | 'exact' | 'regex';
  expected?: string;
  pass_threshold?: number;
}

export function normalizeRubric(raw: any): EvalRubric {
  const source = raw && typeof raw === 'object' ? raw : {};
  const cleanList = (v: any) =>
    Array.isArray(v) ? v.map((s) => String(s ?? '').trim()).filter(Boolean).slice(0, 20) : [];
  const match = ['contains', 'exact', 'regex'].includes(source.match) ? source.match : undefined;
  const threshold = Number(source.pass_threshold);
  return {
    must_include: cleanList(source.must_include),
    must_not_include: cleanList(source.must_not_include),
    match,
    expected: source.expected !== undefined && source.expected !== null ? String(source.expected).slice(0, 1000) : undefined,
    pass_threshold: Number.isFinite(threshold) ? Math.min(Math.max(Math.round(threshold), 0), 100) : undefined,
  };
}

export interface EvalScore {
  score: number; // 0..100
  passed: boolean;
  checks: { label: string; ok: boolean }[];
  notes: string;
}

function safeRegex(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern, 'i');
  } catch {
    return null;
  }
}

export function scoreEvalOutput(output: string, rubric: EvalRubric, expected?: string | null): EvalScore {
  const text = String(output || '').trim();
  const lower = text.toLowerCase();
  const include = rubric.must_include && rubric.must_include.length > 0 ? rubric.must_include : [];
  const exclude = rubric.must_not_include || [];
  const must = rubric.expected ?? expected ?? '';
  const checks: { label: string; ok: boolean }[] = [];

  if (!text) {
    return { score: 0, passed: false, checks: [{ label: 'Non-empty reply', ok: false }], notes: 'The model returned an empty reply.' };
  }

  const positives: string[] = [...include];
  if (must && positives.length === 0) positives.push(must);

  for (const needle of positives) {
    let ok = false;
    if (rubric.match === 'exact') ok = lower === needle.toLowerCase().trim();
    else if (rubric.match === 'regex') {
      const re = safeRegex(needle);
      ok = re ? re.test(text) : false;
    } else ok = lower.includes(needle.toLowerCase());
    checks.push({ label: `${rubric.match === 'exact' ? 'Matches' : rubric.match === 'regex' ? 'Matches /' : 'Includes'} "${needle.slice(0, 80)}"`, ok });
  }

  for (const banned of exclude) {
    const hit = lower.includes(banned.toLowerCase());
    checks.push({ label: `Avoids "${banned.slice(0, 80)}"`, ok: !hit });
  }

  if (checks.length === 0) {
    checks.push({ label: 'Non-empty reply', ok: text.length >= 2 });
  }

  const passedCount = checks.filter((c) => c.ok).length;
  const score = Math.round((passedCount / checks.length) * 100);
  const threshold = rubric.pass_threshold ?? 100;
  const passed = score >= threshold;
  const failed = checks.filter((c) => !c.ok).map((c) => c.label);
  return {
    score,
    passed,
    checks,
    notes: failed.length === 0 ? `All ${checks.length} check(s) passed.` : `Failed: ${failed.join('; ')} (${score}% < ${threshold}%)`,
  };
}

async function modelPrice(model: string | undefined) {
  try {
    const res = await pool.query('SELECT input_per_1m, output_per_1m FROM model_prices WHERE model = $1', [String(model || '')]);
    if (res.rows[0]) {
      return { input: Number(res.rows[0].input_per_1m), output: Number(res.rows[0].output_per_1m) };
    }
  } catch {
    // fall through to defaults
  }
  const key = String(model || '');
  return DEFAULT_MODEL_PRICES[key] || { input: 0, output: 0 };
}

export async function runEvalCase(tenantId: string, caseRow: any): Promise<any> {
  const settings = (await getTenantSettings(tenantId)) || {};
  let system = '';
  let agentId: string | null = caseRow.agent_id || null;
  if (agentId) {
    const agent = await pool.query('SELECT id, config FROM bot_agents WHERE id = $1 AND tenant_id = $2', [agentId, tenantId]).catch(() => ({ rows: [] as any[] }));
    if (agent.rows.length === 0) {
      agentId = null;
    } else {
      system = String(agent.rows[0].config?.systemPrompt || '').slice(0, 2000);
    }
  }
  const rubric = normalizeRubric(caseRow.rubric);
  const prompt = [system ? `Business assistant instructions:\n${system}\n` : '', caseRow.input].filter(Boolean).join('\n').slice(0, 6000);

  const started = Date.now();
  let output = '';
  let error: string | null = null;
  let usedProvider: string | null = null;
  let usedModel: string | null = null;
  try {
    // Uses the automatic free-AI chain (workspace key, then platform free
    // providers and alternate models). No setup is needed by the user.
    const result = await getAiResponseForWorkflowDetailed({ tenantId, settings, prompt, maxTokens: 400 });
    output = result.text;
    usedProvider = result.provider;
    usedModel = result.model;
    if (!output) error = 'No AI provider replied. Check the free AI connection.';
  } catch (err: any) {
    error = String(err?.message || 'Model call failed').slice(0, 500);
  }
  const latencyMs = Date.now() - started;
  const scored = error
    ? { score: 0, passed: false, checks: [] as { label: string; ok: boolean }[], notes: `Run failed: ${error}` }
    : scoreEvalOutput(output, rubric, caseRow.expected);
  const model = usedModel || String(settings.ai_model || '').trim() || 'auto';
  const price = await modelPrice(usedModel || undefined);
  const costUsd = calculateCost(estimateTokens(prompt), estimateTokens(output), price);

  const inserted = await pool.query(
    `INSERT INTO eval_runs (tenant_id, case_id, agent_id, provider, model, output, score, passed, latency_ms, cost_usd, notes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
    [
      tenantId,
      caseRow.id,
      agentId,
      usedProvider || String(settings.ai_provider || 'platform'),
      model,
      String(output || '').slice(0, 8000),
      scored.score,
      scored.passed,
      latencyMs,
      costUsd,
      scored.notes.slice(0, 1000),
    ]
  );
  return inserted.rows[0];
}

export async function evalSummary(tenantId: string) {
  try {
    const res = await pool.query(
      `SELECT
         COUNT(*)::int AS total_runs,
         COUNT(*) FILTER (WHERE passed)::int AS passed_runs,
         COALESCE(AVG(score), 0)::float AS avg_score,
         COALESCE(AVG(latency_ms), 0)::float AS avg_latency_ms,
         COALESCE(SUM(cost_usd), 0)::float AS total_cost_usd
       FROM eval_runs WHERE tenant_id = $1`,
      [tenantId]
    );
    const row = res.rows[0] || {};
    const total = Number(row.total_runs || 0);
    return {
      total_runs: total,
      passed_runs: Number(row.passed_runs || 0),
      pass_rate: total > 0 ? Math.round((Number(row.passed_runs || 0) / total) * 1000) / 10 : null,
      avg_score: total > 0 ? Math.round(Number(row.avg_score || 0) * 10) / 10 : null,
      avg_latency_ms: total > 0 ? Math.round(Number(row.avg_latency_ms || 0)) : null,
      total_cost_usd: Math.round(Number(row.total_cost_usd || 0) * 1e6) / 1e6,
    };
  } catch {
    return { total_runs: 0, passed_runs: 0, pass_rate: null, avg_score: null, avg_latency_ms: null, total_cost_usd: 0 };
  }
}
