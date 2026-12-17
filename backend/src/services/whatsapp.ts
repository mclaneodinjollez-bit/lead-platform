import pool from '../db/connection';
import {
  getWhatsAppService,
  WhatsAppService,
  extractMessageId,
  providerErrorMessage,
} from './whatsapp-client';
import { getTenantSettings } from './tenant-settings';
import { sendRequirementsToLead, logOutboundMessage } from './delivery';
import { getAIResponse, extractLeadFields, effectiveAiConfig } from './ai';
import { downloadInboundMedia, understandMedia, generateSpeech } from './media-understanding';
import { signFileUrl } from '../utils/file-links';
import config from '../config';
import { scheduleLeadFollowUps } from './followup';
import { renderTemplate } from '../utils/templates';
import {
  collectFieldsFor,
  normalizeBotRules,
  normalizeHandoffKeywords,
  type CollectFieldDef,
} from '../utils/bot-config';
import { normalizePhone } from '../utils/phone';
import type { WhatsAppMessage } from './whatsapp-client';
import { createHandover } from './agents/tools';
import { runAgent } from './agents/runtime';
import { emitEvent } from './automation';
import { logEvent } from './observability';

// Keep the old import path working for routes/services that expect these helpers here.
export { WhatsAppService, getWhatsAppService, extractMessageId, META_GRAPH_VERSION, toMetaNumber } from './whatsapp-client';
export type { WhatsAppMessage };

const COLLECTION_STATUSES = ['new', 'contacted', 'info_collected'];
const TERMINAL_OR_OPTED_OUT = ['opted_out'];

// The fields a tenant collects are configurable (Settings > AI Assistant):
// built-ins map to lead columns, custom fields are stored in leads.custom_data.
const BUILTIN_FIELD_KEYS = ['full_name', 'email', 'location', 'product_interest'];

function collectDefs(settings: any): CollectFieldDef[] {
  return collectFieldsFor(settings).filter((f) => f.enabled);
}

function fieldValue(lead: any, def: CollectFieldDef): string {
  if (BUILTIN_FIELD_KEYS.includes(def.key)) {
    return String(lead[def.key] || '').trim();
  }
  const custom = lead.custom_data && typeof lead.custom_data === 'object' ? lead.custom_data[def.key] : '';
  return String(custom || '').trim();
}

function missingFieldDef(lead: any, defs: CollectFieldDef[]): CollectFieldDef | null {
  return defs.find((def) => !fieldValue(lead, def)) || null;
}

function fieldPromptFor(def: CollectFieldDef): string {
  return def.prompt || `Could you please share your ${def.label.toLowerCase()}?`;
}

