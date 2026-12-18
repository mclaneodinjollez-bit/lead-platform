import type { AuthType, AuthorizedRequest, ConnectionState, HttpRequestInit, HttpTransport } from './types';

// Universal auth layer: turns a connection's auth type + decrypted secrets
// into request headers/query parameters. Pure functions, no I/O.

export interface AuthContext {
  type: AuthType;
  secrets: Record<string, any>;
  /** Non-secret config (used for header names, token URLs, client ids). */
  config?: Record<string, any>;
}

function pick(secrets: Record<string, any>, keys: string[]): string {
  for (const k of keys) {
    const v = secrets?.[k];
    if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
  }
  return '';
}

export function applyAuth(
  auth: AuthContext,
  init: HttpRequestInit = {}
): { headers: Record<string, string>; query: Record<string, any> } {
  const headers: Record<string, string> = { ...(init.headers || {}) };
  const query: Record<string, any> = { ...(init.query || {}) };
  const secrets = auth.secrets || {};
  const config = auth.config || {};
  const hasHeader = (name: string) => Object.keys(headers).some((h) => h.toLowerCase() === name.toLowerCase());

  switch (auth.type) {
    case 'bearer': {
      const token = pick(secrets, ['token', 'access_token', 'api_key', 'apiKey', 'bearer_token']);
      if (token) headers.Authorization = `Bearer ${token}`;
      break;
    }
    case 'api_key': {
      const key = pick(secrets, ['api_key', 'apiKey', 'key', 'token']);
      const headerName = String(config.api_key_header || secrets.api_key_header || 'x-api-key');
      const location = String(config.api_key_location || 'header');
      if (key) {
        if (location === 'query') query[String(config.api_key_query_param || 'key')] = key;
        else if (!hasHeader(headerName)) headers[headerName] = key;
      }
      break;
    }
    case 'basic': {
      const username = String(config.username || secrets.username || '');
      const password = pick(secrets, ['password', 'api_secret']);
      if (username || password) headers.Authorization = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
      break;
    }
    case 'custom_headers': {
      let raw = secrets.headers;
      if (typeof raw === 'string') {
        try {
          raw = JSON.parse(raw);
        } catch {
          raw = {};
        }
      }
      if (raw && typeof raw === 'object') {
        for (const [k, v] of Object.entries(raw)) {
          if (typeof v === 'string' || typeof v === 'number') headers[k] = String(v);
        }
      }
      break;
    }
    case 'oauth2': {
      const token = pick(secrets, ['access_token', 'token']);
      if (token) headers.Authorization = `Bearer ${token}`;
      break;
    }
    case 'none':
    default:
      break;
  }
  return { headers, query };
}

// Wrap a raw transport so every request carries the connection's auth headers
// or query parameters. The timeout is applied per call when the adapter does
// not set one.
export function authorizedRequest(transport: HttpTransport, auth: AuthContext, defaultTimeoutMs?: number): AuthorizedRequest {
  return (url: string, init: HttpRequestInit = {}) => {
    const applied = applyAuth(auth, init);
    return transport(url, {
      ...init,
      headers: applied.headers,
      query: applied.query,
      timeoutMs: init.timeoutMs ?? defaultTimeoutMs,
    });
  };
}

// Canonical connection state shown in the UI and enforced by the executor.
// Never report "connected" unless the stored row is connected and the token is
// not expired (an expired token with a refresh token is still auth_expired
// until the engine refreshes it).
export function connectionState(
  row: { status?: string | null; token_expires_at?: string | Date | null; credentials_encrypted?: string | null } | null | undefined,
  now: number = Date.now()
): ConnectionState {
  if (!row) return 'not_connected';
  switch (row.status) {
    case 'connected': {
      const exp = row.token_expires_at ? new Date(row.token_expires_at).getTime() : NaN;
      if (Number.isFinite(exp) && exp <= now) return 'auth_expired';
      return 'connected';
    }
    case 'configured':
      return 'connecting';
    case 'error':
      return 'error';
    case 'auth_expired':
      return 'auth_expired';
    case 'reauth_required':
      return 'reauth_required';
    case 'disabled':
      return 'disabled';
    default:
      return 'error';
  }
}

export function canExecute(state: ConnectionState): boolean {
  return state === 'connected';
}

export const CONNECTION_STATE_LABEL: Record<ConnectionState, string> = {
  not_connected: 'Not connected',
  connecting: 'Connecting',
  connected: 'Connected',
  auth_expired: 'Auth expired',
  error: 'Error',
  reauth_required: 'Reauthorization required',
  disabled: 'Disabled',
};

export type RefreshFn = (
  url: string,
  init: HttpRequestInit
) => Promise<{ ok: boolean; status: number; data: any }>;

// OAuth2 refresh_token grant. Returns the updated secret bag on success.
export async function refreshOAuthSecrets(
  secrets: Record<string, any>,
  config: Record<string, any>,
  transport: RefreshFn
): Promise<{ ok: boolean; secrets: Record<string, any>; expiresAt: string | null; detail: string }> {
  const tokenUrl = String(secrets.token_url || config.token_url || '').trim();
  const refreshToken = String(secrets.refresh_token || '').trim();
  if (!tokenUrl || !refreshToken) {
    return { ok: false, secrets, expiresAt: null, detail: 'No refresh token or token URL is stored.' };
  }
  const form: Record<string, string> = {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  };
  const clientId = String(secrets.client_id || config.client_id || '');
  const clientSecret = String(secrets.client_secret || config.client_secret || '');
  if (clientId) form.client_id = clientId;
  if (clientSecret) form.client_secret = clientSecret;

  try {
    const res = await transport(tokenUrl, { method: 'POST', form, timeoutMs: 10000 });
    const data = res.data || {};
    const accessToken = data.access_token || data.accessToken;
    if (!res.ok || !accessToken) {
      const detail = String(data.error_description || data.error || `Token refresh failed (HTTP ${res.status})`).slice(0, 200);
      return { ok: false, secrets, expiresAt: null, detail };
    }
    const expiresIn = Number(data.expires_in || data.expiresIn || 0);
    const expiresAt = expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000).toISOString() : null;
    return {
      ok: true,
      secrets: {
        ...secrets,
        access_token: accessToken,
        ...(data.refresh_token ? { refresh_token: data.refresh_token } : {}),
        token_url: tokenUrl,
      },
      expiresAt,
      detail: 'Access token refreshed.',
    };
  } catch (err: any) {
    return { ok: false, secrets, expiresAt: null, detail: String(err?.message || 'Token refresh failed').slice(0, 200) };
  }
}
