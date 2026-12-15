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

interface CertCache {
  expiresAt: number;
  certs: Record<string, string>;
}

let cache: CertCache | null = null;

async function fetchCerts(force = false): Promise<Record<string, string>> {
  if (!force && cache && cache.expiresAt > Date.now()) return cache.certs;
  const res = await axios.get('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gservice.com', {
    timeout: 15000,
  });
  const certs = (res.data || {}) as Record<string, string>;
  const maxAgeHeader = String(res.headers?.['cache-control'] || '');
  const match = maxAgeHeader.match(/max-age=(\d+)/);
  const ttlMs = match ? Math.min(Number(match[1]) * 1000, 3600_000) : 3600_000;
  cache = { certs, expiresAt: Date.now() + Math.max(ttlMs, 60_000) };
  return certs;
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

  let certs = await fetchCerts();
  let pem = certs[header.kid];
  if (!pem) {
    certs = await fetchCerts(true);
    pem = certs[header.kid];
  }
  if (!pem) throw new Error('Could not verify the Firebase token signer.');

  const publicKey = crypto.createPublicKey(pem);
  const signed = Buffer.from(`${encodedHeader}.${encodedPayload}`);
  const signature = Buffer.from(encodedSignature, 'base64url');
  const valid = crypto.verify('RSA-SHA256', signed, publicKey, signature);
  if (!valid) throw new Error('Firebase token signature verification failed.');

  const payload = decodeJsonPart(encodedPayload);
  return validateFirebaseClaims(payload, projectId, Math.floor(Date.now() / 1000));
}
