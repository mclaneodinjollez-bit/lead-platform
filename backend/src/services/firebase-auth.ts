import axios from 'axios';
import crypto from 'crypto';

export interface FirebaseClaims {
  email: string;
  emailVerified: boolean;
  firstName: string;
  lastName: string;
  picture: string | null;
  uid: string;
}

interface JwkKey {
  kid: string;
  kty?: string;
  n: string;
  e: string;
}

interface JwksCache {
  expiresAt: number;
  keys: Map<string, JwkKey>;
}

let cache: JwksCache | null = null;

const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

async function fetchJwks(force = false): Promise<Map<string, JwkKey>> {
  if (!force && cache && cache.expiresAt > Date.now()) return cache.keys;
  const res = await axios.get(JWKS_URL, { timeout: 15000 });
  const list: any[] = Array.isArray(res.data?.keys) ? res.data.keys : [];
  const keys = new Map<string, JwkKey>();
  for (const k of list) {
    if (k && typeof k.kid === 'string' && typeof k.n === 'string' && typeof k.e === 'string') {
      keys.set(k.kid, { kid: k.kid, kty: k.kty || 'RSA', n: k.n, e: k.e });
    }
  }
  const maxAgeHeader = String(res.headers?.['cache-control'] || '');
  const match = maxAgeHeader.match(/max-age=(\d+)/);
  const ttlMs = match ? Math.min(Number(match[1]) * 1000, 3600_000) : 3600_000;
  cache = { keys, expiresAt: Date.now() + Math.max(ttlMs, 60_000) };
  return keys;
}

async function publicKeyForKid(kid: string): Promise<crypto.KeyObject> {
  let keys = await fetchJwks();
  let jwk = keys.get(kid);
  if (!jwk) {
    keys = await fetchJwks(true);
    jwk = keys.get(kid);
  }
  if (!jwk) throw new Error('Could not find the Firebase signing key for this token.');
  return crypto.createPublicKey({ key: { kty: jwk.kty || 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' });
}

function decodeJsonPart(part: string): any {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

// Pure claim checks (unit-testable without network).
export function validateFirebaseClaims(payload: any, projectId: string, nowSeconds: number): FirebaseClaims {
  if (!payload || typeof payload !== 'object') throw new Error('Invalid Firebase token.');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Firebase token issuer mismatch.');
  }
  if (payload.aud !== projectId) throw new Error('Firebase token audience mismatch.');
  if (!payload.sub || typeof payload.sub !== 'string') throw new Error('Firebase token subject missing.');
  if (typeof payload.exp !== 'number' || payload.exp <= nowSeconds) {
    throw new Error('Firebase token has expired. Please sign in again.');
  }
  if (payload.firebase?.sign_in_provider !== 'google.com') {
    throw new Error('This sign-in is not a Google sign-in.');
  }
  const email = String(payload.email || '').trim().toLowerCase();
  if (!email || !email.includes('@')) throw new Error('Could not read your email from Google.');
  if (payload.email_verified !== true) throw new Error('Your Google email is not verified.');

  const fullName = String(payload.name || '').trim();
  const firstName = String(payload.given_name || fullName.split(' ')[0] || 'User').trim().slice(0, 100) || 'User';
  const lastName = String(payload.family_name || fullName.split(' ').slice(1).join(' ') || '').trim().slice(0, 100);

  return {
    email,
    emailVerified: true,
    firstName,
    lastName,
    picture: typeof payload.picture === 'string' ? payload.picture : null,
    uid: payload.sub,
  };
}

// Verify a Firebase ID token (RS256) against Google's public certificates.
export async function verifyFirebaseIdToken(idToken: string, projectId: string): Promise<FirebaseClaims> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Invalid Firebase token.');
  const [encodedHeader, encodedPayload, encodedSignature] = parts;

  const header = decodeJsonPart(encodedHeader);
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Invalid Firebase token algorithm.');

  const publicKey = await publicKeyForKid(header.kid);
  const signed = Buffer.from(`${encodedHeader}.${encodedPayload}`);
  const signature = Buffer.from(encodedSignature, 'base64url');
  const valid = crypto.verify('RSA-SHA256', signed, publicKey, signature);
  if (!valid) throw new Error('Firebase token signature verification failed.');

  const payload = decodeJsonPart(encodedPayload);
  return validateFirebaseClaims(payload, projectId, Math.floor(Date.now() / 1000));
}
