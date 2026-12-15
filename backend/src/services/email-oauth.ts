import axios from 'axios';
import config from '../config';

export type EmailOAuthProvider = 'google' | 'microsoft';

export interface EmailOAuthConfig {
  provider: EmailOAuthProvider;
  label: string;
  clientId: string;
  clientSecret: string;
  authorizeUrl: string;
  tokenUrl: string;
  scope: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  extraAuthParams: Record<string, string>;
}

export function getEmailOAuthConfig(provider: string): EmailOAuthConfig | null {
  if (provider === 'google') {
    return {
      provider: 'google',
      label: 'Google',
      clientId: config.googleClientId,
      clientSecret: config.googleClientSecret,
      authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      scope: 'openid email https://mail.google.com/',
      smtpHost: 'smtp.gmail.com',
      smtpPort: 465,
      smtpSecure: true,
      extraAuthParams: {
        access_type: 'offline',
        prompt: 'consent',
        include_granted_scopes: 'true',
      },
    };
  }
  if (provider === 'microsoft') {
    const tenant = encodeURIComponent(config.microsoftTenantId || 'common');
    return {
      provider: 'microsoft',
      label: 'Microsoft',
      clientId: config.microsoftClientId,
      clientSecret: config.microsoftClientSecret,
      authorizeUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
      tokenUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
      scope: 'openid email offline_access https://outlook.office.com/SMTP.Send',
      smtpHost: 'smtp.office365.com',
      smtpPort: 587,
      smtpSecure: false,
      extraAuthParams: {
        prompt: 'select_account',
      },
    };
  }
  return null;
}

export function oauthRedirectUri(baseUrl: string, provider: EmailOAuthProvider): string {
  return `${baseUrl.replace(/\/$/, '')}/api/integrations/email/oauth/${provider}/callback`;
}

export function buildOAuthUrl(cfg: EmailOAuthConfig, redirectUri: string, state: string): string {
  const url = new URL(cfg.authorizeUrl);
  url.searchParams.set('client_id', cfg.clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', cfg.scope);
  url.searchParams.set('state', state);
  for (const [key, value] of Object.entries(cfg.extraAuthParams)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

export function decodeJwtEmail(idToken: any): string {
  if (typeof idToken !== 'string') return '';
  const parts = idToken.split('.');
  if (parts.length < 2) return '';
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    const email = payload?.email || payload?.preferred_username || payload?.upn || '';
    return typeof email === 'string' ? email.trim() : '';
  } catch {
    return '';
  }
}

async function lookupEmail(provider: EmailOAuthProvider, accessToken: string): Promise<string> {
  try {
    if (provider === 'google') {
      const res = await axios.get('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` },
        timeout: 15000,
      });
      return String(res.data?.email || '').trim();
    }
    const res = await axios.get('https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName', {
      headers: { Authorization: `Bearer ${accessToken}` },
      timeout: 15000,
    });
    return String(res.data?.mail || res.data?.userPrincipalName || '').trim();
  } catch {
    return '';
  }
}

export async function exchangeOAuthCode(
  cfg: EmailOAuthConfig,
  code: string,
  redirectUri: string
): Promise<{ email: string; refreshToken: string; accessToken: string }> {
  const params = new URLSearchParams({
    code,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });
  if (cfg.provider === 'microsoft') params.set('scope', cfg.scope);

  const tokenRes = await axios.post(cfg.tokenUrl, params.toString(), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    timeout: 20000,
  });
  const accessToken = String(tokenRes.data?.access_token || '');
  const refreshToken = String(tokenRes.data?.refresh_token || '');
  if (!accessToken) {
    throw new Error('The sign-in provider did not return an access token.');
  }
  if (!refreshToken) {
    throw new Error('The sign-in provider did not return permission to keep sending email. Remove the app from your account permissions and try again.');
  }

  let email = decodeJwtEmail(tokenRes.data?.id_token);
  if (!email) email = await lookupEmail(cfg.provider, accessToken);
  if (!email || !email.includes('@')) {
    throw new Error('Could not read the mailbox address from the sign-in provider.');
  }
  return { email, refreshToken, accessToken };
}

export async function refreshOAuthAccessToken(provider: string, refreshToken: string): Promise<string> {
  const cfg = getEmailOAuthConfig(provider);
  if (!cfg) throw new Error('Unknown email sign-in provider.');
  if (!cfg.clientId || !cfg.clientSecret) {
    throw new Error(`${cfg.label} sign-in is not configured on this server.`);
  }
  if (!refreshToken) throw new Error('Email sign-in needs to be reconnected.');

  const params = new URLSearchParams({
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });
  if (cfg.provider === 'microsoft') params.set('scope', cfg.scope);

  const res = await axios.post(cfg.tokenUrl, params.toString(), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    timeout: 20000,
  });
  const accessToken = String(res.data?.access_token || '');
  if (!accessToken) {
    throw new Error('The mail sign-in expired. Reconnect your email in Settings.');
  }
  return accessToken;
}
