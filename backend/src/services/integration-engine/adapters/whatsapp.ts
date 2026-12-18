import { z } from 'zod';
import { getWhatsAppService, extractMessageId } from '../../whatsapp-client';
import { ValidationError, type IntegrationDefinition } from '../types';

// WhatsApp adapter on top of the existing channel service. The actual provider
// (Evolution gateway or Meta Cloud API) is configured in Settings; this adapter
// verifies live status and sends through the same proven code path.

const sendSchema = z
  .object({
    to: z.string().trim().min(5).max(30).regex(/^[+0-9()\-\s]+$/, 'to must be a phone number'),
    message: z.string().trim().min(1).max(4000),
  })
  .strict();

const definition: IntegrationDefinition = {
  id: 'whatsapp',
  name: 'WhatsApp Business',
  provider: 'WhatsApp',
  description: 'Verify the workspace WhatsApp channel (Evolution gateway or Meta Cloud API) and expose SEND_WHATSAPP_MESSAGE to approved agents.',
  category: 'messaging',
  website: 'https://business.whatsapp.com',
  badge: 'Channel',
  authTypes: ['none'],
  fields: [],
  actions: [
    {
      name: 'send_whatsapp_message',
      unified: 'SEND_WHATSAPP_MESSAGE',
      toolName: 'send_whatsapp_message',
      sideEffect: 'send',
      description: 'Send a WhatsApp text message from the workspace business number.',
      parameters: {
        type: 'object',
        properties: {
          to: { type: 'string', description: 'Recipient phone number in international format' },
          message: { type: 'string', description: 'Message text (max 4000 characters)' },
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
  permissions: ['SEND_WHATSAPP_MESSAGE'],
  limits: { timeoutMs: 30000, retries: 0 },
  testLabel: 'Verify WhatsApp connection',
  async verify(ctx) {
    const service = await getWhatsAppService(ctx.tenantId);
    if (!service) {
      return {
        ok: false,
        detail: 'WhatsApp is not configured yet. Link a number in Settings â†’ Integrations first.',
        status: 'reauth_required',
      };
    }
    const status = await service.getStatus().catch((err: any) => ({ state: 'error', error: String(err?.message || 'Status check failed') }));
    if (status?.state === 'open') {
      const label = status.phone_number || status.display_phone_number || status.verified_name || status.profileName || 'business number';
      return {
        ok: true,
        detail: `WhatsApp is connected (${label})${status.provider ? ` via ${status.provider}` : ''}.`,
        meta: { provider: status.provider || null, phone_number: status.phone_number || status.display_phone_number || null },
        status: 'connected',
      };
    }
    return {
      ok: false,
      detail: `WhatsApp is not connected: ${String(status?.error || `state ${status?.state || 'unknown'}`).slice(0, 220)}`,
      status: 'reauth_required',
    };
  },
  async execute(ctx, _action, args) {
    const service = await getWhatsAppService(ctx.tenantId);
    if (!service) return { ok: false, detail: 'WhatsApp is not configured for this workspace.' };
    try {
      const result = await service.sendText(args.to, args.message);
      return {
        ok: true,
        data: { sent: true, message_id: extractMessageId(result) },
        detail: 'WhatsApp message sent.',
      };
    } catch (err: any) {
      const detail = String(err?.response?.data?.message || err?.response?.data?.error || err?.message || 'WhatsApp send failed').slice(0, 240);
      const httpStatus = Number(err?.response?.status) || undefined;
      return { ok: false, httpStatus, retryable: httpStatus === 429 || (httpStatus ? httpStatus >= 500 : false), detail };
    }
  },
};

export default definition;
