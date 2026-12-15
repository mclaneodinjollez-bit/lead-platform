import { useEffect, useState } from 'react';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import IntegrationSetup from '../components/IntegrationSetup';
import KnowledgeManager from '../components/KnowledgeManager';
import { Save, CheckCircle2, XCircle, Plus, Trash2, ChevronUp, ChevronDown, Send } from 'lucide-react';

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

const DEFAULT_COLLECT_FIELDS = [
  { key: 'full_name', label: 'Full name', prompt: 'Could you please tell me your full name?', enabled: true },
  { key: 'email', label: 'Email address', prompt: 'Could you please share your email address so we can send you more information?', enabled: true },
  { key: 'location', label: 'Location', prompt: 'Could you please share your location (city/country)?', enabled: true },
  { key: 'product_interest', label: 'Product or service', prompt: 'What product or service are you interested in?', enabled: true },
];

const PROMPT_PRESETS = [
  {
    label: 'Friendly Sales',
    tone: 'friendly',
    prompt:
      'You are a friendly sales assistant chatting on WhatsApp. Help prospects learn about our products and services, answer their questions using the approved business information, and guide them gently to the next step. Never invent prices, requirements, company policies or documents. If you do not know something, say so and offer to connect them with a human team member. Keep replies short and easy to read on a phone.',
  },
  {
    label: 'Professional Support',
    tone: 'professional',
    prompt:
      'You are a professional customer support assistant on WhatsApp. Answer questions accurately using only the approved business knowledge provided. Give clear step-by-step help when asked, confirm you have understood the problem, and escalate to a human team member whenever the issue is urgent, sensitive, or beyond the available information. Never guess facts, prices or policies. Keep replies polite, calm and concise.',
  },
  {
    label: 'Expert Consultant',
    tone: 'professional',
    prompt:
      'You are an expert consultant chatting on WhatsApp. Understand the lead\'s situation with thoughtful questions asked one at a time, explain options in plain language using the approved business information, and recommend the most suitable next step. Never invent prices, timelines or policies. If details are missing or the request is complex, say a specialist team member will follow up with a tailored answer.',
  },
];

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
  const [handoffText, setHandoffText] = useState('');
  const [newCustomLabel, setNewCustomLabel] = useState('');
  const [testMessages, setTestMessages] = useState<{ role: 'user' | 'assistant'; text: string }[]>([]);
  const [testInput, setTestInput] = useState('');
  const [testBusy, setTestBusy] = useState(false);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    api.get('/settings').then((res) => {
      setTenant(res.data.tenant);
      setSettings(res.data.settings || {});
      setOptoutText(Array.isArray(res.data.settings?.optout_keywords) ? res.data.settings.optout_keywords.join(', ') : '');
      setHandoffText(Array.isArray(res.data.settings?.bot_handoff_keywords) ? res.data.settings.bot_handoff_keywords.join(', ') : '');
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
        bot_assistant_name: settings.bot_assistant_name || '',
        bot_tone: settings.bot_tone || 'friendly',
        bot_language: settings.bot_language || 'auto',
        bot_about: settings.bot_about || '',
        bot_services: settings.bot_services || '',
        bot_mode: settings.bot_mode || 'guided',
        bot_extract_enabled: settings.bot_extract_enabled !== false,
        bot_handoff_keywords: handoffText
          .split(',')
          .map((k) => k.trim().toLowerCase())
          .filter(Boolean),
        bot_rules: (Array.isArray(settings.bot_rules) ? settings.bot_rules : []).map((r: any) => ({
          keyword: String(r.keyword || '').trim().toLowerCase(),
          response: String(r.response || ''),
          action: r.action || 'none',
          enabled: r.enabled !== false,
        })).filter((r: any) => r.keyword),
        bot_collect_fields: (Array.isArray(settings.bot_collect_fields) && settings.bot_collect_fields.length > 0
          ? settings.bot_collect_fields
          : DEFAULT_COLLECT_FIELDS
        ).map((f: any) => ({
          key: String(f.key || ''),
          label: String(f.label || ''),
          prompt: String(f.prompt || ''),
          enabled: f.enabled !== false,
        })),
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

  // --- Assistant Studio helpers (fields, rules, test chat) ---
  const collectFields: any[] =
    Array.isArray(settings?.bot_collect_fields) && settings.bot_collect_fields.length > 0
      ? settings.bot_collect_fields
      : DEFAULT_COLLECT_FIELDS;
  const botRules: any[] = Array.isArray(settings?.bot_rules) ? settings.bot_rules : [];

  const updateCollectField = (index: number, patch: Record<string, any>) => {
    const next = collectFields.map((f, i) => (i === index ? { ...f, ...patch } : f));
    setSettings({ ...settings, bot_collect_fields: next });
  };

  const moveCollectField = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= collectFields.length) return;
    const next = [...collectFields];
    [next[index], next[target]] = [next[target], next[index]];
    setSettings({ ...settings, bot_collect_fields: next });
  };

  const addCustomField = () => {
    const label = newCustomLabel.trim();
    if (!label) return;
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
    const key = slug ? `custom_${slug}` : 'custom_field';
    if (collectFields.some((f) => f.key === key)) {
      setSaveError('A question with that label already exists.');
      return;
    }
    setSettings({
      ...settings,
      bot_collect_fields: [
        ...collectFields,
        { key, label, prompt: `Could you please share your ${label.toLowerCase()}?`, enabled: true },
      ],
    });
    setNewCustomLabel('');
  };

  const removeCollectField = (index: number) => {
    const next = collectFields.filter((_, i) => i !== index);
    setSettings({ ...settings, bot_collect_fields: next });
  };

  const updateRule = (index: number, patch: Record<string, any>) => {
    const next = botRules.map((r, i) => (i === index ? { ...r, ...patch } : r));
    setSettings({ ...settings, bot_rules: next });
  };

  const addRule = () => {
    setSettings({ ...settings, bot_rules: [...botRules, { keyword: '', response: '', action: 'none', enabled: true }] });
  };

  const removeRule = (index: number) => {
    setSettings({ ...settings, bot_rules: botRules.filter((_, i) => i !== index) });
  };

  const sendTestChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const message = testInput.trim();
    if (!message || testBusy) return;
    setTestInput('');
    setTestBusy(true);
    setTestMessages((prev) => [...prev, { role: 'user', text: message }]);
    try {
      const res = await api.post('/settings/ai/test', { message });
      setTestMessages((prev) => [...prev, { role: 'assistant', text: String(res.data?.reply || 'No reply returned.') }]);
    } catch (err: any) {
      setTestMessages((prev) => [
        ...prev,
        { role: 'assistant', text: err.response?.data?.error || 'The test chat failed. Check the AI settings above.' },
      ]);
    } finally {
      setTestBusy(false);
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
        <>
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
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-gray-500">Start from a preset:</span>
              {PROMPT_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  disabled={!canEdit}
                  onClick={() => setSettings({ ...settings, ai_system_prompt: preset.prompt, bot_tone: preset.tone })}
                  className="inline-flex h-8 items-center rounded-full border border-gray-300 bg-white px-3 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {preset.label}
                </button>
              ))}
            </div>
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

          <div className="space-y-4 rounded-lg border border-gray-200 p-3 sm:p-4">
            <div>
              <h3 className="text-sm font-semibold text-gray-900">Assistant personality</h3>
              <p className="mt-0.5 text-xs text-gray-500">
                How your assistant sounds and what it knows about your business. These instructions are added to every AI reply.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="bot-assistant-name" className={labelClass}>Assistant name (optional)</label>
                <input
                  id="bot-assistant-name"
                  value={settings.bot_assistant_name || ''}
                  disabled={!canEdit}
                  onChange={(e) => setSettings({ ...settings, bot_assistant_name: e.target.value })}
                  className={inputClass}
                  placeholder="e.g. Sofia"
                  maxLength={100}
                />
              </div>
              <div>
                <label htmlFor="bot-tone" className={labelClass}>Tone</label>
                <select
                  id="bot-tone"
                  value={settings.bot_tone || 'friendly'}
                  disabled={!canEdit}
                  onChange={(e) => setSettings({ ...settings, bot_tone: e.target.value })}
                  className={inputClass}
                >
                  <option value="friendly">Friendly</option>
                  <option value="professional">Professional</option>
                  <option value="playful">Playful</option>
                  <option value="formal">Formal</option>
                  <option value="concise">Concise</option>
                </select>
              </div>
              <div>
                <label htmlFor="bot-language" className={labelClass}>Reply language</label>
                <input
                  id="bot-language"
                  value={settings.bot_language || 'auto'}
                  disabled={!canEdit}
                  onChange={(e) => setSettings({ ...settings, bot_language: e.target.value })}
                  className={inputClass}
                  placeholder="auto"
                />
                <p className="mt-1 text-xs text-gray-500">Use "auto" to always reply in the language your lead writes in.</p>
              </div>
              <div>
                <label htmlFor="bot-mode" className={labelClass}>Conversation style</label>
                <select
                  id="bot-mode"
                  value={settings.bot_mode || 'guided'}
                  disabled={!canEdit}
                  onChange={(e) => setSettings({ ...settings, bot_mode: e.target.value })}
                  className={inputClass}
                >
                  <option value="guided">Guided (asks questions one by one)</option>
                  <option value="conversational">Conversational (AI chats naturally while collecting)</option>
                </select>
              </div>
            </div>
            <div>
              <label htmlFor="bot-about" className={labelClass}>About your business (optional)</label>
              <textarea
                id="bot-about"
                value={settings.bot_about || ''}
                disabled={!canEdit}
                onChange={(e) => setSettings({ ...settings, bot_about: e.target.value })}
                className={`${inputClass} resize-y`}
                rows={3}
                maxLength={3000}
                placeholder="What your business does, who you serve, areas you cover..."
              />
            </div>
            <div>
              <label htmlFor="bot-services" className={labelClass}>Products and services (optional)</label>
              <textarea
                id="bot-services"
                value={settings.bot_services || ''}
                disabled={!canEdit}
                onChange={(e) => setSettings({ ...settings, bot_services: e.target.value })}
                className={`${inputClass} resize-y`}
                rows={3}
                maxLength={3000}
                placeholder="List your main products/services and anything the assistant should mention..."
              />
            </div>
            <label className="flex items-start gap-2.5 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={settings.bot_extract_enabled !== false}
                disabled={!canEdit}
                onChange={(e) => setSettings({ ...settings, bot_extract_enabled: e.target.checked })}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 accent-green-600"
              />
              <span>
                <span className="block font-medium text-gray-900">Understand free-text answers</span>
                <span className="mt-0.5 block text-xs text-gray-500">
                  When on, one message can provide several details at once (for example "I'm Jane, email x@y.com, I want a loan") and the assistant saves them all.
                </span>
              </span>
            </label>
            <div>
              <label htmlFor="bot-handoff" className={labelClass}>Hand-to-human keywords</label>
              <input
                id="bot-handoff"
                value={handoffText}
                disabled={!canEdit}
                onChange={(e) => setHandoffText(e.target.value)}
                className={inputClass}
                placeholder="human, agent, manager, complain"
              />
              <p className="mt-1 text-xs text-gray-500">
                Comma-separated. If a lead's message contains one of these words, the bot hands the conversation to your team.
              </p>
            </div>
          </div>

          <div className="space-y-3 rounded-lg border border-gray-200 p-3 sm:p-4">
            <div>
              <h3 className="text-sm font-semibold text-gray-900">Questions the assistant asks</h3>
              <p className="mt-0.5 text-xs text-gray-500">
                Choose which details to collect, in which order, and the exact wording. Add your own questions too —
                answers are saved on each lead. Use the arrows to reorder.
              </p>
            </div>
            {collectFields.map((field: any, index: number) => (
              <div key={`${field.key}-${index}`} className="space-y-2 rounded-lg border border-gray-100 bg-gray-50/60 p-3">
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    aria-label={`Ask for ${field.label}`}
                    checked={field.enabled !== false}
                    disabled={!canEdit}
                    onChange={(e) => updateCollectField(index, { enabled: e.target.checked })}
                    className="h-4 w-4 shrink-0 rounded border-gray-300 accent-green-600"
                  />
                  <input
                    aria-label="Field label"
                    value={field.label || ''}
                    disabled={!canEdit}
                    maxLength={80}
                    onChange={(e) => updateCollectField(index, { label: e.target.value })}
                    className={`${inputClass} min-w-0 flex-1`}
                    placeholder="Label"
                  />
                  <button type="button" aria-label="Move up" disabled={!canEdit || index === 0} onClick={() => moveCollectField(index, -1)} className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-gray-600 hover:bg-gray-200 disabled:opacity-40">
                    <ChevronUp size={15} />
                  </button>
                  <button type="button" aria-label="Move down" disabled={!canEdit || index === collectFields.length - 1} onClick={() => moveCollectField(index, 1)} className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-gray-600 hover:bg-gray-200 disabled:opacity-40">
                    <ChevronDown size={15} />
                  </button>
                  {String(field.key || '').startsWith('custom_') && (
                    <button type="button" aria-label="Remove question" disabled={!canEdit} onClick={() => removeCollectField(index)} className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-red-600 hover:bg-red-50 disabled:opacity-40">
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>
                <input
                  aria-label="Question wording"
                  value={field.prompt || ''}
                  disabled={!canEdit}
                  maxLength={300}
                  onChange={(e) => updateCollectField(index, { prompt: e.target.value })}
                  className={inputClass}
                  placeholder="Exact question wording..."
                />
              </div>
            ))}
            {canEdit && (
              <div className="flex gap-2">
                <input
                  value={newCustomLabel}
                  onChange={(e) => setNewCustomLabel(e.target.value)}
                  maxLength={80}
                  className={`${inputClass} min-w-0 flex-1`}
                  placeholder="New question label, e.g. Company name"
                  aria-label="New question label"
                />
                <button type="button" onClick={addCustomField} disabled={!newCustomLabel.trim()} className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-green-600 bg-white px-3 text-sm font-medium text-green-700 hover:bg-green-50 disabled:cursor-not-allowed disabled:opacity-50">
                  <Plus size={15} className="shrink-0" /> Add question
                </button>
              </div>
            )}
          </div>

          <div className="space-y-3 rounded-lg border border-gray-200 p-3 sm:p-4">
            <div>
              <h3 className="text-sm font-semibold text-gray-900">Automation rules</h3>
              <p className="mt-0.5 text-xs text-gray-500">
                Instant replies when a message contains a keyword — no AI needed. You can use {'{first_name}'} and {'{business}'} in replies.
              </p>
            </div>
            {botRules.map((rule: any, index: number) => (
              <div key={index} className="space-y-2 rounded-lg border border-gray-100 bg-gray-50/60 p-3">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    aria-label="Keyword"
                    value={rule.keyword || ''}
                    disabled={!canEdit}
                    maxLength={80}
                    onChange={(e) => updateRule(index, { keyword: e.target.value })}
                    className={`${inputClass} min-w-0 flex-1`}
                    placeholder="If message contains..."
                  />
                  <select
                    aria-label="Rule action"
                    value={rule.action || 'none'}
                    disabled={!canEdit}
                    onChange={(e) => updateRule(index, { action: e.target.value })}
                    className={`${inputClass} sm:w-48`}
                  >
                    <option value="none">Just reply</option>
                    <option value="handoff">Hand to human</option>
                    <option value="requirements">Send requirements</option>
                  </select>
                </div>
                <div className="flex items-start gap-2">
                  <input
                    aria-label="Reply text"
                    value={rule.response || ''}
                    disabled={!canEdit}
                    maxLength={1000}
                    onChange={(e) => updateRule(index, { response: e.target.value })}
                    className={`${inputClass} min-w-0 flex-1`}
                    placeholder="Reply text (optional for hand-to-human / send requirements)"
                  />
                  <label className="flex shrink-0 items-center gap-1.5 pt-2.5 text-xs text-gray-600">
                    <input
                      type="checkbox"
                      checked={rule.enabled !== false}
                      disabled={!canEdit}
                      onChange={(e) => updateRule(index, { enabled: e.target.checked })}
                      className="h-4 w-4 rounded border-gray-300 accent-green-600"
                    />
                    On
                  </label>
                  <button type="button" aria-label="Remove rule" disabled={!canEdit} onClick={() => removeRule(index)} className="mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-md text-red-600 hover:bg-red-50 disabled:opacity-40">
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
            {canEdit && (
              <button type="button" onClick={addRule} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-green-600 bg-white px-3 text-sm font-medium text-green-700 hover:bg-green-50">
                <Plus size={15} className="shrink-0" /> Add rule
              </button>
            )}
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

        <div className="mt-5 space-y-5">
          <KnowledgeManager canEdit={canEdit} />

          <div className={`${cardClass} space-y-3`}>
            <div>
              <h3 className="text-base font-semibold text-gray-900">Test your assistant</h3>
              <p className="mt-0.5 text-sm text-gray-500">
                Try a conversation before going live. Nothing is sent to WhatsApp and no lead is created.
                Save your AI settings above first — your message uses the saved provider, tone and knowledge.
              </p>
            </div>
            {testMessages.length > 0 && (
              <div className="max-h-80 space-y-2 overflow-y-auto rounded-lg bg-gray-50 p-3">
                {testMessages.map((msg, i) => (
                  <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                    <div
                      className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm ${
                        msg.role === 'user' ? 'rounded-br-sm bg-green-600 text-white' : 'rounded-bl-sm border border-gray-200 bg-white text-gray-800'
                      }`}
                    >
                      {msg.text}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <form onSubmit={sendTestChat} className="flex gap-2">
              <input
                value={testInput}
                onChange={(e) => setTestInput(e.target.value)}
                disabled={testBusy}
                maxLength={1000}
                className={`${inputClass} min-w-0 flex-1`}
                placeholder="Type a test message, e.g. Hi, do you deliver countrywide?"
                aria-label="Test message"
              />
              <button type="submit" disabled={testBusy || !testInput.trim()} className={saveButtonClass}>
                <Send size={15} className="shrink-0" /> {testBusy ? 'Thinking...' : 'Send'}
              </button>
            </form>
          </div>
        </div>
        </>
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