function fieldKeyWord(def: CollectFieldDef): string {
  if (def.key === 'full_name') return 'name';
  if (def.key === 'email') return 'email';
  if (def.key === 'location') return 'location';
  if (def.key === 'product_interest') return 'product';
  return def.label.toLowerCase();
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Validate and save one field value. Mutates the in-memory lead copy on success.
// Returns true when a valid value was saved.
async function persistFieldValue(
  tenantId: string,
  lead: any,
  def: CollectFieldDef,
  rawValue: string
): Promise<boolean> {
  const value = String(rawValue || '').replace(/\s+/g, ' ').trim();

  if (def.key === 'full_name') {
    if (value.length < 2 || value.length > 100 || value.includes('@') || /^https?:\/\//i.test(value) || !/\p{L}/u.test(value)) {
      return false;
    }
    await pool.query(
      "UPDATE leads SET full_name = $1, status = CASE WHEN status IN ('new','contacted') THEN 'info_collected' ELSE status END, last_activity_at = NOW() WHERE id = $2 AND tenant_id = $3",
      [value, lead.id, tenantId]
    );
    lead.full_name = value;
    if (lead.status === 'new' || lead.status === 'contacted') lead.status = 'info_collected';
    return true;
  }

  if (def.key === 'email') {
    if (!EMAIL_RE.test(value) || value.length > 254) return false;
    await pool.query('UPDATE leads SET email = $1, last_activity_at = NOW() WHERE id = $2 AND tenant_id = $3', [
      value,
      lead.id,
      tenantId,
    ]);
    lead.email = value;
    return true;
  }

  if (def.key === 'location') {
    if (value.length < 2 || value.length > 150) return false;
    await pool.query('UPDATE leads SET location = $1, last_activity_at = NOW() WHERE id = $2 AND tenant_id = $3', [
      value,
      lead.id,
      tenantId,
    ]);
    lead.location = value;
    return true;
  }

  if (def.key === 'product_interest') {
    if (value.length < 2) return false;
    const product = value.slice(0, 150);
    await pool.query('UPDATE leads SET product_interest = $1, last_activity_at = NOW() WHERE id = $2 AND tenant_id = $3', [
      product,
      lead.id,
      tenantId,
    ]);
    lead.product_interest = product;
    return true;
  }

  // Custom tenant-defined field -> leads.custom_data JSON.
  if (value.length < 2 || value.length > 200) return false;
  const custom = { ...(lead.custom_data && typeof lead.custom_data === 'object' ? lead.custom_data : {}), [def.key]: value };
  await pool.query('UPDATE leads SET custom_data = $1::jsonb, last_activity_at = NOW() WHERE id = $2 AND tenant_id = $3', [
    JSON.stringify(custom),
    lead.id,
    tenantId,
  ]);
  lead.custom_data = custom;
  return true;
}

function normalizeKeywordText(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function lowerFirst(value: string): string {
  return value ? value.charAt(0).toLowerCase() + value.slice(1) : value;
}

function baseWelcomeMessage(settings: any): string {
  return String(settings?.welcome_message || '').trim() || "Hello! Welcome! 👋\n\nI'm here to help you.";
}

function buildWelcomeMessage(settings: any, nextDef: CollectFieldDef | null): string {
  const base = baseWelcomeMessage(settings);
  if (!nextDef) return base;
  const keyword = fieldKeyWord(nextDef);
  if (base.toLowerCase().includes(keyword)) return base;
  return `${base}\n\nTo get started, ${lowerFirst(fieldPromptFor(nextDef))}`;
}

function isGreeting(text: string): boolean {
  const t = normalizeKeywordText(text);
  return [
    'hi', 'hello', 'hey', 'hii', 'hiii', 'hi there', 'hello there',
    'good morning', 'good afternoon', 'good evening',
  ].includes(t);
}

function looksLikeQuestion(text: string): boolean {
  const t = String(text || '').trim().toLowerCase();
  if (!t) return false;
  if (t.includes('?')) return true;
  return /^(what|how|when|where|why|who|which|can|could|do|does|did|is|are|am|will|would|should|may|might|have|has|tell me|i want to know|i need to know|please tell)\b/.test(t);
}

// Extraction costs a full AI round-trip, so only run it when the message
// plausibly carries several details at once. Simple one-field answers
// (a name, an email, a place) take the instant deterministic path instead.
export function shouldRunExtraction(text: string): boolean {
  const t = String(text || '').trim();
  if (t.length < 12) return false;
  const words = t.split(/\s+/).filter(Boolean);
  const wc = words.length;

  if (/\b(change|correct|update|instead|switch|new email|now i)\b/i.test(t) && t.length >= 20) return true;

  const hasEmail = /[^\s@]+@[^\s@]+\.[^\s@]{2,}/.test(t);
  if (hasEmail && (wc > 3 || /[,;]/.test(t))) return true;

  if (/\b(i am|i'm|im|my name is|this is)\b/i.test(t) && wc >= 4) return true;

  if (/[,;]/.test(t) && wc >= 5) return true;

  if (wc >= 8) return true;

  return false;
}

function extractInbound(msg: any) {
  const remoteJid = String(msg?.key?.remoteJid || msg?.from || '');
  const fromMe = Boolean(msg?.key?.fromMe);
  // Only direct chats are answered. Groups (@g.us), channels/newsletters
  // (@newsletter), broadcasts and status updates must NEVER get a bot reply —
  // a strict allow-list is the only safe test, because a group id looks like a
  // normal number ("120363...@g.us" but also "120363...@newsletter").
  const isDirect = /@(s\.whatsapp\.net|c\.us)$/i.test(remoteJid);
  const isGroup = !isDirect;
  // Multi-device JIDs can look like "2348012345678:12@s.whatsapp.net"; drop the device suffix.
  const rawPhone = remoteJid.split('@')[0].split(':')[0] || remoteJid;
  const phone = normalizePhone(rawPhone);
  const messageId: string | null = msg?.key?.id || msg?.id || null;

  const m = msg?.message || {};
  let text = '';
  if (typeof m.conversation === 'string') text = m.conversation;
  else if (typeof m.extendedTextMessage?.text === 'string') text = m.extendedTextMessage.text;
  else if (typeof m.buttonsResponseMessage?.selectedDisplayText === 'string') text = m.buttonsResponseMessage.selectedDisplayText;
  else if (typeof m.listResponseMessage?.title === 'string') text = m.listResponseMessage.title;
  else if (typeof msg?.body === 'string') text = msg.body;

  const image = m.imageMessage;
  const doc = m.documentMessage;
  const audio = m.audioMessage;
  const video = m.videoMessage;
  let messageType = 'text';
  let mediaMimeType: string | null = null;
  let mediaFilename: string | null = null;
  let media: { url: string | null; id: string | null; mimetype: string | null; fileName: string | null; base64: string | null } | null = null;

  const base64Payload = typeof (msg as any)?.messageBase64 === 'string' ? (msg as any).messageBase64 : null;

  if (image) {
    messageType = 'image';
    mediaMimeType = image.mimetype || null;
    media = {
      url: image.url || null,
      id: image.id || null,
      mimetype: mediaMimeType,
      fileName: image.fileName || null,
      base64: typeof image.base64 === 'string' ? image.base64 : base64Payload,
    };
    if (!text) text = image.caption || '';
  } else if (doc) {
    messageType = 'document';
    mediaMimeType = doc.mimetype || null;
    mediaFilename = doc.fileName || doc.title || null;
    media = {
      url: doc.url || null,
      id: doc.id || null,
      mimetype: mediaMimeType,
      fileName: mediaFilename,
      base64: typeof doc.base64 === 'string' ? doc.base64 : base64Payload,
    };
    if (!text) text = doc.caption || '';
  } else if (audio) {
    messageType = 'audio';
    mediaMimeType = audio.mimetype || null;
    media = {
      url: audio.url || null,
      id: audio.id || null,
      mimetype: mediaMimeType,
      fileName: audio.fileName || null,
      base64: typeof audio.base64 === 'string' ? audio.base64 : base64Payload,
    };
  } else if (video) {
    messageType = 'video';
    mediaMimeType = video.mimetype || null;
    mediaFilename = video.fileName || null;
    media = {
      url: video.url || null,
      id: video.id || null,
      mimetype: mediaMimeType,
      fileName: mediaFilename,
      base64: typeof video.base64 === 'string' ? video.base64 : base64Payload,
    };
    if (!text) text = video.caption || '';
  }

  text = String(text || '').trim();
  const placeholder = messageType === 'image'
    ? '[Image]'
    : messageType === 'document'
      ? `[Document${mediaFilename ? `: ${mediaFilename}` : ''}]`
      : messageType === 'audio'
        ? '[Voice message]'
        : messageType === 'video'
          ? '[Video]'
          : '';

  return {
    remoteJid,
    phone,
    fromMe,
    isGroup,
    isDirect,
    messageId,
    text,
    displayText: text || placeholder,
    messageType,
    mediaMimeType,
    mediaFilename,
    media,
  };
}

export function isMetaWebhook(payload: any): boolean {
  return payload?.object === 'whatsapp_business_account';
}

// Convert a Meta Cloud API webhook body into the same shape as Evolution API messages.
function normalizeMetaWebhook(payload: any): any[] {
  const out: any[] = [];
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      const profileName = value.contacts?.[0]?.profile?.name;
      for (const m of value.messages || []) {
        const text = m.text?.body || m.button?.text || m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || '';
        out.push({
          key: { remoteJid: m.from, id: m.id },
          pushName: profileName,
          message: {
            conversation: text,
            imageMessage: m.image
              ? { caption: m.image.caption || '', mimetype: m.image.mime_type || null, id: m.image.id || null }
              : undefined,
            documentMessage: m.document
              ? {
                  caption: m.document.caption || '',
                  mimetype: m.document.mime_type || null,
                  fileName: m.document.filename || null,
                  title: m.document.filename || null,
                  id: m.document.id || null,
                }
              : undefined,
            audioMessage: m.audio
              ? { mimetype: m.audio.mime_type || null, id: m.audio.id || null, seconds: m.audio.seconds || null }
              : undefined,
            videoMessage: m.video
              ? {
                  caption: m.video.caption || '',
                  mimetype: m.video.mime_type || null,
                  fileName: m.video.filename || null,
                  id: m.video.id || null,
                }
              : undefined,
          },
        });
      }
    }
  }
  return out;
}

// Update delivery/read status of our outbound messages from Meta callbacks.
async function applyMetaStatuses(tenantId: string, payload: any): Promise<void> {
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      for (const statusItem of value.statuses || []) {
        const rawStatus = String(statusItem.status || '').toLowerCase();
        const mapped = ['sent', 'delivered', 'read', 'failed'].includes(rawStatus) ? rawStatus : null;
        if (!mapped || !statusItem.id) continue;
        try {
          await pool.query(
            `UPDATE messages SET whatsapp_status = $1
             WHERE tenant_id = $2 AND whatsapp_message_id = $3 AND direction = 'outbound'`,
            [mapped, tenantId, String(statusItem.id)]
          );
        } catch (err) {
          console.error('Update WhatsApp status error:', err);
        }
      }
    }
  }
}

