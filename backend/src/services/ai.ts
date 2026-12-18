import axios from 'axios';
import pool from '../db/connection';
import config from '../config';
import { buildAssistantInstructions, type CollectFieldDef } from '../utils/bot-config';
import {
  DEFAULT_PROVIDER_LATENCY_MS,
  defaultModelForProvider,
  FREE_HOSTED_PROVIDERS,
  platformFreeCandidates,
  presetById,
  PROVIDER_ALT_MODELS,
  type PlatformAiEnv,
} from '../config/ai-providers';
import { applyRoutingPolicy, checkBudget, recordUsageEvent } from './model-router';
import { retrieveKnowledge } from './knowledge-retrieval';
import { checkAiQuota } from './entitlements';

const DEFAULT_SYSTEM_PROMPT = `You are a friendly, professional sales assistant chatting on WhatsApp.
Help prospects learn about our products and services, answer their questions using the business information and conversation history provided, and guide them to the next step.
Never invent prices, requirements, company policies or documents. If you do not know something, say so and offer to connect them with a human team member.
Keep replies short and easy to read on a phone. Use plain language, not long essays or tables.`;

export interface AIResponseOptions {
  tenantId: string;
  lead: any;
  conversationId?: string | null;
  userMessage: string;
  settings: any;
  // Extra instruction for a specific situation, e.g. the lead is still in onboarding.
  extraInstruction?: string;
  // Optional callback receiving which provider/model answered and how long it took.
  onResult?: (meta: { provider: string | null; model: string | null; latencyMs: number }) => void;
}

function historyRole(direction: string): 'user' | 'assistant' {
  return direction === 'inbound' ? 'user' : 'assistant';
}

// Business facts change rarely; cache them briefly so back-to-back messages
// in a warm serverless instance skip three DB round-trips. Lead profile and
// conversation history are always read fresh (they change every message).
interface ContextPartsCacheEntry {
  at: number;
  tenant: any;
  requirements: any[];
  knowledge: any[];
}
const contextPartsCache = new Map<string, ContextPartsCacheEntry>();
const CONTEXT_TTL_MS = 60_000;

async function getContextParts(tenantId: string): Promise<Omit<ContextPartsCacheEntry, 'at'>> {
  const hit = contextPartsCache.get(tenantId);
  if (hit && Date.now() - hit.at < CONTEXT_TTL_MS) return hit;

  const [tenantRes, reqRes, knowledgeRes] = await Promise.all([
    pool.query('SELECT name, website_url, industry FROM tenants WHERE id = $1', [tenantId]),
    pool.query(
      `SELECT title, description, external_link FROM requirements
       WHERE tenant_id = $1 AND is_active = true ORDER BY sort_order, created_at LIMIT 20`,
      [tenantId]
    ),
    // Approved knowledge entered by the business. Tolerate a missing table
    // so the bot still works before the migration has run.
    pool
      .query(
        `SELECT title, category, content, kind, file_name, mime_type FROM knowledge_items
         WHERE tenant_id = $1 AND is_active = true ORDER BY sort_order, created_at LIMIT 30`,
        [tenantId]
      )
      .catch(() => ({ rows: [] as any[] })),
  ]);

  const entry: ContextPartsCacheEntry = {
    at: Date.now(),
    tenant: tenantRes.rows[0] || {},
    requirements: reqRes.rows,
    knowledge: knowledgeRes.rows,
  };
  contextPartsCache.set(tenantId, entry);
  return entry;
}

