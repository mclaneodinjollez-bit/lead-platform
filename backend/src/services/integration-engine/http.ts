import { ValidationError, type HttpRequestInit, type HttpTransport, type HttpResponse } from './types';

// SSRF guard: every outbound integration URL must be a public HTTPS URL with
// no embedded credentials. Loopback / private / link-local / CGNAT / metadata
// hosts are rejected so a tenant can never probe the server network.
export function isPublicHttpsUrl(raw: string): boolean {
  try {
    const url = new URL(String(raw || '').trim());
    if (url.protocol !== 'https:') return false;
    if (url.username || url.password) return false;
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return false;
    if (host === '::1' || host === '0:0:0:0:0:0:0:1') return false;
    // IPv6 unique-local (fc00::/7) and link-local (fe80::/10)
    if (/^(fc|fd|fe8|fe9|fea|feb)/i.test(host) && host.includes(':')) return false;
    if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.|100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return false;
    if (host === 'metadata.google.internal') return false;
    // Hostnames without a dot (e.g. "redis", "db") are internal service names.
    if (!host.includes('.') && !host.includes(':')) return false;
    return true;
  } catch {
    return false;
  }
}

export function requirePublicHttpsUrl(raw: any, label = 'URL'): string {
  const value = String(raw ?? '').trim();
  if (!isPublicHttpsUrl(value)) {
    throw new ValidationError(`${label} must be a public https:// URL.`);
  }
  return value;
}

export interface IntegrationHttpError extends Error {
  status?: number;
  retryable?: boolean;
  httpStatus?: number;
}

export function httpError(message: string, opts: { status?: number; retryable?: boolean } = {}): IntegrationHttpError {
  const err = new Error(message) as IntegrationHttpError;
  err.name = 'IntegrationHttpError';
  err.retryable = opts.retryable;
  err.httpStatus = opts.status;
  if (opts.status !== undefined) err.status = opts.status;
  return err;
}

export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599);
}

// Exponential backoff with bounded jitter. Pure so it can be unit tested.
export function backoffMs(attempt: number, baseMs = 500, maxMs = 15000, rand: () => number = Math.random): number {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempt - 1)));
  const jitter = Math.floor(exp * 0.2 * rand());
  return Math.max(0, exp - jitter);
}

function buildUrl(url: string, query?: HttpRequestInit['query']): string {
  if (!query) return url;
  const u = new URL(url);
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
  }
  return u.toString();
}

function parseBody(text: string, contentType: string): any {
  if (!text) return null;
  if (/json/i.test(contentType)) {
    try {
      return JSON.parse(text);
    } catch {
      return text.slice(0, 2000);
    }
  }
  try {
    return JSON.parse(text);
  } catch {
    return text.slice(0, 4000);
  }
}

function flattenHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

const MAX_RESPONSE_BYTES = 512 * 1024;

// Default transport: global fetch (Node 18+ / Vercel), hard timeout, no
// redirects, response size cap. Network errors and timeouts become classified
// IntegrationHttpError with retryable=true; HTTP error statuses are returned
// as normal responses so adapters can inspect the provider's message.
export const defaultTransport: HttpTransport = async (url: string, init: HttpRequestInit = {}): Promise<HttpResponse> => {
  const target = buildUrl(url, init.query);
  if (!isPublicHttpsUrl(target)) {
    throw httpError('Outbound URL blocked: only public https:// endpoints are allowed.', { retryable: false });
  }
  const method = String(init.method || 'GET').toUpperCase();
  const headers: Record<string, string> = { Accept: 'application/json', ...(init.headers || {}) };
  let body: string | undefined;
  if (init.rawBody !== undefined) {
    body = init.rawBody;
  } else if (init.form) {
    body = new URLSearchParams(init.form).toString();
    if (!Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
    }
  } else if (init.body !== undefined && method !== 'GET' && method !== 'HEAD') {
    body = JSON.stringify(init.body);
    if (!Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/json';
  }

  const timeoutMs = Math.min(Math.max(Number(init.timeoutMs) || 15000, 1000), 60000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    const res = await fetch(target, {
      method,
      headers,
      body,
      redirect: 'manual',
      signal: controller.signal,
    });
    const rawText = await res.text();
    const text = rawText.length > MAX_RESPONSE_BYTES ? rawText.slice(0, MAX_RESPONSE_BYTES) : rawText;
    const hdrs = flattenHeaders(res.headers);
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      data: parseBody(text, hdrs['content-type'] || ''),
      text,
      headers: hdrs,
      latencyMs: Date.now() - started,
    };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw httpError(`Request timed out after ${timeoutMs}ms`, { retryable: true });
    }
    throw httpError(`Could not reach provider: ${String(err?.cause?.code || err?.message || 'network error').slice(0, 160)}`, {
      retryable: true,
    });
  } finally {
    clearTimeout(timer);
  }
};

// Extract a safe, short provider error message (never echoes our secrets).
export function providerErrorMessage(res: { status?: number; data?: any; text?: string }, fallback = 'Provider rejected the request'): string {
  const data = res?.data;
  let message = '';
  if (typeof data === 'string') message = data;
  else if (data && typeof data === 'object') {
    const err = data.error;
    if (typeof err === 'string') message = err;
    else if (err && typeof err === 'object') message = String(err.message || err.code || err.type || '');
    if (!message) message = String(data.message || data.error_description || data.detail || data.description || '');
    if (!message && Array.isArray(data.errors) && data.errors[0]) message = String(data.errors[0]?.message || '');
  }
  if (!message) message = String(res?.text || '').slice(0, 200);
  message = message.replace(/Bearer\s+[A-Za-z0-9._|~-]{8,}/gi, 'Bearer [redacted]').replace(/\s+/g, ' ').trim().slice(0, 220);
  const base = res?.status ? `Provider responded HTTP ${res.status}` : fallback;
  return message ? `${base}: ${message}` : base;
}

export async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