// Process incoming WhatsApp message webhook payload.
export async function handleIncomingMessage(tenantId: string, payload: any): Promise<void> {
  try {
    if (isMetaWebhook(payload)) {
      await applyMetaStatuses(tenantId, payload);
      const metaMessages = normalizeMetaWebhook(payload);
      for (const msg of metaMessages) {
        try {
          await processOneMessage(tenantId, msg);
        } catch (err) {
          console.error('Handle incoming Meta message error:', err);
        }
      }
      return;
    }

    const data = payload.data || payload;
    const messages = Array.isArray(data.messages) ? data.messages : [data];
    for (const msg of messages) {
      try {
        await processOneMessage(tenantId, msg);
      } catch (err) {
        console.error('Handle incoming Evolution message error:', err);
      }
    }
  } catch (err) {
    console.error('Handle incoming message error:', err);
  }
}

// Handle one inbound message: find or create the lead, store the message, then run the bot.
async function processOneMessage(tenantId: string, msg: any): Promise<void> {
  const inbound = extractInbound(msg);
  if (inbound.fromMe || inbound.isGroup || !inbound.isDirect || !inbound.phone || inbound.phone.length < 6) return;
  if (!inbound.text && inbound.messageType === 'text') return; // reactions, edits, empty events
  if (!inbound.text && !inbound.mediaFilename && inbound.messageType === 'text') return;

  // Meta sends the same webhook again when the answer is slow. Do not answer twice.
  if (inbound.messageId) {
    const seen = await pool.query(
      'SELECT 1 FROM messages WHERE tenant_id = $1 AND whatsapp_message_id = $2 LIMIT 1',
      [tenantId, inbound.messageId]
    );
    if (seen.rows.length > 0) return;
  }

  // Find or create lead. Match formatted legacy numbers too (e.g. "+234 801...").
  let leadRes = await pool.query('SELECT * FROM leads WHERE tenant_id = $1 AND phone = $2 LIMIT 1', [tenantId, inbound.phone]);
  if (leadRes.rows.length === 0) {
    leadRes = await pool.query(
      `SELECT * FROM leads WHERE tenant_id = $1 AND regexp_replace(phone, '[^0-9]', '', 'g') = $2
       ORDER BY created_at LIMIT 1`,
      [tenantId, inbound.phone]
    );
  }

  let lead: any;
  if (leadRes.rows.length === 0) {
    const insertRes = await pool.query(
      `INSERT INTO leads (tenant_id, phone, source, status, first_contact_at, last_activity_at, whatsapp_chat_id)
       VALUES ($1, $2, 'whatsapp', 'new', NOW(), NOW(), $3) RETURNING *`,
      [tenantId, inbound.phone, inbound.remoteJid]
    );
    lead = insertRes.rows[0];
    await pool.query(
      `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description)
       VALUES ($1, $2, 'lead_created', 'New lead from WhatsApp')`,
      [tenantId, lead.id]
    );
    void emitEvent(tenantId, 'lead.created', lead.id, {
      leadId: lead.id,
      status: 'new',
      source: 'whatsapp',
      name: lead.full_name || null,
    });
  } else {
    lead = leadRes.rows[0];
    await pool.query(
      `UPDATE leads SET whatsapp_chat_id = $1, last_activity_at = NOW() WHERE id = $2 AND tenant_id = $3`,
      [inbound.remoteJid, lead.id, tenantId]
    );
  }

  // Find or create conversation
  let convRes = await pool.query(
    `SELECT * FROM conversations WHERE lead_id = $1 AND tenant_id = $2 AND status != 'closed'
     ORDER BY created_at DESC LIMIT 1`,
    [lead.id, tenantId]
  );
  let conv: any;
  if (convRes.rows.length === 0) {
    const insertConv = await pool.query(
      `INSERT INTO conversations (tenant_id, lead_id, whatsapp_chat_id, status) VALUES ($1, $2, $3, 'bot') RETURNING *`,
      [tenantId, lead.id, inbound.remoteJid]
    );
    conv = insertConv.rows[0];
  } else {
    conv = convRes.rows[0];
  }

  // Save inbound message
  const insertedMsg = await pool.query(
    `INSERT INTO messages
       (tenant_id, conversation_id, lead_id, direction, message_type, content, media_filename, media_mime_type, whatsapp_message_id, sent_by)
     VALUES ($1, $2, $3, 'inbound', $4, $5, $6, $7, $8, 'system') RETURNING id`,
    [
      tenantId,
      conv.id,
      lead.id,
      inbound.messageType,
      inbound.displayText,
      inbound.mediaFilename,
      inbound.mediaMimeType,
      inbound.messageId,
    ]
  );
  void emitEvent(tenantId, 'message.inbound', String(insertedMsg.rows[0]?.id || inbound.messageId || Date.now()), {
    leadId: lead.id,
    conversationId: conv.id,
    message: String(inbound.text || '').slice(0, 4000),
    messageType: inbound.messageType,
    phone: lead.phone,
  });

  await pool.query(
    'UPDATE conversations SET last_message_at = NOW(), unread_count = unread_count + 1 WHERE id = $1',
    [conv.id]
  );
  await pool.query('UPDATE leads SET last_activity_at = NOW() WHERE id = $1 AND tenant_id = $2', [lead.id, tenantId]);

  const settings = (await getTenantSettings(tenantId)) || {};
  const service = await getWhatsAppService(tenantId);

  // Understand inbound media (voice transcription, image description,
  // document text) before opt-out/bot logic so it flows through normally.
  if (inbound.media) {
    try {
      const downloaded = await downloadInboundMedia(settings, inbound.media);
      if (downloaded) {
        const blobRes = await pool.query(
          `INSERT INTO file_blobs (tenant_id, name, mime_type, file_size, data)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [tenantId, downloaded.fileName, downloaded.mimeType, downloaded.buffer.length, downloaded.buffer]
        );
        const mediaUrl = `/api/files/${blobRes.rows[0].id}`;
        if (inbound.messageId) {
          await pool
            .query('UPDATE messages SET media_url = $1 WHERE tenant_id = $2 AND whatsapp_message_id = $3', [
              mediaUrl,
              tenantId,
              inbound.messageId,
            ])
            .catch(() => {});
        }

        const kind = (['audio', 'image', 'document', 'video'].includes(inbound.messageType)
          ? inbound.messageType
          : 'other') as 'audio' | 'image' | 'document' | 'video' | 'other';
        const understood = await understandMedia(
          { buffer: downloaded.buffer, mimeType: downloaded.mimeType, fileName: downloaded.fileName, kind },
          settings
        );
        if (understood) {
          const caption = inbound.text && inbound.text !== understood ? inbound.text : '';
          if (inbound.messageType === 'audio') {
            inbound.text = understood;
            inbound.displayText = `[Voice message] ${understood}`.slice(0, 600);
          } else if (inbound.messageType === 'image') {
            inbound.text = `[Image]\n${understood}${caption ? `\n${caption}` : ''}`;
            inbound.displayText = caption || '[Image]';
          } else if (inbound.messageType === 'document') {
            inbound.text = `[Document: ${downloaded.fileName}]\n${understood}${caption ? `\n${caption}` : ''}`;
            inbound.displayText = caption || `[Document: ${downloaded.fileName}]`;
          }
          if (inbound.messageId) {
            await pool
              .query('UPDATE messages SET content = $1 WHERE tenant_id = $2 AND whatsapp_message_id = $3', [
                inbound.displayText,
                tenantId,
                inbound.messageId,
              ])
              .catch(() => {});
          }
        }
      }
    } catch (err) {
      console.error('Inbound media handling failed:', err);
    }
  }

  const keywordText = normalizeKeywordText(inbound.text);

  // Resubscribe command (we promise "Reply START" in the opt-out message).
  if (lead.opted_out && keywordText && ['start', 'unstop', 'resubscribe', 'subscribe'].includes(keywordText)) {
    const updated = await pool.query(
      `UPDATE leads SET opted_out = false, opted_out_at = NULL,
              status = CASE WHEN status = 'opted_out' THEN 'contacted' ELSE status END,
              last_activity_at = NOW()
       WHERE id = $1 AND tenant_id = $2 RETURNING *`,
      [lead.id, tenantId]
    );
    lead = updated.rows[0] || { ...lead, opted_out: false };
    await pool.query(
      `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description)
       VALUES ($1, $2, 'lead_resubscribed', 'Lead replied START and was subscribed again')`,
      [tenantId, lead.id]
    );
    await sendBotReply(tenantId, service, lead, conv, "You're subscribed again. ✅ How can we help you today?");
    return;
  }

  // Opt-out: match whole keywords/phrases, not substrings of unrelated words.
  const rawKeywords = Array.isArray(settings.optout_keywords) ? settings.optout_keywords : ['stop', 'unsubscribe', 'opt out', 'cancel', 'no more'];
  const optoutKeywords = rawKeywords.map((k: any) => normalizeKeywordText(String(k))).filter(Boolean);
  if (keywordText && optoutKeywords.includes(keywordText)) {
    if (!lead.opted_out) {
      await pool.query(
        `UPDATE leads SET opted_out = true, opted_out_at = NOW(), status = 'opted_out', last_activity_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [lead.id, tenantId]
      );
      await pool.query(
        `UPDATE follow_ups SET status = 'cancelled', locked_until = NULL, updated_at = NOW()
         WHERE lead_id = $1 AND tenant_id = $2 AND status IN ('pending', 'processing')`,
        [lead.id, tenantId]
      );
      await pool.query(
        `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description)
         VALUES ($1, $2, 'lead_opted_out', 'Lead opted out on WhatsApp')`,
        [tenantId, lead.id]
      );
      await sendBotReply(
        tenantId,
        service,
        lead,
        conv,
        'You have been unsubscribed. You will no longer receive messages from us. Reply START to re-subscribe.'
      );
    }
    return;
  }

  // Opted-out leads are not answered automatically. Staff can still see the
  // message in the inbox, and START above re-subscribes them.
  if (lead.opted_out) return;

  // Human takeover: store the message, but do not let the bot answer for staff.
  if (conv.status === 'human') return;

  // Do not cancel pending follow-ups just because the lead replied; the follow-up
  // engine checks whether the conversation is active or waiting for a reply.
  const outRes = await pool.query(
    "SELECT COUNT(*)::int AS c FROM messages WHERE conversation_id = $1 AND direction = 'outbound'",
    [conv.id]
  );
  const hasBotReplied = (outRes.rows[0]?.c || 0) > 0;

  // Re-read the lead so recent staff edits are respected.
  const freshLead = await pool.query('SELECT * FROM leads WHERE id = $1 AND tenant_id = $2', [lead.id, tenantId]);
  lead = freshLead.rows[0] || lead;

  await processLeadMessage(tenantId, service, lead, conv, inbound, settings, hasBotReplied);
}

