import { z } from 'zod';
import { SmsService } from '../../sms';
import { ValidationError, type IntegrationDefinition } from '../types';

// Workspace SMS adapter (Twilio / Vonage / custom gateway from tenant_settings).
// Verification is live where the provider supports a read-only credential check;
// custom gateways are never marked connected without an actual verification.

const sendSchema = z
  .object({
    to: z.string().trim().min(5).max(30).regex(/^[+0-9()\-\s]+$/, 'to must be a phone number'),
    message: z.string().trim().min(1).max(1600),
  })
  .strict();

const definition: IntegrationDefinition = {
  id: 'sms',
  name: 'SMS (workspace gateway)',
  provider: 'SMS',
  description: 'Use the SMS provider configured in Settings (Twilio, Vonage or custom) and expose SEND_SMS to approved agents.',
  category: 'sms',
  badge: 'Channel',
  authTypes: ['none'],
  fields: [],
  actions: [
    {
      name: 'send_sms',
      unified: 'SEND_SMS',
      toolName: 'send_sms',
      sideEffect: 'send',
      description: 'Send an SMS from the workspace SMS sender number.',
      parameters: {
        type: 'object',
        properties: {
          to: { type: 'string', description: 'Recipient phone number in international format' },
          message: { type: 'string', description: 'Message text (max 1600 characters)' },
        },
        required: ['to', 'message'],
        additionalProperties: false,
      },
      validate: (args: any) => {
        const parsed = sendSchema.safeParse(args);
        if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; '));
        return parsed.data;
      },
      limits: { timeoutMs: 30000, retries: 0 },
    },
  ],
  triggers: [],
  permissions: ['SEND_SMS'],
  limits: { timeoutMs: 30000, retries: 0 },
  testLabel: 'Verify SMS credentials',
  async verify(ctx) {
    const s: any = ctx.settings || {};
    const provider = String(s.sms_provider || '').toLowerCase();
    if (!s.sms_enabled || !provider || !s.sms_from || !s.sms_api_key) {
      return { ok: false, detail: 'SMS is not configured yet. Add a provider, sender and API key in Settings â†’ Integrations.', status: 'reauth_required' };
    }
    try {
      if (provider === 'twilio') {
        if (!s.sms_api_secret) return { ok: false, detail: 'Twilio Auth Token is missing in Settings.' };
        const sid = encodeURIComponent(String(s.sms_api_key));
        const res = await ctx.transport(`https://api.twilio.com/2010-04-01/Accounts/${sid}.json`, {
          method: 'GET',
          headers: { Authorization: `Basic ${Buffer.from(`${s.sms_api_key}:${s.sms_api_secret}`).toString('base64')}` },
          timeoutMs: 10000,
        });
        if (res.ok) return { ok: true, detail: `Twilio account verified (${res.data?.friendly_name || res.data?.sid || 'account'}).`, meta: { provider: 'twilio' }, status: 'connected' };
        return {
          ok: false,
          detail: `Twilio rejected the credentials (HTTP ${res.status}).`,
          status: res.status === 401 || res.status === 403 ? 'reauth_required' : undefined,
        };
      }
      if (provider === 'vonage') {
        if (!s.sms_api_secret) return { ok: false, detail: 'Vonage API secret is missing in Settings.' };
        const q = new URLSearchParams({ api_key: String(s.sms_api_key), api_secret: String(s.sms_api_secret) }).toString();
        const res = await ctx.transport(`https://rest.nexmo.com/account/get-balance?${q}`, { method: 'GET', timeoutMs: 10000 });
        if (res.ok) return { ok: true, detail: 'Vonage credentials verified.', meta: { provider: 'vonage' }, status: 'connected' };
        return {
          ok: false,
          detail: `Vonage rejected the credentials (HTTP ${res.status}).`,
          status: res.status === 401 || res.status === 403 ? 'reauth_required' : undefined,
        };
      }
      if (provider === 'custom') {
        return {
          ok: false,
          detail: 'Custom SMS gateways have no read-only verification endpoint. Use Twilio/Vonage or a Custom API integration instead.',
        };
      }
      return { ok: false, detail: `Unsupported SMS provider: ${provider}` };
    } catch (err: any) {
      return { ok: false, detail: String(err?.message || 'Could not verify SMS provider').slice(0, 240) };
    }
  },
  async execute(ctx, _action, args) {
    const s: any = ctx.settings || {};
    if (!s.sms_enabled || !s.sms_provider || !s.sms_from) {
      return { ok: false, detail: 'SMS is not configured for this workspace.' };
    }
    try {
      const service = new SmsService(s);
      const result = await service.send(args.to, args.message);
      const messageId = result?.sid || result?.messages?.[0]?.['message-id'] || result?.message_id || null;
      return { ok: true, data: { sent: true, message_id: messageId, provider: s.sms_provider }, detail: 'SMS sent.' };
    } catch (err: any) {
      const detail = String(err?.response?.data?.message || err?.message || 'SMS send failed').slice(0, 240);
      const httpStatus = Number(err?.response?.status) || undefined;
      return { ok: false, httpStatus, retryable: httpStatus === 429 || (httpStatus ? httpStatus >= 500 : false), detail };
    }
  },
};

export default definition;
