import axios from 'axios';
import pool from '../db/connection';
import { getTenantSettings } from '../routes/settings';

export interface WhatsAppMessage {
  to: string;
  type: 'text' | 'image' | 'document' | 'template';
  content?: string;
  mediaUrl?: string;
  filename?: string;
  caption?: string;
  templateName?: string;
  templateParams?: Record<string, string>;
}

export const META_GRAPH_VERSION = 'v21.0';

// Meta returns the id of a sent message as messages[0].id. Save it with the reply.
export function extractMessageId(res: any): string | null {
  return res?.messages?.[0]?.id || res?.key?.id || res?.id || null;
}

// Meta expects digits only, with the country code and no plus sign.
export function toMetaNumber(raw: string): string {
  return (raw || '').replace(/[^0-9]/g, '');
}

export class WhatsAppService {
  private provider: string;
  private apiUrl: string;
  private apiKey: string;
  private instanceName: string;
  private connectionType: string;
  private phoneNumberId: string;
  private accessToken: string;

  constructor(settings: any) {
    this.provider = settings.whatsapp_provider || 'evolution';
    this.apiUrl = (settings.whatsapp_api_url || '').replace(/\/$/, '');
    this.apiKey = settings.whatsapp_api_key || '';
    this.instanceName = settings.whatsapp_instance_name || '';
    this.connectionType = settings.whatsapp_connection_type || 'cloud_api';
    this.phoneNumberId = settings.whatsapp_phone_number_id || '';
    this.accessToken = settings.whatsapp_access_token || '';
  }

  private headers() {
    return {
      'Content-Type': 'application/json',
      'apikey': this.apiKey,
    };
  }

  private get isMeta() {
    return this.provider === 'meta_cloud';
  }

