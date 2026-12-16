import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/client';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Mail,
  QrCode,
  Send,
  ShieldCheck,
  Smartphone,
  Unplug,
  X,
  XCircle,
} from 'lucide-react';
import { WhatsAppIcon } from './BrandIcons';

// One field of a provider form, as described by the backend catalog.
interface Field {
  key: string;
  label: string;
  placeholder?: string;
  help?: string;
  secret?: boolean;
  type?: 'text' | 'password' | 'number' | 'textarea' | 'select' | 'bool';
  value?: any;
  options?: { value: string; label: string }[];
}

interface Provider {
  id: string;
  label: string;
  badge?: string;
  help: string;
  docs_url: string;
  docs_label: string;
  require: string[];
  fields: Field[];
}

interface Channel {
  id: 'whatsapp' | 'email' | 'sms';
  label: string;
  description: string;
  provider_key: string;
  providers: Provider[];
}

interface Platform {
  evolution: boolean;
  googleOAuth: boolean;
  microsoftOAuth: boolean;
  metaOAuth?: boolean;
  metaAppId?: string;
  metaEmbeddedConfigId?: string;
  metaSecretSaved?: boolean;
  metaConfigEditable?: boolean;
}

interface Notice {
  ok: boolean;
  text: string;
}

interface QrData {
  base64: string | null;
  code: string | null;
  pairingCode: string | null;
}

interface QrState {
  open: boolean;
  status: 'waiting' | 'connected' | 'error';
  qr: QrData | null;
  error: string;
  account: string;
  warning: string;
}

interface MetaInfo {
  webhook_url: string;
  verify_token: string;
}

type ChannelId = 'whatsapp' | 'email' | 'sms';
type WaMethod = 'evolution' | 'meta_cloud' | 'meta_oauth';

interface Props {
  settings: any;
  canEdit: boolean;
  onSaved: (next: any) => void;
}

const MASK = '***encrypted***';
const fieldClass = 'h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-500';
const textareaClass = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-500';
const labelClass = 'mb-1 block text-sm font-medium text-gray-700';
const primaryButton = 'inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50';
const secondaryButton = 'inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-emerald-600 bg-white px-4 text-sm font-medium text-emerald-700 transition-colors hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50';
const neutralButton = 'inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50';
const dangerButton = 'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-emerald-200 bg-white px-3 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50';
const copyButton = 'inline-flex h-8 shrink-0 items-center justify-center rounded-md border border-gray-300 bg-white px-2.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50';
const cardClass = 'min-w-0 rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6';
const badgeBase = 'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium';
const emptyQr: QrState = { open: false, status: 'waiting', qr: null, error: '', account: '', warning: '' };

function apiError(err: any, fallback: string): string {
  const data = err?.response?.data;
  return (
    (typeof data?.error === 'string' && data.error) ||
    (typeof data?.message === 'string' && data.message) ||
    (typeof err?.message === 'string' && err.message) ||
    fallback
  );
}

// Translate common Evolution failures into plain instructions for non-technical users.
function friendlyEvolutionError(err: any): string {
  const raw = apiError(err, 'Could not start the WhatsApp QR connection.');
  if (/401|403|unauthorized|invalid api key|invalid_api_key/i.test(raw)) {
    return 'The secret key was refused. Copy the exact AUTHENTICATION_API_KEY from your Evolution server settings and paste it again.';
  }
  if (/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|Network Error|Failed to fetch/i.test(raw)) {
    return 'Could not reach that server address. Check it starts with https://, has no extra words or spaces, and that Evolution is running.';
  }
  return raw;
}

const EMAIL_PROVIDER_STEPS: Record<string, string[]> = {
  gmail: [
    'Turn on 2-Step Verification for your Google account.',
    'Create an App Password for Mail (Google blocks normal passwords).',
    'Paste your Gmail address and that 16-letter app password here.',
  ],
  outlook: [
    'Use your Microsoft 365 / Outlook email address.',
    'If it refuses, create an App Password in your Microsoft account security settings.',
    'Paste the email and password here — we test the login before saving.',
  ],
  zoho: [
    'Use your Zoho Mail login email.',
    'If asked, create an app-specific password in Zoho first.',
    'Paste the email and password here — we test the login before saving.',
  ],
  brevo: [
    'Create a free Brevo account.',
    'Open SMTP & API settings and copy your SMTP login and key.',
    'Paste your Brevo login email and SMTP key here.',
  ],
  resend: [
    'Create a Resend account and verify your sending domain.',
    'Create an API key in Resend.',
    'Paste your sending email address and the API key here.',
  ],
  smtp: [
    'Copy the mail server, port and login from your email provider.',
    'Paste them below — we test the login before saving anything.',
  ],
};

// Translate common SMTP failures into plain instructions for non-technical users.
function friendlyEmailError(err: any): string {
  const raw = apiError(err, 'Could not connect this mailbox.');
  if (/535|badcredentials|invalid login|authentication failed|invalid credentials/i.test(raw)) {
    return 'The mail server refused that login. For Gmail or Outlook, use an App Password (see the numbered steps above) — your normal account password will not work.';
  }
  if (/ECONNREFUSED|ETIMEDOUT|ENOTFOUND|Network Error|Failed to fetch/i.test(raw)) {
    return 'Could not reach the mail server. Check the server address and port in Advanced setup, then try again.';
  }
  return raw;
}

function presetField(provider: Provider | undefined, key: string): any {
  return provider?.fields.find((f) => f.key === key)?.value;
}

