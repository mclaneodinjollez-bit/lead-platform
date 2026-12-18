import crypto from 'crypto';
import { z } from 'zod';
import { isPublicHttpsUrl, isRetryableStatus, providerErrorMessage, requirePublicHttpsUrl } from '../http';
import { ValidationError, type IntegrationDefinition } from '../types';

// Generic signed webhook adapter. Outbound: signed POST with delivery id and
// retries. Inbound: the connection's inbound event URL accepts HMAC-signed
// deliveries (verified in events.ts) and forwards them to the event engine.
// Verification sends a real, clearly-labelled ping delivery.

const sendSchema = z
  .object({
    event: z.string().trim().max(100).optional(),
    payload: z.record(z.any()),
  })
  .strict();

function webhookUrl(config: Record<string, any>): string {
  return requirePublicHttpsUrl(config.url, 'Webhook URL').replace(/\/+$/, '');
}

function signedHeaders(secret: string, rawBody: string, event: string, delivery: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Halo-Event': event,
    'X-Halo-Delivery': delivery,
  };
  if (secret) {
    headers['X-Halo-Signature'] = `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  }
  return headers;
}

const definition: IntegrationDefinition = {
  id: 'generic_webhook',
  name: 'Generic Webhook (signed)',
  provider: 'Generic Webhook',
  description:
    'Send signed JSON events to any public HTTPS endpoint with delivery ids and retries. Also receives signed inbound events at its Halo event URL.',
  category: 'automation',
  badge: 'Webhook',
  authTypes: ['none'],
  fields: [
    {
      key: 'url',
      label: 'HTTPS endpoint',
      type: 'url',
      required: true,
      placeholder: 'https://hooks.example.com/halo',
      help: 'Only public https:// URLs are allowed. Verification sends a signed ping event.',
    },
    {
      key: 'signing_secret',
      label: 'Signing secret',
      type: 'password',
      required: false,
      secret: true,
      placeholder: 'Shared secret for X-Halo-Signature',
      help: 'Every request is signed with X-Halo-Signature: sha256=<HMAC-SHA256 of the raw body>. Also used to verify inbound events.',
    },
  ],
  actions: [
    {
      name: 'send_webhook',
      unified: 'SEND_WEBHOOK',
      toolName: 'send_webhook',
      sideEffect: 'send',
      description: 'POST a signed JSON event to the configured HTTPS endpoint.',
      parameters: {
        type: 'object',
        properties: {
          event: { type: 'string', description: 'Event name, e.g. lead.updated' },
          payload: { type: 'object', description: 'JSON data to deliver' },
        },
        required: ['payload'],
        additionalProperties: false,
      },
      validate: (args: any) => {
        const parsed = sendSchema.safeParse(args);
        if (!parsed.success) {
          throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; '));
        }
        return parsed.data;
      },
      limits: { timeoutMs: 10000, retries: 2 },
    },
  ],
  triggers: [{ name: 'inbound_event', eventType: 'integration.event', description: 'Signed inbound deliveries on the connection event URL' }],
  permissions: ['SEND_WEBHOOK'],
  limits: { timeoutMs: 10000, retries: 2 },
  testLabel: 'Send signed ping',
  async verify(ctx) {
    try {
      const url = webhookUrl(ctx.config);
      const secret = String(ctx.secrets.signing_secret || '');
      const sentAt = new Date().toISOString();
      const delivery = `verify-${crypto.randomUUID()}`;
      const rawBody = JSON.stringify({
        event: 'integration.verify',
        source: 'halo-halo',
        delivery_id: delivery,
        sent_at: sentAt,
        data: { ping: true },
      });
      const res = await ctx.transport(url, {
        method: 'POST',
        headers: signedHeaders(secret, rawBody, 'integration.verify', delivery),
        rawBody,
        timeoutMs: 10000,
      });
      if (res.ok) {
        return {
          ok: true,
          detail: `Endpoint accepted the signed ping (HTTP ${res.status}).`,
          meta: { status: res.status, latency_ms: res.latencyMs, event: 'integration.verify' },
          status: 'connected',
        };
      }
      return {
        ok: false,
        detail: providerErrorMessage(res, 'Webhook endpoint rejected the ping'),
        meta: { status: res.status },
        ...(res.status === 401 || res.status === 403 ? { status: 'reauth_required' as const } : {}),
      };
    } catch (err: any) {
      return { ok: false, detail: String(err?.message || 'Could not reach the webhook endpoint').slice(0, 240) };
    }
  },
  async execute(ctx, _action, args) {
    const url = webhookUrl(ctx.config);
    const secret = String(ctx.secrets.signing_secret || '');
    const delivery = String(ctx.idempotencyKey || crypto.randomUUID());
    const event = String(args.event || 'integration.event').slice(0, 100);
    const rawBody = JSON.stringify({
      event,
      source: 'halo-halo',
      delivery_id: delivery,
      sent_at: new Date().toISOString(),
      data: args.payload,
    });
    const res = await ctx.transport(url, {
      method: 'POST',
      headers: signedHeaders(secret, rawBody, event, delivery),
      rawBody,
      timeoutMs: 10000,
    });
    if (!res.ok) {
      return {
        ok: false,
        httpStatus: res.status,
        retryable: isRetryableStatus(res.status),
        detail: providerErrorMessage(res, 'Webhook delivery failed'),
      };
    }
    return {
      ok: true,
      httpStatus: res.status,
      data: { delivered: true, status: res.status, event, delivery_id: delivery },
      detail: `Webhook delivered (HTTP ${res.status}).`,
    };
  },
  async handleEvent(ctx) {
    const payload = ctx.payload && typeof ctx.payload === 'object' ? ctx.payload : {};
    const rawType = typeof payload.event === 'string' ? payload.event : typeof payload.type === 'string' ? payload.type : '';
    const eventType = rawType.trim().slice(0, 80) || 'integration.event';
    return { eventType, payload };
  },
};

export { isPublicHttpsUrl };
export default definition;