  // Direct call to Meta's WhatsApp Cloud API.
  private async metaSend(payload: Record<string, any>): Promise<any> {
    if (!this.phoneNumberId || !this.accessToken) {
      throw new Error('Meta Phone Number ID or Access Token is missing');
    }
    const url = `https://graph.facebook.com/${META_GRAPH_VERSION}/${this.phoneNumberId}/messages`;
    const res = await axios.post(url, payload, {
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.accessToken}` },
      timeout: 30000,
    });
    return res.data;
  }

  // Send text message
  async sendText(to: string, text: string): Promise<any> {
    try {
      if (this.isMeta) {
        return await this.metaSend({
          messaging_product: 'whatsapp',
          to: toMetaNumber(to),
          type: 'text',
          text: { body: text },
        });
      }
      const url = `${this.apiUrl}/message/sendText/${this.instanceName}`;
      const res = await axios.post(url, {
        number: to,
        text,
      }, { headers: this.headers(), timeout: 30000 });
      return res.data;
    } catch (err: any) {
      console.error('WhatsApp sendText error:', err.response?.data || err.message);
      throw err;
    }
  }

  // Send media (image/document)
  async sendMedia(to: string, mediaUrl: string, type: 'image' | 'document', caption?: string, filename?: string): Promise<any> {
    try {
      if (this.isMeta) {
        return await this.metaSend({
          messaging_product: 'whatsapp',
          to: toMetaNumber(to),
          type,
          [type]: { link: mediaUrl, ...(caption ? { caption } : {}), ...(filename && type === 'document' ? { filename } : {}) },
        });
      }
      const url = `${this.apiUrl}/message/sendMedia/${this.instanceName}`;
      const res = await axios.post(url, {
        number: to,
        mediatype: type,
        media: mediaUrl,
        caption: caption || '',
        fileName: filename,
      }, { headers: this.headers(), timeout: 30000 });
      return res.data;
    } catch (err: any) {
      console.error('WhatsApp sendMedia error:', err.response?.data || err.message);
      throw err;
    }
  }

  // Send template message (for Cloud API)
  async sendTemplate(to: string, templateName: string, params: Record<string, string> = {}): Promise<any> {
    try {
      if (this.isMeta) {
        return await this.metaSend({
          messaging_product: 'whatsapp',
          to: toMetaNumber(to),
          type: 'template',
          template: {
            name: templateName,
            language: { code: 'en_US' },
            components: [{ type: 'body', parameters: Object.values(params).map((value) => ({ type: 'text', text: value })) }],
          },
        });
      }
      const url = `${this.apiUrl}/message/sendTemplate/${this.instanceName}`;
      const res = await axios.post(url, {
        number: to,
        name: templateName,
        components: [
          {
            type: 'body',
            parameters: Object.entries(params).map(([key, value]) => ({
              type: 'text',
              text: value,
            })),
          },
        ],
      }, { headers: this.headers(), timeout: 30000 });
      return res.data;
    } catch (err: any) {
      console.error('WhatsApp sendTemplate error:', err.response?.data || err.message);
      throw err;
    }
  }

  // Send a full message object
  async sendMessage(msg: WhatsAppMessage): Promise<any> {
    switch (msg.type) {
      case 'text':
        return this.sendText(msg.to, msg.content || '');
      case 'image':
        return this.sendMedia(msg.to, msg.mediaUrl!, 'image', msg.caption);
      case 'document':
        return this.sendMedia(msg.to, msg.mediaUrl!, 'document', msg.caption, msg.filename);
      case 'template':
        return this.sendTemplate(msg.to, msg.templateName!, msg.templateParams);
      default:
        throw new Error(`Unknown message type: ${msg.type}`);
    }
  }

  // Get instance status
  async getStatus(): Promise<any> {
    try {
      if (this.isMeta) {
        if (!this.phoneNumberId || !this.accessToken) {
          return { state: 'error', error: 'Meta Phone Number ID or Access Token is missing' };
        }
        const url = `https://graph.facebook.com/${META_GRAPH_VERSION}/${this.phoneNumberId}?fields=display_phone_number,verified_name`;
        const res = await axios.get(url, {
          headers: { Authorization: `Bearer ${this.accessToken}` },
          timeout: 15000,
        });
        return { state: 'open', provider: 'meta_cloud', ...res.data };
      }
      const url = `${this.apiUrl}/instance/connectionState/${this.instanceName}`;
      const res = await axios.get(url, { headers: this.headers(), timeout: 15000 });
      return res.data;
    } catch (err: any) {
      return { state: 'error', error: err.response?.data?.error?.message || err.message };
    }
  }

  // Create instance (for setup wizard)
  async createInstance(instanceName: string, webhookUrl: string): Promise<any> {
    try {
      const url = `${this.apiUrl}/instance/create`;
      const res = await axios.post(url, {
        instanceName,
        qrcode: true,
        integration: this.connectionType === 'cloud_api' ? 'WHATSAPP-CLOUD' : 'WHATSAPP-BAILEYS',
        webhook: {
          url: webhookUrl,
          byEvents: true,
          base64: false,
          events: ['MESSAGES_UPSERT', 'CONNECTION_UPDATE', 'QRCODE_UPDATED'],
        },
      }, { headers: this.headers(), timeout: 30000 });
      return res.data;
    } catch (err: any) {
      console.error('Create instance error:', err.response?.data || err.message);
      throw err;
    }
  }
}

// Factory function
export async function getWhatsAppService(tenantId: string): Promise<WhatsAppService | null> {
  const settings = await getTenantSettings(tenantId);
  if (!settings) return null;

  if ((settings.whatsapp_provider || 'evolution') === 'meta_cloud') {
    if (!settings.whatsapp_phone_number_id || !settings.whatsapp_access_token) return null;
    return new WhatsAppService(settings);
  }

  if (!settings.whatsapp_api_url || !settings.whatsapp_api_key || !settings.whatsapp_instance_name) {
    return null;
  }
  return new WhatsAppService(settings);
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
            imageMessage: m.image,
            documentMessage: m.document,
          },
        });
      }
    }
  }
  return out;
}

export function isMetaWebhook(payload: any): boolean {
  return payload?.object === 'whatsapp_business_account';
}

// Process incoming WhatsApp message
export async function handleIncomingMessage(tenantId: string, payload: any): Promise<void> {
  try {
    if (isMetaWebhook(payload)) {
      const metaMessages = normalizeMetaWebhook(payload);
      if (metaMessages.length === 0) return;
      for (const msg of metaMessages) {
        await processOneMessage(tenantId, msg);
      }
      return;
    }

    const data = payload.data || payload;
    const messages = Array.isArray(data.messages) ? data.messages : [data];

    for (const msg of messages) {
      await processOneMessage(tenantId, msg);
    }
  } catch (err) {
    console.error('Handle incoming message error:', err);
  }
}