async function buildLeadContext(opts: AIResponseOptions): Promise<{ context: string; history: { role: 'user' | 'assistant'; content: string }[] }> {
  const { tenantId, lead, conversationId, settings } = opts;

  const parts = await getContextParts(tenantId);
  const historyRes = conversationId
    ? await pool.query(
        `SELECT direction, content, message_type FROM messages
         WHERE conversation_id = $1 AND tenant_id = $2
         ORDER BY created_at DESC, id DESC LIMIT 20`,
        [conversationId, tenantId]
      )
    : { rows: [] as any[] };

  const tenant = parts.tenant;
  const requirements = parts.requirements
    .map((r: any) => {
      const link = r.external_link ? ` (link: ${r.external_link})` : '';
      return `- ${r.title}${r.description ? `: ${r.description}` : ''}${link}`;
    })
    .join('\n');

  const customData =
    lead.custom_data && typeof lead.custom_data === 'object'
      ? Object.entries(lead.custom_data)
          .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
          .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${String(v).slice(0, 200)}`)
          .join(', ')
      : '';

  // Retrieval first (Stage 4): only the most relevant chunks enter the prompt.
  // If indexing/embeddings are unavailable, retrieveKnowledge falls back to
  // lexical ranking, and if it returns nothing we keep the legacy list below.
  let knowledgeBlock = '';
  let retrieved: { title: string; content: string }[] = [];
  try {
    const hits = await retrieveKnowledge(tenantId, opts.userMessage || '', {
      topK: 5,
      maxChars: 6000,
      settings,
    });
    retrieved = hits.map((h) => ({ title: h.title, content: h.content.slice(0, 2000) }));
  } catch {
    retrieved = [];
  }

  if (retrieved.length > 0) {
    knowledgeBlock = `Approved business knowledge (most relevant excerpts; use these facts and do not contradict them):\n${retrieved
      .map((r) => `- [${r.title}] ${r.content}`)
      .join('\n')}`;
  } else {
    // Legacy fallback: cap total knowledge size so a large knowledge base cannot blow the prompt.
    let usedChars = 0;
    const knowledgeLines: string[] = [];
    for (const item of parts.knowledge as any[]) {
      const fileNote =
        item.kind === 'file'
          ? ` (file: ${String(item.file_name || 'uploaded file')}, type: ${String(item.mime_type || 'file')})`
          : '';
      const line = `- ${item.category ? `[${item.category}] ` : ''}${item.title}${fileNote}: ${String(item.content || '').slice(0, 2000)}`;
      if (usedChars + line.length > 9000) break;
      usedChars += line.length;
      knowledgeLines.push(line);
    }
    if (knowledgeLines.length > 0) {
      knowledgeBlock = `Approved business knowledge (use these facts; do not contradict them):\n${knowledgeLines.join('\n')}`;
    }
  }

  const businessHours = settings?.business_hours
    ? `Business hours: ${JSON.stringify(settings.business_hours).slice(0, 400)}`
    : '';

  const context = [
    buildAssistantInstructions(settings, tenant.name),
    `Business: ${tenant.name || 'Our Business'}${tenant.industry ? ` (${tenant.industry})` : ''}${tenant.website_url ? ` - ${tenant.website_url}` : ''}`,
    `Lead profile: Name: ${lead.full_name || 'Not provided yet'}, Email: ${lead.email || 'Not provided yet'}, Location: ${lead.location || 'Not provided yet'}, Product interest: ${lead.product_interest || 'Not specified yet'}${customData ? `, ${customData}` : ''}`,
    requirements ? `Available requirements/documents you can tell the lead about:\n${requirements}` : 'No requirements/documents are configured yet.',
    knowledgeBlock,
    businessHours,
  ]
    .filter(Boolean)
    .join('\n');

  const history = (historyRes.rows as any[])
    .reverse()
    .filter((m) => m.content && String(m.content).trim())
    .map((m) => ({
      role: historyRole(m.direction),
      content: String(m.content).slice(0, 2000),
    }));

  if (history.length === 0 || history[history.length - 1].role !== 'user') {
    history.push({ role: 'user', content: opts.userMessage });
  }

  return { context, history };
}

async function askDify(
  opts: AIResponseOptions,
  context: string,
  history: { role: 'user' | 'assistant'; content: string }[]
): Promise<string> {
  const { settings, lead, userMessage } = opts;
  const base = (settings.ai_api_url || 'https://api.dify.ai/v1').replace(/\/$/, '');
  const url = /\/chat-messages$/i.test(base) ? base : `${base}/chat-messages`;
  // Dify conversation ids are not persisted here, so include the recent transcript
  // in the query to keep the assistant aware of earlier messages.
  const transcript = history
    .slice(-12)
    .map((m) => `${m.role === 'user' ? 'Lead' : 'Assistant'}: ${m.content.slice(0, 600)}`)
    .join('\n');
  const query = [
    'Business and lead context:',
    context,
    opts.extraInstruction || '',
    'Conversation so far:',
    transcript || `Lead: ${userMessage}`,
    "Reply only with the assistant's next message to the lead. Keep it short and helpful.",
  ]
    .filter(Boolean)
    .join('\n\n');

  const res = await axios.post(
    url,
    {
      inputs: {
        lead_name: lead.full_name || '',
        lead_email: lead.email || '',
        product_interest: lead.product_interest || '',
        business_context: context,
      },
      query,
      response_mode: 'blocking',
      conversation_id: '',
      user: String(lead.id),
    },
    {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.ai_api_key}`,
      },
      timeout: 15000,
    }
  );
  return String(res.data?.answer || '').trim();
}

export interface EffectiveAiConfig {
  provider: string;
  apiKey: string;
  baseUrl: string;
  model: string;
  source: 'tenant' | 'platform' | 'platformLocal';
}

