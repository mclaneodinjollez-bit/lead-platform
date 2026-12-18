import { encrypt, decrypt } from '../../utils/crypto';
import { MASKED_SECRET, isMasked } from './types';

// Credential vault helpers on top of utils/crypto.ts (versioned AES-256-GCM).
// Credentials only ever exist decrypted in server memory during an execution.

export function sealCredentials(secrets: Record<string, any>): string {
  const clean: Record<string, any> = {};
  for (const [k, v] of Object.entries(secrets || {})) {
    if (v === undefined || v === null || v === '' || isMasked(v)) continue;
    clean[k] = v;
  }
  return encrypt(JSON.stringify(clean));
}

export function openCredentials(cipher: string | null | undefined): Record<string, any> {
  if (!cipher) return {};
  try {
    const parsed = JSON.parse(decrypt(cipher));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// Merge incoming secret values over stored ones. Blank values and the masked
// placeholder keep the stored credential (users never re-enter secrets).
export function mergeSecrets(stored: Record<string, any>, incoming: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = { ...(stored || {}) };
  for (const [k, v] of Object.entries(incoming || {})) {
    if (v === undefined || v === null) continue;
    if (typeof v === 'string' && (v.trim() === '' || v.trim() === MASKED_SECRET || isMasked(v))) continue;
    out[k] = typeof v === 'string' ? v.trim() : v;
  }
  return out;
}

const SECRET_KEY_PATTERN = /(secret|token|password|passwd|api[_-]?key|private[_-]?key|authorization|credential|cookie|signature)/i;

function redactString(value: string): string {
  return value
    .replace(/Bearer\s+[A-Za-z0-9._|~+/=-]{8,}/gi, 'Bearer [redacted]')
    .replace(/\b(sk|pk|rk|whsec|shpat|pat|EAAG|AIza)[A-Za-z0-9_\-]{10,}\b/g, '[redacted]')
    .slice(0, 4000);
}

// Deep-redact objects before storing execution history or logs.
export function redact(value: any, extraKeys: string[] = [], depth = 0): any {
  if (value === null || value === undefined) return value;
  if (depth > 6) return '[truncated]';
  if (typeof value === 'string') return redactString(value);
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => redact(item, extraKeys, depth + 1));
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(value)) {
    if (extraKeys.includes(k) || SECRET_KEY_PATTERN.test(k)) {
      out[k] = '[redacted]';
    } else {
      out[k] = redact(v, extraKeys, depth + 1);
    }
  }
  return out;
}

export function truncateJson(value: any, maxChars = 8000): any {
  if (value === undefined || value === null) return null;
  try {
    const text = JSON.stringify(value);
    if (text.length <= maxChars) return JSON.parse(text);
    return { truncated: true, preview: text.slice(0, maxChars) };
  } catch {
    return { truncated: true, preview: String(value).slice(0, maxChars) };
  }
}