// Handle one inbound message: find or create the lead, store the message, then run the bot.
async function processOneMessage(tenantId: string, msg: any): Promise<void> {
  try {
      const remoteJid = msg.key?.remoteJid || msg.from;
      if (!remoteJid || remoteJid.includes('@g.us')) return; // skip groups

      const phone = remoteJid.replace('@s.whatsapp.net', '').replace('@c.us', '');
      const messageText = msg.message?.conversation || msg.message?.extendedTextMessage?.text || msg.body || '';
      const messageId = msg.key?.id || msg.id;

      // Skip if no text
      if (!messageText && !msg.message?.imageMessage && !msg.message?.documentMessage) return;

      // Meta sends the same webhook again when the answer is slow. Do not answer twice.
      if (messageId) {
        const seen = await pool.query(
          'SELECT 1 FROM messages WHERE tenant_id = $1 AND whatsapp_message_id = $2 LIMIT 1',
          [tenantId, messageId]
        );
        if (seen.rows.length > 0) return;
      }

      // Find or create lead
      let leadRes = await pool.query('SELECT * FROM leads WHERE tenant_id = $1 AND phone = $2', [tenantId, phone]);
      let lead: any;

      if (leadRes.rows.length === 0) {
        // Create new lead
        const insertRes = await pool.query(
          `INSERT INTO leads (tenant_id, phone, source, status, consent_given, consent_at, first_contact_at)
           VALUES ($1, $2, 'whatsapp', 'new', true, NOW(), NOW()) RETURNING *`,
          [tenantId, phone]
        );
        lead = insertRes.rows[0];

        await pool.query(
          `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description)
           VALUES ($1, $2, 'lead_created', 'New lead from WhatsApp')`,
          [tenantId, lead.id]
        );
      } else {
        lead = leadRes.rows[0];
      }

      // Handle opt-out
      const settings = await getTenantSettings(tenantId);
      const optoutKeywords = settings?.optout_keywords || ['stop', 'unsubscribe'];
      const lowerText = messageText.toLowerCase();
      if (optoutKeywords.some((k: string) => lowerText.includes(k.toLowerCase()))) {
        await pool.query(
          `UPDATE leads SET opted_out = true, opted_out_at = NOW(), status = 'opted_out', last_activity_at = NOW() WHERE id = $1`,
          [lead.id]
        );
        // Cancel pending follow-ups
        await pool.query(
          `UPDATE follow_ups SET status = 'cancelled' WHERE lead_id = $1 AND status = 'pending'`,
          [lead.id]
        );
        await sendAutoReply(tenantId, phone, 'You have been unsubscribed. You will no longer receive messages from us. Reply START to re-subscribe.');
        return;
      }

      // Find or create conversation
      let convRes = await pool.query(
        'SELECT * FROM conversations WHERE lead_id = $1 AND tenant_id = $2 AND status != $3 ORDER BY created_at DESC LIMIT 1',
        [lead.id, tenantId, 'closed']
      );
      let conv: any;
      if (convRes.rows.length === 0) {
        const insertConv = await pool.query(
          `INSERT INTO conversations (tenant_id, lead_id, whatsapp_chat_id, status) VALUES ($1, $2, $3, 'open') RETURNING *`,
          [tenantId, lead.id, remoteJid]
        );
        conv = insertConv.rows[0];
      } else {
        conv = convRes.rows[0];
      }

      // Save inbound message
      await pool.query(
        `INSERT INTO messages (tenant_id, conversation_id, lead_id, direction, message_type, content, whatsapp_message_id, sent_by)
         VALUES ($1, $2, $3, 'inbound', 'text', $4, $5, 'bot')`,
        [tenantId, conv.id, lead.id, messageText, messageId]
      );

      // Update conversation
      await pool.query(
        'UPDATE conversations SET last_message_at = NOW(), unread_count = unread_count + 1 WHERE id = $1',
        [conv.id]
      );

      // Update lead last activity
      await pool.query('UPDATE leads SET last_activity_at = NOW() WHERE id = $1', [lead.id]);

      // Cancel pending follow-ups (prospect responded)
      await pool.query(
        `UPDATE follow_ups SET status = 'cancelled' WHERE lead_id = $1 AND status = 'pending'`,
        [lead.id]
      );

      // Has the bot already answered this lead? The first reply is always the welcome message.
      const outRes = await pool.query(
        "SELECT COUNT(*)::int AS c FROM messages WHERE conversation_id = $1 AND direction = 'outbound'",
        [conv.id]
      );
      const isFirstMessage = (outRes.rows[0]?.c || 0) === 0;

      // Process with AI / bot logic
      await processLeadMessage(tenantId, lead, conv, messageText, settings, isFirstMessage);
  } catch (err) {
    console.error('Handle incoming message error:', err);
  }
}

