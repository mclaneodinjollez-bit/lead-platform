import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import BotLogo from '../components/BotLogo';
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Plus,
  Power,
  Save,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';

interface Agent {
  id: string;
  name: string;
  role: string;
  is_active: boolean;
  config: any;
}

interface RolePreset {
  id: string;
  label: string;
  description: string;
  defaultName: string;
}

const MASK = '***encrypted***';

const DEFAULT_COLLECT_FIELDS = [
  { key: 'full_name', label: 'Full name', prompt: 'Could you please tell me your full name?', enabled: true },
  { key: 'email', label: 'Email address', prompt: 'Could you please share your email address so we can send you more information?', enabled: true },
  { key: 'location', label: 'Location', prompt: 'Could you please share your location (city/country)?', enabled: true },
  { key: 'product_interest', label: 'Product or service', prompt: 'What product or service are you interested in?', enabled: true },
];
const inputClass = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:bg-gray-50 disabled:text-gray-500';
const labelClass = 'mb-1 block text-sm font-medium text-gray-700';
const cardClass = 'w-full max-w-3xl space-y-4 rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6';
const primaryButton = 'inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-gradient-to-r from-emerald-700 to-emerald-900 px-4 text-sm font-semibold text-white shadow-sm transition-all hover:from-emerald-800 hover:to-emerald-950 disabled:cursor-not-allowed disabled:opacity-50';
const secondaryButton = 'inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50';