async function sendBotReply(
  tenantId: string,
  service: WhatsAppService | null,
  lead: any,
  conv: any,
  text: string,
  sentBy: 'bot' | 'ai' = 'bot'
): Promise<boolean> {
  if (!text || !text.trim()) return false;
  if (!service) {
    console.error('Bot reply skipped: WhatsApp is not configured for tenant', tenantId);
    return false;
  }
  try {
    const raw = await service.sendText(lead.phone, text);
    await logOutboundMessage({
      tenantId,
      conversationId: conv.id,
      leadId: lead.id,
      content: text,
      whatsappMessageId: extractMessageId(raw),
      sentBy,
    });
    await pool.query(
      `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description)
       VALUES ($1, $2, 'bot_reply', $3)`,
      [tenantId, lead.id, text.substring(0, 200)]
    );
    return true;
  } catch (err: any) {
    console.error('Send bot reply error:', err?.response?.data || err?.message || err);
    await pool.query(
      `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description)
       VALUES ($1, $2, 'bot_reply_failed', $3)`,
      [tenantId, lead.id, `WhatsApp reply failed: ${providerErrorMessage(err)}`.slice(0, 300)]
    ).catch(() => {});
    return false;
  }
}

function normalizeMatchText(value: any): string {
  const words = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  return words
    .map((word) => (word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word))
    .join(' ');
}