function platformEnvFromConfig(): PlatformAiEnv {
  return {
    groqApiKey: config.groqApiKey,
    openRouterApiKey: config.openRouterApiKey,
    geminiApiKey: config.geminiApiKey,
    preferred: config.aiFreeProvider,
    modelOverride: config.aiFreeModel,
    ollamaUrl: config.platformOllamaUrl,
    ollamaModel: config.platformOllamaModel,
  };
}

// Resolve the ordered fallback chain: the workspace's own settings first
// (including keyless local Ollama/LM Studio), alternate models on the same
// provider, then platform-level FREE providers from server env keys. Every
// candidate receives the same built context/history, so switching models
// mid-conversation never loses the thread.
export function aiProviderChain(
  settings: any,
  platformEnv: PlatformAiEnv = platformEnvFromConfig(),
  options: { includePlatform?: boolean } = {}
): EffectiveAiConfig[] {
  const provider = String(settings?.ai_provider || 'openai');
  const tenantKey = String(settings?.ai_api_key || '').trim();
  const tenantBaseUrl = String(settings?.ai_api_url || '').trim();
  const tenantModel = String(settings?.ai_model || '').trim();

  const chain: EffectiveAiConfig[] = [];
  const seen = new Set<string>();
  const push = (cfg: EffectiveAiConfig) => {
    const key = `${cfg.provider}|${cfg.baseUrl}|${cfg.model}`;
    if (seen.has(key)) return;
    seen.add(key);
    chain.push(cfg);
  };
  const pushWithAlts = (cfg: EffectiveAiConfig) => {
    push(cfg);
    for (const alt of PROVIDER_ALT_MODELS[cfg.provider] || []) {
      if (alt !== cfg.model) push({ ...cfg, model: alt });
    }
  };

  if (provider === 'dify') {
    if (tenantKey) push({ provider, apiKey: tenantKey, baseUrl: tenantBaseUrl, model: tenantModel, source: 'tenant' });
  } else if (tenantKey || provider === 'ollama' || provider === 'lmstudio') {
    const preset = presetById(provider);
    pushWithAlts({
      provider,
      apiKey: tenantKey || 'ollama',
      baseUrl: tenantBaseUrl || preset?.baseUrl || '',
      model: tenantModel || defaultModelForProvider(provider, tenantBaseUrl),
      source: 'tenant',
    });
  }

  if (options.includePlatform !== false) {
    for (const free of platformFreeCandidates(platformEnv)) {
      pushWithAlts({
        provider: free.provider,
        apiKey: free.apiKey,
        baseUrl: free.baseUrl,
        model: provider === free.provider && tenantModel ? tenantModel : free.model,
        source: 'platform',
      });
    }
  }

  // Final free fallback: a self-hosted Ollama endpoint (VPS or tunnelled
  // machine) configured by the platform owner. Truly free at the margin,
  // slower and smaller than hosted models, hence last in the chain.
  const ollamaUrl = String(platformEnv.ollamaUrl || '').trim().replace(/\/$/, '');
  if (ollamaUrl) {
    push({
      provider: 'ollama',
      apiKey: 'ollama',
      baseUrl: ollamaUrl,
      model: String(platformEnv.ollamaModel || '').trim() || 'qwen3:8b',
      source: 'platformLocal',
    });
  }

  return chain;
}

// --- Speed-aware ordering for free hosted providers ---------------------
// Measured response times (ms) keyed by "provider|model", read from the AI
// usage ledger so the order survives serverless cold starts. Cached briefly.
let measuredLatencyCache: { at: number; map: Map<string, number> } | null = null;
const LATENCY_CACHE_TTL_MS = 60_000;

export async function getMeasuredLatency(): Promise<Map<string, number>> {
  if (measuredLatencyCache && Date.now() - measuredLatencyCache.at < LATENCY_CACHE_TTL_MS) {
    return measuredLatencyCache.map;
  }
  const map = new Map<string, number>();
  try {
    const res = await pool.query(
      `SELECT provider, model,
              PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY latency_ms)::float AS median_ms
       FROM ai_usage_events
       WHERE status = 'success' AND latency_ms > 0
         AND provider IN ('groq', 'openrouter', 'gemini')
         AND created_at >= NOW() - INTERVAL '7 days'
       GROUP BY provider, model`
    );
    for (const row of res.rows as any[]) {
      if (row.provider && row.model && Number.isFinite(Number(row.median_ms))) {
        map.set(`${row.provider}|${row.model}`, Math.round(Number(row.median_ms)));
      }
    }
  } catch {
    // No ledger yet (fresh DB) or query failed: fall back to provider defaults.
  }
  measuredLatencyCache = { at: Date.now(), map };
  return map;
}

