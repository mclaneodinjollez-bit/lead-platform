import axios from 'axios';
import { getTenantSettings } from './tenant-settings';
import { evolutionTargetSync, getEvolutionTarget } from './platform-config';
import { normalizePhone } from '../utils/phone';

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

const EVOLUTION_EVENTS = ['MESSAGES_UPSERT', 'CONNECTION_UPDATE', 'QRCODE_UPDATED'];

// Evolution API returns the QR in slightly different shapes depending on version.
export function normalizeQrResponse(data: any): { base64: string | null; code: string | null; pairingCode: string | null } {
  const source = data?.qrcode && typeof data.qrcode === 'object' ? data.qrcode : data || {};
  const base64 = source.base64 ?? data?.base64 ?? null;
  const code = source.code ?? data?.code ?? null;
  const pairingCode = source.pairingCode ?? source.pairing_code ?? data?.pairingCode ?? data?.pairing_code ?? null;
  return {
    base64: typeof base64 === 'string' && base64.trim() ? base64.trim() : null,
    code: typeof code === 'string' && code.trim() ? code.trim() : null,
    pairingCode: typeof pairingCode === 'string' && pairingCode.trim() ? pairingCode.trim() : null,
  };
}

// Pull the WhatsApp Business Account (WABA) id out of a debug_token response.
export function extractWabaFromDebugToken(data: any): string | null {
  const scopes = data?.granular_scopes;
  if (!Array.isArray(scopes)) return null;
  for (const scope of scopes) {
    if (
      (scope?.scope === 'whatsapp_business_messaging' || scope?.scope === 'whatsapp_business_management') &&
      Array.isArray(scope.target_ids) &&
      scope.target_ids.length > 0
    ) {
      return String(scope.target_ids[0]);
    }
  }
  return null;
}

// Pick a phone number id from a /{waba}/phone_numbers payload (prefer verified).
export function pickPhoneNumberId(payload: any): string | null {
  const list = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload) ? payload : [];
  const chosen = list.find((p: any) => p?.verified_name) || list[0];
  return chosen?.id ? String(chosen.id) : null;
}

// Classify an Evolution reachability/auth failure for plain-language guidance.
export function classifyEvolutionCheckError(err: any): 'unauthorized' | 'unreachable' | 'unknown' {
  const status = err?.response?.status;
  if (status === 401 || status === 403) return 'unauthorized';
  const code = String(err?.code || '');
  const msg = String(err?.response?.data?.message || err?.response?.data?.error || err?.message || '');
  if (
    !err?.response ||
    ['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNABORTED', 'EAI_AGAIN'].includes(code) ||
    /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|Network Error|Failed to fetch/i.test(msg)
  ) {
    return 'unreachable';
  }
  return 'unknown';
}

// Evolution sometimes reports the owner as "2348012345678:12@s.whatsapp.net".
export function ownerPhoneNumber(value: any): string {
  const raw = String(value || '').split('@')[0].split(':')[0];
  return normalizePhone(raw).slice(0, 15);
}

// Meta returns the id of a sent message as messages[0].id. Save it with the reply.
export function extractMessageId(res: any): string | null {
  return res?.messages?.[0]?.id || res?.key?.id || res?.id || null;
}

// Meta expects digits only, with the country code and no plus sign.
export function toMetaNumber(raw: string): string {
  return normalizePhone(raw);
}