// Match a requirement to the lead's product interest (case-insensitive, tolerant
// of simple plurals and partial phrases). Requirements with no product tags apply
// to every product.
export function matchesProduct(requirement: any, productText: string): boolean {
  const tags: string[] = Array.isArray(requirement.applies_to_products)
    ? requirement.applies_to_products.filter(Boolean)
    : [];
  if (tags.length === 0) return true;
  const hay = normalizeMatchText(productText);
  if (!hay) return false;
  const hayWords = hay.split(' ');
  return tags.some((tag) => {
    const needle = normalizeMatchText(tag);
    if (!needle) return false;
    if (hay.includes(needle)) return true;
    const needleWords = needle.split(' ');
    if (needleWords.every((word) => hayWords.includes(word))) return true;
    if (needle.includes(hay) && hay.length >= 3) return true;
    const hayWithoutStop = hayWords.filter((w) => w.length >= 3);
    return hayWithoutStop.length === 1 && needle.includes(hayWithoutStop[0]) && hayWithoutStop[0].length >= 4;
  });
}

async function autoSendRequirements(
  tenantId: string,
  service: WhatsAppService | null,
  lead: any,
  conv: any,
  settings: any
): Promise<void> {
  try {
    const reqRes = await pool.query(
      `SELECT * FROM requirements WHERE tenant_id = $1 AND is_active = true ORDER BY sort_order, created_at`,
      [tenantId]
    );
    const relevant = reqRes.rows.filter((r: any) => matchesProduct(r, String(lead.product_interest || '')));

    if (relevant.length === 0) {
      await sendBotReply(
        tenantId,
        service,
        lead,
        conv,
        "I don't have specific documents for that yet, but I'll connect you with our team for more details. Is there anything else I can help with?"
      );
      return;
    }

    const result = await sendRequirementsToLead({
      tenantId,
      lead,
      requirements: relevant,
      channel: 'whatsapp',
      sentBy: 'bot',
      conversationId: conv.id,
    });

    if (result.sent.length > 0) {
      await pool.query(
        `UPDATE leads SET status = 'requirements_sent', requirements_sent_at = NOW(),
                consent_given = true, consent_at = COALESCE(consent_at, NOW()), last_activity_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [lead.id, tenantId]
      );
      await pool.query(
        `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description)
         VALUES ($1, $2, 'requirements_sent', $3)`,
        [tenantId, lead.id, `Sent ${result.sent.length} requirement(s) automatically via WhatsApp`]
      );
      if (result.failed.length > 0) {
        const detail = result.failed.map((f) => `${f.title} (${f.error})`).join('; ').slice(0, 500);
        await pool.query(
          `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description)
           VALUES ($1, $2, 'requirements_send_failed', $3)`,
          [tenantId, lead.id, `Could not send ${result.failed.length} requirement(s): ${detail}`]
        );
      }
      const closing = result.failed.length > 0
        ? "I've sent you the information I have available right now. A team member will follow up with the rest shortly.\n\nDo you have any questions about what was shared?"
        : "✅ I've sent you all the relevant information. Do you have any questions about what was shared?\n\nFeel free to ask anything!";
      await sendBotReply(tenantId, service, lead, conv, closing);

      try {
        await scheduleLeadFollowUps(tenantId, lead.id, settings);
      } catch (err) {
        console.error('Schedule follow-ups error:', err);
      }
    } else {
      const reason = result.channelErrors.join('; ') || 'Unknown WhatsApp error';
      await pool.query(
        `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description)
         VALUES ($1, $2, 'requirements_send_failed', $3)`,
        [tenantId, lead.id, `Could not send requirements: ${reason.slice(0, 500)}`]
      );
      await sendBotReply(
        tenantId,
        service,
        lead,
        conv,
        "I'm sorry, I couldn't send the documents right now. A member of our team will follow up with you shortly."
      );
    }
  } catch (err: any) {
    console.error('Auto-send requirements error:', err?.message || err);
    await pool.query(
      `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description)
       VALUES ($1, $2, 'requirements_send_failed', $3)`,
      [tenantId, lead.id, `Could not send requirements: ${(err?.message || 'Unknown error').slice(0, 500)}`]
    ).catch(() => {});
    await sendBotReply(
      tenantId,
      service,
      lead,
      conv,
      "I'm sorry, I couldn't send the documents right now. A member of our team will follow up with you shortly."
    );
  }
}

// Main bot logic: tenant automation rules first, then guided or conversational
// field collection with interruption handling, then AI conversation.
async function processLeadMessage(
  tenantId: string,
  service: WhatsAppService | null,
  leadIn: any,
  conv: any,
  inbound: { text: string; displayText: string; messageType: string },
  settings: any,
  hasBotReplied: boolean
): Promise<void> {
  let lead = { ...leadIn };
  const text = String(inbound.text || '').trim();
  const textLower = text.toLowerCase();
  const conversational = settings?.bot_mode === 'conversational';
  const aiReady = Boolean(effectiveAiConfig(settings));
  const extractEnabled = settings?.bot_extract_enabled !== false && aiReady;

  // Show "typing..." immediately so the customer sees activity while we work.
  if (service && text && !isGreeting(text)) {
    void service.sendTypingIndicator(lead.phone).catch(() => {});
  }

  const qualifyAndSend = async (message: string) => {
    const updated = await pool.query(
      "UPDATE leads SET status = 'qualified', last_activity_at = NOW() WHERE id = $1 AND tenant_id = $2 AND status IN ('new', 'contacted', 'info_collected')",
      [lead.id, tenantId]
    );
    lead.status = 'qualified';
    if (updated.rowCount) {
      void emitEvent(tenantId, 'lead.status_changed', `${lead.id}:${Date.now()}`, {
        leadId: lead.id,
        status: 'qualified',
      });
    }
    await sendBotReply(tenantId, service, lead, conv, message);
    await autoSendRequirements(tenantId, service, lead, conv, settings);
  };

  // Route replies through the active agent's tool-enabled runtime when the
  // workspace has explicitly enabled tools for it; otherwise keep the proven
  // conversational AI path (default-deny: no enabled tools = no runtime).
  const answerWithAssistant = async (userMessage: string, extraInstruction?: string): Promise<string> => {
    try {
      const agentRes = await pool.query(
        `SELECT a.id FROM bot_agents a
         WHERE a.tenant_id = $1 AND a.is_active = true
           AND EXISTS (SELECT 1 FROM agent_tools t WHERE t.tenant_id = $1 AND t.agent_id = a.id AND t.enabled = true)
         LIMIT 1`,
        [tenantId]
      );
      if (agentRes.rows.length > 0 && process.env.AGENT_TOOLS_ENABLED !== 'false') {
        const result = await runAgent({
          tenantId,
          agentId: agentRes.rows[0].id,
          message: userMessage,
          leadId: lead.id,
          conversationId: conv.id,
          trigger: 'whatsapp',
          extraInstruction,
        });
        if (result.status === 'completed' && result.reply.trim()) return result.reply;
      }
    } catch (err: any) {
      logEvent('warn', 'agents', 'Agent runtime failed; falling back to conversational AI', {
        error: String(err?.message || err).slice(0, 300),
      }, tenantId);
    }
    return getAIResponse({
      tenantId,
      lead,
      conversationId: conv.id,
      userMessage,
      settings,
      extraInstruction,
    });
  };

  const ackAndAskNext = async (savedDefs: CollectFieldDef[]) => {
    const next = missingFieldDef(lead, collectDefs(settings));
    if (!next) {
      await qualifyAndSend(
        savedDefs.some((d) => d.key === 'product_interest')
          ? 'Excellent choice! 🎯\n\nLet me gather the relevant requirements and send them to you. One moment please...'
          : 'Thanks! I have everything I need. Let me gather the relevant information for you. One moment please...'
      );
      return;
    }
    if (conversational && aiReady) {
      const answer = await getAIResponse({
        tenantId,
        lead,
        conversationId: conv.id,
        userMessage: text,
        settings,
        extraInstruction: `The lead just provided their ${savedDefs.map((d) => d.label.toLowerCase()).join(', ')}. Briefly acknowledge it naturally, then ask this next question: ${next.prompt} Ask only that one question.`,
      });
      await sendAiReply(answer);
      return;
    }
    const def = savedDefs[savedDefs.length - 1];
    let prefix = 'Thank you!';
    if (def.key === 'full_name') prefix = `Nice to meet you, ${lead.full_name}! 😊`;
    else if (def.key === 'email') prefix = 'Thank you! 📧';
    else if (def.key === 'location') prefix = 'Great! 📍';
    await sendBotReply(tenantId, service, lead, conv, `${prefix}\n\n${fieldPromptFor(next)}`);
  };

  const handOffToHuman = async (message: string, reason = 'Lead asked for a human team member') => {
    try {
      await createHandover({
        tenantId,
        leadId: lead.id,
        conversationId: conv.id,
        reason,
        requestedBy: 'agent',
      });
    } catch (err: any) {
      logEvent('warn', 'handover', 'Could not record handover request', {
        error: String(err?.message || err).slice(0, 300),
      }, tenantId);
    }
    await pool.query("UPDATE conversations SET status = 'human', updated_at = NOW() WHERE id = $1 AND tenant_id = $2", [
      conv.id,
      tenantId,
    ]);
    conv.status = 'human';
    await sendBotReply(tenantId, service, lead, conv, message);
  };

  // AI answers to voice notes can be spoken back as a voice note when the
  // workspace enables voice replies; any failure falls back to text.
  const sendAiReply = async (answer: string) => {
    if (inbound.messageType === 'audio' && settings?.bot_voice_replies && service) {
      try {
        const speech = await generateSpeech(answer, settings);
        if (speech) {
          const blobRes = await pool.query(
            `INSERT INTO file_blobs (tenant_id, name, mime_type, file_size, data)
             VALUES ($1, $2, $3, $4, $5) RETURNING id`,
            [tenantId, speech.fileName, speech.mimeType, speech.buffer.length, speech.buffer]
          );
          const base = (config.baseUrl || '').replace(/\/$/, '');
          if (!base) throw new Error('BASE_URL is not set');
          const url = signFileUrl(`/api/files/${blobRes.rows[0].id}`, base, 3600);
          const raw = await service.sendMedia(lead.phone, url, 'audio');
          await logOutboundMessage({
            tenantId,
            conversationId: conv.id,
            leadId: lead.id,
            content: answer,
            messageType: 'audio',
            mediaUrl: url,
            mediaFilename: speech.fileName,
            mediaMimeType: speech.mimeType,
            whatsappMessageId: extractMessageId(raw),
            sentBy: 'ai',
          });
          return;
        }
      } catch (err) {
        console.error('Voice reply failed, sending text instead:', err);
      }
    }
    await sendBotReply(tenantId, service, lead, conv, answer, 'ai');
  };

  // Tenant automation rules: keyword -> canned reply, handoff, or send requirements.
  // Placeholders {first_name} and {business} are supported in responses.
  if (text) {
    const rules = normalizeBotRules(settings?.bot_rules).filter((r) => r.enabled);
    const rule = rules.find((r) => textLower.includes(r.keyword));
    if (rule) {
      let response = rule.response;
      if (response && (response.includes('{first_name}') || response.includes('{business}'))) {
        const tenantRes = await pool
          .query('SELECT name FROM tenants WHERE id = $1', [tenantId])
          .catch(() => ({ rows: [] as any[] }));
        response = renderTemplate(response, {
          first_name: String(lead.full_name || '').trim().split(/\s+/)[0] || '',
          business: tenantRes.rows[0]?.name || '',
        });
      }
      if (rule.action === 'handoff') {
        await handOffToHuman(
          response || 'Thanks for letting me know. I have passed this to a team member who will take over from here.',
          `Automation rule matched keyword "${rule.keyword}"`
        );
        return;
      }
      if (rule.action === 'requirements') {
        if (response) await sendBotReply(tenantId, service, lead, conv, response);
        await autoSendRequirements(tenantId, service, lead, conv, settings);
        return;
      }
      if (response) {
        await sendBotReply(tenantId, service, lead, conv, response);
        return;
      }
      // Rule matched but has no response or action: fall through to normal handling.
    }

    const handoffKeywords = normalizeHandoffKeywords(settings?.bot_handoff_keywords);
    if (handoffKeywords.some((k) => textLower.includes(k))) {
      await handOffToHuman(
        'Thanks for letting me know. I have passed this to a team member who will take over from here.',
        'Lead message matched a handover keyword'
      );
      return;
    }
  }

  const isCollecting = COLLECTION_STATUSES.includes(lead.status);

  if (isCollecting) {
    const defs = collectDefs(settings);
    let nextDef = missingFieldDef(lead, defs);

    // First contact: greet the lead, but do not throw away a substantive first
    // message (a name, product, or question). Greetings and attachments get the
    // full welcome prompt; anything else gets the greeting and is processed below.
    if (!hasBotReplied) {
      if (nextDef && (!text || isGreeting(text))) {
        await sendBotReply(tenantId, service, lead, conv, buildWelcomeMessage(settings, nextDef));
        return;
      }
      // A substantive first message goes straight to the AI, which greets and
      // answers in one reply. Sending a canned hello first made the bot send
      // two messages back to back and feel robotic. The canned welcome is only
      // the fallback when no AI provider is configured.
      if (!aiReady) {
        await sendBotReply(tenantId, service, lead, conv, baseWelcomeMessage(settings));
      }
    }

    // Every field is already present (e.g. a manually created lead who wrote in).
    if (!nextDef) {
      await qualifyAndSend('Thanks! Let me gather the relevant information for you. One moment please...');
      return;
    }

    // The lead sent an attachment with no text while we are still collecting details.
    if (!text) {
      await sendBotReply(
        tenantId,
        service,
        lead,
        conv,
        `Thanks for sending that! I can only read text here. ${fieldPromptFor(nextDef)}`
      );
      return;
    }

    if (isGreeting(text)) {
      await sendBotReply(tenantId, service, lead, conv, `Hi there! 😊 ${fieldPromptFor(nextDef)}`);
      return;
    }

    // Field extraction: one free-text message can provide several details at once
    // ("I'm Jane, email x@y.com, interested in loans"). Valid values are saved
    // immediately; questions still get an AI answer below with the updated field.
    if (extractEnabled && shouldRunExtraction(text)) {
      const extracted = await extractLeadFields({ tenantId, settings, userMessage: text, fields: defs });
      const saved: CollectFieldDef[] = [];
      for (const def of defs) {
        const value = extracted[def.key];
        if (value && !fieldValue(lead, def) && (await persistFieldValue(tenantId, lead, def, value))) {
          saved.push(def);
        }
      }
      if (saved.length > 0 && !looksLikeQuestion(text)) {
        await ackAndAskNext(saved);
        return;
      }
      nextDef = missingFieldDef(lead, defs);
      if (!nextDef) {
        await qualifyAndSend('Thanks! Let me gather the relevant information for you. One moment please...');
        return;
      }
    }

    // Let the lead ask questions mid-way instead of saving the question as their name/email/etc.
    if (looksLikeQuestion(text)) {
      if (aiReady) {
        const label = nextDef.label.toLowerCase();
        const answer = await answerWithAssistant(
          text,
          `The lead is still in onboarding and has not yet provided their ${label}. First briefly answer their question using the business information. Then gently ask them for their ${label} again. Do not save or assume their ${label}. Do not invent details.`
        );
        await sendAiReply(answer);
      } else {
        await sendBotReply(
          tenantId,
          service,
          lead,
          conv,
          `I'd be happy to help with that! A member of our team will answer your question shortly. In the meantime, ${lowerFirst(fieldPromptFor(nextDef))}`
        );
      }
      return;
    }

    // Deterministic save of the awaited field (extraction above covers free-text cases).
    const savedOk = await persistFieldValue(tenantId, lead, nextDef, text);
    if (!savedOk) {
      const retry =
        nextDef.key === 'email'
          ? "That doesn't look like a valid email. Could you please share a valid email address?"
          : nextDef.key === 'full_name'
            ? 'Please tell me your full name so I can help you.'
            : nextDef.key === 'location'
              ? 'Please share your location as a city and country.'
              : fieldPromptFor(nextDef);
      await sendBotReply(tenantId, service, lead, conv, retry);
      return;
    }
    await ackAndAskNext([nextDef]);
    return;
  }

  // Already qualified / in follow-up: keep lead details current when the lead
  // corrects or adds information, then use the AI assistant with memory.
  if (extractEnabled && text && shouldRunExtraction(text)) {
    const defs = collectDefs(settings);
    const extracted = await extractLeadFields({ tenantId, settings, userMessage: text, fields: defs });
    for (const def of defs) {
      const value = extracted[def.key];
      if (value && value !== fieldValue(lead, def)) {
        await persistFieldValue(tenantId, lead, def, value);
      }
    }
  }

  const userMessage = text || '[The lead sent an attachment or media message.]';
  const answer = await answerWithAssistant(userMessage);
  if (aiReady) {
    await sendAiReply(answer);
  } else {
    await sendBotReply(tenantId, service, lead, conv, answer, 'bot');
  }
}

// Kept for backwards compatibility with any external import.
export async function getAIFallbackResponse(tenantId: string, lead: any, text: string, settings: any) {
  return getAIResponse({ tenantId, lead, userMessage: text, settings });
}

void TERMINAL_OR_OPTED_OUT;