async function sendAutoReply(tenantId: string, phone: string, text: string) {
  const service = await getWhatsAppService(tenantId);
  if (service) {
    try {
      await service.sendText(phone, text);
    } catch (e) {
      console.error('Auto reply error:', e);
    }
  }
}

// Process lead message with state machine + AI
async function processLeadMessage(tenantId: string, lead: any, conv: any, text: string, settings: any, isFirstMessage = false) {
  const service = await getWhatsAppService(tenantId);
  // Documents are queued here and sent after the reply, so they keep the right order.
  let pendingDocs: (() => Promise<void>) | null = null;

  const lowerText = text.toLowerCase().trim();

  // State machine for lead collection
  let reply = '';
  let newStatus = lead.status;

  // If lead is new or being collected, continue collection
  if (['new', 'contacted', 'info_collected'].includes(lead.status)) {
    if (!lead.full_name) {
      // First answer is the welcome message, so a greeting like "hi" is not saved as the name.
      if (isFirstMessage) {
        reply = settings?.welcome_message || 'Hello! Welcome! 👋\n\nI\'m here to help you. To get started, could you please tell me your full name?';
      } else
      // Ask for name
      if (text.length > 1 && !text.includes('@')) {
        // Treat as name
        await pool.query('UPDATE leads SET full_name = $1, status = $2, last_activity_at = NOW() WHERE id = $3', [text, 'info_collected', lead.id]);
        reply = `Nice to meet you, ${text}! 😊\n\nCould you please share your email address so we can send you more information?`;
        newStatus = 'info_collected';
      } else {
        reply = settings?.welcome_message || 'Hello! Welcome! 👋\n\nI\'m here to help you. To get started, could you please tell me your full name?';
      }
    } else if (!lead.email) {
      // Validate email
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (emailRegex.test(text)) {
        await pool.query('UPDATE leads SET email = $1, last_activity_at = NOW() WHERE id = $2', [text, lead.id]);
        reply = `Thank you! 📧\n\nCould you please share your location (city/country)?`;
      } else {
        reply = 'That doesn\'t look like a valid email. Could you please share a valid email address?';
      }
    } else if (!lead.location) {
      await pool.query('UPDATE leads SET location = $1, last_activity_at = NOW() WHERE id = $2', [text, lead.id]);
      reply = `Great! 📍\n\nWhat product or service are you interested in?`;
    } else if (!lead.product_interest) {
      await pool.query('UPDATE leads SET product_interest = $1, status = $2, last_activity_at = NOW() WHERE id = $3', [text, 'qualified', lead.id]);
      reply = `Excellent choice! 🎯\n\nLet me gather the relevant requirements and send them to you. One moment please...`;
      newStatus = 'qualified';

      // Auto-send requirements
      pendingDocs = async () => {
        try {
          const reqRes = await pool.query(
            `SELECT * FROM requirements WHERE tenant_id = $1 AND is_active = true ORDER BY sort_order`,
            [tenantId]
          );
          const relevant = reqRes.rows.filter((r: any) =>
            !r.applies_to_products || r.applies_to_products.length === 0 ||
            r.applies_to_products.includes(text)
          );

          const waService = await getWhatsAppService(tenantId);

          // Save each file or text we send, with the WhatsApp message id Meta returns.
          const recordSent = async (res: any, content: string) => {
            await pool.query(
              `INSERT INTO messages (tenant_id, conversation_id, lead_id, direction, message_type, content, whatsapp_message_id, sent_by)
               VALUES ($1, $2, $3, 'outbound', 'text', $4, $5, 'bot')`,
              [tenantId, conv.id, lead.id, content, extractMessageId(res)]
            );
          };

          if (relevant.length > 0) {
            if (waService) {
              for (const r of relevant) {
                if (r.file_url) {
                  const fullUrl = r.file_url.startsWith('http') ? r.file_url : `${process.env.BASE_URL || ''}${r.file_url}`;
                  const res = await waService.sendMedia(lead.phone, fullUrl, r.file_mime_type?.startsWith('image') ? 'image' : 'document', r.title, r.file_name);
                  await recordSent(res, `📄 ${r.title}`);
                } else if (r.external_link) {
                  const body = `📄 ${r.title}\n${r.description || ''}\n\nLink: ${r.external_link}`;
                  await recordSent(await waService.sendText(lead.phone, body), body);
                } else if (r.description) {
                  const body = `📄 ${r.title}\n${r.description}`;
                  await recordSent(await waService.sendText(lead.phone, body), body);
                }
                await pool.query(
                  `INSERT INTO lead_requirements (tenant_id, lead_id, requirement_id, sent_via) VALUES ($1,$2,$3,'whatsapp') ON CONFLICT DO NOTHING`,
                  [tenantId, lead.id, r.id]
                );
              }
              await pool.query(
                `UPDATE leads SET status = 'requirements_sent', requirements_sent_at = NOW(), last_activity_at = NOW() WHERE id = $1`,
                [lead.id]
              );
              const closing = `\n✅ I've sent you all the relevant information. Do you have any questions about what was shared?\n\nFeel free to ask anything!`;
              await recordSent(await waService.sendText(lead.phone, closing), closing);
            }
          } else {
            const body = 'I don\'t have specific documents for that yet, but I\'ll connect you with our team for more details. Is there anything else I can help with?';
            const res = await waService?.sendText(lead.phone, body);
            if (waService) await recordSent(res, body);
          }
        } catch (e) {
          console.error('Auto-send requirements error:', e);
        }
      };
    } else {
      // All info collected - use AI
      reply = await getAIResponse(tenantId, lead, text, settings);
    }
  } else {
    // Lead has info - use AI for general questions
    reply = await getAIResponse(tenantId, lead, text, settings);
  }

  if (reply) {
    // Keep the WhatsApp message id Meta returns, so every reply can be traced.
    let waId: string | null = null;
    if (service) {
      try {
        const sent = await service.sendText(lead.phone, reply);
        waId = extractMessageId(sent);
      } catch (e) { console.error('Send reply error:', e); }
    }

    // Save outbound message
    await pool.query(
      `INSERT INTO messages (tenant_id, conversation_id, lead_id, direction, message_type, content, whatsapp_message_id, sent_by)
       VALUES ($1, $2, $3, 'outbound', 'text', $4, $5, 'bot')`,
      [tenantId, conv.id, lead.id, reply, waId]
    );

    await pool.query(
      `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description)
       VALUES ($1, $2, 'bot_reply', $3)`,
      [tenantId, lead.id, reply.substring(0, 200)]
    );
  }

  if (pendingDocs) {
    await pendingDocs();
    pendingDocs = null;
  }
}

