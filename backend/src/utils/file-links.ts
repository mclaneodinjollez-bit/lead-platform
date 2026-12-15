import crypto from 'crypto';
import config from '../config';

const FILE_PATH_RE = /^\/api\/files\/([0-9a-fA-F-]{36})$/;

function signingSecret(): string {
  return process.env.FILE_SIGNING_SECRET || config.encryptionKey;
}

function signatureFor(id: string, exp: string): string {
  return crypto.createHmac('sha256', signingSecret()).update(`${id}:${exp}`).digest('hex');
}

// Add an expiring signature to a stored /api/files/:id path. Signed links work
// without a login header, which is what WhatsApp and email clients need.
export function signFilePath(fileUrl: string | null | undefined, ttlSeconds = 30 * 24 * 3600): string {
  const raw = String(fileUrl || '');
  const match = raw.match(FILE_PATH_RE);
  if (!match) return raw;
  const id = match[1];
  const exp = String(Math.floor(Date.now() / 1000) + Math.max(60, ttlSeconds));
  return `${raw}?exp=${exp}&sig=${signatureFor(id, exp)}`;
}

export function signFileUrl(
  fileUrl: string | null | undefined,
  baseUrl?: string,
  ttlSeconds = 30 * 24 * 3600
): string {
  const raw = String(fileUrl || '');
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) {
    // Already absolute (possibly with query). Sign only the path part if it points at us.
    try {
      const url = new URL(raw);
      if (FILE_PATH_RE.test(url.pathname) && !url.searchParams.has('sig')) {
        const signed = signFilePath(url.pathname, ttlSeconds);
        return `${url.origin}${signed}`;
      }
    } catch {
      // leave as-is
    }
    return raw;
  }
  const signed = signFilePath(raw, ttlSeconds);
  if (!baseUrl) return signed;
  return `${baseUrl.replace(/\/$/, '')}${signed.startsWith('/') ? '' : '/'}${signed}`;
}

export function verifyFilePath(id: string, exp: any, sig: any): boolean {
  const expStr = String(exp ?? '');
  const expNum = Number(expStr);
  if (!Number.isFinite(expNum) || expNum < Math.floor(Date.now() / 1000)) return false;
  const expected = signatureFor(id, expStr);
  const provided = String(sig || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(provided)) return false;
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(provided, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export default signFilePath;
