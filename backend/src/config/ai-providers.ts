// AI provider presets: free hosted tiers and local runtimes that speak the
// OpenAI-compatible chat API Halo Halo already uses. Model rosters change
// often, so defaults favour router/stable choices and every field stays
// editable per workspace in Settings.

export interface AiProviderPreset {
  id: string;
  label: string;
  tagline: string;
  baseUrl: string;
  defaultModel: string;
  keyLabel: string;
  signupUrl: string | null;
  free?: boolean;
  local?: boolean;
}

export const AI_PROVIDER_PRESETS: AiProviderPreset[] = [
  {
    id: 'groq',
    label: 'Groq (free tier)',
    tagline: 'Very fast free inference, no card required (rate-limited). Currently free: Qwen 3.8 27B and GPT-OSS models.',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'qwen/qwen3.8-27b',
    keyLabel: 'Groq API key',
    signupUrl: 'https://console.groq.com/keys',
    free: true,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter (free models)',
    tagline: 'One key, many free models. Defaults to a working $0 model (Gemma 4 26B) and switches to other free models if it is busy.',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemma-4-26b-a4b-it:free',
    keyLabel: 'OpenRouter API key',
    signupUrl: 'https://openrouter.ai/keys',
    free: true,
  },
  {
    id: 'gemini',
    label: 'Google Gemini (free tier)',
    tagline: 'Gemini Flash free tier from AI Studio. Note: free-tier prompts may be used by Google to improve its products.',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-3.8-flash',
    keyLabel: 'Gemini API key',
    signupUrl: 'https://aistudio.google.com/apikey',
    free: true,
  },
  {
    id: 'ollama',
    label: 'Ollama (local, free)',
    tagline: 'Run models on your own machine or VPS: qwen3:8b, qwen2.5:7b, lfm2.5:8b, lfm3:1.7b. On Vercel, use a public tunnel URL instead of localhost.',
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'qwen3:8b',
    keyLabel: 'API key (usually blank)',
    signupUrl: 'https://ollama.com/download',
    local: true,
  },
  {
    id: 'lmstudio',
    label: 'LM Studio (local, free)',
    tagline: 'Point at the LM Studio local server on your machine/VPS and type the model you loaded (for example qwen3-8b or an LFM model).',
    baseUrl: 'http://localhost:1234/v1',
    defaultModel: '',
    keyLabel: 'API key (usually blank)',
    signupUrl: 'https://lmstudio.ai',
    local: true,
  },
  {
    id: 'openai',
    label: 'OpenAI',
    tagline: 'OpenAI models with your own key. Any OpenAI-compatible endpoint works here too.',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    keyLabel: 'API key',
    signupUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'dify',
    label: 'Dify',
    tagline: 'Chat app hosted in Dify with its own knowledge base.',
    baseUrl: 'https://api.dify.ai/v1',
    defaultModel: '',
    keyLabel: 'Dify app API key',
    signupUrl: 'https://cloud.dify.ai',
  },
  {
    id: 'custom',
    label: 'Custom endpoint',
    tagline: 'Any OpenAI-compatible chat completions endpoint (for example Hugging Face Router at https://router.huggingface.co/v1).',
    baseUrl: '',
    defaultModel: '',
    keyLabel: 'API key',
    signupUrl: null,
  },
];

export function presetById(id: string): AiProviderPreset | null {
  return AI_PROVIDER_PRESETS.find((p) => p.id === id) || null;
}

// Sensible model when a workspace picked a provider/endpoint but left the
// model blank (the historic default was OpenAI-only "gpt-4o-mini").
export function defaultModelForProvider(providerId: string, baseUrl?: string): string {
  const preset = presetById(String(providerId || ''));
  if (preset && preset.defaultModel) return preset.defaultModel;
  const url = String(baseUrl || '').toLowerCase();
  if (url.includes('groq.com')) return 'qwen/qwen3.8-27b';
  if (url.includes('openrouter.ai')) return 'google/gemma-4-26b-a4b-it:free';
  if (url.includes('generativelanguage.googleapis.com')) return 'gemini-3.8-flash';
  if (url.includes('huggingface.co')) return 'Qwen/Qwen3-32B';
  if (url.includes(':11434')) return 'qwen3:8b';
  return 'gpt-4o-mini';
}