// Speed-ordered chain using measured latencies from the usage ledger.
export async function orderChainBySpeedAsync(chain: EffectiveAiConfig[]): Promise<EffectiveAiConfig[]> {
  const measured = await getMeasuredLatency().catch(() => new Map<string, number>());
  return orderChainBySpeed(chain, measured);
}

function latencyScoreFor(c: { provider: string; model: string }, measured?: Map<string, number>): number {
  const exact = measured?.get(`${c.provider}|${c.model}`);
  if (exact && exact > 0) return exact;
  return DEFAULT_PROVIDER_LATENCY_MS[c.provider] ?? 1500;
}

// Reorder the free hosted candidates (a workspace's free key and the platform
// free keys) by measured speed, fastest first. Paid providers, local runtimes
// and the self-hosted fallback keep their positions. Stable on ties.
export function orderChainBySpeed(chain: EffectiveAiConfig[], measured?: Map<string, number>): EffectiveAiConfig[] {
  const freeSlots: number[] = [];
  const freeItems: EffectiveAiConfig[] = [];
  chain.forEach((c, i) => {
    if (FREE_HOSTED_PROVIDERS.has(c.provider) && c.source !== 'platformLocal') {
      freeSlots.push(i);
      freeItems.push(c);
    }
  });
  if (freeItems.length < 2) return chain;
  const sorted = freeItems
    .map((c, i) => ({ c, i, score: latencyScoreFor(c, measured) }))
    .sort((a, b) => a.score - b.score || a.i - b.i)
    .map((x) => x.c);
  const out = [...chain];
  freeSlots.forEach((slot, i) => {
    out[slot] = sorted[i];
  });
  return out;
}

// Primary candidate only (kept for callers that need a yes/no AI check).
export function effectiveAiConfig(settings: any, platformEnv: PlatformAiEnv = platformEnvFromConfig()): EffectiveAiConfig | null {
  return aiProviderChain(settings, platformEnv)[0] || null;
}

// Normalise a model reply for WhatsApp: strip markdown artefacts some models
// emit, convert tables to readable lines, cap length for consistent delivery.
export function cleanAssistantReply(text: string): string {
  let t = String(text || '').trim();
  t = t.replace(/```[a-zA-Z0-9_-]*\n?/g, '').replace(/```/g, '');
  t = t.replace(/^#{1,6}\s+/gm, '');
  t = t.replace(/\*\*([^*]+)\*\*/g, '*$1*').replace(/__([^_]+)__/g, '_$1_');
  t = t
    .split('\n')
    .filter((line) => !(/^\s*\|?[\s:|-]+\|?\s*$/.test(line) && line.includes('-')))
    .map((line) => (line.includes('|') ? line.split('|').map((s) => s.trim()).filter(Boolean).join(' - ') : line))
    .join('\n');
  t = t.replace(/\n{3,}/g, '\n\n').trim();
  if (t.length > 3900) {
    const cut = t.slice(0, 3900);
    const idx = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf('. '));
    t = (idx > 500 ? cut.slice(0, idx + 1) : cut).trim();
  }
  return t;
}

const FALLBACK_VARIANTS = [
  "Thank you for your message! I've noted your question and a team member will respond shortly.",
  'Thanks for reaching out! A member of our team will get back to you shortly.',
  "Got it — thank you! Someone from our team will follow up with you shortly.",
];

function fallbackReply(seed: string): string {
  return FALLBACK_VARIANTS[(String(seed || '').length || 0) % FALLBACK_VARIANTS.length];
}

// Per-candidate circuit breaker: after 3 consecutive failures a provider/model
// is skipped for 60s so every message does not pay its timeout first.
interface CircuitState {
  failures: number;
  openUntil: number;
}
const circuits = new Map<string, CircuitState>();
const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_COOLDOWN_MS = 60_000;

export function circuitKeyFor(c: { provider: string; baseUrl: string; model: string }): string {
  return `${c.provider}|${c.baseUrl}|${c.model}`;
}

export function isCircuitOpen(c: { provider: string; baseUrl: string; model: string }, now = Date.now()): boolean {
  const s = circuits.get(circuitKeyFor(c));
  return Boolean(s && s.openUntil > now);
}

// Recent response time per candidate (exponential moving average). Fast
// candidates are tried first so a slow provider does not add lag.
const latencies = new Map<string, number>();

