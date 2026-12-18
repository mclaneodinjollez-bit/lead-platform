import pool from '../db/connection';
import config from '../config';
import { signFileUrl } from '../utils/file-links';
import { getWhatsAppService, extractMessageId, providerErrorMessage } from './whatsapp-client';
import { getEmailService } from './email';

export type Sender = 'bot' | 'human' | 'system' | 'ai';

export async function getOrCreateConversation(tenantId: string, leadId: string, chatId?: string | null) {
  const existing = await pool.query(
    `SELECT * FROM conversations WHERE lead_id = $1 AND tenant_id = $2 AND status != 'closed' ORDER BY created_at DESC LIMIT 1`,
    [leadId, tenantId]
  );
  if (existing.rows[0]) return existing.rows[0];

  const inserted = await pool.query(
    `INSERT INTO conversations (tenant_id, lead_id, whatsapp_chat_id, status)
     VALUES ($1, $2, $3, 'bot') RETURNING *`,
    [tenantId, leadId, chatId || null]
  );
  return inserted.rows[0];
}

export async function logOutboundMessage(opts: {
  tenantId: string;
  conversationId: string;
  leadId: string;
  content: string;
  messageType?: string;
  mediaUrl?: string | null;
  mediaFilename?: string | null;
  mediaMimeType?: string | null;
  whatsappMessageId?: string | null;
  whatsappStatus?: string;
  sentBy: Sender;
  userId?: string | null;
}) {
  const result = await pool.query(
    `INSERT INTO messages
       (tenant_id, conversation_id, lead_id, direction, message_type, content, media_url, media_filename,
        media_mime_type, whatsapp_message_id, whatsapp_status, sent_by, sent_by_user_id)
     VALUES ($1, $2, $3, 'outbound', $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING *`,
    [
      opts.tenantId,
      opts.conversationId,
      opts.leadId,
      opts.messageType || 'text',
      opts.content,
      opts.mediaUrl || null,
      opts.mediaFilename || null,
      opts.mediaMimeType || null,
      opts.whatsappMessageId || null,
      opts.whatsappStatus || 'sent',
      opts.sentBy,
      opts.userId || null,
    ]
  );
  await pool.query('UPDATE conversations SET last_message_at = NOW() WHERE id = $1', [opts.conversationId]);
  return result.rows[0];
}

// Send a text message over WhatsApp and store it in the conversation.
// Throws when WhatsApp is not configured or the provider rejects the message, so
// callers never pretend a message was delivered when it was not.
export async function sendWhatsAppText(
  tenantId: string,
  lead: any,
  text: string,
  opts: { conversationId?: string | null; sentBy: Sender; userId?: string | null; save?: boolean } = { sentBy: 'system' }
) {
  const service = await getWhatsAppService(tenantId);
  if (!service) throw new Error('WhatsApp is not configured or its credentials are incomplete.');
  if (!lead?.phone) throw new Error('The lead has no phone number.');
  if (!text || !text.trim()) throw new Error('The message is empty.');

  const raw = await service.sendText(lead.phone, text);
  const messageId = extractMessageId(raw);
  let message: any = null;
  let savedConversationId: string | null = null;

  if (opts.save !== false) {
    const convId =
      opts.conversationId ||
      (await getOrCreateConversation(tenantId, lead.id, lead.whatsapp_chat_id || null)).id;
    savedConversationId = convId;
    message = await logOutboundMessage({
      tenantId,
      conversationId: convId,
      leadId: lead.id,
      content: text,
      whatsappMessageId: messageId,
      sentBy: opts.sentBy,
      userId: opts.userId || null,
    });
  }

  return { raw, messageId, conversationId: savedConversationId, message };
}

// Send an image/document over WhatsApp and store it in the conversation.
export async function sendWhatsAppMedia(
  tenantId: string,
  lead: any,
  media: { url: string; type: 'image' | 'document'; caption?: string; filename?: string; content: string },
  opts: { conversationId?: string | null; sentBy: Sender; userId?: string | null } = { sentBy: 'system' }
) {
  const service = await getWhatsAppService(tenantId);
  if (!service) throw new Error('WhatsApp is not configured or its credentials are incomplete.');
  if (!lead?.phone) throw new Error('The lead has no phone number.');

  const raw = await service.sendMedia(lead.phone, media.url, media.type, media.caption, media.filename);
  const messageId = extractMessageId(raw);
  const conversationId =
    opts.conversationId ||
    (await getOrCreateConversation(tenantId, lead.id, lead.whatsapp_chat_id || null)).id;

  const message = await logOutboundMessage({
    tenantId,
    conversationId,
    leadId: lead.id,
    content: media.content,
    messageType: media.type,
    mediaUrl: media.url,
    mediaFilename: media.filename || null,
    mediaMimeType: null,
    whatsappMessageId: messageId,
    sentBy: opts.sentBy,
    userId: opts.userId || null,
  });

  return { raw, messageId, conversationId, message };
}

