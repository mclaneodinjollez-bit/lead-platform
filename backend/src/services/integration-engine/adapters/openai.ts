import { z } from 'zod';
import { requirePublicHttpsUrl } from '../http';
import { isRetryableStatus, providerErrorMessage } from '../http';
import { ValidationError, type IntegrationDefinition } from '../types';

// OpenAI adapter using the workspace's own key. The base URL stays editable for
// OpenAI-compatible gateways but must be a public https:// endpoint.

const generateSchema = z
  .object({
    prompt: z.string().trim().min(1).max(12000),
    system: z.string().trim().max(6000).optional(),
    model: z.string().trim().regex(/^[A-Za-z0-9._:/-]{2,120}$/, 'model must be a valid model id').optional(),
    temperature: z.number().min(0).max(2).optional(),
    max_tokens: z.number().int().min(1).max(4096).optional(),
  })
  .strict();

function baseUrl(ctx: { config: Record<string, any> }): string {
  const raw = String(ctx.config.base_url || 'https://api.openai.com/v1').trim();
  return requirePublicHttpsUrl(raw, 'Base URL').replace(/\/+$/, '');
}

const definition: IntegrationDefinition = {
  id: 'openai',
  name: 'OpenAI',
  provider: 'OpenAI',
  description: 'Use a workspace OpenAI key (or an OpenAI-compatible HTTPS endpoint) for the unified GENERATE_AI_RESPONSE action.',
  category: 'ai',
  website: 'https://platform.openai.com/api-keys',
  docsUrl: 'https://platform.openai.com/docs/api-reference/chat',
  docsLabel: 'OpenAI API docs',
  badge: 'AI',
  authTypes: ['api_key'],
  fields: [
    {
      key: 'api_key',
      label: 'OpenAI API key',
      type: 'password',
      required: true,
      secret: true,
      placeholder: 'sk-...',
      help: 'Encrypted at rest and never returned to the browser.',
    },
    {
      key: 'base_url',
      label: 'API base URL (optional)',
      type: 'url',
      required: false,
      default: 'https://api.openai.com/v1',
      placeholder: 'https://api.openai.com/v1',
      help: 'Change only for an OpenAI-compatible public HTTPS endpoint.',
    },
    {
      key: 'model',
      label: 'Default model',
      type: 'text',
      required: false,
      default: 'gpt-4o-mini',
      placeholder: 'gpt-4o-mini',
    },
  ],
  actions: [
    {
      name: 'generate_ai_response',
      unified: 'GENERATE_AI_RESPONSE',
      toolName: 'generate_ai_response',
      sideEffect: 'none',
      description: 'Generate a text response with OpenAI. Returns the text and token usage.',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'The user prompt or conversation text' },
          system: { type: 'string', description: 'Optional system instructions' },
          model: { type: 'string', description: 'Optional model override for this call' },
          temperature: { type: 'number', description: '0 to 2 (default 0.7)' },
          max_tokens: { type: 'number', description: 'Maximum output tokens (1-4096, default 512)' },
        },
        required: ['prompt'],
        additionalProperties: false,
      },
      validate: (args: any) => {
        const parsed = generateSchema.safeParse(args);
        if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; '));
        return parsed.data;
      },
      limits: { timeoutMs: 30000, retries: 1 },
    },
  ],
  triggers: [],
  permissions: ['GENERATE_AI_RESPONSE'],
  limits: { timeoutMs: 20000, retries: 0, maxPerMinute: 30 },
  testLabel: 'Verify API key',
  async verify(ctx) {
    const key = String(ctx.secrets.api_key || '').trim();
    if (!key) return { ok: false, detail: 'OpenAI API key is missing.' };
    try {
      const base = baseUrl(ctx);
      const res = await ctx.transport(`${base}/models?limit=1`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${key}` },
        timeoutMs: 10000,
      });
      if (res.ok) return { ok: true, detail: 'OpenAI key verified.', meta: { verified_with: 'models.list' }, status: 'connected' };
      return {
        ok: false,
        detail: providerErrorMessage(res, 'OpenAI rejected the API key'),
        status: res.status === 401 || res.status === 403 ? 'reauth_required' : undefined,
      };
    } catch (err: any) {
      return { ok: false, detail: String(err?.message || 'Could not reach OpenAI').slice(0, 240) };
    }
  },
  async execute(ctx, _action, args) {
    const key = String(ctx.secrets.api_key || '').trim();
    const model = String(args.model || ctx.config.model || 'gpt-4o-mini').trim();
    const base = baseUrl(ctx);
    const messages: any[] = [];
    if (args.system) messages.push({ role: 'system', content: args.system });
    messages.push({ role: 'user', content: args.prompt });
    const res = await ctx.transport(`${base}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: {
        model,
        messages,
        temperature: args.temperature ?? 0.7,
        max_tokens: args.max_tokens ?? 512,
      },
      timeoutMs: 30000,
    });
    if (!res.ok) {
      return { ok: false, httpStatus: res.status, retryable: isRetryableStatus(res.status), detail: providerErrorMessage(res, 'OpenAI generation failed') };
    }
    const text = String(res.data?.choices?.[0]?.message?.content || '').trim();
    if (!text) return { ok: false, httpStatus: res.status, detail: 'OpenAI returned no text.' };
    const usage = res.data?.usage || {};
    return {
      ok: true,
      httpStatus: res.status,
      data: { text, model: res.data?.model || model, provider: 'openai', finish_reason: res.data?.choices?.[0]?.finish_reason || null },
      usage: {
        provider: 'openai',
        model: res.data?.model || model,
        tokensIn: Number(usage.prompt_tokens || 0),
        tokensOut: Number(usage.completion_tokens || 0),
      },
    };
  },
};

export default definition;
