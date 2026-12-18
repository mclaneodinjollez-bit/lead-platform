import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Coins, Gauge, RefreshCw, Route, Save, Server, ShieldCheck, XCircle } from 'lucide-react';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import {
  Badge,
  Card,
  EmptyState,
  ErrorAlert,
  Notice,
  PageHeader,
  Spinner,
  formatDate,
  formatUsd,
  inputClass,
  labelClass,
  primaryButton,
  secondaryButton,
  smallButton,
  toneForStatus,
} from '../components/studio-ui';

interface Budget {
  allowed: boolean;
  hasBudget: boolean;
  spentUsd: number;
  budgetUsd: number | null;
  pct: number;
  hardStop: boolean;
  alertThresholdPct: number;
  alertDue: boolean;
}

interface Summary {
  budget: Budget;
  month: { calls: number; tokens_in: number; tokens_out: number; cost_usd: number; failed: number; blocked: number };
  today: { calls: number; tokens_in: number; tokens_out: number; cost_usd: number };
  providers24h: { provider: string; calls: number; successes: number; failures: number; cost_usd: number; avg_latency_ms: number }[];
}

interface PriceRow {
  model: string;
  provider: string | null;
  input_per_1m: number;
  output_per_1m: number;
}

interface RoutingPolicy {
  allowed_providers?: string[];
  preferred_provider?: string;
  max_output_tokens?: number;
  disallow_platform?: boolean;
}

interface ProviderPreset {
  id: string;
  label: string;
  free: boolean;
  local: boolean;
}

interface ModelCentreData {
  summary: Summary;
  prices: PriceRow[];
  routing_policy: RoutingPolicy;
  can_manage_prices: boolean;
  providers: ProviderPreset[];
  workspace_provider: { provider: string | null; model: string | null; using_own_key: boolean };
}

interface UsageEvent {
  id: string;
  provider: string | null;
  model: string | null;
  tokens_in: number | null;
  tokens_out: number | null;
  cost_usd: number | null;
  latency_ms: number | null;
  status: string;
  fallback_from: string | null;
  created_at: string;
}

const emptySummary: Summary = {
  budget: { allowed: true, hasBudget: false, spentUsd: 0, budgetUsd: null, pct: 0, hardStop: true, alertThresholdPct: 80, alertDue: false },
  month: { calls: 0, tokens_in: 0, tokens_out: 0, cost_usd: 0, failed: 0, blocked: 0 },
  today: { calls: 0, tokens_in: 0, tokens_out: 0, cost_usd: 0 },
  providers24h: [],
};