// Pull a useful error message out of an axios/provider error.
export function providerErrorMessage(err: any): string {
  return (
    err?.response?.data?.error?.message ||
    err?.response?.data?.message ||
    err?.response?.data?.error ||
    err?.message ||
    'The provider rejected the request'
  );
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
    // Platform-managed Evolution/QR server wins over a tenant-saved address,
    // which may point at an old tunnel that no longer exists. The address is
    // read from platform_config and can be changed without a redeploy.
    const platform = evolutionTargetSync();
    this.apiUrl = String(platform.url || settings.whatsapp_api_url || '').replace(/\/$/, '');
    this.apiKey = String(platform.key || settings.whatsapp_api_key || '');
    this.instanceName = settings.whatsapp_instance_name || '';
    this.connectionType = settings.whatsapp_connection_type || 'cloud_api';
    this.phoneNumberId = settings.whatsapp_phone_number_id || '';
    this.accessToken = settings.whatsapp_access_token || '';
  }

  get providerName(): string {
    return this.provider;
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

  // Best-effort "typing..." presence so customers see activity while the
  // assistant thinks. Never throws; failures are ignored.
  async sendTypingIndicator(to: string): Promise<any> {
    try {
      if (this.isMeta) {
        if (!this.phoneNumberId || !this.accessToken) return null;
        const url = `https://graph.facebook.com/${META_GRAPH_VERSION}/${this.phoneNumberId}/messages`;
        const res = await axios.post(
          url,
          { messaging_product: 'whatsapp', recipient_type: 'individual', status: 'typing', to: toMetaNumber(to) },
          { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.accessToken}` }, timeout: 5000 }
        );
        return res.data;
      }
      if (!this.apiUrl || !this.apiKey || !this.instanceName) return null;
      const url = `${this.apiUrl}/sendPresence/${encodeURIComponent(this.instanceName)}`;
      const res = await axios.post(
        url,
        { number: normalizePhone(to), presence: 'composing', delay: 5000 },
        { headers: this.headers(), timeout: 5000 }
      );
      return res.data;
    } catch {
      return null;
    }
  }

  // Send text message
  async sendText(to: string, text: string): Promise<any> {
    try {
      if (this.isMeta) {
        return await this.metaSend({
          messaging_product: 'whatsapp',
          to: toMetaNumber(to),
          type: 'text',
          text: { body: text, preview_url: false },
        });
      }
      const number = normalizePhone(to);
      const url = `${this.apiUrl}/message/sendText/${this.instanceName}`;
      const res = await axios.post(url, {
        number,
        text,
      }, { headers: this.headers(), timeout: 30000 });
      return res.data;
    } catch (err: any) {
      console.error('WhatsApp sendText error:', err.response?.data || err.message);
      throw err;
    }
  }

  // Send media (image/document)
  async sendMedia(to: string, mediaUrl: string, type: 'image' | 'document' | 'audio', caption?: string, filename?: string): Promise<any> {
    try {
      if (this.isMeta) {
        return await this.metaSend({
          messaging_product: 'whatsapp',
          to: toMetaNumber(to),
          type,
          [type]: { link: mediaUrl, ...(caption ? { caption } : {}), ...(filename && type === 'document' ? { filename } : {}) },
        });
      }
      const number = normalizePhone(to);
      const url = `${this.apiUrl}/message/sendMedia/${this.instanceName}`;
      const res = await axios.post(url, {
        number,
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
      const number = normalizePhone(to);
      const url = `${this.apiUrl}/message/sendTemplate/${this.instanceName}`;
      const res = await axios.post(url, {
        number,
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

  // Get instance status. Normalized so both providers expose state 'open' when connected.
  async getStatus(): Promise<any> {
    try {
      if (this.isMeta) {
        if (!this.phoneNumberId || !this.accessToken) {
          return { state: 'error', error: 'Meta Phone Number ID or Access Token is missing', provider: 'meta_cloud' };
        }
        const url = `https://graph.facebook.com/${META_GRAPH_VERSION}/${this.phoneNumberId}?fields=display_phone_number,verified_name`;
        const res = await axios.get(url, {
          headers: { Authorization: `Bearer ${this.accessToken}` },
          timeout: 15000,
        });
        return { state: 'open', provider: 'meta_cloud', ...res.data };
      }
      if (!this.apiUrl || !this.apiKey || !this.instanceName) {
        return { state: 'error', error: 'Evolution API URL, API key or instance name is missing', provider: 'evolution' };
      }
      const url = `${this.apiUrl}/instance/connectionState/${encodeURIComponent(this.instanceName)}`;
      const res = await axios.get(url, { headers: this.headers(), timeout: 15000 });
      const instance = res.data?.instance || res.data || {};
      const rawState = String(instance.state || res.data?.state || 'close').toLowerCase();
      const state = rawState === 'connected' || rawState === 'open' ? 'open' : rawState;
      const status: any = { ...res.data, state, provider: 'evolution', instance };

      if (state === 'open') {
        try {
          const found = await this.findInstance(this.instanceName);
          const record = found?.instance || found || {};
          status.owner = record.ownerJid || record.owner || instance.ownerJid || instance.owner || null;
          status.profileName = record.profileName || record.name || instance.profileName || null;
          status.phone_number = ownerPhoneNumber(status.owner) || null;
        } catch {
          // Connection is open; instance details are a nice-to-have.
        }
      }
      return status;
    } catch (err: any) {
      return { state: 'error', error: providerErrorMessage(err), provider: this.provider };
    }
  }

  // List instances (used by the setup pre-flight check: a successful response
  // proves the server is reachable and the API key is accepted).
  async listInstances(): Promise<any> {
    if (!this.apiUrl || !this.apiKey) throw new Error('Evolution API URL or API key is missing');
    const res = await axios.get(`${this.apiUrl}/instance/fetchInstances`, {
      headers: this.headers(),
      timeout: 15000,
    });
    return res.data;
  }

  // Find an instance by name (used to make setup safe to retry).
  async findInstance(name = this.instanceName): Promise<any | null> {
    if (!this.apiUrl || !this.apiKey || !name) return null;
    const res = await axios.get(`${this.apiUrl}/instance/fetchInstances`, {
      params: { instanceName: name },
      headers: this.headers(),
      timeout: 15000,
    });
    const list = Array.isArray(res.data) ? res.data : res.data ? [res.data] : [];
    return list.find((item: any) => {
      const itemName = item?.name || item?.instanceName || item?.instance?.instanceName;
      return itemName === name;
    }) || null;
  }

  // Create instance (for setup wizard). The webhook is configured at the same time.
  async createInstance(instanceName: string, webhookUrl: string): Promise<any> {
    try {
      const url = `${this.apiUrl}/instance/create`;
      const res = await axios.post(url, {
        instanceName,
        qrcode: true,
        integration: this.connectionType === 'cloud_api' ? 'WHATSAPP-CLOUD' : 'WHATSAPP-BAILEYS',
        webhook: {
          enabled: true,
          url: webhookUrl,
          byEvents: false,
          base64: false,
          events: EVOLUTION_EVENTS,
        },
        webhook_by_events: false,
        webhook_base64: false,
        events: EVOLUTION_EVENTS,
      }, { headers: this.headers(), timeout: 30000 });
      return res.data;
    } catch (err: any) {
      console.error('Create instance error:', err.response?.data || err.message);
      throw err;
    }
  }

  // Point an existing instance at our webhook (also works on reconnects).
  async setWebhook(webhookUrl: string): Promise<any> {
    const res = await axios.post(
      `${this.apiUrl}/webhook/set/${encodeURIComponent(this.instanceName)}`,
      {
        webhook: {
          enabled: true,
          url: webhookUrl,
          byEvents: false,
          base64: false,
          events: EVOLUTION_EVENTS,
        },
      },
      { headers: this.headers(), timeout: 15000 }
    );
    return res.data;
  }

  // Ask Evolution for a fresh pairing QR code.
  async connectInstance(): Promise<any> {
    const res = await axios.get(
      `${this.apiUrl}/instance/connect/${encodeURIComponent(this.instanceName)}`,
      { headers: this.headers(), timeout: 30000 }
    );
    return res.data;
  }

  // Link the number with an 8-digit pairing code instead of a QR image.
  async requestPairingCode(number: string): Promise<string> {
    const res = await axios.post(
      `${this.apiUrl}/instance/pairingCode/${encodeURIComponent(this.instanceName)}`,
      { number },
      { headers: this.headers(), timeout: 30000 }
    );
    const code =
      res.data?.pairingCode ?? res.data?.pairing_code ?? res.data?.code ?? res.data?.qrcode?.pairingCode ?? '';
    return String(code || '');
  }

  // Log out the linked WhatsApp session (keeps the instance so it can reconnect).
  async logoutInstance(): Promise<any> {
    const res = await axios.delete(
      `${this.apiUrl}/instance/logout/${encodeURIComponent(this.instanceName)}`,
      { headers: this.headers(), timeout: 15000 }
    );
    return res.data;
  }
}

// Factory function
export async function getWhatsAppService(tenantId: string): Promise<WhatsAppService | null> {
  const settings = await getTenantSettings(tenantId);
  if (!settings) return null;
  // Pull the current platform gateway address (it can change at any time).
  await getEvolutionTarget();

  if ((settings.whatsapp_provider || 'evolution') === 'meta_cloud') {
    if (!settings.whatsapp_phone_number_id || !settings.whatsapp_access_token) return null;
    return new WhatsAppService(settings);
  }

  if (!settings.whatsapp_api_url || !settings.whatsapp_api_key || !settings.whatsapp_instance_name) {
    return null;
  }
  return new WhatsAppService(settings);
}
