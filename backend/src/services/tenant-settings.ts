import pool from '../db/connection';
import { decrypt } from '../utils/crypto';

export const MASKED_SECRET = '***encrypted***';

export const SECRET_FIELDS = [
  'whatsapp_api_key',
  'whatsapp_access_token',
  'whatsapp_webhook_secret',
  'smtp_password',
  'email_oauth_refresh_token',
  'ai_api_key',
  'sms_api_key',
  'sms_api_secret',
];

// Settings returned to internal services have their secrets decrypted.
// A value that fails to decrypt is kept as-is so old plain-text values continue to work.
export async function getTenantSettings(tenantId: string) {
  const result = await pool.query('SELECT * FROM tenant_settings WHERE tenant_id = $1', [tenantId]);
  const settings = result.rows[0];
  if (settings) {
    for (const field of SECRET_FIELDS) {
      if (settings[field]) {
        try {
          settings[field] = decrypt(settings[field]);
        } catch {
          // Keep the value as it is (legacy plain-text setting).
        }
      }
    }
  }
  return settings;
}

// Copy of settings that is safe to send to the browser.
export function maskSecrets(settings: any) {
  if (!settings) return settings;
  const copy = { ...settings };
  for (const field of SECRET_FIELDS) {
    if (copy[field]) copy[field] = MASKED_SECRET;
  }
  return copy;
}

export default getTenantSettings;
