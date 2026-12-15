import pool from '../db/connection';
import {
  getWhatsAppService,
  WhatsAppService,
  extractMessageId,
  providerErrorMessage,
} from './whatsapp-client';
import { getTenantSettings } from './tenant-settings';
import { sendRequirementsToLead, logOutboundMessage } from './delivery';
import { getAIResponse } from './ai';
import { scheduleLeadFollowUps } from './followup';
import { normalizePhone } from '../utils/phone';
import type { WhatsAppMessage } from './whatsapp-client';

// Keep the old import path working for routes/services that expect these helpers here.
export { WhatsAppService, getWhatsAppService, extractMessageId, META_GRAPH_VERSION, toMetaNumber } from './whatsapp-client';
export type { WhatsAppMessage };

const COLLECTION_STATUSES = ['new', 'contacted', 'info_collected'];
const TERMINAL_OR_OPTED_OUT = ['opted_out'];

type CollectField = 'full_name' | 'email' | 'location' | 'product_interest';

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

function fieldKey(field: CollectField): string {
  if (field === 'full_name') return 'name';
  if (field === 'email') return 'email';
  if (field === 'location') return 'location';
  return 'product';
}

function fieldPrompt(field: CollectField): string {
  switch (field) {
    case 'full_name':
      return 'Could you please tell me your full name?';
    case 'email':
      return 'Could you please share your email address so we can send you more information?';
    case 'location':
      return 'Could you please share your location (city/country)?';
    default:
      return 'What product or service are you interested in?';
  }
}

function missingField(lead: any): CollectField | null {
  if (!lead.full_name || !String(lead.full_name).trim()) return 'full_name';
  if (!lead.email || !String(lead.email).trim()) return 'email';
  if (!lead.location || !String(lead.location).trim()) return 'location';
  if (!lead.product_interest || !String(lead.product_interest).trim()) return 'product_interest';
  return null;
}

function baseWelcomeMessage(settings: any): string {
  return String(settings?.welcome_message || '').trim() || "Hello! Welcome! 👋\n\nI'm here to help you.";
}

