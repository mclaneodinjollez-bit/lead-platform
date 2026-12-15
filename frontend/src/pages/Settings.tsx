import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import IntegrationSetup from '../components/IntegrationSetup';
import { Save, CheckCircle2, XCircle } from 'lucide-react';

const inputClass = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:bg-gray-50 disabled:text-gray-500';
const labelClass = 'mb-1 block text-sm font-medium text-gray-700';
const cardClass = 'w-full max-w-2xl space-y-4 rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6';
const saveButtonClass = 'inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50';

const DEFAULT_FOLLOWUP_RULES = {
  first_hours: 24,
  second_days: 3,
  third_days: 7,
  max_followups: 3,
  stop_on_reply: true,
  channel: 'whatsapp',
  whatsapp_template_name: '',
};

function intValue(value: any, fallback: number): number {
  const n = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(n) ? n : fallback;
}

export default function Settings() {
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'super_admin';

  const [tenant, setTenant] = useState<any>(null);
  const [settings, setSettings] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState('integrations');
  const [notice, setNotice] = useState('');
  const [saveError, setSaveError] = useState('');
  const [optoutText, setOptoutText] = useState('');
  const [readiness, setReadiness] = useState<any>(null);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    api.get('/settings').then((res) => {
      setTenant(res.data.tenant);
      setSettings(res.data.settings || {});
      setOptoutText(Array.isArray(res.data.settings?.optout_keywords) ? res.data.settings.optout_keywords.join(', ') : '');
      api.get('/settings/readiness').then((r) => setReadiness(r.data)).catch(() => {});
      setLoading(false);
    }).catch((err: any) => {
      setLoadError(err.response?.data?.error || 'Could not load settings.');
      setLoading(false);
    });
  }, []);

  const flash = (message: string) => {
    setNotice(message);
    setSaveError('');
  };

  const saveTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice('');
    setSaveError('');
    try {
      const res = await api.put('/settings/tenant', tenant);
      setTenant(res.data);
      await api.put('/settings/config', {
        optout_keywords: optoutText.split(',').map((k) => k.trim().toLowerCase()).filter(Boolean),
      });
      flash('Business settings saved');
    } catch (err: any) {
      setSaveError(err.response?.data?.error || 'Failed to save business settings');
    } finally {
      setSaving(false);
    }
  };

  const saveFollowUps = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice('');
    setSaveError('');
    try {
      const rules = { ...DEFAULT_FOLLOWUP_RULES, ...(settings?.followup_rules || {}) };
      const payload = {
        followup_rules: {
          ...rules,
          first_hours: intValue(rules.first_hours, 24),
          second_days: intValue(rules.second_days, 3),
          third_days: intValue(rules.third_days, 7),
          max_followups: Math.min(Math.max(intValue(rules.max_followups, 3), 0), 3),
          stop_on_reply: Boolean(rules.stop_on_reply),
          whatsapp_template_name: String(rules.whatsapp_template_name || '').trim(),
        },
      };
      const res = await api.put('/settings/config', payload);
      setSettings({ ...settings, ...res.data });
      flash('Follow-up settings saved');
    } catch (err: any) {
      setSaveError(err.response?.data?.error || 'Failed to save follow-up settings');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="flex min-h-[40vh] items-center justify-center text-sm text-gray-500">Loading...</div>;
  }
  if (loadError) {
    return <div role="alert" className="flex min-h-[40vh] items-center justify-center text-sm text-emerald-600">{loadError}</div>;
  }

  const tabs = [
    { id: 'integrations', label: 'Integrations' },
    { id: 'business', label: 'Business' },
    { id: 'followup', label: 'Follow-ups' },
  ];

  const readinessRows = readiness
    ? [
        { label: 'Google sign-in', enabled: readiness.googleAuth || Boolean(readiness.firebaseProject), hint: 'Firebase is wired in (project halo-halo-b40cb; web key embedded, override with VITE_FIREBASE_API_KEY). Make sure lead-platform-one.vercel.app is listed under Firebase Console → Authentication → Settings → Authorized domains. OAuth alternative: GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET with redirect URIs /api/auth/google/callback and /api/integrations/email/oauth/google/callback.' },
        { label: 'Stripe payments', enabled: readiness.stripePayments, hint: 'Set STRIPE_SECRET_KEY in Vercel env. Subscription checkout activates immediately.' },
        { label: 'Stripe webhook', enabled: readiness.stripeWebhook, hint: 'Add endpoint /api/subscription/webhook in Stripe with STRIPE_WEBHOOK_SECRET so paid plans activate automatically.' },
        { label: 'Platform email (password reset & verification)', enabled: readiness.platformSmtp, hint: 'Set SMTP_HOST, SMTP_USER, SMTP_PASSWORD and SMTP_FROM_EMAIL in Vercel env — or connect a mailbox per workspace in Integrations.' },
        { label: 'Public BASE_URL', enabled: readiness.publicBaseUrl, hint: 'Set BASE_URL to your public https domain so WhatsApp/email webhooks and file links work.' },
        { label: 'Free AI provider (platform fallback)', enabled: readiness.freeAi, hint: 'Set GROQ_API_KEY, OPENROUTER_API_KEY or GEMINI_API_KEY in Vercel env (all free tiers) and workspaces without their own key can chat immediately. AI_FREE_PROVIDER=groq|openrouter|gemini picks the order.' },
        { label: 'Managed Evolution server (one-click QR)', enabled: readiness.managedEvolution, hint: 'Set EVOLUTION_API_URL + EVOLUTION_API_KEY to offer one-click QR setup to every workspace.' },
      ]
    : [];

  const rules = settings?.followup_rules || {};
  const updateRules = (patch: Record<string, any>) => {
    setSettings({ ...settings, followup_rules: { ...DEFAULT_FOLLOWUP_RULES, ...rules, ...patch } });
  };

  return (
    <div className="min-w-0">
      <h1 className="mb-5 text-xl font-bold tracking-tight text-gray-900 sm:mb-6 sm:text-2xl">Settings</h1>

      {!canEdit && (
        <div className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
          You can view these settings, but only an administrator can change them.
        </div>
      )}
      {notice && (
        <div role="status" className="mb-4 flex items-start gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">
          <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{notice}</span>
        </div>
      )}
      {saveError && (
        <div role="alert" className="mb-4 flex items-start gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">
          <XCircle size={16} className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{saveError}</span>
        </div>
      )}

      <div
        role="tablist"
        aria-label="Settings sections"
        className="scrollbar-none -mx-4 mb-5 flex gap-1 overflow-x-auto border-b border-gray-200 px-4 sm:mx-0 sm:mb-6 sm:px-0"
      >
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={activeTab === t.id}
            onClick={() => { setActiveTab(t.id); setNotice(''); setSaveError(''); }}
            className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors sm:px-4 ${
              activeTab === t.id
                ? 'border-emerald-600 text-emerald-600'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activeTab === 'integrations' && settings && (
        <IntegrationSetup
          settings={settings}
          canEdit={canEdit}
          onSaved={(next) => {
            setSettings(next);
            setNotice('Integrations updated');
            setSaveError('');
          }}
        />
      )}

      {activeTab === 'business' && tenant && (
        <form onSubmit={saveTenant} className={cardClass}>
          <div>
            <label htmlFor="tenant-name" className={labelClass}>Business Name</label>
            <input
              id="tenant-name"
              value={tenant.name || ''}
              disabled={!canEdit}
              onChange={(e) => setTenant({ ...tenant, name: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="tenant-website" className={labelClass}>Website</label>
            <input
              id="tenant-website"
              value={tenant.website_url || ''}
              disabled={!canEdit}
              onChange={(e) => setTenant({ ...tenant, website_url: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="tenant-industry" className={labelClass}>Industry</label>
            <input
              id="tenant-industry"
              value={tenant.industry || ''}
              disabled={!canEdit}
              onChange={(e) => setTenant({ ...tenant, industry: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="tenant-color" className={labelClass}>Primary Color</label>
            <input
              id="tenant-color"
              type="color"
              value={tenant.primary_color || '#059669'}
              disabled={!canEdit}
              onChange={(e) => setTenant({ ...tenant, primary_color: e.target.value })}
              className="h-10 w-20 cursor-pointer rounded-lg border border-gray-300 bg-white p-1 disabled:cursor-not-allowed disabled:opacity-50"
            />
          </div>
          <div>
            <label htmlFor="tenant-timezone" className={labelClass}>Timezone</label>
            <input
              id="tenant-timezone"
              value={tenant.timezone || 'UTC'}
              disabled={!canEdit}
              onChange={(e) => setTenant({ ...tenant, timezone: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="tenant-optout" className={labelClass}>Opt-out Keywords</label>
            <input
              id="tenant-optout"
              value={optoutText}
              disabled={!canEdit}
              onChange={(e) => setOptoutText(e.target.value)}
              className={inputClass}
              placeholder="stop, unsubscribe, remove me"
            />
            <p className="mt-1 text-xs text-gray-500">
              Comma-separated. A reply matching one of these exactly stops automated messages and cancels pending
              follow-ups. The lead can reply START to opt back in. (Assistant personality and behaviour now live in
              the AI Assistant studio.)
            </p>
            <Link to="/assistant" className="mt-2 inline-block text-xs font-semibold text-emerald-600 hover:underline">
              Open AI Assistant studio →
            </Link>
          </div>
          {readiness && (
            <div className="rounded-xl border border-gray-200 p-3 sm:p-4">
              <h3 className="text-sm font-semibold text-gray-900">Platform readiness</h3>
              <p className="mt-0.5 text-xs text-gray-500">
                Server-level switches for a public launch. Items marked "Not set" need environment variables in Vercel — everything else in Halo Halo already works.
              </p>
              <ul className="mt-3 space-y-3">
                {readinessRows.map((row: any) => (
                  <li key={row.label} className="flex items-start gap-3">
                    <span className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${row.enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-emerald-50 text-emerald-700'}`}>
                      {row.enabled ? 'Enabled' : 'Not set'}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-gray-800">{row.label}</span>
                      <span className="mt-0.5 block break-words text-xs leading-relaxed text-gray-500">{row.hint}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {canEdit && (
            <button type="submit" disabled={saving} className={saveButtonClass}>
              <Save size={16} className="shrink-0" /> {saving ? 'Saving...' : 'Save'}
            </button>
          )}
        </form>
      )}

      {activeTab === 'followup' && settings && (
        <form onSubmit={saveFollowUps} className={cardClass}>
          <p className="text-sm text-gray-500">
            These rules apply when requirements are sent to a lead. Follow-ups use the lead's name, product interest
            and your business name automatically.
          </p>
          <div>
            <label htmlFor="followup-first" className={labelClass}>First Follow-up (hours after requirements)</label>
            <input
              id="followup-first"
              type="number"
              min="1"
              max="720"
              disabled={!canEdit}
              value={rules.first_hours ?? DEFAULT_FOLLOWUP_RULES.first_hours}
              onChange={(e) => updateRules({ first_hours: parseInt(e.target.value) })}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="followup-second" className={labelClass}>Second Follow-up (days after requirements)</label>
            <input
              id="followup-second"
              type="number"
              min="1"
              max="365"
              disabled={!canEdit}
              value={rules.second_days ?? DEFAULT_FOLLOWUP_RULES.second_days}
              onChange={(e) => updateRules({ second_days: parseInt(e.target.value) })}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="followup-third" className={labelClass}>Third Follow-up (days after requirements)</label>
            <input
              id="followup-third"
              type="number"
              min="1"
              max="365"
              disabled={!canEdit}
              value={rules.third_days ?? DEFAULT_FOLLOWUP_RULES.third_days}
              onChange={(e) => updateRules({ third_days: parseInt(e.target.value) })}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="followup-max" className={labelClass}>Max Follow-ups</label>
            <input
              id="followup-max"
              type="number"
              min="0"
              max="3"
              disabled={!canEdit}
              value={rules.max_followups ?? DEFAULT_FOLLOWUP_RULES.max_followups}
              onChange={(e) => updateRules({ max_followups: parseInt(e.target.value) })}
              className={inputClass}
            />
            <p className="mt-1 text-xs text-gray-500">Between 0 and 3. Set to 0 to send requirements without scheduling follow-ups.</p>
          </div>
          <div>
            <label htmlFor="followup-channel" className={labelClass}>Default Follow-up Channel</label>
            <select
              id="followup-channel"
              value={rules.channel || DEFAULT_FOLLOWUP_RULES.channel}
              disabled={!canEdit}
              onChange={(e) => updateRules({ channel: e.target.value })}
              className={inputClass}
            >
              <option value="whatsapp">WhatsApp</option>
              <option value="email">Email</option>
              <option value="sms">SMS</option>
              <option value="both">WhatsApp and Email</option>
            </select>
            <p className="mt-1 text-xs text-gray-500">
              If the chosen channel is unavailable, the bot tries the other configured channels.
            </p>
          </div>
          <label className="flex items-start gap-2.5 rounded-lg border border-gray-200 p-3 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={rules.stop_on_reply !== false}
              disabled={!canEdit}
              onChange={(e) => updateRules({ stop_on_reply: e.target.checked })}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 accent-emerald-600"
            />
            <span>
              <span className="block font-medium text-gray-900">Stop follow-ups when the lead replies</span>
              <span className="mt-0.5 block text-xs text-gray-500">
                Pending follow-ups are cancelled and follow-ups never talk over an unanswered inbound message.
              </span>
            </span>
          </label>
          <div>
            <label htmlFor="followup-template" className={labelClass}>Approved WhatsApp Template Name (optional)</label>
            <input
              id="followup-template"
              value={rules.whatsapp_template_name || ''}
              disabled={!canEdit}
              onChange={(e) => updateRules({ whatsapp_template_name: e.target.value })}
              className={inputClass}
              placeholder="follow_up_reminder"
            />
            <p className="mt-1 text-xs text-gray-500">
              Meta only allows free-form messages within 24 hours of the lead's last message. Outside that window
              (and as a fallback), follow-ups use this approved template with the lead's first name as variable {'{{1}}'}.
              Leave blank to use free-form text only.
            </p>
          </div>
          {canEdit && (
            <button type="submit" disabled={saving} className={saveButtonClass}>
              <Save size={16} className="shrink-0" /> {saving ? 'Saving...' : 'Save'}
            </button>
          )}
        </form>
      )}
    </div>
  );
}
