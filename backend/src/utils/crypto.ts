import crypto from 'crypto';

// Versioned AES-256-GCM encryption.
//
//   v2:<base64(iv | tag | ciphertext)>   current format, its own KDF salt and
//                                       optional ENCRYPTION_KEY_V2 rotation key
//   <base64(iv | tag | ciphertext)>      legacy v1 (kept decrypt-only)
//
// Every new ciphertext is written as v2 so keys can be rotated by setting
// ENCRYPTION_KEY_V2 to the new secret while old values still decrypt with
// ENCRYPTION_KEY (v1 values decrypt with ENCRYPTION_KEY too).

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;
const TAG_LENGTH = 16;
const KEY_LENGTH = 32;
const V2_PREFIX = 'v2:';
const LEGACY_SALT = 'whatsapp-lead-salt';
const V2_SALT = 'halo-halo:v2:2026';
const FALLBACK_KEY = '32-char-encryption-key-change-me!';

export type EncryptionVersion = 'v1' | 'v2';

function currentSecret(secret?: string): string {
  if (secret) return secret;
  const v2 = process.env.ENCRYPTION_KEY_V2;
  if (v2 && v2.length >= 16) return v2;
  return process.env.ENCRYPTION_KEY || FALLBACK_KEY;
}

function legacySecret(secret?: string): string {
  return secret || process.env.ENCRYPTION_KEY || FALLBACK_KEY;
}

function deriveKey(secret: string, salt: string): Buffer {
  return crypto.scryptSync(secret, salt, KEY_LENGTH);
}

function seal(text: string, key: Buffer): string {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64');
}

function open(payload: string, key: Buffer): string {
  const data = Buffer.from(payload, 'base64');
  if (data.length < IV_LENGTH + TAG_LENGTH + 1) throw new Error('Invalid ciphertext');
  const iv = data.subarray(0, IV_LENGTH);
  const tag = data.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH);
  const encrypted = data.subarray(IV_LENGTH + TAG_LENGTH);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  return decipher.update(encrypted) + decipher.final('utf8');
}

export function encryptionVersion(value: string | null | undefined): EncryptionVersion | null {
  const raw = String(value || '');
  if (!raw) return null;
  if (raw.startsWith(V2_PREFIX)) return 'v2';
  try {
    const data = Buffer.from(raw, 'base64');
    return data.length >= IV_LENGTH + TAG_LENGTH + 1 ? 'v1' : null;
  } catch {
    return null;
  }
}

export function encrypt(text: string, secret?: string): string {
  const primary = secret || process.env.ENCRYPTION_KEY_V2 || process.env.ENCRYPTION_KEY || FALLBACK_KEY;
  return V2_PREFIX + seal(text, deriveKey(primary, V2_SALT));
}

export function decrypt(encryptedText: string, secret?: string): string {
  const raw = String(encryptedText ?? '');
  if (raw.startsWith(V2_PREFIX)) {
    const payload = raw.slice(V2_PREFIX.length);
    // Rotation support: try the current secret first, then the legacy key.
    const candidates = [secret || process.env.ENCRYPTION_KEY_V2, secret || process.env.ENCRYPTION_KEY, FALLBACK_KEY].filter(
      (v, i, arr): v is string => Boolean(v) && arr.indexOf(v) === i
    );
    let lastErr: any;
    for (const candidate of candidates) {
      try {
        return open(payload, deriveKey(candidate, V2_SALT));
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('Could not decrypt value');
  }
  // Legacy v1 ciphertext.
  return open(raw, deriveKey(legacySecret(secret), LEGACY_SALT));
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  const verifyHash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
  return hash === verifyHash;
}

export default { encrypt, decrypt, hashPassword, verifyPassword, encryptionVersion };
