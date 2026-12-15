import axios from 'axios';
import { getTenantSettings } from '../routes/settings';

// SMS sender for providers that only need an API key and a sender number.
// Twilio, Vonage and a generic JSON endpoint are supported.
export type SmsProvider = 'twilio' | 'vonage' | 'custom';

export class SmsService {
  private provider: SmsProvider;
  private apiKey: string;
  private apiSecret: string;
  private from: string;

  constructor(settings: any) {
    this.provider = (settings.sms_provider || 'twilio') as SmsProvider;
    this.apiKey = settings.sms_api_key || '';
    this.apiSecret = settings.sms_api_secret || '';
    this.from = settings.sms_from || '';
  }

  async send(to: string, text: string): Promise<any> {
    if (!this.from) throw new Error('SMS sender number is not set');
    if (!to) throw new Error('Recipient number is missing');

    const number = to.replace(/[^0-9+]/g, '');

    if (this.provider === 'twilio') {
      if (!this.apiKey || !this.apiSecret) throw new Error('Twilio Account SID or Auth Token is missing');
      const url = `https://api.twilio.com/2010-04-01/Accounts/${this.apiKey}/Messages.json`;
      const body = new URLSearchParams({ To: number, From: this.from, Body: text });
      const res = await axios.post(url, body.toString(), {
        auth: { username: this.apiKey, password: this.apiSecret },
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: 30000,
      });
      return res.data;
    }

    if (this.provider === 'vonage') {
      if (!this.apiKey || !this.apiSecret) throw new Error('Vonage API key or secret is missing');
      const res = await axios.post('https://rest.nexmo.com/sms/json', {
        api_key: this.apiKey,
        api_secret: this.apiSecret,
        to: number.replace(/^\+/, ''),
        from: this.from,
        text,
      }, { timeout: 30000 });
      const first = res.data?.messages?.[0];
      if (first && first.status !== '0') {
        throw new Error(first['error-text'] || `Vonage error status ${first.status}`);
      }
      return res.data;
    }

    // Custom: POST JSON to your own gateway with a bearer token.
    if (!this.apiKey) throw new Error('API key is missing');
    const res = await axios.post(this.apiSecret, {
      to: number,
      from: this.from,
      message: text,
    }, {
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
      timeout: 30000,
    });
    return res.data;
  }
}

export async function getSmsService(tenantId: string): Promise<SmsService | null> {
  const settings = await getTenantSettings(tenantId);
  if (!settings || !settings.sms_provider || !settings.sms_from || !settings.sms_enabled) {
    return null;
  }
  return new SmsService(settings);
}

export default SmsService;