export function recordAiSuccess(c: { provider: string; baseUrl: string; model: string }, latencyMs?: number): void {
  const key = circuitKeyFor(c);
  circuits.delete(key);
  if (latencyMs && latencyMs > 0) {
    const prev = latencies.get(key);
    latencies.set(key, prev ? Math.round(prev * 0.7 + latencyMs * 0.3) : Math.round(latencyMs));
  }
}

export function recordAiFailure(c: { provider: string; baseUrl: string; model: string }, now = Date.now()): void {
  const key = circuitKeyFor(c);
  const s = circuits.get(key) || { failures: 0, openUntil: 0 };
  s.failures += 1;
  if (s.failures >= CIRCUIT_FAILURE_THRESHOLD) {
    s.openUntil = now + CIRCUIT_COOLDOWN_MS;
    s.failures = 0;
  }
  circuits.set(key, s);
}

function estimateTokens(text: string): number {
  return Math.ceil(String(text || '').length / 4);
}

// Daily per-workspace AI usage. Used to cap platform-funded calls so one
// workspace cannot burn the shared free quota for everyone else.
export async function recordAiUsage(tenantId: string | null | undefined, inputTokens: number, outputTokens: number): Promise<void> {
  if (!tenantId) return;
  try {
    await pool.query(
      `INSERT INTO ai_usage_daily (tenant_id, day, requests, input_tokens, output_tokens, updated_at)
       VALUES ($1, CURRENT_DATE, 1, $2, $3, NOW())
       ON CONFLICT (tenant_id, day) DO UPDATE SET
         requests = ai_usage_daily.requests + 1,
         input_tokens = ai_usage_daily.input_tokens + EXCLUDED.input_tokens,
         output_tokens = ai_usage_daily.output_tokens + EXCLUDED.output_tokens,
         updated_at = NOW()`,
      [tenantId, Math.max(0, Math.round(inputTokens || 0)), Math.max(0, Math.round(outputTokens || 0))]
    );
  } catch (err: any) {
    console.error('AI usage record failed:', err?.message || err);
  }
}

export async function getAiUsageToday(tenantId: string): Promise<{ requests: number; inputTokens: number; outputTokens: number }> {
  try {
    const r = await pool.query('SELECT requests, input_tokens, output_tokens FROM ai_usage_daily WHERE tenant_id = $1 AND day = CURRENT_DATE', [
      tenantId,
    ]);
    const row = r.rows[0];
    return {
      requests: Number(row?.requests || 0),
      inputTokens: Number(row?.input_tokens || 0),
      outputTokens: Number(row?.output_tokens || 0),
    };
  } catch {
    return { requests: 0, inputTokens: 0, outputTokens: 0 };
  }
}