function num(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export default function ModelCentre() {
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'super_admin' || user?.role === 'sales_manager';

  const [data, setData] = useState<ModelCentreData | null>(null);
  const [events, setEvents] = useState<UsageEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [budgetInput, setBudgetInput] = useState('');
  const [thresholdInput, setThresholdInput] = useState('80');
  const [hardStopInput, setHardStopInput] = useState(true);
  const [savingBudget, setSavingBudget] = useState(false);

  const [policy, setPolicy] = useState<RoutingPolicy>({});
  const [preferredInput, setPreferredInput] = useState('');
  const [maxTokensInput, setMaxTokensInput] = useState('');
  const [savingPolicy, setSavingPolicy] = useState(false);

  const [priceDraft, setPriceDraft] = useState({ model: '', provider: '', input_per_1m: '', output_per_1m: '' });
  const [savingPrice, setSavingPrice] = useState(false);

  const [provider, setProvider] = useState({ ai_provider: 'openai', ai_api_url: '', ai_api_key: '', ai_model: '' });
  const [providerKeyMasked, setProviderKeyMasked] = useState(false);
  const [providerPresets, setProviderPresets] = useState<any[]>([]);
  const [platformFreeAvailable, setPlatformFreeAvailable] = useState(false);
  const [providerTesting, setProviderTesting] = useState(false);
  const [providerTestResult, setProviderTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [savingProvider, setSavingProvider] = useState(false);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const [centre, recent, settingsRes, providersRes] = await Promise.all([
        api.get('/model-centre'),
        api.get('/model-centre/usage/recent?limit=40').catch(() => ({ data: { events: [] } })),
        api.get('/settings').catch(() => null),
        api.get('/settings/ai-providers').catch(() => null),
      ]);
      const d = centre.data as ModelCentreData;
      setData(d);
      setEvents(Array.isArray(recent.data?.events) ? recent.data.events : []);
      const s = settingsRes?.data?.settings || {};
      setProvider({
        ai_provider: s.ai_provider || 'openai',
        ai_api_url: s.ai_api_url || '',
        ai_api_key: '',
        ai_model: s.ai_model || '',
      });
      setProviderKeyMasked(s.ai_api_key === '***encrypted***');
      if (providersRes?.data?.presets?.length) setProviderPresets(providersRes.data.presets);
      setPlatformFreeAvailable(Boolean(providersRes?.data?.platformFree?.available));
      const b = d.summary?.budget || emptySummary.budget;
      setBudgetInput(b.hasBudget && b.budgetUsd !== null ? String(b.budgetUsd) : '');
      setThresholdInput(String(b.alertThresholdPct ?? 80));
      setHardStopInput(b.hardStop !== false);
      const p = d.routing_policy || {};
      setPolicy(p);
      setPreferredInput(p.preferred_provider || '');
      setMaxTokensInput(p.max_output_tokens ? String(p.max_output_tokens) : '');
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not load the Model Centre. Has the platform migration been applied?');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const summary = data?.summary || emptySummary;
  const budget = summary.budget || emptySummary.budget;
  const allowed = policy.allowed_providers || [];

  const toggleAllowed = (id: string, checked: boolean) => {
    setPolicy((prev) => {
      const current = new Set(prev.allowed_providers || []);
      if (checked) current.add(id);
      else current.delete(id);
      const next = Array.from(current);
      return { ...prev, allowed_providers: next.length > 0 ? next : undefined };
    });
  };

  const saveBudget = async () => {
    setSavingBudget(true);
    setError('');
    setNotice('');
    try {
      const body: Record<string, unknown> = {
        alert_threshold_pct: num(thresholdInput, 80),
        hard_stop: hardStopInput,
      };
      const trimmed = budgetInput.trim();
      body.monthly_budget_usd = trimmed === '' ? 0 : Number(trimmed);
      await api.put('/model-centre/budget', body);
      setNotice(trimmed === '' || Number(trimmed) === 0 ? 'Monthly budget cap cleared. AI calls are no longer capped by spend.' : 'Monthly budget saved.');
      await load();
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not save the budget.');
    } finally {
      setSavingBudget(false);
    }
  };

  const ackAlert = async () => {
    try {
      await api.post('/model-centre/budget/ack-alert');
      setNotice('Budget alert acknowledged.');
      await load();
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not acknowledge the alert.');
    }
  };

  const savePolicy = async () => {
    setSavingPolicy(true);
    setError('');
    setNotice('');
    try {
      const body: RoutingPolicy = {
        disallow_platform: Boolean(policy.disallow_platform),
      };
      if (allowed.length > 0) body.allowed_providers = allowed;
      if (preferredInput.trim()) body.preferred_provider = preferredInput.trim();
      const mt = maxTokensInput.trim();
      if (mt !== '') body.max_output_tokens = num(mt, 0);
      const res = await api.put('/model-centre/routing', body);
      setPolicy(res.data?.routing_policy || {});
      setNotice('Routing policy saved for this workspace.');
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not save the routing policy.');
    } finally {
      setSavingPolicy(false);
    }
  };

  const savePrice = async () => {
    if (!priceDraft.model.trim()) {
      setError('Enter a model name to save a price.');
      return;
    }
    setSavingPrice(true);
    setError('');
    setNotice('');
    try {
      const body: Record<string, unknown> = {
        model: priceDraft.model.trim(),
        input_per_1m: Number(priceDraft.input_per_1m || 0),
        output_per_1m: Number(priceDraft.output_per_1m || 0),
      };
      if (priceDraft.provider.trim()) body.provider = priceDraft.provider.trim();
      const res = await api.put('/model-centre/prices', body);
      if (Array.isArray(res.data?.prices) && data) setData({ ...data, prices: res.data.prices });
      setPriceDraft({ model: '', provider: '', input_per_1m: '', output_per_1m: '' });
      setNotice('Model price saved. New AI calls will use it in the cost ledger.');
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not save the model price.');
    } finally {
      setSavingPrice(false);
    }
  };

  const selectedPreset = providerPresets.find((p: any) => p.id === provider.ai_provider) || providerPresets[0] || null;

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
        text: `Connected — ${res.data.provider}/${res.data.model} replied “${res.data.reply}” in ${latency} ms.`,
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
    if (savingProvider) return;
    setSavingProvider(true);
    setError('');
    setNotice('');
    try {
      const payload: any = {
        ai_provider: provider.ai_provider,
        ai_api_url: provider.ai_api_url || '',
        ai_model: provider.ai_model || '',
      };
      if (provider.ai_api_key && provider.ai_api_key !== '***encrypted***') payload.ai_api_key = provider.ai_api_key;
      const res = await api.put('/settings/config', payload);
      setProviderKeyMasked(res.data?.ai_api_key === '***encrypted***');
      setProvider((p) => ({ ...p, ai_api_key: '' }));
      setNotice('AI provider saved.');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not save the AI provider.');
    } finally {
      setSavingProvider(false);
    }
  };

  const workspaceStatus = useMemo(() => {
    const w = data?.workspace_provider;
    if (!w?.provider) return 'Awaiting configuration — no AI provider is saved for this workspace yet. Configure one in Settings → AI Provider.';
    return `${w.provider}${w.model ? ` · ${w.model}` : ''} · ${w.using_own_key ? 'your own API key' : 'platform key (free tier)'}`;
  }, [data]);

  return (
    <div className="min-w-0">
      <PageHeader
        icon={<Coins size={22} />}
        title="Model Centre"
        subtitle="Every AI call is written to a cost ledger. See spend, cap it with a monthly budget, choose which providers this workspace may use, and (super admins) maintain model pricing."
        actions={
          <button type="button" onClick={load} className={secondaryButton}>
            <RefreshCw size={15} /> Refresh
          </button>
        }
      />

      <ErrorAlert message={error} onDismiss={() => setError('')} />
      <Notice message={notice} />

      {loading && !data ? (
        <Spinner label="Loading usage and pricing…" />
      ) : (
        <div className="space-y-5">
          {budget.alertDue && (
            <div role="alert" className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <p className="flex min-w-0 flex-1 items-start gap-2">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                <span>
                  This workspace has used {Math.round(budget.pct)}% of its monthly AI budget ({formatUsd(budget.spentUsd)} of{' '}
                  {formatUsd(budget.budgetUsd)}). {budget.hardStop ? 'New AI calls will be blocked until the budget is raised or the month resets.' : 'Calls are still allowed (hard stop is off).'}
                </span>
              </p>
              {canEdit && (
                <button type="button" onClick={ackAlert} className={smallButton}>
                  Acknowledge
                </button>
              )}
            </div>
          )}

          {/* Metrics */}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card title="This month">
              <p className="text-2xl font-bold tracking-tight text-slate-900">{formatUsd(summary.month.cost_usd)}</p>
              <p className="mt-1 text-xs text-slate-500">
                {summary.month.calls} calls · {summary.month.failed} failed · {summary.month.blocked} blocked by budget
              </p>
              <p className="mt-2 text-xs text-slate-500">
                {Number(summary.month.tokens_in || 0).toLocaleString()} in / {Number(summary.month.tokens_out || 0).toLocaleString()} out tokens
              </p>
            </Card>
            <Card title="Today">
              <p className="text-2xl font-bold tracking-tight text-slate-900">{formatUsd(summary.today.cost_usd)}</p>
              <p className="mt-1 text-xs text-slate-500">{summary.today.calls} calls today</p>
            </Card>
            <Card title="Monthly budget">
              {budget.hasBudget && budget.budgetUsd !== null ? (
                <>
                  <p className="text-2xl font-bold tracking-tight text-slate-900">{Math.round(budget.pct)}%</p>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full ${budget.pct >= 100 ? 'bg-rose-500' : budget.pct >= (budget.alertThresholdPct || 80) ? 'bg-amber-500' : 'bg-emerald-500'}`}
                      style={{ width: `${Math.min(100, Math.max(0, budget.pct))}%` }}
                    />
                  </div>
                  <p className="mt-2 text-xs text-slate-500">
                    {formatUsd(budget.spentUsd)} of {formatUsd(budget.budgetUsd)} · {budget.hardStop ? 'hard stop on' : 'hard stop off'}
                  </p>
                </>
              ) : (
                <>
                  <p className="text-sm font-medium text-slate-700">No cap set</p>
                  <p className="mt-1 text-xs text-slate-500">Awaiting configuration — set a monthly budget below to stop runaway spend.</p>
                </>
              )}
            </Card>
            <Card title="Workspace provider">
              <Badge tone={data?.workspace_provider?.provider ? 'ok' : 'warn'}>
                {data?.workspace_provider?.provider ? 'configured' : 'awaiting configuration'}
              </Badge>
              <p className="mt-2 break-words text-xs text-slate-600">{workspaceStatus}</p>
            </Card>
          </div>

          <div className="grid gap-5 xl:grid-cols-2">
            {/* Budget form */}
            <Card title="Budget guard">
              <p className="mb-3 text-xs text-slate-500">
                Estimated cost per call is calculated from token usage × model price. When the monthly cap is reached and hard stop is on, new AI calls are refused with a clear message instead of running up spend.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="mc-budget" className={labelClass}>Monthly budget (USD)</label>
                  <input
                    id="mc-budget"
                    type="number"
                    min={0}
                    max={100000}
                    step="0.01"
                    value={budgetInput}
                    onChange={(e) => setBudgetInput(e.target.value)}
                    placeholder="Leave blank for no cap"
                    className={inputClass}
                    disabled={!canEdit}
                  />
                </div>
                <div>
                  <label htmlFor="mc-threshold" className={labelClass}>Alert threshold (%)</label>
                  <input
                    id="mc-threshold"
                    type="number"
                    min={1}
                    max={100}
                    step="1"
                    value={thresholdInput}
                    onChange={(e) => setThresholdInput(e.target.value)}
                    className={inputClass}
                    disabled={!canEdit}
                  />
                </div>
              </div>
              <label className="mt-3 flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={hardStopInput}
                  onChange={(e) => setHardStopInput(e.target.checked)}
                  disabled={!canEdit}
                  className="h-4 w-4 accent-emerald-600"
                />
                Hard stop AI calls when the budget is reached
              </label>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <button type="button" onClick={saveBudget} disabled={!canEdit || savingBudget} className={primaryButton}>
                  <Save size={15} /> {savingBudget ? 'Saving…' : 'Save budget'}
                </button>
                {!canEdit && <span className="text-xs text-slate-500">Only admins and sales managers can edit the budget.</span>}
              </div>
            </Card>

            {/* Routing policy */}
            <Card title="Routing policy">
              <p className="mb-3 text-xs text-slate-500">
                A policy narrows the provider chain that the workspace and platform already resolve; it never adds keys. A preferred provider is moved to the front when it is available.
              </p>
              <fieldset>
                <legend className={labelClass}>Allowed providers</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {(data?.providers || []).map((p) => (
                    <label key={p.id} className="flex items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-2 text-sm text-slate-700">
                      <input
                        type="checkbox"
                        checked={allowed.includes(p.id)}
                        onChange={(e) => toggleAllowed(p.id, e.target.checked)}
                        disabled={!canEdit}
                        className="h-4 w-4 accent-emerald-600"
                      />
                      <span className="min-w-0 flex-1 truncate">{p.label}</span>
                      {p.free && <Badge tone="ok">free</Badge>}
                    </label>
                  ))}
                </div>
                <p className="mt-1 text-[11px] text-slate-500">Leave all unchecked to allow every available provider.</p>
              </fieldset>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="mc-preferred" className={labelClass}>Preferred provider</label>
                  <select
                    id="mc-preferred"
                    value={preferredInput}
                    onChange={(e) => setPreferredInput(e.target.value)}
                    className={inputClass}
                    disabled={!canEdit}
                  >
                    <option value="">No preference</option>
                    {(data?.providers || []).map((p) => (
                      <option key={p.id} value={p.id}>{p.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="mc-max-tokens" className={labelClass}>Max output tokens (50–2000)</label>
                  <input
                    id="mc-max-tokens"
                    type="number"
                    min={50}
                    max={2000}
                    step="10"
                    value={maxTokensInput}
                    onChange={(e) => setMaxTokensInput(e.target.value)}
                    placeholder="Provider default"
                    className={inputClass}
                    disabled={!canEdit}
                  />
                </div>
              </div>
              <label className="mt-3 flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={Boolean(policy.disallow_platform)}
                  onChange={(e) => setPolicy({ ...policy, disallow_platform: e.target.checked })}
                  disabled={!canEdit}
                  className="h-4 w-4 accent-emerald-600"
                />
                Never fall back to the platform free-tier key (own provider key required)
              </label>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <button type="button" onClick={savePolicy} disabled={!canEdit || savingPolicy} className={primaryButton}>
                  <Route size={15} /> {savingPolicy ? 'Saving…' : 'Save routing'}
                </button>
                {!canEdit && <span className="text-xs text-slate-500">Only admins and sales managers can change routing.</span>}
              </div>
            </Card>
          </div>

          {/* AI provider connection (admin) */}
          <Card title="AI provider connection (company admin)">
            <p className="mb-3 text-xs text-slate-500">
              Free AI works with no setup. Add your own key only if you want to use a specific provider or model. Keys are encrypted and saved per workspace.
            </p>
            {platformFreeAvailable && (
              <p className="mb-3 flex items-start gap-2 rounded-xl bg-emerald-50 p-3 text-xs leading-relaxed text-emerald-900">
                <ShieldCheck size={15} className="mt-0.5 shrink-0" />
                <span>Free AI is on · auto fallback. You can chat right away.</span>
              </p>
            )}
            <form onSubmit={saveProvider} className="space-y-3">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="mc-provider-type" className={labelClass}>Provider</label>
                  <select id="mc-provider-type" value={provider.ai_provider} disabled={!canEdit} onChange={(e) => applyProviderPreset(e.target.value)} className={inputClass}>
                    {providerPresets.map((preset: any) => (
                      <option key={preset.id} value={preset.id}>{preset.label}</option>
                    ))}
                    {!providerPresets.some((p: any) => p.id === provider.ai_provider) && (
                      <option value={provider.ai_provider}>{provider.ai_provider}</option>
                    )}
                  </select>
                  {selectedPreset?.tagline && (
                    <p className="mt-1 break-words text-xs leading-relaxed text-slate-500">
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
                  <label htmlFor="mc-provider-model" className={labelClass}>Model</label>
                  <input
                    id="mc-provider-model"
                    value={provider.ai_model}
                    disabled={!canEdit}
                    onChange={(e) => setProvider({ ...provider, ai_model: e.target.value })}
                    className={inputClass}
                    placeholder={selectedPreset?.defaultModel || 'Model name'}
                  />
                  <p className="mt-1 text-xs text-slate-500">Leave blank to use this provider's default free model.</p>
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="mc-provider-url" className={labelClass}>API URL</label>
                  <input id="mc-provider-url" value={provider.ai_api_url} disabled={!canEdit} onChange={(e) => setProvider({ ...provider, ai_api_url: e.target.value })} className={inputClass} placeholder="https://api.openai.com/v1" />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="mc-provider-key" className={labelClass}>{selectedPreset?.keyLabel || 'API Key'}</label>
                  <input
                    id="mc-provider-key"
                    type="password"
                    autoComplete="new-password"
                    value={provider.ai_api_key}
                    disabled={!canEdit}
                    onChange={(e) => setProvider({ ...provider, ai_api_key: e.target.value })}
                    className={inputClass}
                    placeholder={providerKeyMasked ? 'Saved. Leave blank to keep it.' : 'Enter API key'}
                  />
                  {providerKeyMasked && <p className="mt-1 text-xs text-slate-500">A key is already saved encrypted. Type a new one only to replace it.</p>}
                </div>
              </div>
              {canEdit && (
                <div className="flex flex-wrap items-center gap-2">
                  <button type="submit" disabled={savingProvider} className={primaryButton}>
                    <Save size={15} /> {savingProvider ? 'Saving...' : 'Save provider'}
                  </button>
                  <button
                    type="button"
                    onClick={testProviderConnection}
                    disabled={providerTesting || savingProvider}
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
            </form>
          </Card>

          {/* Provider use, last 24h */}
          <Card title="Providers · last 24 hours">
            {summary.providers24h.length === 0 ? (
              <EmptyState>No AI calls recorded in the last 24 hours.</EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-slate-500">
                    <tr className="border-b border-slate-200">
                      <th className="py-2 pr-3 font-semibold">Provider</th>
                      <th className="py-2 pr-3 font-semibold">Calls</th>
                      <th className="py-2 pr-3 font-semibold">Success</th>
                      <th className="py-2 pr-3 font-semibold">Failures</th>
                      <th className="py-2 pr-3 font-semibold">Cost</th>
                      <th className="py-2 font-semibold">Avg latency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {summary.providers24h.map((p) => (
                      <tr key={p.provider}>
                        <td className="py-2 pr-3 font-medium text-slate-900">{p.provider}</td>
                        <td className="py-2 pr-3 text-slate-700">{p.calls}</td>
                        <td className="py-2 pr-3 text-slate-700">{p.successes}</td>
                        <td className="py-2 pr-3 text-slate-700">{p.failures}</td>
                        <td className="py-2 pr-3 text-slate-700">{formatUsd(p.cost_usd)}</td>
                        <td className="py-2 text-slate-700">{Math.round(Number(p.avg_latency_ms || 0))} ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* Prices */}
          <Card
            title={
              <span className="inline-flex items-center gap-2">
                <Gauge size={16} className="text-emerald-600" /> Model prices (USD per 1M tokens)
              </span>
            }
          >
            {data?.prices?.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-slate-500">
                    <tr className="border-b border-slate-200">
                      <th className="py-2 pr-3 font-semibold">Model</th>
                      <th className="py-2 pr-3 font-semibold">Provider</th>
                      <th className="py-2 pr-3 font-semibold">Input</th>
                      <th className="py-2 font-semibold">Output</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.prices.map((p) => (
                      <tr key={`${p.provider || 'any'}:${p.model}`}>
                        <td className="py-2 pr-3 font-mono text-xs text-slate-900">{p.model}</td>
                        <td className="py-2 pr-3 text-slate-600">{p.provider || <span className="text-slate-400">any</span>}</td>
                        <td className="py-2 pr-3 text-slate-700">${Number(p.input_per_1m).toFixed(2)}</td>
                        <td className="py-2 text-slate-700">${Number(p.output_per_1m).toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState>No model prices found.</EmptyState>
            )}

            {data?.can_manage_prices && (
              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Server size={15} className="text-emerald-600" /> Add or update a price (platform-wide)
                </p>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  <div className="lg:col-span-2">
                    <label htmlFor="mc-price-model" className={labelClass}>Model name</label>
                    <input id="mc-price-model" value={priceDraft.model} onChange={(e) => setPriceDraft({ ...priceDraft, model: e.target.value })} maxLength={160} placeholder="e.g. qwen/qwen3.8-27b" className={`${inputClass} font-mono text-xs`} />
                  </div>
                  <div>
                    <label htmlFor="mc-price-provider" className={labelClass}>Provider (optional)</label>
                    <input id="mc-price-provider" value={priceDraft.provider} onChange={(e) => setPriceDraft({ ...priceDraft, provider: e.target.value })} maxLength={40} placeholder="groq" className={inputClass} />
                  </div>
                  <div>
                    <label htmlFor="mc-price-in" className={labelClass}>Input / 1M</label>
                    <input id="mc-price-in" type="number" min={0} step="0.01" value={priceDraft.input_per_1m} onChange={(e) => setPriceDraft({ ...priceDraft, input_per_1m: e.target.value })} className={inputClass} />
                  </div>
                  <div>
                    <label htmlFor="mc-price-out" className={labelClass}>Output / 1M</label>
                    <input id="mc-price-out" type="number" min={0} step="0.01" value={priceDraft.output_per_1m} onChange={(e) => setPriceDraft({ ...priceDraft, output_per_1m: e.target.value })} className={inputClass} />
                  </div>
                </div>
                <button type="button" onClick={savePrice} disabled={savingPrice} className={`${primaryButton} mt-3`}>
                  <Save size={15} /> {savingPrice ? 'Saving…' : 'Save price'}
                </button>
              </div>
            )}
            {!data?.can_manage_prices && (
              <p className="mt-3 text-xs text-slate-500">Only the platform super admin can change global model pricing.</p>
            )}
          </Card>

          {/* Recent usage */}
          <Card
            title="Recent usage events"
            actions={
              <button type="button" onClick={load} className={secondaryButton}>
                <RefreshCw size={14} /> Refresh
              </button>
            }
          >
            {events.length === 0 ? (
              <EmptyState>No AI usage recorded yet for this workspace.</EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-xs">
                  <thead className="uppercase tracking-wide text-slate-500">
                    <tr className="border-b border-slate-200">
                      <th className="py-2 pr-3 font-semibold">When</th>
                      <th className="py-2 pr-3 font-semibold">Provider / model</th>
                      <th className="py-2 pr-3 font-semibold">Tokens in / out</th>
                      <th className="py-2 pr-3 font-semibold">Cost</th>
                      <th className="py-2 pr-3 font-semibold">Latency</th>
                      <th className="py-2 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {events.map((ev) => (
                      <tr key={ev.id}>
                        <td className="whitespace-nowrap py-2 pr-3 text-slate-600">{formatDate(ev.created_at)}</td>
                        <td className="py-2 pr-3 text-slate-800">
                          <span className="font-medium">{ev.provider || '—'}</span>
                          <span className="block font-mono text-[11px] text-slate-500">{ev.model || '—'}</span>
                          {ev.fallback_from && <span className="block text-[11px] text-amber-700">fallback from {ev.fallback_from}</span>}
                        </td>
                        <td className="whitespace-nowrap py-2 pr-3 text-slate-700">
                          {Number(ev.tokens_in || 0).toLocaleString()} / {Number(ev.tokens_out || 0).toLocaleString()}
                        </td>
                        <td className="py-2 pr-3 text-slate-700">{formatUsd(ev.cost_usd)}</td>
                        <td className="whitespace-nowrap py-2 pr-3 text-slate-600">{ev.latency_ms != null ? `${ev.latency_ms} ms` : '—'}</td>
                        <td className="py-2">
                          <Badge tone={toneForStatus(ev.status)}>{ev.status}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
