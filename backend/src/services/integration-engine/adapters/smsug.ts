import { z } from 'zod';
import { isRetryableStatus, providerErrorMessage } from '../http';
import { ValidationError, type IntegrationDefinition } from '../types';

// SMSUG (USMS-GH) adapter. REST API documented at https://usmsgh.com/developer:
//   GET  https://webapp.usmsgh.com/api/sms/      (recent messages â€” read-only verification)
//   POST https://webapp.usmsgh.com/api/sms/send  (Bearer token + recipient/sender_id/message)

const BASE = 'https://webapp.usmsgh.com/api';

const sendSchema = z
  .object({
    to: z.string().trim().min(5).max(30).regex(/^[+0-9()\-\s]+$/, 'to must be a phone number'),
    message: z.string().trim().min(1).max(1600),
  })
  .strict();

const definition: IntegrationDefinition = {
  id: 'smsug',
  name: 'SMSUG (USMS-GH)',
  provider: 'USMS-GH',
  description: 'Send SMS in Ghana and worldwide through the USMS-GH (SMSUG) REST API using your own Bearer token and sender ID.',
  category: 'sms',
  website: 'https://usmsgh.com',
  docsUrl: 'https://usmsgh.com/developer',
  docsLabel: 'SMSUG API docs',
  authTypes: ['bearer'],
  fields: [
    {
      key: 'api_key',
      label: 'SMSUG API token',
      type: 'password',
      required: true,
      secret: true,
      placeholder: 'Paste the API token from your USMS-GH dashboard',
      help: 'Sent as Authorization: Bearer <token>. Encrypted at rest and never returned.',
    },
    {
      key: 'sender_id',
      label: 'Sender ID',
      type: 'text',
      required: true,
      placeholder: 'YourName',
      help: 'Your approved sender ID (up to 11 alphanumeric characters) or a phone number.',
    },
  ],
  actions: [
    {
      name: 'send_sms',
      unified: 'SEND_SMS',
      toolName: 'send_sms',
      sideEffect: 'send',
      description: 'Send an SMS through SMSUG (USMS-GH).',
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
  testLabel: 'Verify token with SMSUG',
  async verify(ctx) {
    const token = String(ctx.secrets.api_key || '').trim();
    if (!token) return { ok: false, detail: 'SMSUG API token is missing.' };
    try {
      const res = await ctx.transport(`${BASE}/sms/`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        timeoutMs: 12000,
      });
      if (res.ok && String(res.data?.status || '').toLowerCase() !== 'error') {
        return { ok: true, detail: 'SMSUG token verified.', meta: { sender_id: ctx.config.sender_id || null, verified_with: 'sms.list' }, status: 'connected' };
      }
      const message = providerErrorMessage(res, 'SMSUG rejected the API token');
      return {
        ok: false,
        detail: message,
        status: res.status === 401 || res.status === 403 ? 'reauth_required' : undefined,
      };
    } catch (err: any) {
      return { ok: false, detail: String(err?.message || 'Could not reach SMSUG').slice(0, 240) };
    }
  },
  async execute(ctx, _action, args) {
    const token = String(ctx.secrets.api_key || '').trim();
    const sender = String(ctx.config.sender_id || '').trim();
    if (!sender) return { ok: false, detail: 'SMSUG sender ID is not configured.' };
    const recipient = args.to.replace(/[^0-9+]/g, '').replace(/^\+/, '');
    const res = await ctx.transport(`${BASE}/sms/send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      form: { recipient, sender_id: sender, message: args.message },
      timeoutMs: 30000,
    });
    if (!res.ok) {
      return { ok: false, httpStatus: res.status, retryable: isRetryableStatus(res.status), detail: providerErrorMessage(res, 'SMSUG send failed') };
    }
    const status = String(res.data?.status || '').toLowerCase();
    if (status === 'error') {
      return { ok: false, httpStatus: res.status, detail: String(res.data?.message || 'SMSUG rejected the message').slice(0, 240) };
    }
    return {
      ok: true,
      httpStatus: res.status,
      data: { sent: true, provider: 'smsug', message_id: res.data?.data?.uid || res.data?.data?.id || res.data?.uid || null, raw_status: res.data?.status || 'success' },
      detail: 'SMS sent via SMSUG.',
    };
  },
};

export default definition;