function buildWelcomeMessage(settings: any, nextField: CollectField): string {
  const base = baseWelcomeMessage(settings);
  const keyword = fieldKey(nextField);
  if (base.toLowerCase().includes(keyword)) return base;
  return `${base}\n\nTo get started, ${lowerFirst(fieldPrompt(nextField))}`;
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

function extractInbound(msg: any) {
  const remoteJid = String(msg?.key?.remoteJid || msg?.from || '');
  const fromMe = Boolean(msg?.key?.fromMe);
  const isGroup = remoteJid.includes('@g.us') || remoteJid === 'status@broadcast';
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
  let messageType = 'text';
  let mediaMimeType: string | null = null;
  let mediaFilename: string | null = null;

  if (image) {
    messageType = 'image';
    mediaMimeType = image.mimetype || null;
    if (!text) text = image.caption || '';
  } else if (doc) {
    messageType = 'document';
    mediaMimeType = doc.mimetype || null;
    mediaFilename = doc.fileName || doc.title || null;
    if (!text) text = doc.caption || '';
  }

  text = String(text || '').trim();
  const placeholder = messageType === 'image'
    ? '[Image]'
    : messageType === 'document'
      ? `[Document${mediaFilename ? `: ${mediaFilename}` : ''}]`
      : '';

  return {
    remoteJid,
    phone,
    fromMe,
    isGroup,
    messageId,
    text,
    displayText: text || placeholder,
    messageType,
    mediaMimeType,
    mediaFilename,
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
  if (inbound.fromMe || inbound.isGroup || !inbound.phone || inbound.phone.length < 6) return;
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
  await pool.query(
    `INSERT INTO messages
       (tenant_id, conversation_id, lead_id, direction, message_type, content, media_filename, media_mime_type, whatsapp_message_id, sent_by)
     VALUES ($1, $2, $3, 'inbound', $4, $5, $6, $7, $8, 'system')`,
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

  await pool.query(
    'UPDATE conversations SET last_message_at = NOW(), unread_count = unread_count + 1 WHERE id = $1',
    [conv.id]
  );
  await pool.query('UPDATE leads SET last_activity_at = NOW() WHERE id = $1 AND tenant_id = $2', [lead.id, tenantId]);

  const settings = (await getTenantSettings(tenantId)) || {};
  const service = await getWhatsAppService(tenantId);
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

// Main bot logic: guided collection with interruption handling, then AI conversation.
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
  const isCollecting = COLLECTION_STATUSES.includes(lead.status);

  if (isCollecting) {
    let nextField = missingField(lead);

    // First contact: greet the lead, but do not throw away a substantive first
    // message (a name, product, or question). Greetings and attachments get the
    // full welcome prompt; anything else gets the greeting and is processed below.
    if (!hasBotReplied) {
      if (nextField && (!text || isGreeting(text))) {
        await sendBotReply(tenantId, service, lead, conv, buildWelcomeMessage(settings, nextField));
        return;
      }
      await sendBotReply(tenantId, service, lead, conv, baseWelcomeMessage(settings));
    }

    // Every field is already present (e.g. a manually created lead who wrote in).
    if (!nextField) {
      await pool.query(
        "UPDATE leads SET status = 'qualified', last_activity_at = NOW() WHERE id = $1 AND tenant_id = $2",
        [lead.id, tenantId]
      );
      lead.status = 'qualified';
      await sendBotReply(
        tenantId,
        service,
        lead,
        conv,
        'Thanks! Let me gather the relevant information for you. One moment please...'
      );
      await autoSendRequirements(tenantId, service, lead, conv, settings);
      return;
    }

    // The lead sent an attachment with no text while we are still collecting details.
    if (!text) {
      await sendBotReply(
        tenantId,
        service,
        lead,
        conv,
        `Thanks for sending that! I can only read text here. ${fieldPrompt(nextField)}`
      );
      return;
    }

    if (isGreeting(text)) {
      await sendBotReply(
        tenantId,
        service,
        lead,
        conv,
        `Hi there! 😊 ${fieldPrompt(nextField)}`
      );
      return;
    }

    // Let the lead ask questions mid-way instead of saving the question as their name/email/etc.
    if (looksLikeQuestion(text)) {
      if (settings?.ai_api_key) {
        const label = nextField.replace(/_/g, ' ');
        const answer = await getAIResponse({
          tenantId,
          lead,
          conversationId: conv.id,
          userMessage: text,
          settings,
          extraInstruction: `The lead is still in onboarding and has not yet provided their ${label}. First briefly answer their question using the business information. Then gently ask them for their ${label} again. Do not save or assume their ${label}. Do not invent details.`,
        });
        await sendBotReply(tenantId, service, lead, conv, answer, 'ai');
      } else {
        await sendBotReply(
          tenantId,
          service,
          lead,
          conv,
          `I'd be happy to help with that! A member of our team will answer your question shortly. In the meantime, ${lowerFirst(fieldPrompt(nextField))}`
        );
      }
      return;
    }

    if (nextField === 'full_name') {
      const value = text.replace(/\s+/g, ' ').trim();
      if (value.length < 2 || value.length > 100 || value.includes('@') || /^https?:\/\//i.test(value) || !/\p{L}/u.test(value)) {
        await sendBotReply(tenantId, service, lead, conv, 'Please tell me your full name so I can help you.');
        return;
      }
      await pool.query(
        "UPDATE leads SET full_name = $1, status = CASE WHEN status IN ('new','contacted') THEN 'info_collected' ELSE status END, last_activity_at = NOW() WHERE id = $2 AND tenant_id = $3",
        [value, lead.id, tenantId]
      );
      lead.full_name = value;
      lead.status = 'info_collected';
      await sendBotReply(
        tenantId,
        service,
        lead,
        conv,
        `Nice to meet you, ${value}! 😊\n\nCould you please share your email address so we can send you more information?`
      );
      return;
    }

    if (nextField === 'email') {
      const value = text.trim();
      const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value) && value.length <= 254;
      if (!validEmail) {
        await sendBotReply(tenantId, service, lead, conv, "That doesn't look like a valid email. Could you please share a valid email address?");
        return;
      }
      await pool.query(
        'UPDATE leads SET email = $1, last_activity_at = NOW() WHERE id = $2 AND tenant_id = $3',
        [value, lead.id, tenantId]
      );
      lead.email = value;
      await sendBotReply(
        tenantId,
        service,
        lead,
        conv,
        'Thank you! 📧\n\nCould you please share your location (city/country)?'
      );
      return;
    }

    if (nextField === 'location') {
      const value = text.replace(/\s+/g, ' ').trim();
      if (value.length < 2 || value.length > 150) {
        await sendBotReply(tenantId, service, lead, conv, 'Please share your location as a city and country.');
        return;
      }
      await pool.query(
        'UPDATE leads SET location = $1, last_activity_at = NOW() WHERE id = $2 AND tenant_id = $3',
        [value, lead.id, tenantId]
      );
      lead.location = value;
      await sendBotReply(
        tenantId,
        service,
        lead,
        conv,
        'Great! 📍\n\nWhat product or service are you interested in?'
      );
      return;
    }

    // Product interest -> qualify the lead and send matching requirements.
    const product = text.replace(/\s+/g, ' ').trim().slice(0, 150);
    if (product.length < 2) {
      await sendBotReply(tenantId, service, lead, conv, 'What product or service are you interested in?');
      return;
    }
    await pool.query(
      "UPDATE leads SET product_interest = $1, status = 'qualified', last_activity_at = NOW() WHERE id = $2 AND tenant_id = $3",
      [product, lead.id, tenantId]
    );
    lead.product_interest = product;
    lead.status = 'qualified';
    await sendBotReply(
      tenantId,
      service,
      lead,
      conv,
      'Excellent choice! 🎯\n\nLet me gather the relevant requirements and send them to you. One moment please...'
    );
    await autoSendRequirements(tenantId, service, lead, conv, settings);
    return;
  }

  // Already qualified / in follow-up: use the AI assistant with conversation memory.
  const userMessage = text || '[The lead sent an attachment or media message.]';
  const answer = await getAIResponse({
    tenantId,
    lead,
    conversationId: conv.id,
    userMessage,
    settings,
  });
  await sendBotReply(tenantId, service, lead, conv, answer, settings?.ai_api_key ? 'ai' : 'bot');
}

// Kept for backwards compatibility with any external import.
export async function getAIFallbackResponse(tenantId: string, lead: any, text: string, settings: any) {
  return getAIResponse({ tenantId, lead, userMessage: text, settings });
}

void TERMINAL_OR_OPTED_OUT;