export interface PlatformAiEnv {
  groqApiKey?: string;
  openRouterApiKey?: string;
  geminiApiKey?: string;
  preferred?: string;
  modelOverride?: string;
  // Self-hosted Ollama endpoint (VPS or tunnelled machine) used as the final
  // free fallback after hosted providers. Full OpenAI-compatible base URL.
  ollamaUrl?: string;
  ollamaModel?: string;
}

export interface PlatformFreeConfig {
  provider: string;
  apiKey: string;
  baseUrl: string;
  model: string;
}

// Server-level free provider used when a workspace has no key of its own.
// Preference order: AI_FREE_PROVIDER env, then Groq, OpenRouter, Gemini.
export function platformFreeCandidates(env: PlatformAiEnv): PlatformFreeConfig[] {
  const byId: Record<string, { apiKey: string; presetId: string } | null> = {
    groq: env.groqApiKey ? { apiKey: env.groqApiKey, presetId: 'groq' } : null,
    openrouter: env.openRouterApiKey ? { apiKey: env.openRouterApiKey, presetId: 'openrouter' } : null,
    gemini: env.geminiApiKey ? { apiKey: env.geminiApiKey, presetId: 'gemini' } : null,
  };
  const preferred = String(env.preferred || '').trim().toLowerCase();
  // Default speed order: Groq is the fastest, OpenRouter free models are the
  // slowest. Measured latencies can still reorder these at call time.
  const defaultOrder = ['groq', 'gemini', 'openrouter'];
  const order = preferred && byId[preferred]
    ? [preferred, ...defaultOrder.filter((k) => k !== preferred)]
    : defaultOrder;

  const out: PlatformFreeConfig[] = [];
  for (const key of order) {
    const candidate = byId[key];
    if (!candidate) continue;
    const preset = presetById(candidate.presetId);
    if (!preset) continue;
    out.push({
      provider: preset.id,
      apiKey: candidate.apiKey,
      baseUrl: preset.baseUrl,
      model: (env.modelOverride || '').trim() || preset.defaultModel,
    });
  }
  return out;
}

export function platformFreeConfig(env: PlatformAiEnv): PlatformFreeConfig | null {
  return platformFreeCandidates(env)[0] || null;
}

// Rough response time (ms) per free provider, used only when no live
// measurement exists yet. Groq is fast; OpenRouter's free models are slow.
export const DEFAULT_PROVIDER_LATENCY_MS: Record<string, number> = {
  groq: 400,
  gemini: 900,
  openrouter: 3000,
};

// Providers whose free tiers can be reordered by speed. A workspace's paid
// providers (OpenAI, Dify, custom) keep their place at the front.
export const FREE_HOSTED_PROVIDERS = new Set(['groq', 'openrouter', 'gemini']);

// Alternate models on the same provider/key, tried when the primary model is
// rate-limited or unavailable (e.g. Groq daily free cap).
export const PROVIDER_ALT_MODELS: Record<string, string[]> = {
  groq: ['openai/gpt-oss-20b'],
  openrouter: ['google/gemma-4-31b-it:free', 'z-ai/glm-5.3:free', 'liquid/lfm-3-1.7b:free'],
  gemini: ['gemini-3.5-flash-lite'],
};

// Ordered list of provider/model pairs the platform free AI will try, for
// display in the studio ("Free AI is on — no setup needed").
export function platformFreeChain(env: PlatformAiEnv): { provider: string; model: string }[] {
  const out: { provider: string; model: string }[] = [];
  for (const free of platformFreeCandidates(env)) {
    out.push({ provider: free.provider, model: free.model });
    for (const alt of PROVIDER_ALT_MODELS[free.provider] || []) {
      if (alt !== free.model) out.push({ provider: free.provider, model: alt });
    }
  }
  return out;
}

export function anyPlatformFreeKey(env: PlatformAiEnv): boolean {
  return Boolean(env.groqApiKey || env.openRouterApiKey || env.geminiApiKey);
}