// Ask the configured AI provider. Recent conversation history and approved
// business/requirement information are included so replies keep context.
export async function getAIResponse(opts: AIResponseOptions): Promise<string> {
  const { settings } = opts;
  const fallback = fallbackReply(opts.userMessage);
  const startedAt = Date.now();
  const finishFallback = () => {
    try {
      opts.onResult?.({ provider: null, model: null, latencyMs: Date.now() - startedAt });
    } catch {
      // ignore callback errors
    }
    return fallback;
  };

  // Stage 3 budget guard: a hard-stopped workspace makes no provider call.
  const budget = await checkBudget(opts.tenantId).catch(() => ({ allowed: true }));
  if (!budget.allowed) {
    return finishFallback();
  }

  // Stage 10 plan quota guard (monthly AI calls, cached briefly).
  const quotaOk = await checkAiQuota(opts.tenantId).catch(() => true);
  if (!quotaOk) {
    return finishFallback();
  }

  // Apply the tenant routing policy to the provider chain (filter/re-order only),
  // then put the fastest measured free provider first.
  let chain = applyRoutingPolicy(aiProviderChain(settings), settings?.ai_routing_policy);
  chain = await orderChainBySpeedAsync(chain);

  // Platform-funded calls are capped per workspace per day so one tenant
  // cannot burn the shared free quota for everyone. Tenant-owned providers
  // and the self-hosted local endpoint are never capped.
  const platformCap = config.aiPlatformDailyLimit;
  if (platformCap > 0 && !chain.some((c) => c.source === 'tenant')) {
    const used = await getAiUsageToday(opts.tenantId);
    if (used.requests >= platformCap) {
      chain = chain.filter((c) => c.source !== 'platform');
    }
  }

  if (chain.length === 0) {
    return finishFallback();
  }

  let context: string;
  let history: { role: 'user' | 'assistant'; content: string }[];
  try {
    ({ context, history } = await buildLeadContext(opts));
  } catch (err: any) {
    console.error('AI context error:', err?.message || err);
    return finishFallback();
  }

  const systemPrompt = settings.ai_system_prompt || DEFAULT_SYSTEM_PROMPT;
  const extras = [
    context,
    opts.extraInstruction || '',
    'Use the conversation history above so you remember what the lead already told you. Do not repeat questions they already answered.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const temperature = Number.parseFloat(String(settings.ai_temperature ?? '0.7'));
  const maxTokens = Number.parseInt(String(settings.ai_max_tokens ?? '500'), 10);
  const safeTemperature = Number.isFinite(temperature) ? Math.min(Math.max(temperature, 0), 2) : 0.7;
  const safeMaxTokens = Number.isFinite(maxTokens) ? Math.min(Math.max(maxTokens, 50), 2000) : 500;

  const OpenAI = (await import('openai')).default;
  let lastError: any = null;
  const promptEstimate =
    estimateTokens(systemPrompt) +
    estimateTokens(extras) +
    history.reduce((sum, m) => sum + estimateTokens(m.content), 0);
  const usable = chain.filter((c) => !isCircuitOpen(c));
  // Try known-fast candidates first; unknown ones keep their configured order.
  const attempts = (usable.length > 0 ? usable : chain)
    .map((c, i) => ({ c, i, lat: latencies.get(circuitKeyFor(c)) }))
    .sort((a, b) => {
      if (a.lat != null && b.lat != null) return a.lat - b.lat || a.i - b.i;
      if (a.lat != null) return -1;
      if (b.lat != null) return 1;
      return a.i - b.i;
    })
    .map((x) => x.c);

  // Try each candidate in order with the SAME context/history, so a quota or
  // outage on one model transparently continues the same conversation on the next.
  for (const candidate of attempts) {
    if (candidate !== attempts[0] && Date.now() - startedAt > 15000) {
      console.error('AI chain time budget exceeded; stopping before', `${candidate.provider}/${candidate.model}`);
      break;
    }
    const attemptStart = Date.now();
    try {
      if (candidate.provider === 'dify') {
        const answer = await askDify(opts, context, history);
        if (answer && answer.trim()) {
          recordAiSuccess(candidate, Date.now() - attemptStart);
          const cleaned = cleanAssistantReply(answer);
          try { opts.onResult?.({ provider: candidate.provider, model: candidate.model, latencyMs: Date.now() - startedAt }); } catch {}
          void recordAiUsage(opts.tenantId, promptEstimate, estimateTokens(cleaned));
          void recordUsageEvent({
            tenantId: opts.tenantId,
            conversationId: opts.conversationId || null,
            provider: candidate.provider,
            model: candidate.model,
            tokensIn: promptEstimate,
            tokensOut: estimateTokens(cleaned),
            latencyMs: Date.now() - startedAt,
            status: 'success',
            fallbackFrom: candidate !== attempts[0] ? `${attempts[0].provider}/${attempts[0].model}` : null,
          });
          return cleaned;
        }
        lastError = new Error('Dify returned an empty answer');
        recordAiFailure(candidate);
        continue;
      }

      const client = new OpenAI({
        apiKey: candidate.apiKey,
        baseURL: candidate.baseUrl || undefined,
        timeout: candidate.provider === 'ollama' || candidate.provider === 'lmstudio' ? 15000 : 6000,
        maxRetries: 0,
      });
      const result = await client.chat.completions.create({
        model: candidate.model,
        messages: [
          { role: 'system', content: `${systemPrompt}\n\n${extras}` },
          ...history.map((m) => ({ role: m.role, content: m.content })),
        ],
        temperature: safeTemperature,
        max_tokens: safeMaxTokens,
      });
      const content = result.choices?.[0]?.message?.content;
      if (content && content.trim()) {
        recordAiSuccess(candidate, Date.now() - attemptStart);
        const cleaned = cleanAssistantReply(content);
        try { opts.onResult?.({ provider: candidate.provider, model: candidate.model, latencyMs: Date.now() - startedAt }); } catch {}
        const usage: any = (result as any).usage || {};
        const tokensIn = Number(usage.prompt_tokens || promptEstimate);
        const tokensOut = Number(usage.completion_tokens || estimateTokens(cleaned));
        void recordAiUsage(opts.tenantId, tokensIn, tokensOut);
        void recordUsageEvent({
          tenantId: opts.tenantId,
          conversationId: opts.conversationId || null,
          provider: candidate.provider,
          model: candidate.model,
          tokensIn,
          tokensOut,
          latencyMs: Date.now() - startedAt,
          status: 'success',
          fallbackFrom: candidate !== attempts[0] ? `${attempts[0].provider}/${attempts[0].model}` : null,
        });
        if (candidate !== attempts[0]) {
          console.log(`AI fallback answered via ${candidate.provider}/${candidate.model}`);
        }
        return cleaned;
      }
      lastError = new Error('Empty response');
      recordAiFailure(candidate);
    } catch (err: any) {
      lastError = err;
      recordAiFailure(candidate);
      void recordUsageEvent({
        tenantId: opts.tenantId,
        conversationId: opts.conversationId || null,
        provider: candidate.provider,
        model: candidate.model,
        tokensIn: 0,
        tokensOut: 0,
        latencyMs: Date.now() - startedAt,
        status: 'failed',
        fallbackFrom: candidate !== attempts[0] ? `${attempts[0].provider}/${attempts[0].model}` : null,
      });
      console.error(
        `AI attempt failed (${candidate.provider}/${candidate.model}):`,
        err?.response?.data?.message || err?.message || err
      );
    }
  }

  console.error('All AI providers in the chain failed:', lastError?.response?.data?.message || lastError?.message || lastError);
  return finishFallback();
}

// Verify one AI provider/key combination with a tiny chat request.
// Used by the Assistant studio "Test connection" button; nothing is saved.
export async function testAiProvider(
  input: { provider?: string; apiKey?: string; baseUrl?: string; model?: string },
  settings: any
): Promise<{ provider: string; model: string; reply: string; latencyMs: number; latency_ms: number }> {
  const startedAt = Date.now();
  const inputKey = String(input.apiKey || '').trim();
  const inputProvider = String(input.provider || '').trim();
  const inputBaseUrl = String(input.baseUrl || '').trim();
  const inputModel = String(input.model || '').trim();

  let candidates: EffectiveAiConfig[] = [];
  if (inputKey) {
    const provider = inputProvider || String(settings?.ai_provider || 'openai');
    const primary: EffectiveAiConfig = {
      provider,
      apiKey: inputKey,
      baseUrl: inputBaseUrl || presetById(provider)?.baseUrl || String(settings?.ai_api_url || ''),
      model: inputModel || defaultModelForProvider(provider, inputBaseUrl),
      source: 'tenant',
    };
    candidates.push(primary);
    for (const alt of PROVIDER_ALT_MODELS[provider] || []) {
      if (alt !== primary.model) candidates.push({ ...primary, model: alt });
    }
  } else {
    const saved = effectiveAiConfig(settings);
    if (saved && inputProvider && inputProvider !== saved.provider && inputProvider !== 'ollama' && inputProvider !== 'lmstudio') {
      throw new Error('Enter the API key to test this provider, or save the provider first and test again.');
    }
    // No key typed: test the automatic chain (workspace key, then platform
    // free providers and their alternate models) and report the first one that works.
    const chain = aiProviderChain(settings);
    for (const c of chain) {
      if (c.provider === 'dify') continue;
      const isSaved = saved && c.provider === saved.provider && c.model === saved.model;
      candidates.push(isSaved ? { ...c, baseUrl: inputBaseUrl || c.baseUrl, model: inputModel || c.model } : c);
    }
  }

  if (candidates.length === 0) {
    throw new Error('No AI provider is configured. Add your own key above, or set a free server key (GROQ_API_KEY / OPENROUTER_API_KEY / GEMINI_API_KEY) in the environment.');
  }
  candidates = await orderChainBySpeedAsync(candidates);
  if (candidates.every((c) => c.provider === 'dify')) {
    throw new Error('Dify connections are tested with the Test chat below (it needs your saved Dify app settings).');
  }

  const OpenAI = (await import('openai')).default;
  const ordered = candidates.filter((c) => !isCircuitOpen(c));
  const attempts = ordered.length > 0 ? ordered : candidates;
  let lastError: any = null;
  for (const candidate of attempts) {
    try {
      const client = new OpenAI({
        apiKey: candidate.apiKey,
        baseURL: candidate.baseUrl || undefined,
        timeout: 8000,
        maxRetries: 0,
      });
      const result = await client.chat.completions.create({
        model: candidate.model,
        messages: [
          { role: 'system', content: 'You are a connection test.' },
          { role: 'user', content: 'Reply with exactly: OK' },
        ],
        temperature: 0,
        max_tokens: 20,
      });
      const content = String(result.choices?.[0]?.message?.content || '').trim();
      if (!content) {
        lastError = new Error(`${candidate.provider} returned an empty reply. Check the model name.`);
        recordAiFailure(candidate);
        continue;
      }
      recordAiSuccess(candidate);
      const latencyMs = Date.now() - startedAt;
      return { provider: candidate.provider, model: candidate.model, reply: content.slice(0, 120), latencyMs, latency_ms: latencyMs };
    } catch (err: any) {
      lastError = err;
      recordAiFailure(candidate);
    }
  }
  const detail =
    lastError?.response?.data?.error?.message || lastError?.response?.data?.error || lastError?.message || 'The provider test failed.';
  throw new Error(typeof detail === 'string' ? detail.slice(0, 400) : 'The provider test failed.');
}

// Tolerant JSON-object parser for model output (handles code fences and prose).
export function parseExtractionJson(text: any): Record<string, any> | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const FIELD_DESCRIPTIONS: Record<string, string> = {
  full_name: "the person's full name (e.g. from 'I'm Jane Doe')",
  email: "the person's email address",
  location: 'city and/or country where the person is',
  product_interest: 'the product or service the person wants or asks about',
};

// Ask the model which of the wanted fields are present in one free-text message,
// so a lead can give several details at once ("I'm Jane, I want a loan, email x@y.com").
// Returns only validated string values keyed by field key. Empty object on any failure.
export async function extractLeadFields(opts: {
  settings: any;
  userMessage: string;
  fields: CollectFieldDef[];
  tenantId?: string;
}): Promise<Record<string, string>> {
  const { settings, userMessage, fields } = opts;
  // Dify chat apps do not reliably return pure JSON here, so skip them.
  const chain = await orderChainBySpeedAsync(aiProviderChain(settings).filter((c) => c.provider !== 'dify'));
  if (chain.length === 0) return {};
  if (!userMessage?.trim() || fields.length === 0) return {};

  const fieldList = fields
    .map((f) => `- ${f.key}: ${FIELD_DESCRIPTIONS[f.key] || f.label}`)
    .join('\n');
  const OpenAI = (await import('openai')).default;

  // Try the same automatic fallback chain as chat so a busy free model does
  // not drop the lead's details.
  for (const effective of chain.slice(0, 3)) {
    if (isCircuitOpen(effective)) continue;
    const attemptStart = Date.now();
    try {
      const client = new OpenAI({
        apiKey: effective.apiKey,
        baseURL: effective.baseUrl || undefined,
        timeout: effective.provider === 'ollama' || effective.provider === 'lmstudio' ? 15000 : 6000,
        maxRetries: 0,
      });
      const result = await client.chat.completions.create({
        model: effective.model,
        temperature: 0,
        max_tokens: 150,
        messages: [
          {
            role: 'system',
            content:
              'You extract structured details from a chat message. Reply with ONLY a JSON object. ' +
              'Use exactly the keys listed, with a string value when the message clearly provides that detail, otherwise null. ' +
              'Never guess or invent values.',
          },
          {
            role: 'user',
            content: `Fields:\n${fieldList}\n\nMessage: ${userMessage.slice(0, 1000)}\n\nReturn JSON like {"full_name": "Jane Doe", "email": null}.`,
          },
        ],
      });
      let parsed = parseExtractionJson(result.choices?.[0]?.message?.content);
      if (!parsed) {
        // One retry: small/free models occasionally wrap JSON in prose or markdown.
        const retry = await client.chat.completions.create({
          model: effective.model,
          temperature: 0,
          max_tokens: 150,
          messages: [
            {
              role: 'system',
              content: 'Reply with ONLY a valid JSON object. No markdown, no explanation, no code fences.',
            },
            {
              role: 'user',
              content: `Extract these fields as JSON keys: ${fields.map((f) => f.key).join(', ')}.\nMessage: ${userMessage.slice(0, 1000)}`,
            },
          ],
        });
        parsed = parseExtractionJson(retry.choices?.[0]?.message?.content);
        if (parsed && opts.tenantId) {
          const u: any = (retry as any).usage || {};
          void recordAiUsage(opts.tenantId, Number(u.prompt_tokens || 0), Number(u.completion_tokens || 0));
        }
      } else if (opts.tenantId) {
        const u: any = (result as any).usage || {};
        void recordAiUsage(opts.tenantId, Number(u.prompt_tokens || 0), Number(u.completion_tokens || 0));
      }
      if (!parsed) {
        recordAiFailure(effective);
        continue;
      }
      recordAiSuccess(effective, Date.now() - attemptStart);

      const allowed = new Set(fields.map((f) => f.key));
      const out: Record<string, string> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (!allowed.has(key) || typeof value !== 'string') continue;
        const cleaned = value.replace(/\s+/g, ' ').trim().slice(0, 200);
        if (cleaned && cleaned.toLowerCase() !== 'null') out[key] = cleaned;
      }
      return out;
    } catch (err: any) {
      recordAiFailure(effective);
      console.error('Lead field extraction failed:', err?.message || err);
    }
  }
  return {};
}

export default getAIResponse;
