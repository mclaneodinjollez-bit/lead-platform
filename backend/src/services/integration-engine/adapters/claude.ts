import { z } from 'zod';
import { isRetryableStatus, providerErrorMessage } from '../http';
import { ValidationError, type IntegrationDefinition } from '../types';

// Anthropic Claude adapter (Messages API). This is the first-class Claude path
// in the integration engine; existing OpenAI-compatible routing is untouched.

const BASE = 'https://api.anthropic.com/v1';
const VERSION = '2023-06-01';

const generateSchema = z
  .object({
    prompt: z.string().trim().min(1).max(12000),
    system: z.string().trim().max(6000).optional(),
    model: z.string().trim().regex(/^[A-Za-z0-9._:-]{2,80}$/, 'model must be a valid model id').optional(),
    temperature: z.number().min(0).max(1).optional(),
    max_tokens: z.number().int().min(1).max(4096).optional(),
  })
  .strict();

const definition: IntegrationDefinition = {
  id: 'claude',
  name: 'Anthropic Claude',
  provider: 'Anthropic',
  description: 'Use a workspace Anthropic API key for the unified GENERATE_AI_RESPONSE action through the Claude Messages API.',
  category: 'ai',
  website: 'https://console.anthropic.com/settings/keys',
  docsUrl: 'https://docs.anthropic.com/en/api/messages',
  docsLabel: 'Claude API docs',
  badge: 'AI',
  authTypes: ['api_key'],
  fields: [
    {
      key: 'api_key',
      label: 'Anthropic API key',
      type: 'password',
      required: true,
      secret: true,
      placeholder: 'sk-ant-...',
      help: 'Encrypted at rest and never returned to the browser.',
    },
    {
      key: 'model',
      label: 'Default model',
      type: 'text',
      required: false,
      default: 'claude-sonnet-4-5',
      placeholder: 'claude-sonnet-4-5',
      help: 'Any model id available to your Anthropic account can be typed here.',
    },
  ],
  actions: [
    {
      name: 'generate_ai_response',
      unified: 'GENERATE_AI_RESPONSE',
      toolName: 'generate_ai_response',
      sideEffect: 'none',
      description: 'Generate a text response with Anthropic Claude. Returns the text and token usage.',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'The user prompt or conversation text' },
          system: { type: 'string', description: 'Optional system instructions' },
          model: { type: 'string', description: 'Optional model override for this call' },
          temperature: { type: 'number', description: '0 to 1 (default 0.7)' },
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
    if (!key) return { ok: false, detail: 'Anthropic API key is missing.' };
    try {
      const res = await ctx.transport(`${BASE}/models?limit=1`, {
        method: 'GET',
        headers: { 'x-api-key': key, 'anthropic-version': VERSION },
        timeoutMs: 10000,
      });
      if (res.ok) return { ok: true, detail: 'Anthropic API key verified.', meta: { verified_with: 'models.list' }, status: 'connected' };
      return {
        ok: false,
        detail: providerErrorMessage(res, 'Anthropic rejected the API key'),
        status: res.status === 401 || res.status === 403 ? 'reauth_required' : undefined,
      };
    } catch (err: any) {
      return { ok: false, detail: String(err?.message || 'Could not reach Anthropic').slice(0, 240) };
    }
  },
  async execute(ctx, _action, args) {
    const key = String(ctx.secrets.api_key || '').trim();
    const model = String(args.model || ctx.config.model || 'claude-sonnet-4-5').trim();
    const body: Record<string, any> = {
      model,
      max_tokens: args.max_tokens ?? 512,
      temperature: args.temperature ?? 0.7,
      messages: [{ role: 'user', content: args.prompt }],
    };
    if (args.system) body.system = args.system;
    const res = await ctx.transport(`${BASE}/messages`, {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': VERSION, 'Content-Type': 'application/json' },
      body,
      timeoutMs: 30000,
    });
    if (!res.ok) {
      return { ok: false, httpStatus: res.status, retryable: isRetryableStatus(res.status), detail: providerErrorMessage(res, 'Claude generation failed') };
    }
    const blocks = Array.isArray(res.data?.content) ? res.data.content : [];
    const text = blocks.filter((b: any) => b?.type === 'text').map((b: any) => String(b.text || '')).join('').trim();
    if (!text) return { ok: false, httpStatus: res.status, detail: 'Claude returned no text.' };
    const usage = res.data?.usage || {};
    return {
      ok: true,
      httpStatus: res.status,
      data: { text, model: res.data?.model || model, provider: 'claude', stop_reason: res.data?.stop_reason || null },
      usage: {
        provider: 'claude',
        model: res.data?.model || model,
        tokensIn: Number(usage.input_tokens || 0),
        tokensOut: Number(usage.output_tokens || 0),
      },
    };
  },
};

export default definition;