async function getAIResponse(tenantId: string, lead: any, userMessage: string, settings: any): Promise<string> {
  if (!settings?.ai_api_key) {
    return "Thank you for your message! A member of our team will get back to you shortly.";
  }

  try {
    // Use a short timeout so the bot doesn't wait forever if the AI service is slow.
    const timeout = setTimeout(() => {}, 8000);
    const OpenAI = (await import('openai')).default;
    const client = new OpenAI({
      apiKey: settings.ai_api_key,
      baseURL: settings.ai_api_url || undefined,
    });

    const systemPrompt = settings.ai_system_prompt || `You are a professional sales assistant. You help prospects learn about our products and services. 
Never invent prices, requirements, or company policies. If you don't know something, say so and offer to connect them with a human representative.
Be helpful, professional, and concise.`;

    const context = `Lead info: Name: ${lead.full_name || 'Unknown'}, Email: ${lead.email || 'Not provided'}, Location: ${lead.location || 'Not provided'}, Product interest: ${lead.product_interest || 'Not specified'}`;

    // Race the AI call against the timeout.
    const completionPromise = client.chat.completions.create({
      model: settings.ai_model || 'gpt-4o-mini',
      messages: [
        { role: 'system', content: `${systemPrompt}\n\n${context}` },
        { role: 'user', content: userMessage },
      ],
      temperature: parseFloat(settings.ai_temperature || '0.7'),
      max_tokens: parseInt(settings.ai_max_tokens || '500'),
    });
    const result = await Promise.race([completionPromise, new Promise((_, reject) => setTimeout(reject, 8000))]);
    clearTimeout(timeout);

    return result.choices[0]?.message?.content || "I'm sorry, I couldn't process that. Let me connect you with a team member.";
  } catch (err: any) {
    console.error('AI response error:', err.message);
    return "Thank you for your message! I've noted your question and a team member will respond shortly.";
  }
}