function qrImageSrc(raw: string): string {
  const value = raw.trim();
  if (/^data:image\//i.test(value)) return value;
  return `data:image/png;base64,${value.replace(/\s+/g, '')}`;
}

function connectedBadge(connected: boolean, connectedLabel = 'Connected') {
  return (
    <span className={`${badgeBase} ${connected ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-600'}`}>
      {connected && <CheckCircle2 size={14} className="shrink-0" />}
      {connected ? connectedLabel : 'Not connected'}
    </span>
  );
}

export default function IntegrationSetup({ settings, canEdit, onSaved }: Props) {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [webhooks, setWebhooks] = useState<Record<string, string>>({});
  const [platform, setPlatform] = useState<Platform>({ evolution: false, googleOAuth: false, microsoftOAuth: false });
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [refreshError, setRefreshError] = useState('');

  const [draft, setDraft] = useState<any>(settings || {});
  const [busy, setBusy] = useState<string | null>(null);
  const [testBusy, setTestBusy] = useState<string | null>(null);
  const [result, setResult] = useState<Record<string, Notice>>({});
  const [testTo, setTestTo] = useState<Record<string, string>>({});
  const [testDone, setTestDone] = useState<Record<string, boolean>>({});
  const [evoCheck, setEvoCheck] = useState<{ status: 'idle' | 'checking' | 'ok' | 'error'; message: string } | null>(null);
  const [showEmailPassword, setShowEmailPassword] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState<Record<string, boolean>>({});
  const [platformFreeAvailable, setPlatformFreeAvailable] = useState(false);
  const statusCheckedRef = useRef(false);
  const [openChannels, setOpenChannels] = useState<Record<string, boolean>>({});
  const channelsInitRef = useRef(false);
  const toggleChannel = (id: string) =>
    setOpenChannels((prev) => ({ ...prev, [id]: !prev[id] }));
  const openChannel = (id: string) => {
    setOpenChannels((prev) => ({ ...prev, [id]: true }));
    document.getElementById(`integration-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const [copiedKey, setCopiedKey] = useState('');

  // WhatsApp QR / Evolution state
  const [waMethodOverride, setWaMethodOverride] = useState<WaMethod | null>(null);
  const [evoForm, setEvoForm] = useState({ api_url: '', api_key: '' });
  const [qr, setQr] = useState<QrState>(emptyQr);
  const [pairPhone, setPairPhone] = useState('');
  const [pairCode, setPairCode] = useState('');
  const [pairBusy, setPairBusy] = useState(false);
  const [pairError, setPairError] = useState('');

  // WhatsApp Meta state
  const [metaForm, setMetaForm] = useState({ phone_number_id: '', access_token: '', app_secret: '', waba_id: '' });
  const [metaOauthForm, setMetaOauthForm] = useState({ appId: '', appSecret: '', configId: '' });
  const [metaInfo, setMetaInfo] = useState<MetaInfo | null>(null);

  // Email app-password form state
  const [emailForm, setEmailForm] = useState({
    provider: 'gmail',
    email: '',
    password: '',
    sender_name: '',
    host: '',
    port: '',
    secure: false,
    test_to: '',
  });

  const onSavedRef = useRef(onSaved);
  useEffect(() => {
    onSavedRef.current = onSaved;
  }, [onSaved]);

  useEffect(() => {
    setDraft(settings || {});
  }, [settings]);

  useEffect(() => {
    setEvoForm((form) => ({ ...form, api_url: String(settings?.whatsapp_api_url || '') }));
  }, [settings?.whatsapp_api_url]);

  useEffect(() => {
    setMetaOauthForm((form) => ({
      ...form,
      appId: platform.metaAppId || form.appId,
      configId: platform.metaEmbeddedConfigId || form.configId,
    }));
  }, [platform.metaAppId, platform.metaEmbeddedConfigId]);

  useEffect(() => {
    let alive = true;
    Promise.all([api.get('/settings/integrations'), api.get('/settings/ai-providers').catch(() => null)])
      .then(([res, providersRes]) => {
        if (!alive) return;
        setChannels(Array.isArray(res.data?.channels) ? res.data.channels : []);
        setWebhooks(res.data?.webhooks || {});
        const p = res.data?.platform || {};
        setPlatform({
          evolution: Boolean(p.evolution),
          googleOAuth: Boolean(p.googleOAuth),
          microsoftOAuth: Boolean(p.microsoftOAuth),
          metaOAuth: Boolean(p.metaOAuth),
          metaAppId: String(p.metaAppId || ''),
          metaEmbeddedConfigId: String(p.metaEmbeddedConfigId || ''),
          metaSecretSaved: Boolean(p.metaSecretSaved),
          metaConfigEditable: Boolean(p.metaConfigEditable),
        });
        setPlatformFreeAvailable(Boolean(providersRes?.data?.platformFree?.available));
      })
      .catch((err: any) => {
        if (alive) setCatalogError(apiError(err, 'Could not load the integration options. Refresh the page and try again.'));
      })
      .finally(() => {
        if (alive) setCatalogLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  // If WhatsApp was linked earlier (e.g. QR scanned in a previous visit),
  // refresh the connected badge automatically once on load.
  useEffect(() => {
    if (statusCheckedRef.current || channels.length === 0) return;
    if (settings?.whatsapp_provider !== 'evolution' || settings?.whatsapp_connected_at) {
      statusCheckedRef.current = true;
      return;
    }
    statusCheckedRef.current = true;
    api
      .get('/integrations/whatsapp/evolution/status')
      .then(async (res) => {
        if (res.data?.connected) {
          try {
            const fresh = await api.get('/settings');
            onSavedRef.current(fresh.data?.settings || {});
          } catch {}
        }
      })
      .catch(() => {});
  }, [channels, settings]);

  // Open the first channel that still needs setup; connected ones stay collapsed.
  useEffect(() => {
    if (channelsInitRef.current || channels.length === 0) return;
    channelsInitRef.current = true;
    const waConnected = Boolean(settings?.whatsapp_connected_at);
    const emConnected = Boolean(
      settings?.email_connected_at ||
        (settings?.smtp_host && settings?.smtp_user && settings?.smtp_password === MASK) ||
        ((settings?.email_auth_type === 'google' || settings?.email_auth_type === 'microsoft') &&
          settings?.email_oauth_refresh_token === MASK)
    );
    setOpenChannels({ whatsapp: !waConnected, email: waConnected && !emConnected, sms: waConnected && emConnected });
  }, [channels, settings]);

  const refresh = useCallback(async () => {
    try {
      const res = await api.get('/settings');
      setRefreshError('');
      onSavedRef.current(res.data?.settings || {});
    } catch (err: any) {
      setRefreshError(apiError(err, 'The change was saved, but the page could not reload the settings. Refresh the page.'));
    }
  }, []);

  // The OAuth popup posts its result here and then closes itself.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || typeof data !== 'object' || data.type !== 'integration-oauth') return;
      if (data.channel && data.channel !== 'email') return;
      setBusy((current) => (current && String(current).startsWith('oauth-') ? null : current));
      if (data.ok) {
        setResult((prev) => ({
          ...prev,
          email: { ok: true, text: 'Email connected. You can now send requirements and follow-ups from this mailbox.' },
        }));
        refresh();
      } else {
        setResult((prev) => ({
          ...prev,
          email: { ok: false, text: String(data.error || 'Sign-in did not finish. Close the window and try again.') },
        }));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [refresh]);

  // Poll Evolution while the QR modal is waiting for the scan.
  // Baileys issues a NEW QR every ~20s, so the image must follow it — a stale
  // QR is exactly what WhatsApp rejects with "couldn't link device".
  useEffect(() => {
    if (!qr.open || qr.status !== 'waiting') return;
    let cancelled = false;
    let ticks = 0;
    const tick = async () => {
      ticks += 1;
      try {
        const res = await api.get('/integrations/whatsapp/evolution/status');
        if (cancelled) return;
        if (res.data?.connected) {
          setQr((prev) => ({
            ...prev,
            status: 'connected',
            account: String(res.data.account || ''),
            error: '',
          }));
          setResult((prev) => ({
            ...prev,
            whatsapp: {
              ok: true,
              text: res.data.account ? `WhatsApp connected as ${res.data.account}.` : 'WhatsApp connected.',
            },
          }));
          refresh();
          return;
        }
      } catch {
        // Temporary network hiccup; keep polling until the modal is closed.
      }
      // Every 3rd tick (~9s) pull the current QR and swap the image if it changed.
      if (ticks % 3 === 0) {
        try {
          const fres = await api.post('/integrations/whatsapp/evolution/qr');
          if (cancelled) return;
          if (fres.data?.connected) {
            setQr((prev) => ({ ...prev, status: 'connected', error: '' }));
            refresh();
            return;
          }
          const fresh = fres.data?.qr;
          if (fresh?.base64) {
            setQr((prev) => (prev.qr?.base64 === fresh.base64 ? prev : { ...prev, qr: { ...prev.qr, ...fresh }, error: '' }));
          }
        } catch {
          // Keep the last QR on screen; the next tick retries.
        }
      }
    };
    const timer = window.setInterval(tick, 3000);
    tick();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [qr.open, qr.status, refresh]);

  // When the catalog arrives, fill the app-password preset for the default email provider.
  useEffect(() => {
    if (channels.length === 0) return;
    const emailChannel = channels.find((c) => c.id === 'email');
    if (!emailChannel) return;
    setEmailForm((form) => {
      const provider = emailChannel.providers.find((p) => p.id === form.provider) || emailChannel.providers[0];
      if (!provider) return form;
      return {
        ...form,
        provider: provider.id,
        host: String(presetField(provider, 'smtp_host') ?? ''),
        port: String(presetField(provider, 'smtp_port') ?? ''),
        secure: Boolean(presetField(provider, 'smtp_secure')),
      };
    });
  }, [channels]);

  const whatsappChannel = channels.find((c) => c.id === 'whatsapp');
  const emailChannel = channels.find((c) => c.id === 'email');
  const smsChannel = channels.find((c) => c.id === 'sms');

  const providerOf = (channel: Channel): Provider =>
    channel.providers.find((p) => p.id === draft[channel.provider_key]) || channel.providers[0];

  const actualWaProvider: WaMethod = settings?.whatsapp_provider === 'meta_cloud' ? 'meta_cloud' : 'evolution';
  const waMethod: WaMethod =
    waMethodOverride ??
    (actualWaProvider === 'meta_cloud'
      ? 'meta_cloud'
      : !platform.evolution && !settings?.whatsapp_api_url && !settings?.whatsapp_connected_at
        ? 'meta_cloud'
        : 'evolution');
  const whatsappConnected = Boolean(settings?.whatsapp_connected_at);
  const emailAuthType = String(settings?.email_auth_type || 'smtp');
  const emailConnected =
    Boolean(settings?.email_connected_at) ||
    Boolean(settings?.smtp_host && settings?.smtp_user && settings?.smtp_password === MASK) ||
    Boolean((emailAuthType === 'google' || emailAuthType === 'microsoft') && settings?.email_oauth_refresh_token === MASK);
  const emailAccount = String(settings?.email_connected_email || settings?.smtp_from_email || settings?.smtp_user || '');
  const emailMethodLabel =
    emailAuthType === 'google'
      ? 'Google sign-in'
      : emailAuthType === 'microsoft'
        ? 'Microsoft sign-in'
        : 'App password / SMTP';
  const metaWebhookUrl = metaInfo?.webhook_url || webhooks.whatsapp || '';
  const metaVerifyToken = metaInfo?.verify_token || String(settings?.whatsapp_verify_token || '');
  const showMetaDetails = Boolean(metaInfo) || (actualWaProvider === 'meta_cloud' && whatsappConnected);
  const appSecretSaved = settings?.whatsapp_webhook_secret === MASK;
  const evolutionKeySaved = settings?.whatsapp_api_key === MASK;

  const clearResult = (channelId: ChannelId) => {
    setResult((prev) => {
      const next = { ...prev };
      delete next[channelId];
      return next;
    });
  };

  const copyText = async (key: string, text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? '' : current));
      }, 1500);
    } catch {
      setResult((prev) => ({ ...prev, whatsapp: { ok: false, text: 'Could not copy automatically. Select the text and copy it.' } }));
    }
  };

  // -------------------------------------------------------------------------
  // WhatsApp: Evolution API QR connect
  // -------------------------------------------------------------------------
  const checkEvolution = async () => {
    if (!canEdit || busy) return;
    setBusy('whatsapp-evolution-check');
    setEvoCheck({ status: 'checking', message: '' });
    try {
      const body: Record<string, string> = {};
      // Managed platform server: never send the tenant's saved (possibly old) URL/key.
      const url = platform.evolution ? '' : evoForm.api_url.trim();
      const key = platform.evolution ? '' : evoForm.api_key.trim();
      if (url) body.api_url = url;
      if (key) body.api_key = key;
      const res = await api.post('/integrations/whatsapp/evolution/check', body);
      const ok = Boolean(res.data?.ok);
      setEvoCheck({ status: ok ? 'ok' : 'error', message: String(res.data?.message || (ok ? 'Server is reachable.' : 'Check failed.')) });
    } catch (err: any) {
      setEvoCheck({ status: 'error', message: friendlyEvolutionError(err) });
    } finally {
      setBusy(null);
    }
  };

  const connectEvolution = async () => {
    if (!canEdit || busy) return;
    setBusy('whatsapp-evolution');
    clearResult('whatsapp');
    try {
      const body: Record<string, string> = {};
      // Managed platform server: never send the tenant's saved (possibly old) URL/key.
      const url = platform.evolution ? '' : evoForm.api_url.trim();
      const key = platform.evolution ? '' : evoForm.api_key.trim();
      if (url) body.api_url = url;
      if (key) body.api_key = key;
      const res = await api.post('/integrations/whatsapp/evolution/connect', body);
      const data = res.data || {};
      setWaMethodOverride('evolution');
      setMetaInfo(null);
      if (data.connected) {
        setResult((prev) => ({
          ...prev,
          whatsapp: {
            ok: true,
            text:
              `${data.account ? `WhatsApp connected as ${data.account}.` : 'WhatsApp is connected.'}` +
              (data.warning ? ` ${data.warning}` : ''),
          },
        }));
        await refresh();
      } else {
        setEvoForm((form) => ({ ...form, api_key: '' }));
        setQr({
          open: true,
          status: data.qr ? 'waiting' : 'error',
          qr: data.qr || null,
          error: data.qr ? '' : 'The server did not return a QR code. Close this window and try again.',
          account: '',
          warning: String(data.warning || ''),
        });
        if (data.warning) {
          setResult((prev) => ({ ...prev, whatsapp: { ok: true, text: String(data.warning) } }));
        }
        await refresh();
      }
    } catch (err: any) {
      setResult((prev) => ({
        ...prev,
        whatsapp: { ok: false, text: friendlyEvolutionError(err) },
      }));
    } finally {
      setBusy(null);
    }
  };

  const retryQr = async () => {
    if (!canEdit || busy) return;
    setBusy('whatsapp-qr');
    try {
      const res = await api.post('/integrations/whatsapp/evolution/qr');
      const nextQr = res.data?.qr;
      if (!nextQr) throw new Error('The server did not return a new QR code.');
      setQr((prev) => ({ ...prev, status: 'waiting', qr: nextQr, error: '' }));
    } catch (err: any) {
      setQr((prev) => ({ ...prev, status: 'error', error: apiError(err, 'Could not get a new QR code.') }));
    } finally {
      setBusy(null);
    }
  };

  const closeQr = () => {
    setQr(emptyQr);
    setPairPhone('');
    setPairCode('');
    setPairError('');
  };

  // Link with an 8-digit code instead of scanning (works when a phone camera
  // refuses the QR or the tunnel keeps the QR short-lived).
  const requestPairingCode = async () => {
    if (!canEdit || pairBusy) return;
    const phone = pairPhone.replace(/\D/g, '');
    if (phone.length < 8) {
      setPairError('Enter the WhatsApp number with country code, digits only (e.g. 256700000000).');
      return;
    }
    setPairBusy(true);
    setPairError('');
    setPairCode('');
    try {
      const res = await api.post('/integrations/whatsapp/evolution/pairing-code', { phone });
      const code = String(res.data?.pairingCode || '');
      if (!code) throw new Error('The server did not return a code. Try again.');
      setPairCode(code);
    } catch (err: any) {
      setPairError(apiError(err, 'Could not create a pairing code. Try a new QR code instead.'));
    } finally {
      setPairBusy(false);
    }
  };

  // -------------------------------------------------------------------------
  // WhatsApp: Meta Cloud API guided connect
  // -------------------------------------------------------------------------
  // Meta Embedded Signup (OAuth): load the Facebook JS SDK once, capture the
  // WA_EMBEDDED_SIGNUP session info, then exchange the code on our server.
  const fbSessionRef = useRef<any>(null);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      try {
        const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (data?.type === 'WA_EMBEDDED_SIGNUP') fbSessionRef.current = data.data || data;
      } catch {}
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const loadFacebookSdk = () =>
    new Promise<any>((resolve, reject) => {
      const w: any = window;
      if (w.FB) {
        resolve(w.FB);
        return;
      }
      const previous = w.fbAsyncInit;
      w.fbAsyncInit = () => {
        try {
          if (previous) previous();
        } catch {}
        resolve(w.FB);
      };
      const script = document.createElement('script');
      script.src = 'https://connect.facebook.net/en_US/sdk.js';
      script.async = true;
      script.defer = true;
      script.onerror = () => reject(new Error('Could not load Facebook sign-in. Check your connection and try again.'));
      document.head.appendChild(script);
    });

  const connectMetaOauth = async () => {
    if (!canEdit || busy) return;
    const appId = String(platform.metaAppId || '');
    const configId = String(platform.metaEmbeddedConfigId || '');
    if (!appId || !configId) {
      setResult((prev) => ({
        ...prev,
        whatsapp: { ok: false, text: 'One-click Meta sign-in is not set up yet. The platform owner adds the Meta app once in the Connect with Meta (OAuth) tab above — or use Manual setup.' },
      }));
      return;
    }
    setBusy('whatsapp-meta-oauth');
    clearResult('whatsapp');
    fbSessionRef.current = null;
    try {
      const FB = await loadFacebookSdk();
      FB.init({ appId, xfbml: true, version: 'v21.0' });
      FB.login(
        async (response: any) => {
          try {
            const code = response?.authResponse?.code;
            if (!code) {
              setResult((prev) => ({
                ...prev,
                whatsapp: { ok: false, text: 'Meta sign-in was cancelled or did not complete. Please try again.' },
              }));
              return;
            }
            const session = fbSessionRef.current || {};
            const res = await api.post('/integrations/whatsapp/meta/oauth/exchange', {
              code,
              wabaId: session.waba_id || undefined,
              phoneNumberId: session.phone_number_id || undefined,
              businessId: session.business_id || undefined,
            });
            const data = res.data || {};
            setWaMethodOverride('meta_cloud');
            setMetaInfo({
              webhook_url: String(data.webhook_url || ''),
              verify_token: String(data.verify_token || ''),
            });
            setResult((prev) => ({
              ...prev,
              whatsapp: {
                ok: true,
                text: `${data.message || 'Connected via Meta.'}${data.warning ? ` ${data.warning}` : ''} Next: send a test message below.`,
              },
            }));
            await refresh();
          } catch (err: any) {
            setResult((prev) => ({
              ...prev,
              whatsapp: { ok: false, text: apiError(err, 'Meta sign-in failed. Please try again.') },
            }));
          } finally {
            setBusy(null);
          }
        },
        {
          config_id: configId,
          response_type: 'code',
          override_default_response_type: true,
          extras: { sessionInfo: { version: 2 }, setup: {} },
        }
      );
    } catch (err: any) {
      setResult((prev) => ({
        ...prev,
        whatsapp: { ok: false, text: apiError(err, 'Could not start Meta sign-in.') },
      }));
      setBusy(null);
    }
  };

  // Super admin: save the platform Meta app (App ID / secret / Embedded Signup
  // config ID) once, so every workspace can use one-click Meta sign-in.
  const saveMetaOauthConfig = async () => {
    if (!canEdit || busy) return;
    setBusy('meta-oauth-config');
    clearResult('whatsapp');
    try {
      const res = await api.post('/integrations/whatsapp/meta/oauth/config', {
        appId: metaOauthForm.appId.trim(),
        appSecret: metaOauthForm.appSecret.trim(),
        configId: metaOauthForm.configId.trim(),
      });
      const data = res.data || {};
      setPlatform((prev) => ({
        ...prev,
        metaOAuth: Boolean(data.metaOAuth),
        metaAppId: String(data.metaAppId || metaOauthForm.appId),
        metaEmbeddedConfigId: String(data.metaEmbeddedConfigId || metaOauthForm.configId),
        metaSecretSaved: Boolean(data.metaSecretSaved),
      }));
      setMetaOauthForm((form) => ({ ...form, appSecret: '' }));
      setResult((prev) => ({
        ...prev,
        whatsapp: {
          ok: true,
          text: data.metaOAuth
            ? 'Meta app saved. One-click connect is now live — use Connect with Meta below.'
            : 'Meta app values saved. Add all three (App ID, App Secret, Configuration ID) to switch one-click connect on.',
        },
      }));
    } catch (err: any) {
      setResult((prev) => ({
        ...prev,
        whatsapp: { ok: false, text: apiError(err, 'Could not save the Meta app values.') },
      }));
    } finally {
      setBusy(null);
    }
  };

  const connectMeta = async (e: FormEvent) => {
    e.preventDefault();
    if (!canEdit || busy) return;
    clearResult('whatsapp');
    const phoneNumberId = metaForm.phone_number_id.trim();
    const accessToken = metaForm.access_token.trim();
    const appSecret = metaForm.app_secret.trim();
    if (!phoneNumberId || !accessToken) {
      setResult((prev) => ({
        ...prev,
        whatsapp: { ok: false, text: 'Enter the Phone Number ID and Access Token from Meta.' },
      }));
      return;
    }
    setBusy('whatsapp-meta');
    try {
      const body: Record<string, string> = {
        phone_number_id: phoneNumberId,
        access_token: accessToken,
      };
      if (appSecret) body.app_secret = appSecret;
      const wabaId = metaForm.waba_id.trim();
      if (wabaId) body.waba_id = wabaId;
      const res = await api.post('/integrations/whatsapp/meta/connect', body);
      const data = res.data || {};
      setWaMethodOverride('meta_cloud');
      setMetaInfo({
        webhook_url: String(data.webhook_url || ''),
        verify_token: String(data.verify_token || ''),
      });
      setMetaForm({ phone_number_id: '', access_token: '', app_secret: '', waba_id: '' });
      setResult((prev) => ({
        ...prev,
        whatsapp: {
          ok: true,
          text:
            `${data.message || 'Meta WhatsApp connected.'} ` +
            'Copy the webhook URL and verify token below into your Meta app so incoming messages reach the bot.',
        },
      }));
      await refresh();
    } catch (err: any) {
      setResult((prev) => ({
        ...prev,
        whatsapp: { ok: false, text: apiError(err, 'Could not connect Meta WhatsApp.') },
      }));
    } finally {
      setBusy(null);
    }
  };

  const disconnectWhatsApp = async () => {
    if (!canEdit || busy) return;
    const provider = actualWaProvider;
    setBusy('whatsapp-disconnect');
    try {
      const res = await api.post(`/integrations/whatsapp/${provider === 'meta_cloud' ? 'meta' : 'evolution'}/disconnect`);
      setMetaInfo(null);
      setWaMethodOverride(provider);
      setResult((prev) => ({
        ...prev,
        whatsapp: {
          ok: true,
          text: String(res.data?.warning || (provider === 'meta_cloud' ? 'Meta WhatsApp disconnected.' : 'WhatsApp disconnected.')),
        },
      }));
      await refresh();
    } catch (err: any) {
      setResult((prev) => ({
        ...prev,
        whatsapp: { ok: false, text: apiError(err, 'Could not disconnect WhatsApp.') },
      }));
    } finally {
      setBusy(null);
    }
  };

  // -------------------------------------------------------------------------
  // Email: OAuth sign-in, app password connect, disconnect
  // -------------------------------------------------------------------------
  const startOAuth = async (provider: 'google' | 'microsoft') => {
    if (!canEdit || busy) return;
    clearResult('email');
    // Open the popup synchronously so the browser does not block it.
    const popup = window.open('about:blank', 'integration-oauth', 'width=520,height=700');
    if (!popup) {
      setResult((prev) => ({
        ...prev,
        email: { ok: false, text: 'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.' },
      }));
      return;
    }
    const busyKey = `oauth-${provider}`;
    setBusy(busyKey);
    try {
      popup.document.write('<p style="font-family: system-ui, sans-serif; padding: 24px; color: #475569;">Opening sign-in...</p>');
      const res = await api.post(`/integrations/email/oauth/${provider}/start`);
      const url = typeof res.data?.url === 'string' ? res.data.url : '';
      if (!url) throw new Error('The server did not return a sign-in link.');
      popup.location.href = url;
      const timer = window.setInterval(() => {
        if (popup.closed) {
          window.clearInterval(timer);
          setBusy((current) => (current === busyKey ? null : current));
        }
      }, 800);
    } catch (err: any) {
      try {
        popup.close();
      } catch {
        // Ignore a popup that is already closed.
      }
      setBusy(null);
      setResult((prev) => ({
        ...prev,
        email: { ok: false, text: apiError(err, 'Could not start sign-in.') },
      }));
    }
  };

  const changeEmailProvider = (providerId: string) => {
    const provider = emailChannel?.providers.find((p) => p.id === providerId);
    setEmailForm((form) => ({
      ...form,
      provider: providerId,
      host: String(presetField(provider, 'smtp_host') ?? ''),
      port: String(presetField(provider, 'smtp_port') ?? ''),
      secure: Boolean(presetField(provider, 'smtp_secure')),
    }));
  };

  const connectEmail = async (e: FormEvent) => {
    e.preventDefault();
    if (!canEdit || busy) return;
    clearResult('email');
    const email = emailForm.email.trim();
    const password = emailForm.password;
    if (!email || !password) {
      setResult((prev) => ({
        ...prev,
        email: { ok: false, text: 'Enter your email address and app password or API key.' },
      }));
      return;
    }
    if (emailForm.provider === 'smtp' && !emailForm.host.trim()) {
      setResult((prev) => ({
        ...prev,
        email: { ok: false, text: 'Enter your mail server host, for example smtp.example.com.' },
      }));
      return;
    }
    const payload: Record<string, any> = {
      provider: emailForm.provider,
      email,
      password,
    };
    const senderName = emailForm.sender_name.trim();
    const testToValue = emailForm.test_to.trim();
    if (senderName) payload.sender_name = senderName;
    if (testToValue) payload.test_to = testToValue;
    if (emailForm.provider === 'smtp') {
      payload.host = emailForm.host.trim();
      if (emailForm.port.trim() !== '') {
        const port = Number(emailForm.port);
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
          setResult((prev) => ({
            ...prev,
            email: { ok: false, text: 'Enter a port between 1 and 65535, for example 587 or 465.' },
          }));
          return;
        }
        payload.port = port;
      }
      payload.secure = emailForm.secure;
    }
    setBusy('email-connect');
    try {
      const res = await api.post('/integrations/email/connect', payload);
      setEmailForm((form) => ({ ...form, password: '', test_to: '' }));
      setResult((prev) => ({
        ...prev,
        email: { ok: true, text: String(res.data?.message || `Connected ${email}.`) },
      }));
      await refresh();
    } catch (err: any) {
      setResult((prev) => ({
        ...prev,
        email: { ok: false, text: friendlyEmailError(err) },
      }));
    } finally {
      setBusy(null);
    }
  };

  const disconnectEmail = async () => {
    if (!canEdit || busy) return;
    setBusy('email-disconnect');
    try {
      await api.post('/integrations/email/disconnect');
      setResult((prev) => ({ ...prev, email: { ok: true, text: 'Email disconnected.' } }));
      await refresh();
    } catch (err: any) {
      setResult((prev) => ({
        ...prev,
        email: { ok: false, text: apiError(err, 'Could not disconnect email.') },
      }));
    } finally {
      setBusy(null);
    }
  };

  // -------------------------------------------------------------------------
  // Raw provider fields (Advanced setup + SMS)
  // -------------------------------------------------------------------------
  const selectRawProvider = (channel: Channel, providerId: string) => {
    const provider = channel.providers.find((p) => p.id === providerId) || channel.providers[0];
    const next: Record<string, any> = { ...draft, [channel.provider_key]: provider.id };
    for (const f of provider.fields) {
      if (f.value !== undefined) next[f.key] = f.value;
    }
    setDraft(next);
    clearResult(channel.id);
  };

  const setDraftValue = (key: string, value: any) => {
    setDraft((prev: any) => ({ ...prev, [key]: value }));
  };

  const saveRawConfig = async (channel: Channel) => {
    if (!canEdit || busy) return;
    const provider = providerOf(channel);
    const fields: Record<string, any> = { [channel.provider_key]: provider.id };
    for (const f of provider.fields) {
      const value = draft[f.key];
      if (f.secret) {
        // Empty or masked secrets keep the saved value.
        if (value === undefined || value === '' || value === MASK) continue;
        fields[f.key] = value;
      } else if (f.type === 'number') {
        if (value === '' || value === null || value === undefined) continue;
        fields[f.key] = value;
      } else if (value !== undefined) {
        fields[f.key] = value;
      }
    }
    setBusy(`save-${channel.id}`);
    clearResult(channel.id);
    try {
      await api.put('/settings/config', fields);
      setResult((prev) => ({ ...prev, [channel.id]: { ok: true, text: 'Manual settings saved.' } }));
      await refresh();
    } catch (err: any) {
      setResult((prev) => ({
        ...prev,
        [channel.id]: { ok: false, text: apiError(err, 'Could not save these settings.') },
      }));
    } finally {
      setBusy(null);
    }
  };

  const renderField = (channelId: ChannelId, field: Field) => {
    const value = draft[field.key] ?? (field.secret ? '' : field.value ?? '');
    const masked = Boolean(field.secret && draft[field.key] === MASK);
    const id = `raw-${channelId}-${field.key}`;

    return (
      <div key={field.key} className={`min-w-0 ${field.type === 'textarea' ? 'sm:col-span-2' : ''}`}>
        <label htmlFor={id} className={labelClass}>{field.label}</label>
        {field.type === 'bool' ? (
          <label className="flex min-h-10 items-center gap-2 py-2 text-sm text-gray-700">
            <input
              id={id}
              type="checkbox"
              className="h-4 w-4 shrink-0 rounded border-gray-300 accent-emerald-600"
              checked={Boolean(draft[field.key] ?? field.value)}
              disabled={!canEdit}
              onChange={(e) => setDraftValue(field.key, e.target.checked)}
            />
            {field.help || 'On'}
          </label>
        ) : field.type === 'textarea' ? (
          <textarea
            id={id}
            rows={3}
            className={`${textareaClass} resize-y`}
            placeholder={field.placeholder}
            value={value}
            disabled={!canEdit}
            onChange={(e) => setDraftValue(field.key, e.target.value)}
          />
        ) : field.type === 'select' ? (
          <select
            id={id}
            className={fieldClass}
            value={String(value ?? '')}
            disabled={!canEdit}
            onChange={(e) => setDraftValue(field.key, e.target.value)}
          >
            {(field.options || []).map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        ) : (
          <input
            id={id}
            type={field.secret ? 'password' : field.type === 'number' ? 'number' : 'text'}
            className={fieldClass}
            placeholder={masked ? 'Saved. Leave blank to keep it.' : field.placeholder}
            value={masked ? '' : value}
            disabled={!canEdit}
            onChange={(e) =>
              setDraftValue(
                field.key,
                field.type === 'number' ? (e.target.value === '' ? '' : parseInt(e.target.value, 10)) : e.target.value
              )
            }
          />
        )}
        {field.help && field.type !== 'bool' && <p className="mt-1 text-xs text-gray-500">{field.help}</p>}
      </div>
    );
  };

  const renderRawForm = (channel: Channel) => {
    const provider = providerOf(channel);
    const saveKey = `save-${channel.id}`;
    return (
      <div className="min-w-0">
        <div className="mb-3">
          <label htmlFor={`raw-provider-${channel.id}`} className={labelClass}>Provider</label>
          <select
            id={`raw-provider-${channel.id}`}
            className={`${fieldClass} mb-2`}
            value={provider.id}
            disabled={!canEdit}
            onChange={(e) => selectRawProvider(channel, e.target.value)}
          >
            {channel.providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}{p.badge ? ` - ${p.badge}` : ''}
              </option>
            ))}
          </select>
          <p className="mt-1 break-words text-xs text-gray-500">{provider.help}</p>
          <a
            href={provider.docs_url}
            target="_blank"
            rel="noreferrer"
            className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline"
          >
            <ExternalLink size={12} className="shrink-0" /> {provider.docs_label}
          </a>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {provider.fields.map((f) => renderField(channel.id, f))}
        </div>
        <div className="mt-4 flex">
          <button
            type="button"
            onClick={() => saveRawConfig(channel)}
            disabled={!canEdit || busy === saveKey}
            className={neutralButton}
          >
            {busy === saveKey ? <Loader2 size={14} className="shrink-0 animate-spin" /> : null}
            {busy === saveKey ? 'Saving...' : 'Save manual settings'}
          </button>
        </div>
      </div>
    );
  };

  const renderAdvanced = (channel: Channel) => {
    const open = Boolean(advancedOpen[channel.id]);
    return (
      <div className="mt-4 rounded-lg border border-gray-200">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setAdvancedOpen((prev) => ({ ...prev, [channel.id]: !open }))}
          className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          <span>Advanced setup (manual fields)</span>
          {open ? <ChevronUp size={16} className="shrink-0" /> : <ChevronDown size={16} className="shrink-0" />}
        </button>
        {open && <div className="border-t border-gray-100 p-3">{renderRawForm(channel)}</div>}
      </div>
    );
  };

  const sendTest = async (channelId: ChannelId) => {
    if (!canEdit || testBusy) return;
    const to = (testTo[channelId] || '').trim();
    if (!to) {
      setResult((prev) => ({
        ...prev,
        [channelId]: { ok: false, text: 'Enter a test destination first. No message was sent.' },
      }));
      return;
    }
    setTestBusy(channelId);
    clearResult(channelId);
    try {
      const res = await api.post(`/settings/test/${channelId}`, { to });
      setTestDone((prev) => ({ ...prev, [channelId]: true }));
      setResult((prev) => ({
        ...prev,
        [channelId]: { ok: true, text: String(res.data?.message || 'It works.') },
      }));
    } catch (err: any) {
      setResult((prev) => ({
        ...prev,
        [channelId]: { ok: false, text: apiError(err, 'The test failed.') },
      }));
    } finally {
      setTestBusy(null);
    }
  };

  const renderTest = (channelId: ChannelId, placeholder: string, label: string) => {
    const sending = testBusy === channelId;
    return (
      <div className="mt-4">
        <label htmlFor={`test-to-${channelId}`} className={labelClass}>{label}</label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id={`test-to-${channelId}`}
            type="text"
            className={`${fieldClass} min-w-0 flex-1`}
            placeholder={placeholder}
            value={testTo[channelId] || ''}
            disabled={!canEdit}
            onChange={(e) => setTestTo((prev) => ({ ...prev, [channelId]: e.target.value }))}
          />
          <button
            type="button"
            onClick={() => sendTest(channelId)}
            disabled={!canEdit || sending}
            className={secondaryButton}
          >
            {sending ? <Loader2 size={14} className="shrink-0 animate-spin" /> : <Send size={14} className="shrink-0" />}
            {sending ? 'Sending...' : 'Send test'}
          </button>
        </div>
      </div>
    );
  };

  const renderResult = (channelId: ChannelId) => {
    const note = result[channelId];
    if (!note) return null;
    return (
      <p
        role={note.ok ? 'status' : 'alert'}
        className={`mt-3 flex items-start gap-1.5 text-sm ${note.ok ? 'text-emerald-700' : 'text-emerald-600'}`}
      >
        {note.ok ? (
          <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
        ) : (
          <XCircle size={15} className="mt-0.5 shrink-0" />
        )}
        <span className="min-w-0 break-words">{note.text}</span>
      </p>
    );
  };

  if (catalogLoading) {
    return <div className="flex min-h-[30vh] items-center justify-center text-sm text-gray-500">Loading integrations...</div>;
  }

  if (catalogError && channels.length === 0) {
    return (
      <div role="alert" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">
        {catalogError}
      </div>
    );
  }

  const emailProvider = emailChannel?.providers.find((p) => p.id === emailForm.provider) || emailChannel?.providers[0];
  const emailProviderHelp = emailProvider?.help || '';
  const emailProviderDocs = emailProvider?.docs_url || '';
  const emailProviderDocsLabel = emailProvider?.docs_label || '';
  const isResend = emailForm.provider === 'resend';
  const oauthAvailable = platform.googleOAuth || platform.microsoftOAuth;
  const smsProvider = smsChannel ? providerOf(smsChannel) : null;
  const smsConfigured = Boolean(smsProvider && smsProvider.require.every((key) => Boolean(draft[key])));
  const testDoneAny = Boolean(testDone.whatsapp || testDone.email || testDone.sms);
  const aiConfigured = Boolean(
    settings?.ai_api_key === MASK ||
      platformFreeAvailable ||
      settings?.ai_provider === 'ollama' ||
      settings?.ai_provider === 'lmstudio'
  );
  const setupDoneCount = [whatsappConnected, emailConnected, testDoneAny].filter(Boolean).length;

  return (
    <>
      <div className="min-w-0 max-w-3xl space-y-5">
        <p className="text-sm text-gray-500">
          Connect WhatsApp and email in a couple of clicks. Scan a QR code or sign in with your mail account; the
          platform tests the connection and saves it securely for you.
        </p>

        <div className="rounded-2xl border border-emerald-100 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-bold text-gray-900">Set up in 3 steps</h3>
            <span className="shrink-0 text-xs font-bold text-emerald-700">{setupDoneCount} of 3 done</span>
          </div>
          <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-emerald-50">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-emerald-600 transition-all duration-500"
              style={{ width: `${(setupDoneCount / 3) * 100}%` }}
            />
          </div>
          <ol className="mt-4 space-y-2.5">
            {[
              { done: whatsappConnected, label: 'Connect WhatsApp', hint: 'Scan a QR code with your phone — takes about a minute.', action: () => openChannel('whatsapp') },
              { done: emailConnected, label: 'Connect email', hint: 'Sign in with Google/Microsoft, or paste an app password.', action: () => openChannel('email') },
              { done: testDoneAny, label: 'Send a test message', hint: 'Confirm customers will actually receive your messages.', action: () => openChannel(testDone.whatsapp ? 'whatsapp' : 'email') },
            ].map((step, i) => (
              <li key={step.label} className="flex items-center gap-3">
                <span
                  className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-extrabold ${
                    step.done ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                  }`}
                >
                  {step.done ? <CheckCircle2 size={15} /> : i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-gray-900">{step.label}</span>
                  <span className="block break-words text-xs text-gray-500">{step.hint}</span>
                </span>
                {!step.done && (
                  <button
                    type="button"
                    onClick={step.action}
                    className="shrink-0 rounded-full border border-emerald-600 bg-white px-3 py-1.5 text-xs font-bold text-emerald-700 transition-colors hover:bg-emerald-50"
                  >
                    Open
                  </button>
                )}
              </li>
            ))}
          </ol>
          {setupDoneCount === 3 && (
            <p className="mt-3 flex items-start gap-1.5 text-sm font-medium text-emerald-800">
              <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
              All set — your assistant can reach customers on WhatsApp and email.
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3" aria-label="Connection overview">
          {[
            {
              id: 'whatsapp',
              icon: WhatsAppIcon,
              iconClasses: 'bg-emerald-500 text-white',
              label: 'WhatsApp',
              connected: whatsappConnected,
              detail: whatsappConnected
                ? String(settings?.whatsapp_connected_account || 'Connected')
                : 'Scan a QR code to connect',
              statusClasses: whatsappConnected ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-600',
            },
            {
              id: 'email',
              icon: Mail,
              iconClasses: 'bg-emerald-600 text-white',
              label: 'Email',
              connected: emailConnected,
              detail: emailConnected ? emailAccount || 'Connected' : 'Sign in or use an app password',
              statusClasses: emailConnected ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-600',
            },
            {
              id: 'sms',
              icon: Smartphone,
              iconClasses: 'bg-emerald-400 text-emerald-900',
              label: 'SMS',
              connected: smsConfigured,
              detail: smsConfigured ? 'Configured' : 'Optional — follow-ups by SMS',
              statusClasses: smsConfigured ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-600',
            },
          ].map((item) => (
            <button
              type="button"
              key={item.label}
              onClick={() => openChannel(item.id)}
              className="flex items-center gap-3 rounded-2xl border border-gray-100 bg-white p-3.5 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md"
            >
              <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${item.iconClasses}`}>
                <item.icon size={19} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-gray-900">{item.label}</span>
                <span className="block truncate text-xs text-gray-500">{item.detail}</span>
              </span>
              <span className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-semibold ${item.statusClasses}`}>
                {item.connected ? 'Connected' : 'Set up'}
              </span>
              <ChevronDown size={16} className="shrink-0 text-gray-400" />
            </button>
          ))}
        </div>

        {!canEdit && (
          <div className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
            Only an administrator can connect, test or disconnect integrations.
          </div>
        )}
        {refreshError && (
          <div role="alert" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">
            {refreshError}
          </div>
        )}

        {/* ============================== WHATSAPP ============================== */}
        {whatsappChannel && (
          <section id="integration-whatsapp" className={`${cardClass} scroll-mt-6`} aria-label="WhatsApp connection">
            <button
              type="button"
              onClick={() => toggleChannel('whatsapp')}
              aria-expanded={Boolean(openChannels.whatsapp)}
              className="flex w-full items-center justify-between gap-3 text-left"
            >
              <div className="flex min-w-0 items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600">
                  <WhatsAppIcon size={22} className="text-emerald-600" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-gray-900 sm:text-lg">{whatsappChannel.label}</h2>
                  <p className="mt-0.5 break-words text-sm text-gray-500">{whatsappChannel.description}</p>
                </div>
              </div>
              <span className="flex shrink-0 items-center gap-2">
                {connectedBadge(whatsappConnected)}
                <ChevronDown size={18} className={`text-gray-400 transition-transform duration-200 ${openChannels.whatsapp ? 'rotate-180' : ''}`} />
              </span>
            </button>
            {openChannels.whatsapp && (
              <>

            {whatsappConnected && !aiConfigured && (
              <div className="mt-4 flex items-start gap-2 rounded-xl bg-emerald-50 p-3.5 text-sm leading-relaxed text-emerald-900 ring-1 ring-emerald-200">
                <ShieldCheck size={17} className="mt-0.5 shrink-0" />
                <span className="min-w-0 break-words">
                  <strong>WhatsApp is connected — one more step:</strong> real AI replies need an AI provider.
                  Until you connect one, customers receive short holding replies. It takes about 2 minutes with a
                  free key.{' '}
                  <Link to="/assistant" className="font-bold text-emerald-700 underline">
                    Connect free AI in the AI Assistant studio
                  </Link>
                </span>
              </div>
            )}

            {whatsappConnected && (
              <div className="mt-4 flex flex-col gap-3 rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="break-words text-sm font-medium text-emerald-800">
                    Connected{settings?.whatsapp_connected_account ? `: ${settings.whatsapp_connected_account}` : ''}
                  </p>
                  <p className="break-words text-xs text-emerald-700">
                    {actualWaProvider === 'meta_cloud' ? 'WhatsApp Cloud API (Meta)' : 'Evolution API (QR code)'}
                    {settings?.whatsapp_phone_number ? ` · ${settings.whatsapp_phone_number}` : ''}
                  </p>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={disconnectWhatsApp}
                    disabled={Boolean(busy)}
                    className={dangerButton}
                  >
                    {busy === 'whatsapp-disconnect' ? (
                      <Loader2 size={14} className="shrink-0 animate-spin" />
                    ) : (
                      <Unplug size={14} className="shrink-0" />
                    )}
                    {busy === 'whatsapp-disconnect' ? 'Disconnecting...' : 'Disconnect'}
                  </button>
                )}
              </div>
            )}

            <div className="mt-5">
              <p className={labelClass}>Choose how to connect</p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="tablist" aria-label="WhatsApp connection method">
                <button
                  type="button"
                  role="tab"
                  aria-selected={waMethod === 'evolution'}
                  onClick={() => setWaMethodOverride('evolution')}
                  className={`flex items-start gap-2.5 rounded-lg border p-3 text-left transition-colors ${
                    waMethod === 'evolution'
                      ? 'border-emerald-500 bg-emerald-50 ring-2 ring-emerald-500/20'
                      : 'border-gray-200 bg-white hover:bg-gray-50'
                  }`}
                >
                  <QrCode size={18} className={`mt-0.5 shrink-0 ${waMethod === 'evolution' ? 'text-emerald-700' : 'text-gray-500'}`} />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-gray-900">Scan QR with your phone</span>
                    <span className="mt-0.5 block text-xs text-gray-500">Easiest — no Meta app needed. Scan once with WhatsApp on the business phone.</span>
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={waMethod === 'meta_oauth'}
                  onClick={() => setWaMethodOverride('meta_oauth')}
                  className={`flex items-start gap-2.5 rounded-lg border p-3 text-left transition-colors ${
                    waMethod === 'meta_oauth'
                      ? 'border-emerald-500 bg-emerald-50 ring-2 ring-emerald-500/20'
                      : 'border-gray-200 bg-white hover:bg-gray-50'
                  }`}
                >
                  <KeyRound size={18} className={`mt-0.5 shrink-0 ${waMethod === 'meta_oauth' ? 'text-emerald-700' : 'text-gray-500'}`} />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-gray-900">Connect with Meta (OAuth)</span>
                    <span className="mt-0.5 block text-xs text-gray-500">One-click Facebook sign-in. Pick your business and number — nothing to paste.</span>
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={waMethod === 'meta_cloud'}
                  onClick={() => setWaMethodOverride('meta_cloud')}
                  className={`flex items-start gap-2.5 rounded-lg border p-3 text-left transition-colors ${
                    waMethod === 'meta_cloud'
                      ? 'border-emerald-500 bg-emerald-50 ring-2 ring-emerald-500/20'
                      : 'border-gray-200 bg-white hover:bg-gray-50'
                  }`}
                >
                  <ShieldCheck size={18} className={`mt-0.5 shrink-0 ${waMethod === 'meta_cloud' ? 'text-emerald-700' : 'text-gray-500'}`} />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-gray-900">Official Meta number</span>
                    <span className="mt-0.5 block text-xs text-gray-500">For businesses that already have a Meta app. Paste three values from Meta.</span>
                  </span>
                </button>
              </div>
            </div>

            {waMethod === 'evolution' && (
              <div className="mt-4 rounded-lg border border-gray-200 p-3 sm:p-4">
                <ol className="mb-3 grid grid-cols-3 gap-2 text-center text-[11px] font-semibold text-gray-600">
                  {['1. Connect', '2. Scan QR code', '3. You are live'].map((step) => (
                    <li key={step} className="rounded-full bg-emerald-50 px-2 py-1.5 text-emerald-800">{step}</li>
                  ))}
                </ol>
                {!platform.evolution && (
                  <p className="mb-3 rounded-xl bg-emerald-50 p-3 text-xs leading-relaxed text-emerald-900">
                    <strong>No Evolution server yet?</strong> QR setup needs a small server program you run yourself
                    (Docker/VPS). If you don’t have one, choose <strong>Official Meta number</strong> above instead —
                    it works straight from Meta with nothing to host.
                  </p>
                )}
                <p className="text-sm text-gray-600">
                  Click connect and scan the QR code with the business phone in WhatsApp &gt; Linked devices &gt; Link a
                  device. The webhook is set up automatically.
                </p>
                {platform.evolution ? (
                  <p className="mt-2 flex items-start gap-2 rounded-md bg-emerald-50 p-2.5 text-xs text-emerald-800">
                    <ShieldCheck size={15} className="mt-0.5 shrink-0" />
                    <span>This platform already has an Evolution API server connected — nothing else to paste.</span>
                  </p>
                ) : (
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="min-w-0">
                      <label htmlFor="evo-url" className={labelClass}>Server address</label>
                      <input
                        id="evo-url"
                        type="url"
                        className={fieldClass}
                        placeholder="https://evolution.yourdomain.com"
                        value={evoForm.api_url}
                        disabled={!canEdit}
                        onChange={(e) => { setEvoForm((form) => ({ ...form, api_url: e.target.value })); setEvoCheck(null); }}
                      />
                    </div>
                    <div className="min-w-0">
                      <label htmlFor="evo-key" className={labelClass}>Secret key</label>
                      <input
                        id="evo-key"
                        type="password"
                        autoComplete="new-password"
                        className={fieldClass}
                        placeholder={evolutionKeySaved ? 'Saved. Leave blank to keep it.' : 'AUTHENTICATION_API_KEY'}
                        value={evoForm.api_key}
                        disabled={!canEdit}
                        onChange={(e) => { setEvoForm((form) => ({ ...form, api_key: e.target.value })); setEvoCheck(null); }}
                      />
                    </div>
                    <p className="text-xs text-gray-500 sm:col-span-2">
                      Running Evolution in Docker? Use the public HTTPS address of your Evolution server and the key from
                      its <code>AUTHENTICATION_API_KEY</code>.{' '}
                      <a
                        href="https://doc.evolution-api.com/v2/en/get-started/introduction"
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline"
                      >
                        Evolution guide <ExternalLink size={11} />
                      </a>
                    </p>
                  </div>
                )}
                {!platform.evolution && (
                  <div className="mt-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <button
                        type="button"
                        onClick={checkEvolution}
                        disabled={!canEdit || Boolean(busy)}
                        className={secondaryButton}
                      >
                        {busy === 'whatsapp-evolution-check' ? (
                          <Loader2 size={15} className="shrink-0 animate-spin" />
                        ) : (
                          <ShieldCheck size={15} className="shrink-0 text-emerald-600" />
                        )}
                        {busy === 'whatsapp-evolution-check' ? 'Checking...' : '1. Check server'}
                      </button>
                      {evoCheck && evoCheck.status !== 'checking' && (
                        <p className={`break-words text-xs font-medium ${evoCheck.status === 'ok' ? 'text-emerald-700' : 'text-red-600'}`}>
                          {evoCheck.message}
                        </p>
                      )}
                    </div>
                    {evoCheck?.status !== 'ok' && (
                      <p className="mt-1.5 text-xs text-gray-400">Tip: tap Check server first — it confirms the address and key before showing the QR code.</p>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  onClick={connectEvolution}
                  disabled={!canEdit || Boolean(busy) || (!platform.evolution && evoCheck?.status !== 'ok')}
                  className={`${primaryButton} mt-3 w-full sm:w-auto`}
                >
                  {busy === 'whatsapp-evolution' ? (
                    <Loader2 size={16} className="shrink-0 animate-spin" />
                  ) : (
                    <QrCode size={16} className="shrink-0" />
                  )}
                  {busy === 'whatsapp-evolution'
                    ? 'Preparing QR code...'
                    : whatsappConnected && actualWaProvider === 'evolution'
                      ? 'Reconnect with QR code'
                      : platform.evolution
                        ? 'Connect with QR code'
                        : '2. Show my QR code'}
                </button>
              </div>
            )}

            {waMethod === 'meta_oauth' && (
              <div className="mt-4 rounded-lg border border-gray-200 p-3 sm:p-4">
                <ol className="mb-3 grid grid-cols-3 gap-2 text-center text-[11px] font-semibold text-gray-600">
                  {['1. Sign in with Facebook', '2. Pick business & number', '3. You are live'].map((step) => (
                    <li key={step} className="rounded-full bg-emerald-50 px-2 py-1.5 text-emerald-800">{step}</li>
                  ))}
                </ol>
                {platform.metaOAuth ? (
                  <div className="rounded-xl bg-emerald-50/70 p-4 ring-1 ring-emerald-100">
                    <p className="text-sm text-gray-700">
                      Sign in with Facebook, pick or create your WhatsApp business account and number — Halo fills
                      everything in automatically. No tokens to copy, nothing to host.
                    </p>
                    <button
                      type="button"
                      onClick={connectMetaOauth}
                      disabled={!canEdit || Boolean(busy)}
                      className={`${primaryButton} mt-3 w-full sm:w-auto`}
                    >
                      {busy === 'whatsapp-meta-oauth' ? (
                        <Loader2 size={16} className="shrink-0 animate-spin" />
                      ) : (
                        <KeyRound size={16} className="shrink-0" />
                      )}
                      {busy === 'whatsapp-meta-oauth'
                        ? 'Waiting for Meta...'
                        : whatsappConnected && actualWaProvider === 'meta_cloud'
                          ? 'Reconnect with Meta'
                          : 'Connect with Meta'}
                    </button>
                    <p className="mt-2 text-xs text-gray-500">
                      While the Meta app is in Development, only app test users can connect. Put the app Live when
                      you are ready for any customer to use this.
                    </p>
                  </div>
                ) : (
                  <div>
                    <p className="rounded-xl bg-emerald-50/70 p-3 text-xs leading-relaxed text-emerald-900">
                      <strong>One-time setup by the platform owner</strong> (about 5 minutes, once — then every
                      workspace gets the one-click button):
                    </p>
                    <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-gray-700">
                      <li>
                        Open{' '}
                        <a href="https://developers.facebook.com/apps/" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline">
                          Meta for Developers <ExternalLink size={11} />
                        </a>{' '}
                        , sign in with Facebook, then <strong>My Apps → Create App</strong> and choose a business type.
                      </li>
                      <li>
                        Add the <strong>WhatsApp</strong> use case, then add <strong>Facebook Login for Business</strong>{' '}
                        with permissions <code>whatsapp_business_management</code> and <code>whatsapp_business_messaging</code>.
                      </li>
                      <li>
                        In that Facebook Login config, <strong>Create configuration</strong> (Embedded Signup) and copy
                        its <strong>Configuration ID</strong>. The <strong>App ID</strong> is at the top of the app page.
                      </li>
                      <li><strong>App Settings → Basic → App Secret → Show</strong>, then copy the secret.</li>
                      <li>Paste the three values below and tap <strong>Save Meta app</strong>.</li>
                    </ol>
                  </div>
                )}
                {platform.metaConfigEditable ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void saveMetaOauthConfig();
                    }}
                    className="mt-4 space-y-3"
                  >
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="min-w-0">
                        <label htmlFor="meta-oauth-app-id" className={labelClass}>Meta App ID</label>
                        <input
                          id="meta-oauth-app-id"
                          type="text"
                          className={fieldClass}
                          placeholder="123456789012345"
                          value={metaOauthForm.appId}
                          disabled={!canEdit}
                          onChange={(e) => setMetaOauthForm((form) => ({ ...form, appId: e.target.value }))}
                        />
                      </div>
                      <div className="min-w-0">
                        <label htmlFor="meta-oauth-config-id" className={labelClass}>Embedded Signup Configuration ID</label>
                        <input
                          id="meta-oauth-config-id"
                          type="text"
                          className={fieldClass}
                          placeholder="987654321098765"
                          value={metaOauthForm.configId}
                          disabled={!canEdit}
                          onChange={(e) => setMetaOauthForm((form) => ({ ...form, configId: e.target.value }))}
                        />
                      </div>
                      <div className="min-w-0 sm:col-span-2">
                        <label htmlFor="meta-oauth-secret" className={labelClass}>App Secret</label>
                        <input
                          id="meta-oauth-secret"
                          type="password"
                          autoComplete="new-password"
                          className={fieldClass}
                          placeholder={platform.metaSecretSaved ? 'Saved securely. Leave blank to keep it.' : 'App secret from Meta'}
                          value={metaOauthForm.appSecret}
                          disabled={!canEdit}
                          onChange={(e) => setMetaOauthForm((form) => ({ ...form, appSecret: e.target.value }))}
                        />
                        <p className="mt-1 text-xs text-gray-500">Stored encrypted on the server. Never shown again.</p>
                      </div>
                    </div>
                    <button
                      type="submit"
                      disabled={!canEdit || Boolean(busy)}
                      className={`${primaryButton} w-full sm:w-auto`}
                    >
                      {busy === 'meta-oauth-config' ? (
                        <Loader2 size={16} className="shrink-0 animate-spin" />
                      ) : (
                        <KeyRound size={16} className="shrink-0" />
                      )}
                      {busy === 'meta-oauth-config' ? 'Saving...' : 'Save Meta app'}
                    </button>
                  </form>
                ) : (
                  !platform.metaOAuth && (
                    <p className="mt-3 rounded-xl bg-gray-50 p-3 text-xs leading-relaxed text-gray-600 ring-1 ring-gray-100">
                      Only the platform owner (super admin) can add these values. Log in with the super admin
                      account to set up one-click Meta connect for everyone — or use <strong>Manual setup</strong> in
                      the Official Meta number tab.
                    </p>
                  )
                )}
              </div>
            )}

            {waMethod === 'meta_cloud' && (
              <div className="mt-4 rounded-lg border border-gray-200 p-3 sm:p-4">
                <p className="mb-3 rounded-xl bg-emerald-50/70 p-3 text-xs leading-relaxed text-emerald-900">
                  Manual setup: copy three values from your Meta app. Prefer one-click sign-in?{' '}
                  <button
                    type="button"
                    onClick={() => setWaMethodOverride('meta_oauth')}
                    className="font-semibold text-emerald-700 underline"
                  >
                    Use Connect with Meta (OAuth)
                  </button>
                  .
                </p>
                <form onSubmit={connectMeta} className="space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="min-w-0">
                      <label htmlFor="meta-phone-id" className={labelClass}>Step 1 · Phone Number ID</label>
                      <input
                        id="meta-phone-id"
                        type="text"
                        className={fieldClass}
                        placeholder="123456789012345"
                        value={metaForm.phone_number_id}
                        disabled={!canEdit}
                        onChange={(e) => setMetaForm((form) => ({ ...form, phone_number_id: e.target.value }))}
                      />
                    </div>
                    <div className="min-w-0">
                      <label htmlFor="meta-token" className={labelClass}>Step 2 · Access Token</label>
                      <input
                        id="meta-token"
                        type="password"
                        autoComplete="new-password"
                        className={fieldClass}
                        placeholder="EAAG..."
                        value={metaForm.access_token}
                        disabled={!canEdit}
                        onChange={(e) => setMetaForm((form) => ({ ...form, access_token: e.target.value }))}
                      />
                    </div>
                    <div className="min-w-0 sm:col-span-2">
                      <label htmlFor="meta-app-secret" className={labelClass}>Step 3 · App Secret</label>
                      <input
                        id="meta-app-secret"
                        type="password"
                        autoComplete="new-password"
                        className={fieldClass}
                        placeholder={appSecretSaved ? 'Saved. Leave blank to keep it.' : 'From Meta > App settings > Basic'}
                        value={metaForm.app_secret}
                        disabled={!canEdit}
                        onChange={(e) => setMetaForm((form) => ({ ...form, app_secret: e.target.value }))}
                      />
                      <p className="mt-1 text-xs text-gray-500">
                        Used to verify that incoming webhooks really come from Meta. Required for live use.
                      </p>
                    </div>
                    <div className="min-w-0 sm:col-span-2">
                      <label htmlFor="meta-waba" className={labelClass}>Step 4 · WhatsApp Business Account ID (WABA ID, optional)</label>
                      <input
                        id="meta-waba"
                        type="text"
                        className={fieldClass}
                        placeholder="123456789012345"
                        value={metaForm.waba_id}
                        disabled={!canEdit}
                        onChange={(e) => setMetaForm((form) => ({ ...form, waba_id: e.target.value }))}
                      />
                      <p className="mt-1 text-xs text-gray-500">Shown in Meta &gt; WhatsApp &gt; API Setup. Helps with templates and account checks.</p>
                    </div>
                  </div>
                  <p className="text-xs text-gray-500">
                    Find these in Meta &gt; WhatsApp &gt; API Setup. Use a permanent system user token so it does not
                    expire.{' '}
                    <a
                      href={whatsappChannel.providers.find((p) => p.id === 'meta_cloud')?.docs_url || 'https://developers.facebook.com/docs/whatsapp/cloud-api/get-started'}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline"
                    >
                      Meta setup guide <ExternalLink size={11} />
                    </a>
                  </p>
                  <button type="submit" disabled={!canEdit || Boolean(busy)} className={`${primaryButton} w-full sm:w-auto`}>
                    {busy === 'whatsapp-meta' ? (
                      <Loader2 size={16} className="shrink-0 animate-spin" />
                    ) : (
                      <ShieldCheck size={16} className="shrink-0" />
                    )}
                    {busy === 'whatsapp-meta'
                      ? 'Checking with Meta...'
                      : whatsappConnected && actualWaProvider === 'meta_cloud'
                        ? 'Update Meta connection'
                        : 'Connect Meta WhatsApp'}
                  </button>
                </form>

                {showMetaDetails && (
                  <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Webhook details for Meta</p>
                    {metaWebhookUrl && (
                      <div className="mt-2">
                        <p className="mb-1 text-xs font-medium text-gray-700">Callback URL</p>
                        <div className="flex items-center gap-2">
                          <code className="min-w-0 flex-1 break-all rounded-md border border-gray-200 bg-white px-2 py-1.5 text-xs text-gray-800">
                            {metaWebhookUrl}
                          </code>
                          <button
                            type="button"
                            onClick={() => copyText('meta-webhook', metaWebhookUrl)}
                            className={copyButton}
                          >
                            {copiedKey === 'meta-webhook' ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      </div>
                    )}
                    {metaVerifyToken && (
                      <div className="mt-2">
                        <p className="mb-1 text-xs font-medium text-gray-700">Verify token</p>
                        <div className="flex items-center gap-2">
                          <code className="min-w-0 flex-1 break-all rounded-md border border-gray-200 bg-white px-2 py-1.5 text-xs text-gray-800">
                            {metaVerifyToken}
                          </code>
                          <button
                            type="button"
                            onClick={() => copyText('meta-token', metaVerifyToken)}
                            className={copyButton}
                          >
                            {copiedKey === 'meta-token' ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      </div>
                    )}
                    <p className="mt-2 text-xs text-gray-500">
                      In Meta &gt; WhatsApp &gt; Configuration, paste the callback URL, enter the verify token, and
                      subscribe to the <code>messages</code> webhook field.
                    </p>
                  </div>
                )}
              </div>
            )}

            {renderTest('whatsapp', 'Test phone number with country code, e.g. +256700000000', 'Send a WhatsApp test message')}
            <p className="mt-2 text-xs text-gray-500">
              The test message arrives on the number you type above, not on the business phone. A phone logged in to the
              business number cannot show its own messages. On a brand new number, Meta can only message people outside
              the 24-hour window with an approved template, and the test number can only message numbers on your Meta
              recipient list.
            </p>
            {renderResult('whatsapp')}
            {renderAdvanced(whatsappChannel)}
              </>
            )}
          </section>
        )}

        {/* ================================ EMAIL =============================== */}
        {emailChannel && (
          <section id="integration-email" className={`${cardClass} scroll-mt-6`} aria-label="Email connection">
            <button
              type="button"
              onClick={() => toggleChannel('email')}
              aria-expanded={Boolean(openChannels.email)}
              className="flex w-full items-center justify-between gap-3 text-left"
            >
              <div className="flex min-w-0 items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600">
                  <Mail size={20} />
                </span>
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-gray-900 sm:text-lg">{emailChannel.label}</h2>
                  <p className="mt-0.5 break-words text-sm text-gray-500">{emailChannel.description}</p>
                </div>
              </div>
              <span className="flex shrink-0 items-center gap-2">
                {connectedBadge(emailConnected)}
                <ChevronDown size={18} className={`text-gray-400 transition-transform duration-200 ${openChannels.email ? 'rotate-180' : ''}`} />
              </span>
            </button>
            {openChannels.email && (
              <>

            {emailConnected && (
              <div className="mt-4 flex flex-col gap-3 rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="break-words text-sm font-medium text-emerald-800">
                    Connected{emailAccount ? `: ${emailAccount}` : ''}
                  </p>
                  <p className="text-xs text-emerald-700">{emailMethodLabel}</p>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={disconnectEmail}
                    disabled={Boolean(busy)}
                    className={dangerButton}
                  >
                    {busy === 'email-disconnect' ? (
                      <Loader2 size={14} className="shrink-0 animate-spin" />
                    ) : (
                      <Unplug size={14} className="shrink-0" />
                    )}
                    {busy === 'email-disconnect' ? 'Disconnecting...' : 'Disconnect'}
                  </button>
                )}
              </div>
            )}

            {oauthAvailable && (
              <ol className="mb-4 grid grid-cols-3 gap-2 text-center text-[11px] font-semibold text-gray-600">
                {['1. Sign in', '2. Approve access', '3. You are live'].map((step) => (
                  <li key={step} className="rounded-full bg-emerald-50 px-2 py-1.5 text-emerald-800">{step}</li>
                ))}
              </ol>
            )}
            {oauthAvailable ? (
              <div className="mt-5">
                <p className={labelClass}>One-click sign in</p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  {platform.googleOAuth && (
                    <button
                      type="button"
                      onClick={() => startOAuth('google')}
                      disabled={!canEdit || Boolean(busy)}
                      className={`${neutralButton} w-full sm:w-auto`}
                    >
                      {busy === 'oauth-google' ? (
                        <Loader2 size={16} className="shrink-0 animate-spin" />
                      ) : (
                        <Mail size={16} className="shrink-0" />
                      )}
                      {busy === 'oauth-google' ? 'Waiting for Google...' : 'Continue with Google'}
                    </button>
                  )}
                  {platform.microsoftOAuth && (
                    <button
                      type="button"
                      onClick={() => startOAuth('microsoft')}
                      disabled={!canEdit || Boolean(busy)}
                      className={`${neutralButton} w-full sm:w-auto`}
                    >
                      {busy === 'oauth-microsoft' ? (
                        <Loader2 size={16} className="shrink-0 animate-spin" />
                      ) : (
                        <Mail size={16} className="shrink-0" />
                      )}
                      {busy === 'oauth-microsoft' ? 'Waiting for Microsoft...' : 'Continue with Microsoft'}
                    </button>
                  )}
                </div>
                <p className="mt-2 text-xs text-gray-500">
                  Sign in with the mailbox that should send requirements and follow-ups. Access is saved encrypted so
                  follow-ups can still send after the sign-in window closes.
                </p>
                <div className="my-4 flex items-center gap-3 text-xs text-gray-400">
                  <span className="h-px flex-1 bg-gray-200" />
                  or use an app password
                  <span className="h-px flex-1 bg-gray-200" />
                </div>
              </div>
            ) : (
              <p className="mt-4 rounded-lg bg-gray-50 p-3 text-xs text-gray-600">
                Google / Microsoft one-click sign in is not configured on this server. Use your email app password
                below, or ask the administrator to add the OAuth keys shown in <code>.env.example</code>.
              </p>
            )}

            <form onSubmit={connectEmail} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="min-w-0 sm:col-span-2">
                  <label htmlFor="email-app-provider" className={labelClass}>Email provider</label>
                  <select
                    id="email-app-provider"
                    className={fieldClass}
                    value={emailForm.provider}
                    disabled={!canEdit}
                    onChange={(e) => changeEmailProvider(e.target.value)}
                  >
                    {emailChannel.providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}{p.badge ? ` - ${p.badge}` : ''}
                      </option>
                    ))}
                  </select>
                  {emailProviderHelp && (
                    <p className="mt-1 break-words text-xs text-gray-500">
                      {emailProviderHelp}{' '}
                      {emailProviderDocs && (
                        <a
                          href={emailProviderDocs}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline"
                        >
                          {emailProviderDocsLabel} <ExternalLink size={11} />
                        </a>
                      )}
                    </p>
                  )}
                  {(EMAIL_PROVIDER_STEPS[emailForm.provider] || []).length > 0 && (
                    <ol className="mt-3 space-y-1.5 rounded-xl bg-emerald-50/80 p-3.5 text-xs leading-relaxed text-emerald-900">
                      {(EMAIL_PROVIDER_STEPS[emailForm.provider] || []).map((step: string, i: number) => (
                        <li key={i} className="flex gap-2">
                          <span className="font-extrabold">{i + 1}.</span>
                          <span className="break-words">{step}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
                <div className="min-w-0">
                  <label htmlFor="email-app-address" className={labelClass}>
                    {isResend ? 'Send from this email address' : 'Email address'}
                  </label>
                  <input
                    id="email-app-address"
                    type="email"
                    autoComplete="email"
                    className={fieldClass}
                    placeholder={emailForm.provider === 'gmail' ? 'you@gmail.com' : 'you@yourbusiness.com'}
                    value={emailForm.email}
                    disabled={!canEdit}
                    onChange={(e) => setEmailForm((form) => ({ ...form, email: e.target.value }))}
                  />
                </div>
                <div className="min-w-0">
                  <label htmlFor="email-app-password" className={labelClass}>
                    {isResend ? 'Resend API key' : 'App password'}
                  </label>
                  <div className="relative">
                    <input
                      id="email-app-password"
                      type={showEmailPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      className={`${fieldClass} pr-11`}
                      placeholder={isResend ? 're_...' : 'Paste the app password'}
                      value={emailForm.password}
                      disabled={!canEdit}
                      onChange={(e) => setEmailForm((form) => ({ ...form, password: e.target.value }))}
                    />
                    <button
                      type="button"
                      onClick={() => setShowEmailPassword((v) => !v)}
                      aria-label={showEmailPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600"
                    >
                      {showEmailPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>
                {emailForm.provider === 'smtp' && (
                  <>
                    <div className="min-w-0">
                      <label htmlFor="email-app-host" className={labelClass}>Mail server</label>
                      <input
                        id="email-app-host"
                        type="text"
                        className={fieldClass}
                        placeholder="smtp.yourprovider.com"
                        value={emailForm.host}
                        disabled={!canEdit}
                        onChange={(e) => setEmailForm((form) => ({ ...form, host: e.target.value }))}
                      />
                    </div>
                    <div className="min-w-0">
                      <label htmlFor="email-app-port" className={labelClass}>Port</label>
                      <input
                        id="email-app-port"
                        type="number"
                        min="1"
                        max="65535"
                        className={fieldClass}
                        placeholder="587"
                        value={emailForm.port}
                        disabled={!canEdit}
                        onChange={(e) => setEmailForm((form) => ({ ...form, port: e.target.value }))}
                      />
                    </div>
                    <label className="flex items-center gap-2 text-sm text-gray-700 sm:col-span-2">
                      <input
                        type="checkbox"
                        className="h-4 w-4 shrink-0 rounded border-gray-300 accent-emerald-600"
                        checked={emailForm.secure}
                        disabled={!canEdit}
                        onChange={(e) => setEmailForm((form) => ({ ...form, secure: e.target.checked }))}
                      />
                      Use TLS on port 465 (leave off for STARTTLS on port 587)
                    </label>
                  </>
                )}
                <div className="min-w-0">
                  <label htmlFor="email-app-name" className={labelClass}>Sender name (optional)</label>
                  <input
                    id="email-app-name"
                    type="text"
                    className={fieldClass}
                    placeholder="Your business name"
                    value={emailForm.sender_name}
                    disabled={!canEdit}
                    onChange={(e) => setEmailForm((form) => ({ ...form, sender_name: e.target.value }))}
                  />
                </div>
                <div className="min-w-0">
                  <label htmlFor="email-app-test-to" className={labelClass}>Send test email to (optional)</label>
                  <input
                    id="email-app-test-to"
                    type="email"
                    className={fieldClass}
                    placeholder="you@example.com"
                    value={emailForm.test_to}
                    disabled={!canEdit}
                    onChange={(e) => setEmailForm((form) => ({ ...form, test_to: e.target.value }))}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <button type="submit" disabled={!canEdit || Boolean(busy)} className={`${primaryButton} w-full sm:w-auto`}>
                  {busy === 'email-connect' ? (
                    <Loader2 size={16} className="shrink-0 animate-spin" />
                  ) : (
                    <Mail size={16} className="shrink-0" />
                  )}
                  {busy === 'email-connect' ? 'Checking login...' : 'Connect email'}
                </button>
                <p className="text-xs text-gray-500">
                  We test the login before saving. Your password is encrypted and never shown again.
                </p>
              </div>
            </form>

            {renderTest('email', 'Test email address', 'Send a test email')}
            {renderResult('email')}
            {renderAdvanced(emailChannel)}
              </>
            )}
          </section>
        )}

        {/* ================================= SMS =============================== */}
        {smsChannel && (
          <section id="integration-sms" className={`${cardClass} scroll-mt-6`} aria-label="SMS connection">
            <button
              type="button"
              onClick={() => toggleChannel('sms')}
              aria-expanded={Boolean(openChannels.sms)}
              className="flex w-full items-center justify-between gap-3 text-left"
            >
              <div className="flex min-w-0 items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600">
                  <Smartphone size={20} />
                </span>
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-gray-900 sm:text-lg">{smsChannel.label}</h2>
                  <p className="mt-0.5 break-words text-sm text-gray-500">{smsChannel.description}</p>
                </div>
              </div>
              <span className="flex shrink-0 items-center gap-2">
                {connectedBadge(smsConfigured, 'Configured')}
                <ChevronDown size={18} className={`text-gray-400 transition-transform duration-200 ${openChannels.sms ? 'rotate-180' : ''}`} />
              </span>
            </button>
            {openChannels.sms && (
              <>

            <div className="mt-4">{renderRawForm(smsChannel)}</div>
            {renderTest('sms', 'Test phone number with country code', 'Send a test SMS')}
            {renderResult('sms')}
              </>
            )}
          </section>
        )}
      </div>

      {/* ============================ QR CODE MODAL ============================ */}
      {qr.open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Connect WhatsApp with QR code"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 text-center shadow-xl">
            <div className="flex items-start justify-between gap-3 text-left">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-gray-900">Connect WhatsApp</h3>
                <p className="text-xs text-gray-500">WhatsApp &gt; Linked devices &gt; Link a device</p>
              </div>
              <button
                type="button"
                aria-label="Close QR window"
                onClick={closeQr}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-gray-500 transition-colors hover:bg-gray-100"
              >
                <X size={18} />
              </button>
            </div>

            {qr.status === 'connected' ? (
              <div className="py-6">
                <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-emerald-100 text-emerald-700">
                  <CheckCircle2 size={30} />
                </div>
                <p className="mt-3 text-base font-semibold text-gray-900">WhatsApp connected</p>
                <p className="mt-1 break-words text-sm text-gray-500">
                  {qr.account || 'Your business number is now linked.'}
                </p>
                <button type="button" onClick={closeQr} className={`${primaryButton} mt-5 w-full`}>
                  Done
                </button>
              </div>
            ) : qr.status === 'error' ? (
              <div className="py-6">
                <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-emerald-100 text-emerald-600">
                  <XCircle size={30} />
                </div>
                <p className="mt-3 break-words text-sm text-gray-600">{qr.error || 'Could not create a QR code.'}</p>
                <button
                  type="button"
                  onClick={retryQr}
                  disabled={!canEdit || busy === 'whatsapp-qr'}
                  className={`${primaryButton} mt-5 w-full`}
                >
                  {busy === 'whatsapp-qr' ? <Loader2 size={16} className="shrink-0 animate-spin" /> : null}
                  {busy === 'whatsapp-qr' ? 'Trying again...' : 'Try again'}
                </button>
              </div>
            ) : (
              <div className="py-4">
                {qr.qr?.base64 ? (
                  <img
                    src={qrImageSrc(qr.qr.base64)}
                    alt="WhatsApp QR code"
                    className="mx-auto h-60 w-60 rounded-lg border border-gray-200 bg-white object-contain"
                  />
                ) : (
                  <div className="mx-auto max-w-full rounded-lg border border-gray-200 bg-gray-50 p-3">
                    <p className="text-xs text-gray-500">QR code data</p>
                    <code className="mt-1 block break-all text-xs text-gray-800">
                      {qr.qr?.pairingCode || qr.qr?.code || 'No QR code was returned.'}
                    </code>
                  </div>
                )}
                <div className="mt-3 flex items-center justify-center gap-2 text-sm text-gray-600">
                  <Loader2 size={16} className="shrink-0 animate-spin text-emerald-600" />
                  <span>Waiting for you to scan...</span>
                </div>
                {qr.qr?.pairingCode && (
                  <p className="mt-1 text-xs text-gray-500">
                    Pairing code: <span className="font-mono font-semibold">{qr.qr.pairingCode}</span>
                  </p>
                )}
                {qr.warning && <p className="mt-2 break-words text-xs text-emerald-600">{qr.warning}</p>}
                <button
                  type="button"
                  onClick={retryQr}
                  disabled={!canEdit || busy === 'whatsapp-qr'}
                  className="mt-4 text-sm font-medium text-emerald-700 hover:underline disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busy === 'whatsapp-qr' ? 'Refreshing...' : 'Get a new QR code'}
                </button>

                <div className="mt-5 rounded-xl border border-gray-200 p-3 text-left">
                  <p className="text-sm font-medium text-gray-900">QR won’t scan? Link with your phone number</p>
                  <p className="mt-1 text-xs text-gray-500">
                    Enter the business number with country code. WhatsApp shows an 8-digit code in{' '}
                    <strong>Linked devices → Link with phone number instead</strong>.
                  </p>
                  <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                    <input
                      type="tel"
                      inputMode="numeric"
                      className={fieldClass}
                      placeholder="e.g. 256700000000"
                      value={pairPhone}
                      disabled={!canEdit || pairBusy}
                      onChange={(e) => {
                        setPairPhone(e.target.value);
                        setPairError('');
                      }}
                    />
                    <button
                      type="button"
                      onClick={requestPairingCode}
                      disabled={!canEdit || pairBusy}
                      className={secondaryButton}
                    >
                      {pairBusy ? <Loader2 size={15} className="shrink-0 animate-spin" /> : <Smartphone size={15} className="shrink-0" />}
                      {pairBusy ? 'Getting code...' : 'Get code'}
                    </button>
                  </div>
                  {pairCode && (
                    <p className="mt-2 rounded-lg bg-emerald-50 p-2 text-center text-lg font-mono font-bold tracking-[0.2em] text-emerald-800">
                      {pairCode}
                    </p>
                  )}
                  {pairError && <p className="mt-2 break-words text-xs text-red-600">{pairError}</p>}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