function publicFileUrl(fileUrl: string): string {
  const base = (config.baseUrl || '').replace(/\/$/, '');
  if (/^https?:\/\//i.test(fileUrl)) {
    return signFileUrl(fileUrl, undefined, 30 * 24 * 3600);
  }
  if (!base) {
    throw new Error('BASE_URL is not set. Add the public HTTPS address of this app so WhatsApp can download files.');
  }
  return signFileUrl(fileUrl, base, 30 * 24 * 3600);
}

export async function logEmail(params: {
  tenantId: string;
  leadId?: string | null;
  toEmail: string;
  fromEmail: string;
  subject: string;
  body: string;
  status?: string;
  messageId?: string | null;
  errorMessage?: string | null;
}) {
  try {
    await pool.query(
      `INSERT INTO email_logs (tenant_id, lead_id, to_email, from_email, subject, body, status, message_id, error_message, sent_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        params.tenantId,
        params.leadId || null,
        params.toEmail,
        params.fromEmail,
        params.subject,
        params.body,
        params.status || 'sent',
        params.messageId || null,
        params.errorMessage || null,
        params.status === 'failed' ? null : new Date(),
      ]
    );
  } catch (err) {
    console.error('Email log error:', err);
  }
}

export interface RequirementDeliveryResult {
  sent: string[];
  failed: { id: string; title: string; error: string }[];
  deliveredVia: Record<string, string[]>;
  channelErrors: string[];
  emailSent: boolean;
  whatsappSentCount: number;
}

// Deliver selected requirements over WhatsApp, email or both. This is the single
// path used by the bot's automatic flow and by staff sending from the lead page.
export async function sendRequirementsToLead(params: {
  tenantId: string;
  lead: any;
  requirements: any[];
  channel: 'whatsapp' | 'email' | 'both';
  sentBy: Sender;
  userId?: string | null;
  conversationId?: string | null;
}): Promise<RequirementDeliveryResult> {
  const { tenantId, lead, requirements, channel, sentBy, userId, conversationId: givenConvId } = params;
  const delivered = new Map<string, Set<string>>();
  const errorsByReq = new Map<string, string[]>();
  const channelErrors: string[] = [];
  let emailSent = false;
  let whatsappSentCount = 0;

  const markDelivered = (reqId: string, via: 'whatsapp' | 'email') => {
    if (!delivered.has(reqId)) delivered.set(reqId, new Set());
    delivered.get(reqId)!.add(via);
  };
  const markFailed = (reqId: string, message: string) => {
    if (!errorsByReq.has(reqId)) errorsByReq.set(reqId, []);
    errorsByReq.get(reqId)!.push(message);
  };

  const baseUrl = (config.baseUrl || '').replace(/\/$/, '');
  const tenantRes = await pool.query('SELECT name FROM tenants WHERE id = $1', [tenantId]);
  const businessName = tenantRes.rows[0]?.name || 'Our Business';

  // ---- WhatsApp ----
  if (channel === 'whatsapp' || channel === 'both') {
    const service = await getWhatsAppService(tenantId);
    if (!service) {
      const message = 'WhatsApp is not configured or its credentials are incomplete.';
      channelErrors.push(message);
      for (const r of requirements) markFailed(r.id, message);
    } else if (!lead.phone) {
      const message = 'The lead has no phone number.';
      channelErrors.push(message);
      for (const r of requirements) markFailed(r.id, message);
    } else {
      let convId = givenConvId || null;
      if (!convId) {
        const conv = await getOrCreateConversation(tenantId, lead.id, lead.whatsapp_chat_id || null);
        convId = conv.id;
      }

      for (const r of requirements) {
        try {
          if (r.file_url) {
            const fullUrl = publicFileUrl(r.file_url);
            const isImage = String(r.file_mime_type || '').toLowerCase().startsWith('image/');
            const raw = await service.sendMedia(lead.phone, fullUrl, isImage ? 'image' : 'document', r.title || undefined, r.file_name || undefined);
            await logOutboundMessage({
              tenantId,
              conversationId: convId!,
              leadId: lead.id,
              content: `📄 ${r.title}`,
              messageType: isImage ? 'image' : 'document',
              mediaUrl: fullUrl,
              mediaFilename: r.file_name || null,
              mediaMimeType: r.file_mime_type || null,
              whatsappMessageId: extractMessageId(raw),
              sentBy,
              userId: userId || null,
            });
          } else if (r.external_link) {
            const body = `📄 ${r.title}\n${r.description || ''}\n\nLink: ${r.external_link}`.trim();
            const raw = await service.sendText(lead.phone, body);
            await logOutboundMessage({
              tenantId,
              conversationId: convId!,
              leadId: lead.id,
              content: body,
              whatsappMessageId: extractMessageId(raw),
              sentBy,
              userId: userId || null,
            });
          } else {
            const body = r.description ? `📄 ${r.title}\n${r.description}` : `📄 ${r.title}`;
            const raw = await service.sendText(lead.phone, body);
            await logOutboundMessage({
              tenantId,
              conversationId: convId!,
              leadId: lead.id,
              content: body,
              whatsappMessageId: extractMessageId(raw),
              sentBy,
              userId: userId || null,
            });
          }
          markDelivered(r.id, 'whatsapp');
          whatsappSentCount += 1;
        } catch (err: any) {
          const message = providerErrorMessage(err);
          console.error(`Requirement ${r.id} WhatsApp error:`, message);
          errorsByReq.set(r.id, [...(errorsByReq.get(r.id) || []), `WhatsApp: ${message}`]);
        }
      }
      if (whatsappSentCount === 0) {
        const first = requirements.map((r) => errorsByReq.get(r.id)?.[0]).find(Boolean);
        channelErrors.push(first ? `WhatsApp: ${first}` : 'WhatsApp sending failed.');
      }
    }
  }

  // ---- Email ----
  if (channel === 'email' || channel === 'both') {
    if (!lead.email) {
      const message = 'The lead has no email address.';
      channelErrors.push(message);
      for (const r of requirements) markFailed(r.id, message);
    } else {
      const emailService = await getEmailService(tenantId);
      if (!emailService) {
        const message = 'Email is not configured.';
        channelErrors.push(message);
        for (const r of requirements) markFailed(r.id, message);
      } else {
        try {
          const info = await emailService.sendRequirementsEmail(
            lead.email,
            lead.full_name || '',
            businessName,
            requirements,
            baseUrl
          );
          if (info?.suppressed) {
            const message = 'This lead unsubscribed from workspace email.';
            channelErrors.push(message);
            for (const r of requirements) markFailed(r.id, message);
          } else {
          const fromEmail = emailService.sender || 'noreply';
          await logEmail({
            tenantId,
            leadId: lead.id,
            toEmail: lead.email,
            fromEmail,
            subject: `Requirements & Information - ${businessName}`,
            body: requirements.map((r) => `${r.title}${r.description ? ` - ${r.description}` : ''}`).join('\n'),
            status: 'sent',
            messageId: info?.messageId || null,
          });
          for (const r of requirements) markDelivered(r.id, 'email');
          emailSent = true;
          }
        } catch (err: any) {
          const message = providerErrorMessage(err);
          console.error('Requirements email error:', message);
          channelErrors.push(`Email: ${message}`);
          for (const r of requirements) markFailed(r.id, `Email: ${message}`);
        }
      }
    }
  }

  const sent: string[] = [];
  const failed: { id: string; title: string; error: string }[] = [];
  const deliveredVia: Record<string, string[]> = {};

  for (const r of requirements) {
    const via = Array.from(delivered.get(r.id) || []);
    if (via.length > 0) {
      sent.push(r.id);
      deliveredVia[r.id] = via;
      const sentVia = via.includes('whatsapp') && via.includes('email') ? 'both' : via[0];
      await pool.query(
        `INSERT INTO lead_requirements (tenant_id, lead_id, requirement_id, sent_via)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (lead_id, requirement_id) DO UPDATE SET sent_via = $4, sent_at = NOW()`,
        [tenantId, lead.id, r.id, sentVia]
      );
    } else {
      const reasons = (errorsByReq.get(r.id) || []).join('; ') || 'No delivery channel was available.';
      failed.push({ id: r.id, title: r.title || 'Requirement', error: reasons });
    }
  }

  return {
    sent,
    failed,
    deliveredVia,
    channelErrors: Array.from(new Set(channelErrors)),
    emailSent,
    whatsappSentCount,
  };
}

export default {
  getOrCreateConversation,
  logOutboundMessage,
  sendWhatsAppText,
  sendWhatsAppMedia,
  sendRequirementsToLead,
  logEmail,
};
