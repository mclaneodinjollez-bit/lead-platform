import { useEffect, useState } from 'react';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import IntegrationSetup from '../components/IntegrationSetup';
import { Save, CheckCircle2, XCircle } from 'lucide-react';

const inputClass = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/20 disabled:bg-gray-50 disabled:text-gray-500';
const labelClass = 'mb-1 block text-sm font-medium text-gray-700';
const cardClass = 'w-full max-w-2xl space-y-4 rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6';
const saveButtonClass = 'inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-green-600 px-4 text-sm font-medium text-white transition-colors hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50';
const MASK = '***encrypted***';

const DEFAULT_FOLLOWUP_RULES = {
  first_hours: 24,
  second_days: 3,
  third_days: 7,
  max_followups: 3,
  stop_on_reply: true,
  channel: 'whatsapp',
  whatsapp_template_name: '',
};

const DEFAULT_AI = {
  ai_provider: 'openai',
  ai_api_url: '',
  ai_api_key: '',
  ai_model: '',
  ai_system_prompt: '',
  ai_knowledge_base_id: '',
  ai_temperature: 0.7,
  ai_max_tokens: 500,
  welcome_message: '',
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
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    api.get('/settings').then((res) => {
      setTenant(res.data.tenant);
      setSettings(res.data.settings || {});
      setOptoutText(Array.isArray(res.data.settings?.optout_keywords) ? res.data.settings.optout_keywords.join(', ') : '');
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

  const saveAIConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setNotice('');
    setSaveError('');
    try {
      const payload: any = {
        ai_provider: settings.ai_provider || 'openai',
        ai_api_url: settings.ai_api_url || '',
        ai_model: settings.ai_model || '',
        ai_system_prompt: settings.ai_system_prompt || '',
        ai_knowledge_base_id: settings.ai_knowledge_base_id || '',
        ai_temperature: Number(settings.ai_temperature ?? 0.7),
        ai_max_tokens: intValue(settings.ai_max_tokens, 500),
        welcome_message: settings.welcome_message || '',
        optout_keywords: optoutText
          .split(',')
          .map((k) => k.trim().toLowerCase())
          .filter(Boolean),
      };
      // Only send the API key when the user typed a new one; a saved key stays as-is.
      const key = settings.ai_api_key;
      if (typeof key === 'string' && key !== '' && key !== MASK) payload.ai_api_key = key;
      const res = await api.put('/settings/config', payload);
      setSettings({ ...settings, ...res.data });
      const nextKeywords = Array.isArray(res.data.optout_keywords) ? res.data.optout_keywords : payload.optout_keywords;
      setOptoutText(nextKeywords.join(', '));
      flash('AI assistant settings saved');
    } catch (err: any) {
      setSaveError(err.response?.data?.error || 'Failed to save AI assistant settings');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="flex min-h-[40vh] items-center justify-center text-sm text-gray-500">Loading...</div>;
  }
  if (loadError) {
    return <div role="alert" className="flex min-h-[40vh] items-center justify-center text-sm text-red-600">{loadError}</div>;
  }

  const tabs = [
    { id: 'integrations', label: 'Integrations' },
    { id: 'business', label: 'Business' },
    { id: 'ai', label: 'AI Assistant' },
    { id: 'followup', label: 'Follow-ups' },
  ];

  const rules = settings?.followup_rules || {};
  const updateRules = (patch: Record<string, any>) => {
    setSettings({ ...settings, followup_rules: { ...DEFAULT_FOLLOWUP_RULES, ...rules, ...patch } });
  };
  const aiKeyMasked = settings?.ai_api_key === MASK;

  return (
    <div className="min-w-0">
      <h1 className="mb-5 text-xl font-bold tracking-tight text-gray-900 sm:mb-6 sm:text-2xl">Settings</h1>

      {!canEdit && (
        <div className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          You can view these settings, but only an administrator can change them.
        </div>
      )}
      {notice && (
        <div role="status" className="mb-4 flex items-start gap-2 rounded-lg bg-green-50 p-3 text-sm text-green-700">
          <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{notice}</span>
        </div>
      )}
      {saveError && (
        <div role="alert" className="mb-4 flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700">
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
                ? 'border-green-600 text-green-600'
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
              value={tenant.primary_color || '#25D366'}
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
          {canEdit && (
            <button type="submit" disabled={saving} className={saveButtonClass}>
              <Save size={16} className="shrink-0" /> {saving ? 'Saving...' : 'Save'}
            </button>
          )}
        </form>
      )}

      {activeTab === 'ai' && settings && (
        <form onSubmit={saveAIConfig} className={cardClass}>
          <div className="rounded-lg bg-gray-50 p-3 text-xs text-gray-600">
            The AI assistant answers lead questions using your business details, welcome message and the knowledge
            base below. If no AI provider is configured, the bot uses simple built-in replies.
          </div>
          <div>
            <label htmlFor="ai-provider" className={labelClass}>AI Provider</label>
            <select
              id="ai-provider"
              value={settings.ai_provider || DEFAULT_AI.ai_provider}
              disabled={!canEdit}
              onChange={(e) => setSettings({ ...settings, ai_provider: e.target.value })}
              className={inputClass}
            >
              <option value="openai">OpenAI</option>
              <option value="dify">Dify</option>
              <option value="ollama">Ollama (Local)</option>
              <option value="custom">Custom</option>
            </select>
          </div>
          <div>
            <label htmlFor="ai-api-url" className={labelClass}>API URL</label>
            <input
              id="ai-api-url"
              value={settings.ai_api_url || ''}
              disabled={!canEdit}
              onChange={(e) => setSettings({ ...settings, ai_api_url: e.target.value })}
              className={inputClass}
              placeholder="https://api.openai.com/v1"
            />
          </div>
          <div>
            <label htmlFor="ai-api-key" className={labelClass}>API Key</label>
            <input
              id="ai-api-key"
              type="password"
              value={aiKeyMasked ? '' : (settings.ai_api_key || '')}
              disabled={!canEdit}
              onChange={(e) => setSettings({ ...settings, ai_api_key: e.target.value })}
              className={inputClass}
              placeholder={aiKeyMasked ? 'Saved. Leave blank to keep it.' : 'Enter API key'}
            />
            {aiKeyMasked && <p className="mt-1 text-xs text-gray-500">A key is already saved. Type a new one only to replace it.</p>}
          </div>
          <div>
            <label htmlFor="ai-model" className={labelClass}>Model</label>
            <input
              id="ai-model"
              value={settings.ai_model || ''}
              disabled={!canEdit}
              onChange={(e) => setSettings({ ...settings, ai_model: e.target.value })}
              className={inputClass}
              placeholder="gpt-4o-mini"
            />
          </div>
          <div>
            <label htmlFor="ai-knowledge-base" className={labelClass}>Knowledge Base / Assistant ID (optional)</label>
            <input
              id="ai-knowledge-base"
              value={settings.ai_knowledge_base_id || ''}
              disabled={!canEdit}
              onChange={(e) => setSettings({ ...settings, ai_knowledge_base_id: e.target.value })}
              className={inputClass}
              placeholder="Dify knowledge base or assistant id"
            />
            <p className="mt-1 text-xs text-gray-500">Used by providers such as Dify that answer from a hosted knowledge base.</p>
          </div>
          <div>
            <label htmlFor="ai-system-prompt" className={labelClass}>System Prompt</label>
            <textarea
              id="ai-system-prompt"
              value={settings.ai_system_prompt || ''}
              disabled={!canEdit}
              onChange={(e) => setSettings({ ...settings, ai_system_prompt: e.target.value })}
              className={`${inputClass} resize-y`}
              rows={5}
              placeholder="You are a helpful sales assistant for our business..."
            />
          </div>
          <div>
            <label htmlFor="bot-welcome" className={labelClass}>Welcome Message</label>
            <textarea
              id="bot-welcome"
              value={settings.welcome_message || ''}
              disabled={!canEdit}
              onChange={(e) => setSettings({ ...settings, welcome_message: e.target.value })}
              className={`${inputClass} resize-y`}
              rows={3}
              placeholder="Hi! Welcome to our business. How can we help you today?"
            />
            <p className="mt-1 text-xs text-gray-500">Sent to a lead when they message your WhatsApp number for the first time.</p>
          </div>
          <div>
            <label htmlFor="bot-optout" className={labelClass}>Opt-out Keywords</label>
            <input
              id="bot-optout"
              value={optoutText}
              disabled={!canEdit}
              onChange={(e) => setOptoutText(e.target.value)}
              className={inputClass}
              placeholder="stop, unsubscribe, remove me"
            />
            <p className="mt-1 text-xs text-gray-500">
              Comma-separated. A reply that matches one of these words or phrases exactly stops automated messages and
              cancels pending follow-ups. The lead can reply START to opt back in.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="ai-temperature" className={labelClass}>Temperature</label>
              <input
                id="ai-temperature"
                type="number"
                step="0.1"
                min="0"
                max="2"
                disabled={!canEdit}
                value={settings.ai_temperature ?? DEFAULT_AI.ai_temperature}
                onChange={(e) => setSettings({ ...settings, ai_temperature: parseFloat(e.target.value) })}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="ai-max-tokens" className={labelClass}>Max Tokens</label>
              <input
                id="ai-max-tokens"
                type="number"
                min="50"
                max="4000"
                disabled={!canEdit}
                value={settings.ai_max_tokens ?? DEFAULT_AI.ai_max_tokens}
                onChange={(e) => setSettings({ ...settings, ai_max_tokens: parseInt(e.target.value) })}
                className={inputClass}
              />
            </div>
          </div>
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
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 accent-green-600"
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