const FALLBACK_PROVIDER_PRESETS = [
  { id: 'groq', label: 'Groq (free tier)', tagline: 'Very fast free inference, no card required (rate-limited). Currently free: Qwen 3.8 27B and GPT-OSS models.', baseUrl: 'https://api.groq.com/openai/v1', defaultModel: 'qwen/qwen3.8-27b', keyLabel: 'Groq API key', signupUrl: 'https://console.groq.com/keys' },
  { id: 'openrouter', label: 'OpenRouter (free models)', tagline: 'One key, many free models. Defaults to a working $0 model and switches to other free models if it is busy.', baseUrl: 'https://openrouter.ai/api/v1', defaultModel: 'google/gemma-4-26b-a4b-it:free', keyLabel: 'OpenRouter API key', signupUrl: 'https://openrouter.ai/keys' },
  { id: 'gemini', label: 'Google Gemini (free tier)', tagline: 'Gemini Flash free tier from AI Studio. Note: free-tier prompts may be used by Google to improve its products.', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', defaultModel: 'gemini-3.8-flash', keyLabel: 'Gemini API key', signupUrl: 'https://aistudio.google.com/apikey' },
  { id: 'ollama', label: 'Ollama (local, free)', tagline: 'Run models on your own machine or VPS: qwen3:8b, qwen2.5:7b, lfm2.5:8b, lfm3:1.7b. On Vercel, use a public tunnel URL instead of localhost.', baseUrl: 'http://localhost:11434/v1', defaultModel: 'qwen3:8b', keyLabel: 'API key (usually blank)', signupUrl: 'https://ollama.com/download' },
  { id: 'lmstudio', label: 'LM Studio (local, free)', tagline: 'Point at the LM Studio local server on your machine/VPS and type the model you loaded.', baseUrl: 'http://localhost:1234/v1', defaultModel: '', keyLabel: 'API key (usually blank)', signupUrl: 'https://lmstudio.ai' },
  { id: 'openai', label: 'OpenAI', tagline: 'OpenAI models with your own key.', baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-4o-mini', keyLabel: 'API key', signupUrl: 'https://platform.openai.com/api-keys' },
  { id: 'dify', label: 'Dify', tagline: 'Chat app hosted in Dify with its own knowledge base.', baseUrl: 'https://api.dify.ai/v1', defaultModel: '', keyLabel: 'Dify app API key', signupUrl: 'https://cloud.dify.ai' },
  { id: 'custom', label: 'Custom endpoint', tagline: 'Any OpenAI-compatible chat completions endpoint.', baseUrl: '', defaultModel: '', keyLabel: 'API key', signupUrl: null },
];

const emptyEditor = {
  name: '',
  role: 'sales',
  assistantName: '',
  tone: 'friendly',
  language: 'auto',
  mode: 'guided',
  welcomeMessage: '',
  systemPrompt: '',
  about: '',
  services: '',
  extractEnabled: true,
  handoffText: '',
  model: '',
  temperature: 0.7,
  maxTokens: 500,
};

function editorFromAgent(agent: Agent) {
  const c = agent.config || {};
  return {
    name: agent.name || '',
    role: agent.role || 'sales',
    assistantName: c.assistantName || '',
    tone: c.tone || 'friendly',
    language: c.language || 'auto',
    mode: c.mode || 'guided',
    welcomeMessage: c.welcomeMessage || '',
    systemPrompt: c.systemPrompt || '',
    about: c.about || '',
    services: c.services || '',
    extractEnabled: c.extractEnabled !== false,
    handoffText: Array.isArray(c.handoffKeywords) ? c.handoffKeywords.join(', ') : '',
    model: c.model || '',
    temperature: Number(c.temperature ?? 0.7),
    maxTokens: Number(c.maxTokens ?? 500),
  };
}

function SectionHeader({
  title,
  subtitle,
  summary,
  open,
  onToggle,
}: {
  title: string;
  subtitle?: string;
  summary?: { text: string; active: boolean };
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className="flex w-full items-center gap-3 text-left"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-base font-bold tracking-tight text-gray-900">{title}</span>
        {subtitle && <span className="mt-0.5 block break-words text-xs leading-relaxed text-gray-500">{subtitle}</span>}
      </span>
      {summary && (
        <span
          className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${
            summary.active ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : 'bg-gray-100 text-gray-600'
          }`}
        >
          {summary.text}
        </span>
      )}
      <ChevronDown size={18} className={`shrink-0 text-gray-400 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
    </button>
  );
}

export default function Assistant() {
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'super_admin' || user?.role === 'sales_manager';
  const canDelete = user?.role === 'admin' || user?.role === 'super_admin';

  const [agents, setAgents] = useState<Agent[]>([]);
  const [roles, setRoles] = useState<RolePreset[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [editor, setEditor] = useState(emptyEditor);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [showPresets, setShowPresets] = useState(false);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    editor: true,
    questions: false,
    provider: false,
    safeguards: false,
    test: true,
  });
  const toggleSection = (id: string) =>
    setOpenSections((prev) => ({ ...prev, [id]: !prev[id] }));
  const [providerTesting, setProviderTesting] = useState(false);
  const [providerTestResult, setProviderTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [showManualProvider, setShowManualProvider] = useState(false);
  const [aiUsage, setAiUsage] = useState<any>(null);

  const [provider, setProvider] = useState({ ai_provider: 'openai', ai_api_url: '', ai_api_key: '', ai_model: '' });
  const [providerKeyMasked, setProviderKeyMasked] = useState(false);
  const [providerPresets, setProviderPresets] = useState<any[]>(FALLBACK_PROVIDER_PRESETS);
  const [platformFreeAvailable, setPlatformFreeAvailable] = useState(false);
  const [optoutText, setOptoutText] = useState('');
  const [voiceReplies, setVoiceReplies] = useState(false);
  const [collectFields, setCollectFields] = useState<any[]>(DEFAULT_COLLECT_FIELDS);
  const [botRules, setBotRules] = useState<any[]>([]);
  const [newCustomLabel, setNewCustomLabel] = useState('');

  const [testMessages, setTestMessages] = useState<{ role: 'user' | 'assistant'; text: string; provider?: string | null; model?: string | null; latencyMs?: number }[]>([]);
  const [testInput, setTestInput] = useState('');
  const [testBusy, setTestBusy] = useState(false);

  const load = async () => {
    try {
      const [agentsRes, rolesRes, settingsRes, providersRes, usageRes] = await Promise.all([
        api.get('/agents'),
        api.get('/agents/roles'),
        api.get('/settings'),
        api.get('/settings/ai-providers').catch(() => null),
        api.get('/settings/ai-usage').catch(() => null),
      ]);
      const list: Agent[] = Array.isArray(agentsRes.data) ? agentsRes.data : [];
      setAgents(list);
      setRoles(Array.isArray(rolesRes.data) ? rolesRes.data : []);
      const s = settingsRes.data?.settings || {};
      setProvider({
        ai_provider: s.ai_provider || 'openai',
        ai_api_url: s.ai_api_url || '',
        ai_api_key: '',
        ai_model: s.ai_model || '',
      });
      if (providersRes?.data?.presets?.length) setProviderPresets(providersRes.data.presets);
      setPlatformFreeAvailable(Boolean(providersRes?.data?.platformFree?.available));
      if (usageRes?.data) setAiUsage(usageRes.data);
      setProviderKeyMasked(s.ai_api_key === MASK);
      setOptoutText(Array.isArray(s.optout_keywords) ? s.optout_keywords.join(', ') : '');
      setVoiceReplies(Boolean(s.bot_voice_replies));
      setCollectFields(
        Array.isArray(s.bot_collect_fields) && s.bot_collect_fields.length > 0 ? s.bot_collect_fields : DEFAULT_COLLECT_FIELDS
      );
      setBotRules(Array.isArray(s.bot_rules) ? s.bot_rules : []);

      const active = list.find((a) => a.is_active) || list[0];
      if (active) {
        setSelectedId(active.id);
        setEditor(editorFromAgent(active));
      }
      setError('');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not load your agents.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selected = agents.find((a) => a.id === selectedId) || null;
  const selectedRole = roles.find((r) => r.id === editor.role) || null;

  const selectAgent = (id: string) => {
    const agent = agents.find((a) => a.id === id);
    if (!agent) return;
    setSelectedId(id);
    setEditor(editorFromAgent(agent));
    setNotice('');
    setError('');
  };

  const createFromPreset = async (preset: RolePreset) => {
    if (busy) return;
    setBusy(`preset-${preset.id}`);
    setError('');
    setNotice('');
    try {
      const res = await api.post('/agents/from-preset', { preset: preset.id });
      const created = res.data;
      await load();
      if (created?.id) {
        setSelectedId(created.id);
        setEditor(editorFromAgent(created));
      }
      setShowPresets(false);
      setOpenSections((prev) => ({ ...prev, editor: true }));
      setNotice(`${preset.label} created. Edit its configuration below, then activate it to go live.`);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not create the agent.');
    } finally {
      setBusy(null);
    }
  };

  const saveAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || busy) return;
    setBusy('save-agent');
    setError('');
    setNotice('');
    try {
      const config = {
        assistantName: editor.assistantName,
        tone: editor.tone,
        language: editor.language,
        mode: editor.mode,
        welcomeMessage: editor.welcomeMessage,
        systemPrompt: editor.systemPrompt,
        about: editor.about,
        services: editor.services,
        extractEnabled: editor.extractEnabled,
        handoffKeywords: editor.handoffText.split(',').map((k) => k.trim().toLowerCase()).filter(Boolean),
        model: editor.model,
        temperature: Number(editor.temperature),
        maxTokens: Number(editor.maxTokens),
      };
      const res = await api.put(`/agents/${selected.id}`, { name: editor.name, role: editor.role, config });
      setAgents((prev) => prev.map((a) => (a.id === selected.id ? res.data : a)));
      setNotice(selected.is_active ? 'Agent saved — changes are live now.' : 'Agent saved. Activate it when you are ready to go live.');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not save the agent.');
    } finally {
      setBusy(null);
    }
  };

  const activateAgent = async () => {
    if (!selected || busy) return;
    setBusy('activate');
    setError('');
    setNotice('');
    try {
      await api.post(`/agents/${selected.id}/activate`);
      await load();
      setNotice(`“${selected.name}” is now your live assistant on WhatsApp, email and SMS.`);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not activate this agent.');
    } finally {
      setBusy(null);
    }
  };

  const deleteAgent = async () => {
    if (!selected || busy) return;
    if (!window.confirm(`Delete agent “${selected.name}”? This cannot be undone.`)) return;
    setBusy('delete');
    setError('');
    try {
      await api.delete(`/agents/${selected.id}`);
      setNotice('Agent deleted.');
      setSelectedId('');
      await load();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not delete the agent.');
    } finally {
      setBusy(null);
    }
  };

  const selectedPreset =
    providerPresets.find((p: any) => p.id === provider.ai_provider) || providerPresets[0] || null;

  const applyProviderPreset = (presetId: string) => {
    const preset = providerPresets.find((p: any) => p.id === presetId);
    setProvider((prev) => ({
      ...prev,
      ai_provider: presetId,
      ai_api_url: preset?.baseUrl ? preset.baseUrl : prev.ai_api_url,
      ai_model: preset?.defaultModel ? preset.defaultModel : prev.ai_model,
    }));
  };

  const testProviderConnection = async () => {
    if (providerTesting) return;
    setProviderTesting(true);
    setProviderTestResult(null);
    try {
      const res = await api.post('/settings/ai/test-provider', {
        provider: provider.ai_provider,
        apiKey: provider.ai_api_key || undefined,
        baseUrl: provider.ai_api_url || undefined,
        model: provider.ai_model || undefined,
      });
      const latency = Number(res.data?.latencyMs ?? res.data?.latency_ms ?? 0);
      setProviderTestResult({
        ok: true,
        text: `Connected — ${res.data.provider}/${res.data.model} replied “${res.data.reply}” in ${latency} ms.${provider.ai_api_key ? ' Tap Save provider to keep this key.' : ' Automatic fallback is on.'}`,
      });
    } catch (err: any) {
      setProviderTestResult({
        ok: false,
        text: err.response?.data?.error || 'Connection test failed. Check the key, URL and model.',
      });
    } finally {
      setProviderTesting(false);
    }
  };

  const saveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy('provider');
    setError('');
    setNotice('');
    try {
      const payload: any = {
        ai_provider: provider.ai_provider,
        ai_api_url: provider.ai_api_url || '',
        ai_model: provider.ai_model || '',
      };
      if (provider.ai_api_key && provider.ai_api_key !== MASK) payload.ai_api_key = provider.ai_api_key;
      const res = await api.put('/settings/config', payload);
      setProviderKeyMasked(res.data?.ai_api_key === MASK);
      setProvider((p) => ({ ...p, ai_api_key: '' }));
      setNotice('AI provider saved.');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not save the AI provider.');
    } finally {
      setBusy(null);
    }
  };

  const saveOptout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy('optout');
    setError('');
    setNotice('');
    try {
      await api.put('/settings/config', {
        optout_keywords: optoutText.split(',').map((k) => k.trim().toLowerCase()).filter(Boolean),
        bot_voice_replies: voiceReplies,
      });
      setNotice('Opt-out keywords saved.');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not save opt-out keywords.');
    } finally {
      setBusy(null);
    }
  };

  const updateCollectField = (index: number, patch: Record<string, any>) => {
    setCollectFields((prev) => prev.map((f, i) => (i === index ? { ...f, ...patch } : f)));
  };

  const moveCollectField = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= collectFields.length) return;
    const next = [...collectFields];
    [next[index], next[target]] = [next[target], next[index]];
    setCollectFields(next);
  };

  const addCustomField = () => {
    const label = newCustomLabel.trim();
    if (!label) return;
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
    const key = slug ? `custom_${slug}` : 'custom_field';
    if (collectFields.some((f) => f.key === key)) {
      setError('A question with that label already exists.');
      return;
    }
    setCollectFields((prev) => [
      ...prev,
      { key, label, prompt: `Could you please share your ${label.toLowerCase()}?`, enabled: true },
    ]);
    setNewCustomLabel('');
  };

  const removeCollectField = (index: number) => {
    setCollectFields((prev) => prev.filter((_, i) => i !== index));
  };

  const updateRule = (index: number, patch: Record<string, any>) => {
    setBotRules((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  const saveBotCustomization = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy('bot-custom');
    setError('');
    setNotice('');
    try {
      const res = await api.put('/settings/config', {
        bot_collect_fields: collectFields.map((f: any) => ({
          key: String(f.key || ''),
          label: String(f.label || ''),
          prompt: String(f.prompt || ''),
          enabled: f.enabled !== false,
        })),
        bot_rules: botRules
          .map((r: any) => ({
            keyword: String(r.keyword || '').trim().toLowerCase(),
            response: String(r.response || ''),
            action: r.action || 'none',
            enabled: r.enabled !== false,
          }))
          .filter((r: any) => r.keyword),
      });
      if (Array.isArray(res.data?.bot_collect_fields)) setCollectFields(res.data.bot_collect_fields);
      if (Array.isArray(res.data?.bot_rules)) setBotRules(res.data.bot_rules);
      setNotice('Questions and automation rules saved.');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not save questions and rules.');
    } finally {
      setBusy(null);
    }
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
      setTestMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: String(res.data?.reply || 'No reply returned.'),
          provider: res.data?.provider ?? null,
          model: res.data?.model ?? null,
          latencyMs: Number(res.data?.latencyMs ?? res.data?.latency_ms ?? 0),
        },
      ]);
    } catch (err: any) {
      setTestMessages((prev) => [
        ...prev,
        { role: 'assistant', text: err.response?.data?.error || 'Test failed. Check the AI provider connection above.' },
      ]);
    } finally {
      setTestBusy(false);
    }
  };

  if (loading) {
    return <div className="flex min-h-[40vh] items-center justify-center text-sm text-gray-500">Loading your assistant...</div>;
  }

  const set = (patch: Partial<typeof editor>) => setEditor((prev) => ({ ...prev, ...patch }));

  return (
    <div className="min-w-0">
      <div className="mb-5 flex items-start gap-3">
        <BotLogo size={48} className="mt-0.5 shrink-0" />
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-gray-900 sm:text-2xl">AI Assistant Studio</h1>
          <p className="mt-1 max-w-2xl text-sm text-gray-500">
            Create agents for different jobs — sales, support, bookings — give each one a personality, knowledge and
            rules, then activate the one that should talk to your leads.
          </p>
        </div>
      </div>

      {!canEdit && (
        <div className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
          You can view your assistant setup, but only administrators and sales managers can change it.
        </div>
      )}
      {error && (
        <div role="alert" className="mb-4 flex max-w-3xl items-start gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">
          <XCircle size={16} className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}
      {notice && (
        <div role="status" className="mb-4 flex max-w-3xl items-start gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">
          <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{notice}</span>
        </div>
      )}

      {/* At a glance */}
      {selected && (
        <section className="w-full max-w-3xl rounded-xl border border-emerald-100 bg-gradient-to-r from-emerald-50 to-white p-4 shadow-sm sm:p-5" aria-label="Assistant at a glance">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">Your live assistant</p>
              <p className="mt-0.5 text-base font-bold text-gray-900">
                {selected.name} <span className="text-sm font-medium text-gray-500">— {selectedRole?.label || selected.role}</span>
              </p>
              <p className="mt-1 text-xs text-gray-600">
                {platformFreeAvailable
                  ? 'Free AI is on · auto fallback. Test it below — no setup needed.'
                  : providerKeyMasked
                    ? `${selectedPreset?.label || 'Provider'} · key saved. Test it below.`
                    : 'AI not connected yet. Open “AI provider connection” to add a key or use free AI.'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setOpenSections((prev) => ({ ...prev, test: true }))}
                className={primaryButton}
              >
                <Send size={15} className="shrink-0" /> Test assistant
              </button>
              <button
                type="button"
                onClick={() => setOpenSections((prev) => ({ ...prev, editor: true }))}
                className={secondaryButton}
              >
                Edit agent
              </button>
            </div>
          </div>
        </section>
      )}

      <div className="space-y-5">
        {/* Agent picker */}
        <section className={cardClass} aria-label="Your agents">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1">
              <label htmlFor="agent-select" className={labelClass}>Your agents</label>
              <div className="flex gap-2">
                <select
                  id="agent-select"
                  value={selectedId}
                  disabled={agents.length === 0}
                  onChange={(e) => selectAgent(e.target.value)}
                  className={`${inputClass} min-w-0 flex-1`}
                >
                  {agents.length === 0 && <option value="">No agents yet</option>}
                  {agents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.name} — {roles.find((r) => r.id === agent.role)?.label || agent.role}
                      {agent.is_active ? ' (Live)' : ''}
                    </option>
                  ))}
                </select>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => setShowPresets((v) => !v)}
                    className={primaryButton}
                    aria-expanded={showPresets}
                  >
                    <Plus size={16} className="shrink-0" /> New agent
                  </button>
                )}
              </div>
            </div>
            {selected && !selected.is_active && canEdit && (
              <button type="button" onClick={activateAgent} disabled={Boolean(busy)} className={secondaryButton}>
                <Power size={15} className="shrink-0 text-emerald-600" /> Make live
              </button>
            )}
            {selected?.is_active && (
              <span className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-emerald-50 px-3 text-xs font-semibold text-emerald-700">
                <span className="h-2 w-2 rounded-full bg-emerald-500" /> Live now
              </span>
            )}
            {selected && canDelete && !selected.is_active && (
              <button type="button" onClick={deleteAgent} disabled={Boolean(busy)} className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-emerald-200 bg-white px-3 text-sm font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-50">
                <Trash2 size={15} className="shrink-0" /> Delete
              </button>
            )}
          </div>

          {selectedRole && (
            <p className="break-words text-xs text-gray-500">
              <strong className="text-gray-700">{selectedRole.label}:</strong> {selectedRole.description}
            </p>
          )}

          {showPresets && canEdit && (
            <div className="grid grid-cols-1 gap-3 border-t border-gray-100 pt-4 sm:grid-cols-2 lg:grid-cols-3">
              {roles.map((preset) => (
                <div key={preset.id} className="flex flex-col rounded-xl border border-gray-200 p-3 transition-colors hover:border-emerald-300 hover:bg-emerald-50/40">
                  <p className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
                    <Bot size={15} className="shrink-0 text-emerald-600" /> {preset.label}
                  </p>
                  <p className="mt-1 flex-1 break-words text-xs text-gray-500">{preset.description}</p>
                  <button
                    type="button"
                    onClick={() => createFromPreset(preset)}
                    disabled={Boolean(busy)}
                    className="mt-3 inline-flex h-8 items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Sparkles size={13} className="shrink-0" />
                    {busy === `preset-${preset.id}` ? 'Creating...' : `Create ${preset.label}`}
                  </button>
                </div>
              ))}
            </div>
          )}

          {agents.length === 0 && !showPresets && (
            <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-500">
              No agents yet. Press <strong>New agent</strong> and pick a ready-made role — sales, support, bookings and more.
            </p>
          )}
        </section>

        {/* Agent editor */}
        {selected && (
          <form onSubmit={saveAgent} className={cardClass}>
            <SectionHeader
              title={`Configure “${selected.name}”`}
              subtitle="Personality, knowledge inputs, model tuning and behaviour for this agent."
              summary={{ text: selected.is_active ? 'Live' : 'Draft', active: Boolean(selected.is_active) }}
              open={Boolean(openSections.editor)}
              onToggle={() => toggleSection('editor')}
            />
            {openSections.editor && (
              <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="agent-name" className={labelClass}>Agent name</label>
                <input id="agent-name" value={editor.name} disabled={!canEdit} maxLength={100} onChange={(e) => set({ name: e.target.value })} className={inputClass} required />
              </div>
              <div>
                <label htmlFor="agent-role" className={labelClass}>Role</label>
                <select id="agent-role" value={editor.role} disabled={!canEdit} onChange={(e) => set({ role: e.target.value })} className={inputClass}>
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>{r.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="agent-assistant-name" className={labelClass}>Assistant name (optional)</label>
                <input id="agent-assistant-name" value={editor.assistantName} disabled={!canEdit} maxLength={100} onChange={(e) => set({ assistantName: e.target.value })} className={inputClass} placeholder="How the agent introduces itself" />
              </div>
              <div>
                <label htmlFor="agent-tone" className={labelClass}>Tone</label>
                <select id="agent-tone" value={editor.tone} disabled={!canEdit} onChange={(e) => set({ tone: e.target.value })} className={inputClass}>
                  <option value="friendly">Friendly</option>
                  <option value="professional">Professional</option>
                  <option value="playful">Playful</option>
                  <option value="formal">Formal</option>
                  <option value="concise">Concise</option>
                </select>
              </div>
              <div>
                <label htmlFor="agent-language" className={labelClass}>Reply language</label>
                <input id="agent-language" value={editor.language} disabled={!canEdit} maxLength={60} onChange={(e) => set({ language: e.target.value })} className={inputClass} placeholder="auto" />
                <p className="mt-1 text-xs text-gray-500">“auto” replies in the lead's own language.</p>
              </div>
              <div>
                <label htmlFor="agent-mode" className={labelClass}>Conversation style</label>
                <select id="agent-mode" value={editor.mode} disabled={!canEdit} onChange={(e) => set({ mode: e.target.value })} className={inputClass}>
                  <option value="guided">Guided (asks questions one by one)</option>
                  <option value="conversational">Conversational (AI chats naturally while collecting)</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="agent-welcome" className={labelClass}>Welcome message</label>
              <textarea id="agent-welcome" value={editor.welcomeMessage} disabled={!canEdit} maxLength={3000} rows={3} onChange={(e) => set({ welcomeMessage: e.target.value })} className={`${inputClass} resize-y`} placeholder="Sent when a lead messages your number for the first time..." />
            </div>
            <div>
              <label htmlFor="agent-about" className={labelClass}>About your business</label>
              <textarea id="agent-about" value={editor.about} disabled={!canEdit} maxLength={3000} rows={3} onChange={(e) => set({ about: e.target.value })} className={`${inputClass} resize-y`} placeholder="What your business does, who you serve, areas you cover..." />
            </div>
            <div>
              <label htmlFor="agent-services" className={labelClass}>Products and services</label>
              <textarea id="agent-services" value={editor.services} disabled={!canEdit} maxLength={3000} rows={3} onChange={(e) => set({ services: e.target.value })} className={`${inputClass} resize-y`} placeholder="Main products/services the assistant should mention..." />
            </div>
            <div>
              <label htmlFor="agent-prompt" className={labelClass}>System prompt (instructions)</label>
              <textarea id="agent-prompt" value={editor.systemPrompt} disabled={!canEdit} maxLength={8000} rows={6} onChange={(e) => set({ systemPrompt: e.target.value })} className={`${inputClass} resize-y`} placeholder="Tell the agent how to behave..." />
              <p className="mt-1 text-xs text-gray-500">
                Knowledge from the <Link to="/knowledge" className="font-medium text-emerald-600 hover:underline">Knowledge Base</Link> and
                the questions and rules below are added automatically.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="agent-model" className={labelClass}>Model override (optional)</label>
                <input id="agent-model" value={editor.model} disabled={!canEdit} maxLength={100} onChange={(e) => set({ model: e.target.value })} className={inputClass} placeholder="gpt-4o-mini" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="agent-temp" className={labelClass}>Temperature</label>
                  <input id="agent-temp" type="number" step="0.1" min="0" max="2" value={editor.temperature} disabled={!canEdit} onChange={(e) => set({ temperature: parseFloat(e.target.value) })} className={inputClass} />
                </div>
                <div>
                  <label htmlFor="agent-tokens" className={labelClass}>Max tokens</label>
                  <input id="agent-tokens" type="number" min="50" max="4000" value={editor.maxTokens} disabled={!canEdit} onChange={(e) => set({ maxTokens: parseInt(e.target.value, 10) })} className={inputClass} />
                </div>
              </div>
            </div>

            <label className="flex items-start gap-2.5 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={editor.extractEnabled}
                disabled={!canEdit}
                onChange={(e) => set({ extractEnabled: e.target.checked })}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 accent-emerald-600"
              />
              <span>
                <span className="block font-medium text-gray-900">Understand free-text answers</span>
                <span className="mt-0.5 block text-xs text-gray-500">
                  One message can provide several details at once (“I'm Jane, email x@y.com, I want a loan”) and the agent saves them all.
                </span>
              </span>
            </label>

            <div>
              <label htmlFor="agent-handoff" className={labelClass}>Hand-to-human keywords</label>
              <input id="agent-handoff" value={editor.handoffText} disabled={!canEdit} onChange={(e) => set({ handoffText: e.target.value })} className={inputClass} placeholder="human, agent, manager, complain" />
              <p className="mt-1 text-xs text-gray-500">Comma-separated. Messages containing these words are handed to your team.</p>
            </div>

            {canEdit && (
              <button type="submit" disabled={Boolean(busy)} className={primaryButton}>
                <Save size={15} className="shrink-0" />
                {busy === 'save-agent' ? 'Saving...' : selected.is_active ? 'Save agent (live)' : 'Save agent'}
              </button>
            )}
              </>
            )}
          </form>
        )}

        {/* Lead questions + automation rules (tenant-wide) */}
        <form onSubmit={saveBotCustomization} className="space-y-5">
          <SectionHeader
            title="Lead questions & automation rules"
            subtitle="Which details the assistant collects, in which order — plus instant keyword replies. Tap to open and configure."
            summary={{
              text: `${collectFields.filter((f: any) => f.enabled !== false).length} questions · ${botRules.filter((r: any) => r.enabled !== false).length} rules`,
              active: collectFields.some((f: any) => f.enabled !== false),
            }}
            open={Boolean(openSections.questions)}
            onToggle={() => toggleSection('questions')}
          />
          {openSections.questions && (
            <>
          <section className={cardClass} aria-label="Questions the assistant asks">
            <div>
              <h2 className="text-base font-semibold text-gray-900">Questions the assistant asks</h2>
              <p className="mt-0.5 text-sm text-gray-500">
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
                    className="h-4 w-4 shrink-0 rounded border-gray-300 accent-emerald-600"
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
                    <button type="button" aria-label="Remove question" disabled={!canEdit} onClick={() => removeCollectField(index)} className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-emerald-600 hover:bg-emerald-50 disabled:opacity-40">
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
                <button type="button" onClick={addCustomField} disabled={!newCustomLabel.trim()} className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-emerald-600 bg-white px-3 text-sm font-medium text-emerald-700 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50">
                  <Plus size={15} className="shrink-0" /> Add question
                </button>
              </div>
            )}
          </section>

          <section className={cardClass} aria-label="Automation rules">
            <div>
              <h2 className="text-base font-semibold text-gray-900">Automation rules</h2>
              <p className="mt-0.5 text-sm text-gray-500">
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
                      className="h-4 w-4 rounded border-gray-300 accent-emerald-600"
                    />
                    On
                  </label>
                  <button type="button" aria-label="Remove rule" disabled={!canEdit} onClick={() => setBotRules(botRules.filter((_, i) => i !== index))} className="mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-md text-emerald-600 hover:bg-emerald-50 disabled:opacity-40">
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
            {canEdit && (
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => setBotRules([...botRules, { keyword: '', response: '', action: 'none', enabled: true }])} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-600 bg-white px-3 text-sm font-medium text-emerald-700 hover:bg-emerald-50">
                  <Plus size={15} className="shrink-0" /> Add rule
                </button>
                <button type="submit" disabled={Boolean(busy)} className={primaryButton}>
                  <Save size={15} className="shrink-0" />
                  {busy === 'bot-custom' ? 'Saving...' : 'Save questions & rules'}
                </button>
              </div>
            )}
          </section>
            </>
          )}
        </form>

        {/* Provider connection */}
        <form onSubmit={saveProvider} className={cardClass}>
          <SectionHeader
            title="AI provider connection"
            subtitle="No setup needed — Halo picks the fastest working free AI and switches to the next one automatically if a model is slow or busy. Add your own key only if you want to."
            summary={{
              text: providerKeyMasked
                ? `${selectedPreset?.label || 'Provider'} · Key saved`
                : platformFreeAvailable
                  ? 'Free AI on · auto fallback'
                  : provider.ai_provider === 'ollama' || provider.ai_provider === 'lmstudio'
                    ? 'Local · no key needed'
                    : 'Not connected',
              active: Boolean(providerKeyMasked || platformFreeAvailable || provider.ai_provider === 'ollama' || provider.ai_provider === 'lmstudio'),
            }}
            open={Boolean(openSections.provider)}
            onToggle={() => toggleSection('provider')}
          />
          {openSections.provider && (
            <>
          <p className="-mt-2 text-sm text-gray-500">
            Every agent gets an AI brain automatically. Free hosted models (Groq, OpenRouter, Gemini) and local
            runtimes (Ollama, LM Studio) work with no paid key — you do not need to configure anything.
          </p>
          {platformFreeAvailable && (
            <p className="flex items-start gap-2 rounded-xl bg-emerald-50 p-3 text-xs leading-relaxed text-emerald-900">
              <ShieldCheck size={15} className="mt-0.5 shrink-0" />
              <span>
                Free AI is on. Halo picks the fastest working free model and switches to another one automatically when
                a model is slow, busy or out of quota. You can chat right away. Adding your own key below is optional.
              </span>
            </p>
          )}
          {aiUsage && (
            <p className="break-words text-xs text-gray-500">
              Platform free AI today: <strong className="text-gray-700">{aiUsage.requests} requests</strong> ·{' '}
              {Number(aiUsage.inputTokens || 0).toLocaleString()} in / {Number(aiUsage.outputTokens || 0).toLocaleString()} out tokens
              {aiUsage.limit > 0 ? ` · limit ${aiUsage.limit.toLocaleString()}/day for free tier` : ' · no daily limit set'}.
              Your own key (below) is never capped.
            </p>
          )}
          {platformFreeAvailable && !showManualProvider && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={testProviderConnection}
                disabled={providerTesting}
                className={secondaryButton}
              >
                <ShieldCheck size={15} className="shrink-0 text-emerald-600" />
                {providerTesting ? 'Testing...' : 'Test free AI'}
              </button>
              {canEdit && (
                <button type="button" onClick={() => setShowManualProvider(true)} className={secondaryButton}>
                  Use my own AI key (optional)
                </button>
              )}
            </div>
          )}
          {platformFreeAvailable && !showManualProvider && providerTestResult && (
            <p
              role={providerTestResult.ok ? 'status' : 'alert'}
              className={`flex items-start gap-1.5 rounded-xl p-3 text-sm ${
                providerTestResult.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              {providerTestResult.ok ? (
                <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
              ) : (
                <XCircle size={15} className="mt-0.5 shrink-0" />
              )}
              <span className="min-w-0 break-words">{providerTestResult.text}</span>
            </p>
          )}
          {(!platformFreeAvailable || showManualProvider) && (
          <>
          {platformFreeAvailable && showManualProvider && (
            <button type="button" onClick={() => setShowManualProvider(false)} className={secondaryButton}>
              Hide manual setup
            </button>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="provider-type" className={labelClass}>Provider</label>
              <select id="provider-type" value={provider.ai_provider} disabled={!canEdit} onChange={(e) => applyProviderPreset(e.target.value)} className={inputClass}>
                {providerPresets.map((preset: any) => (
                  <option key={preset.id} value={preset.id}>{preset.label}</option>
                ))}
                {!providerPresets.some((p: any) => p.id === provider.ai_provider) && (
                  <option value={provider.ai_provider}>{provider.ai_provider}</option>
                )}
              </select>
              {selectedPreset?.tagline && (
                <p className="mt-1 break-words text-xs leading-relaxed text-gray-500">
                  {selectedPreset.tagline}
                  {selectedPreset.signupUrl && (
                    <>
                      {' '}
                      <a href={selectedPreset.signupUrl} target="_blank" rel="noreferrer" className="font-semibold text-emerald-700 hover:underline">
                        Get a free key
                      </a>
                    </>
                  )}
                </p>
              )}
            </div>
            <div>
              <label htmlFor="provider-model" className={labelClass}>Model</label>
              <input
                id="provider-model"
                value={provider.ai_model}
                disabled={!canEdit}
                onChange={(e) => setProvider({ ...provider, ai_model: e.target.value })}
                className={inputClass}
                placeholder={selectedPreset?.defaultModel || 'Model name'}
              />
              <p className="mt-1 text-xs text-gray-500">Leave blank to use this provider's default free model.</p>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="provider-url" className={labelClass}>API URL</label>
              <input id="provider-url" value={provider.ai_api_url} disabled={!canEdit} onChange={(e) => setProvider({ ...provider, ai_api_url: e.target.value })} className={inputClass} placeholder="https://api.openai.com/v1" />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="provider-key" className={labelClass}>{selectedPreset?.keyLabel || 'API Key'}</label>
              <input
                id="provider-key"
                type="password"
                autoComplete="new-password"
                value={provider.ai_api_key}
                disabled={!canEdit}
                onChange={(e) => setProvider({ ...provider, ai_api_key: e.target.value })}
                className={inputClass}
                placeholder={providerKeyMasked ? 'Saved. Leave blank to keep it.' : 'Enter API key'}
              />
              {providerKeyMasked && <p className="mt-1 text-xs text-gray-500">A key is already saved encrypted. Type a new one only to replace it.</p>}
            </div>
          </div>
          {canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              <button type="submit" disabled={Boolean(busy)} className={primaryButton}>
                <Save size={15} className="shrink-0" />
                {busy === 'provider' ? 'Saving...' : 'Save provider'}
              </button>
              <button
                type="button"
                onClick={testProviderConnection}
                disabled={providerTesting || Boolean(busy)}
                className={secondaryButton}
              >
                <ShieldCheck size={15} className="shrink-0 text-emerald-600" />
                {providerTesting ? 'Testing...' : 'Test connection'}
              </button>
            </div>
          )}
          {providerTestResult && (
            <p
              role={providerTestResult.ok ? 'status' : 'alert'}
              className={`flex items-start gap-1.5 rounded-xl p-3 text-sm ${
                providerTestResult.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              {providerTestResult.ok ? (
                <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
              ) : (
                <XCircle size={15} className="mt-0.5 shrink-0" />
              )}
              <span className="min-w-0 break-words">{providerTestResult.text}</span>
            </p>
          )}
          </>
          )}
            </>
          )}
        </form>

        {/* Safeguards */}
        <form onSubmit={saveOptout} className={cardClass}>
          <SectionHeader
            title="Conversation safeguards"
            subtitle="Opt-out words that stop automated messages."
            summary={{ text: optoutText.trim() ? 'Set' : 'Not set', active: Boolean(optoutText.trim()) }}
            open={Boolean(openSections.safeguards)}
            onToggle={() => toggleSection('safeguards')}
          />
          {openSections.safeguards && (
            <>
          <div>
            <label htmlFor="optout-keywords" className={labelClass}>Opt-out keywords</label>
            <input id="optout-keywords" value={optoutText} disabled={!canEdit} onChange={(e) => setOptoutText(e.target.value)} className={inputClass} placeholder="stop, unsubscribe, remove me" />
            <p className="mt-1 text-xs text-gray-500">
              Comma-separated. A reply matching one of these exactly stops automated messages and cancels pending follow-ups. Replying START re-subscribes the lead.
            </p>
          </div>
          <label className="flex items-start gap-2.5 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={voiceReplies}
              disabled={!canEdit}
              onChange={(e) => setVoiceReplies(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 accent-emerald-600"
            />
            <span>
              <span className="block font-medium text-gray-900">Reply with voice notes</span>
              <span className="mt-0.5 block text-xs text-gray-500">
                When a customer sends a voice message, answer back with a spoken voice note instead of text (uses your AI provider's speech or the platform free voice). Falls back to text automatically.
              </span>
            </span>
          </label>
          {canEdit && (
            <button type="submit" disabled={Boolean(busy)} className={secondaryButton}>
              <Save size={15} className="shrink-0" />
              {busy === 'optout' ? 'Saving...' : 'Save safeguards'}
            </button>
          )}
            </>
          )}
        </form>

        {/* Test chat */}
        <section className={`${cardClass} space-y-3`} aria-label="Test your assistant">
          <SectionHeader
            title="Test your live assistant"
            subtitle="Try a conversation with the currently live agent. Nothing is sent to WhatsApp and no lead is created."
            summary={{ text: testMessages.length ? `${testMessages.length} messages` : 'Try it', active: testMessages.length > 0 }}
            open={Boolean(openSections.test)}
            onToggle={() => toggleSection('test')}
          />
          {openSections.test && (
            <>
          {testMessages.length === 0 && (
            <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-500">
              No test messages yet. Type a question below to see how your live assistant replies. Nothing is sent to WhatsApp and no lead is created.
            </p>
          )}
          {testMessages.length > 0 && (
            <div className="max-h-80 space-y-2 overflow-y-auto rounded-lg bg-gray-50 p-3">
              {testMessages.map((msg, i) => (
                <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm ${msg.role === 'user' ? 'rounded-br-sm bg-emerald-600 text-white' : 'rounded-bl-sm border border-gray-200 bg-white text-gray-800'}`}>
                    {msg.text}
                    {msg.role === 'assistant' && (msg.provider || msg.model) && (
                      <p className="mt-1 text-[11px] text-gray-500">
                        Answered by {msg.provider || '—'} · {msg.model || '—'}{msg.latencyMs ? ` · ${msg.latencyMs} ms` : ''}
                      </p>
                    )}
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
            <button type="submit" disabled={testBusy || !testInput.trim()} className={primaryButton}>
              <Send size={15} className="shrink-0" /> {testBusy ? 'Thinking...' : 'Send'}
            </button>
          </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
