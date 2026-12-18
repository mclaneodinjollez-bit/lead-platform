import { z } from 'zod';
import { getEmailService } from '../../email';
import { ValidationError, type IntegrationDefinition } from '../types';

// Email adapter on top of the existing SMTP / OAuth EmailService. The mailbox
// is configured in Settings; this adapter verifies the live SMTP login and
// exposes SEND_EMAIL to approved agents.

const sendSchema = z
  .object({
    to: z.string().trim().email().max(254),
    subject: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(12000),
  })
  .strict();

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const definition: IntegrationDefinition = {
  id: 'email',
  name: 'Email (SMTP / OAuth)',
  provider: 'Email',
  description: 'Verify the workspace mailbox configured in Settings and expose SEND_EMAIL to approved agents.',
  category: 'email',
  badge: 'Channel',
  authTypes: ['none'],
  fields: [],
  actions: [
    {
      name: 'send_email',
      unified: 'SEND_EMAIL',
      toolName: 'send_email',
      sideEffect: 'send',
      description: 'Send an email from the workspace business mailbox.',
      parameters: {
        type: 'object',
        properties: {
          to: { type: 'string', description: 'Recipient email address' },
          subject: { type: 'string', description: 'Email subject' },
          body: { type: 'string', description: 'Plain-text email body' },
        },
        required: ['to', 'subject', 'body'],
        additionalProperties: false,
      },
      validate: (args: any) => {
        const parsed = sendSchema.safeParse(args);
        if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; '));
        return parsed.data;
      },
      limits: { timeoutMs: 25000, retries: 0 },
    },
  ],
  triggers: [],
  permissions: ['SEND_EMAIL'],
  limits: { timeoutMs: 25000, retries: 0 },
  testLabel: 'Verify mailbox login',
  async verify(ctx) {
    const service = await getEmailService(ctx.tenantId);
    if (!service) {
      return { ok: false, detail: 'Email is not configured yet. Add your mailbox in Settings â†’ Integrations.', status: 'reauth_required' };
    }
    try {
      await service.verify();
      return { ok: true, detail: `Mailbox login verified (${service.sender || 'configured sender'}).`, meta: { sender: service.sender || null }, status: 'connected' };
    } catch (err: any) {
      const raw = String(err?.response || err?.message || 'SMTP verification failed');
      const authProblem = /auth|login|credentials|535|534|invalid/i.test(raw);
      return {
        ok: false,
        detail: `Mailbox verification failed: ${raw.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').slice(0, 220)}`,
        status: authProblem ? 'reauth_required' : undefined,
      };
    }
  },
  async execute(ctx, _action, args) {
    const service = await getEmailService(ctx.tenantId);
    if (!service) return { ok: false, detail: 'Email is not configured for this workspace.' };
    try {
      const html = `<div style="font-family:Arial,sans-serif;line-height:1.5">${escapeHtml(args.body).replace(/\n/g, '<br>')}</div>`;
      const info = await service.sendEmail(args.to, args.subject, html, args.body);
      if (info?.suppressed) {
        return { ok: false, detail: 'Recipient unsubscribed from workspace email.' };
      }
      return { ok: true, data: { sent: true, message_id: info?.messageId || null, to: args.to }, detail: 'Email sent.' };
    } catch (err: any) {
      const detail = String(err?.response || err?.message || 'Email send failed').replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').slice(0, 240);
      return { ok: false, detail, retryable: false };
    }
  },
};

export default definition;
