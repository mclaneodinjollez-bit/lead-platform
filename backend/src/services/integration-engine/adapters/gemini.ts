import { z } from 'zod';
import { isRetryableStatus, providerErrorMessage } from '../http';
import { ValidationError, type IntegrationDefinition } from '../types';

// Google Gemini adapter. Verification calls the real models endpoint with the
// workspace's own key; generate_ai_response calls generateContent and reports
// real token usage. There is no cross-provider fallback here.

const BASE = 'https://generativelanguage.googleapis.com/v1beta';

const generateSchema = z
  .object({
    prompt: z.string().trim().min(1).max(12000),
    system: z.string().trim().max(6000).optional(),
    model: z.string().trim().regex(/^[A-Za-z0-9._-]{2,80}$/, 'model must be a valid model id').optional(),
    temperature: z.number().min(0).max(2).optional(),
    max_tokens: z.number().int().min(1).max(4096).optional(),
  })
  .strict();

const definition: IntegrationDefinition = {
  id: 'gemini',
  name: 'Google Gemini',
  provider: 'Google AI Studio',
  description: 'Use a workspace Gemini API key to generate AI responses through the unified GENERATE_AI_RESPONSE action.',
  category: 'ai',
  website: 'https://aistudio.google.com/apikey',
  docsUrl: 'https://ai.google.dev/gemini-api/docs',
  docsLabel: 'Gemini API docs',
  badge: 'AI',
  authTypes: ['api_key'],
  fields: [
    {
      key: 'api_key',
      label: 'Gemini API key',
      type: 'password',
      required: true,
      secret: true,
      placeholder: 'AIza...',
      help: 'Create a key in Google AI Studio. It is encrypted at rest and never returned to the browser.',
    },
    {
      key: 'model',
      label: 'Default model',
      type: 'text',
      required: false,
      default: 'gemini-2.0-flash',
      placeholder: 'gemini-2.0-flash',
      help: 'Used when an action call does not specify a model.',
    },
  ],
  actions: [
    {
      name: 'generate_ai_response',
      unified: 'GENERATE_AI_RESPONSE',
      toolName: 'generate_ai_response',
      sideEffect: 'none',
      description: 'Generate a text response with Google Gemini. Returns the text and token usage.',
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
    if (!key) return { ok: false, detail: 'Gemini API key is missing.' };
    try {
      const res = await ctx.transport(`${BASE}/models?pageSize=1`, {
        method: 'GET',
        headers: { 'x-goog-api-key': key },
        timeoutMs: 10000,
      });
      if (res.ok) {
        return {
          ok: true,
          detail: 'Gemini API key verified.',
          meta: { verified_with: 'models.list' },
          status: 'connected',
        };
      }
      return {
        ok: false,
        detail: providerErrorMessage(res, 'Gemini rejected the API key'),
        status: res.status === 401 || res.status === 403 || res.status === 400 ? 'reauth_required' : undefined,
      };
    } catch (err: any) {
      return { ok: false, detail: String(err?.message || 'Could not reach Gemini').slice(0, 240) };
    }
  },
  async execute(ctx, _action, args) {
    const key = String(ctx.secrets.api_key || '').trim();
    const model = String(args.model || ctx.config.model || 'gemini-2.0-flash').trim();
    const body: Record<string, any> = {
      contents: [{ role: 'user', parts: [{ text: args.prompt }] }],
      generationConfig: {
        temperature: args.temperature ?? 0.7,
        maxOutputTokens: args.max_tokens ?? 512,
      },
    };
    if (args.system) body.systemInstruction = { parts: [{ text: args.system }] };
    const res = await ctx.transport(`${BASE}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body,
      timeoutMs: 30000,
    });
    if (!res.ok) {
      return { ok: false, httpStatus: res.status, retryable: isRetryableStatus(res.status), detail: providerErrorMessage(res, 'Gemini generation failed') };
    }
    const parts = res.data?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts) ? parts.map((p: any) => String(p?.text || '')).join('').trim() : '';
    if (!text) {
      return { ok: false, httpStatus: res.status, detail: 'Gemini returned no text (the prompt may have been blocked).' };
    }
    const usage = res.data?.usageMetadata || {};
    return {
      ok: true,
      httpStatus: res.status,
      data: { text, model, provider: 'gemini', finish_reason: res.data?.candidates?.[0]?.finishReason || null },
      usage: {
        provider: 'gemini',
        model,
        tokensIn: Number(usage.promptTokenCount || 0),
        tokensOut: Number(usage.candidatesTokenCount || 0),
      },
    };
  },
};

export default definition;
