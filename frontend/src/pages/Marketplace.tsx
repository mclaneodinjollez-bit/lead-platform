import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ExternalLink, PlugZap, RefreshCw, Save, Search, Trash2, XCircle } from 'lucide-react';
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
  inputClass,
  labelClass,
  primaryButton,
  secondaryButton,
  toneForStatus,
  textareaClass,
  type Tone,
} from '../components/studio-ui';

// Marketplace rebuilt on the Universal Integration Engine catalog API
// (/api/integration-engine/catalog). Covers connect/verify/disconnect,
// dynamic config fields, per-agent action permissions, executions, the
// approvals inbox, inbound event webhook URL and the custom API builder.

interface EngineField {
  key: string;
  label: string;
  type: string;
  required: boolean;
  secret?: boolean;
  placeholder?: string;
  help?: string;
  default?: any;
  options?: { value: string; label: string }[];
}

interface EngineActionSpec {
  name: string;
  unified: string | null;
  toolName: string;
  description: string;
  sensitive: boolean;
  side_effect: string | null;
  parameters: any;
  limits: any;
}

interface EngineIntegration {
  id: string;
  name: string;
  description: string;
  category: string;
  website: string | null;
  docs_url: string | null;
  docs_label: string;
  badge: string | null;
  auth_types: string[];
  fields: EngineField[];
  actions: EngineActionSpec[];
  triggers: any[];
  permissions: string[];
  limits: any;
  test_label: string;
  legacy?: boolean;
  custom?: boolean;
  connection: any | null;
  state: string | null;
  webhook_url: string | null;
}

interface CatalogData {
  integrations: EngineIntegration[];
  categories: { id: string; count: number }[];
  agents: { id: string; name: string }[];
  permissions: any[];
}

interface ExecutionRow {
  id: string;
  provider: string;
  action: string;
  status: string;
  latency_ms: number;
  attempts: number;
  created_at: string | null;
}

interface ApprovalRow {
  id: string;
  provider: string;
  action: string;
  agent_id: string | null;
  status: string;
  created_at: string | null;
  expires_at: string | null;
}

interface CustomIntegrationRow {
  id: string;
  key: string;
  name: string;
  base_url: string;
  auth_type: string;
  actions: any[];
  test_method?: string;
  test_path?: string;
  docs_url?: string | null;
  description?: string | null;
}

const CATEGORY_LABEL: Record<string, string> = {
  ai: 'AI',
  messaging: 'Messaging',
  email: 'Email',
  sms: 'SMS',
  crm: 'CRM',
  payments: 'Payments',
  productivity: 'Productivity',
  commerce: 'Commerce',
  automation: 'Automation',
  custom: 'Custom API',
};

const STATE_TONE: Record<string, Tone> = {
  connected: 'ok',
  auth_expired: 'error',
  error: 'error',
  reauth_required: 'warn',
  connecting: 'warn',
  disabled: 'muted',
  not_connected: 'muted',
};

function stateTone(state: string | null | undefined): Tone {
  if (!state) return 'muted';
  return STATE_TONE[state] || 'muted';
}

function stateLabel(state: string | null | undefined): string {
  if (!state) return 'not configured';
  if (state === 'not_connected') return 'Not connected';
  if (state === 'connecting') return 'Connecting…';
  if (state === 'connected') return 'Connected';
  if (state === 'auth_expired') return 'Auth expired';
  if (state === 'reauth_required') return 'Reauthorization required';
  if (state === 'error') return 'Error';
  if (state === 'disabled') return 'Disabled';
  return String(state);
}

export default function Marketplace() {
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'super_admin' || user?.role === 'sales_manager';

  const [catalog, setCatalog] = useState<CatalogData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');

  const [openId, setOpenId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>({});
  const [formError, setFormError] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<Record<string, { ok: boolean; detail: string }>>({});

  const [executions, setExecutions] = useState<ExecutionRow[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRow[]>([]);
  const [decidingId, setDecidingId] = useState<string | null>(null);

  const [customs, setCustoms] = useState<CustomIntegrationRow[]>([]);
  const [customTab, setCustomTab] = useState<'simple' | 'advanced'>('simple');
  const [simpleActions, setSimpleActions] = useState<{ name: string; method: string; path: string }[]>([{ name: 'my_action', method: 'GET', path: '/' }]);
  const [advancedActionsJson, setAdvancedActionsJson] = useState('[]');
  const [customForm, setCustomForm] = useState({
    key: '',
    name: '',
    base_url: '',
    auth_type: 'none',
    description: '',
    category: '',
    test_method: 'GET',
    test_path: '/',
    docs_url: '',
    token: '',
    api_key: '',
    username: '',
    password: '',
    headers: '',
  });
  const [customSaving, setCustomSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.get('/integration-engine/catalog');
      setCatalog(res.data || { integrations: [], categories: [], agents: [], permissions: [] });
      setError('');
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not load the integration engine catalog. Has the platform migration been applied?');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (!catalog) return;
    Promise.all([
      api.get('/integration-engine/executions?limit=50').catch(() => ({ data: { executions: [] } })),
      api.get('/integration-engine/approvals?status=pending&limit=20').catch(() => ({ data: { approvals: [] } })),
      api.get('/integration-engine/custom').catch(() => ({ data: { custom_integrations: [] } })),
    ])
      .then(([execRes, apprRes, custRes]) => {
        setExecutions(Array.isArray(execRes.data?.executions) ? execRes.data.executions : []);
        setApprovals(Array.isArray(apprRes.data?.approvals) ? apprRes.data.approvals : []);
        setCustoms(Array.isArray(custRes.data?.custom_integrations) ? custRes.data.custom_integrations : []);
      })
      .catch(() => {});
  }, [catalog]);

  const filtered = (catalog?.integrations || []).filter((p) => {
    if (search && !`${p.name} ${p.description} ${p.id}`.toLowerCase().includes(search.toLowerCase())) return false;
    if (category !== 'all' && p.category !== category) return false;
    return true;
  });

  const openConfig = (p: EngineIntegration) => {
    if (openId === p.id) {
      setOpenId(null);
      return;
    }
    setOpenId(p.id);
    setFormError((prev) => ({ ...prev, [p.id]: '' }));
    setTestResult((prev) => {
      const next = { ...prev };
      delete next[p.id];
      return next;
    });
    setDrafts((prev) => {
      if (prev[p.id]) return prev;
      const initial: Record<string, string> = {};
      for (const f of p.fields) {
        if (f.secret) continue;
        const existing = p.connection?.config?.[f.key];
        initial[f.key] = existing != null ? String(existing) : '';
      }
      return { ...prev, [p.id]: initial };
    });
  };

  const setField = (providerId: string, key: string, value: string) => {
    setDrafts((prev) => ({ ...prev, [providerId]: { ...(prev[providerId] || {}), [key]: value } }));
  };

  const connect = async (p: EngineIntegration) => {
    const draft = drafts[p.id] || {};
    const values: Record<string, string> = {};
    for (const f of p.fields) {
      const raw = (draft[f.key] ?? '').trim();
      if (raw !== '') values[f.key] = raw;
    }
    setBusyId(p.id);
    setFormError((prev) => ({ ...prev, [p.id]: '' }));
    try {
      await api.post('/integration-engine/connect', { provider: p.id, values });
      setNotice(`${p.name} connection submitted. It is marked connected only after the live verification passes.`);
      await load();
    } catch (e: any) {
      setFormError((prev) => ({ ...prev, [p.id]: e.response?.data?.error || e.response?.data?.detail || 'Connect failed.' }));
    } finally {
      setBusyId(null);
    }
  };

  const verify = async (p: EngineIntegration) => {
    setTestingId(p.id);
    try {
      await api.post(`/integration-engine/${encodeURIComponent(p.id)}/verify`);
      await load();
    } catch (e: any) {
      setTestResult((prev) => ({ ...prev, [p.id]: { ok: false, detail: e.response?.data?.error || 'Verify failed.' } }));
    } finally {
      setTestingId(null);
    }
  };

  const disconnect = async (p: EngineIntegration) => {
    if (!confirm(`Disconnect ${p.name}? Stored credentials are removed.`)) return;
    setBusyId(p.id);
    try {
      await api.post(`/integration-engine/${encodeURIComponent(p.id)}/disconnect`);
      setNotice(`${p.name} disconnected.`);
      await load();
    } catch (e: any) {
      setFormError((prev) => ({ ...prev, [p.id]: e.response?.data?.error || 'Disconnect failed.' }));
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (p: EngineIntegration) => {
    if (!confirm(`Remove the ${p.name} connection and its stored credentials?`)) return;
    try {
      await api.delete(`/integration-engine/connections/${encodeURIComponent(p.id)}`);
      setNotice(`${p.name} connection removed.`);
      await load();
    } catch (e: any) {
      setFormError((prev) => ({ ...prev, [p.id]: e.response?.data?.error || 'Remove failed.' }));
    }
  };

  // ---------- approvals ----------
  const decideApproval = async (a: ApprovalRow, decision: 'approve' | 'reject') => {
    setDecidingId(a.id);
    try {
      await api.post(`/integration-engine/approvals/${encodeURIComponent(a.id)}/decide`, { decision });
      await load();
    } catch (e: any) {
      alert(e.response?.data?.error || 'Could not update the approval.');
    } finally {
      setDecidingId(null);
    }
  };

  // ---------- custom API builder ----------
  const setCustomField = (key: keyof typeof customForm, value: string) => {
    setCustomForm((prev) => ({ ...prev, [key]: value }));
  };

  const buildCustomActions = (): any[] => {
    if (customTab === 'advanced') {
      const parsed = JSON.parse(advancedActionsJson);
      if (!Array.isArray(parsed)) throw new Error('Actions JSON must be an array.');
      return parsed;
    }
    return simpleActions
      .filter((a) => String(a.name || '').trim() !== '' && String(a.path || '').trim() !== '')
      .map((a) => ({ name: a.name.trim(), method: a.method, path: a.path.trim(), description: `${a.method} ${a.path}` }));
  };

  const createCustom = async () => {
    setCustomSaving(true);
    try {
      const actions = buildCustomActions();
      const body: Record<string, any> = { ...customForm, actions };
      if (customForm.auth_type === 'bearer' && customForm.token.trim() !== '') body.token = customForm.token;
      if (customForm.auth_type === 'api_key' && customForm.api_key.trim() !== '') body.api_key = customForm.api_key;
      if (customForm.auth_type === 'basic') {
        if (customForm.username.trim() !== '') body.username = customForm.username;
        if (customForm.password.trim() !== '') body.password = customForm.password;
      }
      if (customForm.auth_type === 'custom_headers' && customForm.headers.trim() !== '') body.headers = customForm.headers;
      await api.post('/integration-engine/custom', body);
      setNotice('Custom API integration created.');
      setCustomForm((prev) => ({ ...prev, key: '', name: '', base_url: '', description: '', category: '', docs_url: '', token: '', api_key: '', username: '', password: '', headers: '' }));
      await load();
    } catch (e: any) {
      alert(e.response?.data?.error || 'Could not create the custom integration.');
    } finally {
      setCustomSaving(false);
    }
  };

  const testCustom = async (c: CustomIntegrationRow) => {
    try {
      await api.post(`/integration-engine/custom/${encodeURIComponent(c.key)}/test`);
      await load();
    } catch {
      // The test result is surfaced through the connection state refresh.
    }
  };

  // ---------- per-agent action permissions ----------
  const permRows = useMemo(() => {
    if (!catalog) return [];
    const rows: { agent: string; provider: string; action: EngineActionSpec; unified: string | null; description: string; perm?: any }[] = [];
    for (const a of catalog.agents) {
      for (const p of catalog.integrations) {
        for (const act of p.actions) {
          const perm = (catalog.permissions || []).find(
            (x: any) => x.agent_id === a.id && x.provider === p.id && x.action === act.name
          );
          rows.push({ agent: a.id, provider: p.id, action: act, unified: act.unified, description: act.description, perm });
        }
      }
    }
    return rows;
  }, [catalog]);

  const setPerm = async (row: { agent: string; provider: string; action: EngineActionSpec }, enabled: boolean, requireApproval: boolean) => {
    if (!canEdit) return;
    try {
      await api.put('/integration-engine/permissions', {
        agent_id: row.agent,
        provider: row.provider,
        action: row.action.name,
        enabled,
        require_approval: requireApproval,
      });
      await load();
    } catch (e: any) {
      alert(e.response?.data?.error || 'Could not update the permission.');
    }
  };

  const connectedCount = (catalog?.integrations || []).filter((p) => p.connection?.status === 'connected').length;
  const configuredCount = (catalog?.integrations || []).filter((p) => p.connection).length;

  return (
    <div className="min-w-0">
      <PageHeader
        icon={<PlugZap size={22} />}
        title="Integration Marketplace"
        subtitle="Universal integration catalog: connect, verify, disconnect, per-agent action permissions, executions, approvals and the custom API builder."
        actions={
          <button type="button" onClick={load} className={secondaryButton}>
            <RefreshCw size={15} /> Refresh
          </button>
        }
      />

      <ErrorAlert message={error} onDismiss={() => setError('')} />
      <Notice message={notice} />

      {/* search + category chips */}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <input
            aria-label="Search integrations"
            placeholder="Search integrations…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={`${inputClass} pr-9`}
          />
          <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400" />
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={secondaryButton} onClick={() => setCategory('all')}>
            All
          </button>
          {(catalog?.categories || []).map((c) => (
            <button key={c.id} type="button" className={secondaryButton} onClick={() => setCategory(c.id)}>
              {CATEGORY_LABEL[c.id] || c.id} ({c.count})
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <Spinner label="Loading the integration engine catalog…" />
      ) : !catalog || (catalog.integrations || []).length === 0 ? (
        <EmptyState>No integrations are available from the server yet.</EmptyState>
      ) : (
        <div className="space-y-5">
          <p className="text-xs text-slate-500">
            {connectedCount} connected · {configuredCount} saved · {catalog.integrations.length} available
          </p>

          {filtered.map((p) => {
            const conn = p.connection;
            const isOpen = openId === p.id;
            const draft = drafts[p.id] || {};
            const busy = busyId === p.id || testingId === p.id;
            const result = testResult[p.id];
            return (
              <Card key={p.id} className={isOpen ? 'ring-1 ring-emerald-200' : ''}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-slate-900">{p.name}</h3>
                      <Badge tone="info">{CATEGORY_LABEL[p.category] || p.category}</Badge>
                      {p.badge && <Badge tone="muted">{p.badge}</Badge>}
                      <Badge tone={stateTone(p.state)}>{stateLabel(p.state)}</Badge>
                    </div>
                    <p className="mt-1 text-sm text-slate-600">{p.description}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                      {p.website && (
                        <a
                          href={p.website}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="inline-flex items-center gap-1 font-medium text-emerald-700 underline"
                        >
                          {p.website.replace(/^https?:\/\//, '')} <ExternalLink size={12} />
                        </a>
                      )}
                      {p.webhook_url && (
                        <span className="break-all font-mono text-[11px] text-slate-500">{p.webhook_url}</span>
                      )}
                      {conn && (
                        <span>
                          saved {new Date(conn.updated_at).toLocaleDateString()}
                          {conn.last_checked_at ? ` · checked ${new Date(conn.last_checked_at).toLocaleString()}` : ''}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {conn && (
                      <>
                        <button type="button" onClick={() => verify(p)} disabled={!canEdit || busy} className={secondaryButton}>
                          {testingId === p.id ? 'Verifying…' : p.test_label || 'Verify'}
                        </button>
                        <button
                          type="button"
                          onClick={() => disconnect(p)}
                          disabled={!canEdit || busy}
                          className={secondaryButton}
                        >
                          Disconnect
                        </button>
                      </>
                    )}
                    <button type="button" onClick={() => openConfig(p)} className={secondaryButton} aria-expanded={isOpen}>
                      {isOpen ? 'Close' : conn ? 'Edit' : 'Configure'}
                    </button>
                  </div>
                </div>

                {conn?.last_error && <p className="mt-2 rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs text-rose-800">Last error: {conn.last_error}</p>}
                {result && (
                  <p
                    role="status"
                    className={`mt-2 flex items-start gap-2 rounded-lg border p-2 text-xs ${
                      result.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-800'
                    }`}
                  >
                    {result.ok ? <CheckCircle2 size={14} className="mt-0.5 shrink-0" /> : <XCircle size={14} className="mt-0.5 shrink-0" />}
                    <span className="min-w-0 break-words">{result.detail}</span>
                  </p>
                )}

                {/* actions exposed by this integration */}
                {p.actions && p.actions.length > 0 && (
                  <div className="mt-3 space-y-1">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Actions</p>
                    {p.actions.map((a) => (
                      <p key={a.name} className="text-xs text-slate-700">
                        <span className="font-mono font-semibold">{a.unified || a.name}</span> <span className="font-mono">{a.name}</span>
                        <span className="text-slate-500"> · tool {a.toolName}</span>
                        {a.sensitive ? <Badge tone="warn">approval</Badge> : null}
                        <span className="mt-0.5 block text-slate-500">{a.description}</span>
                      </p>
                    ))}
                  </div>
                )}

                {/* in-place configuration */}
                {isOpen && (
                  <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
                    {!conn && (
                      <p className="mb-3 text-xs text-slate-500">
                        Awaiting configuration — fill in the fields below and save. Nothing is sent to {p.name} until you connect; the connection is marked connected only after its live verification passes.
                      </p>
                    )}
                    <div className="space-y-3">
                      {(p.fields || []).map((f) => {
                        const id = `mp-${p.id}-${f.key}`;
                        const value = draft[f.key] ?? '';
                        const storedSecret = Boolean(f.secret && conn?.has_credentials);
                        return (
                          <div key={f.key}>
                            <label htmlFor={id} className={labelClass}>
                              {f.label}
                              {f.required ? ' *' : ''}
                            </label>
                            <input
                              id={id}
                              type={f.secret ? 'password' : f.type === 'url' ? 'url' : f.type === 'email' ? 'email' : 'text'}
                              value={value}
                              onChange={(e) => setField(p.id, f.key, e.target.value)}
                              disabled={!canEdit}
                              autoComplete="off"
                              spellCheck={false}
                              placeholder={storedSecret ? 'Saved — leave blank to keep the stored value' : f.placeholder || ''}
                              className={inputClass}
                            />
                            {f.help && <p className="mt-1 text-[11px] text-slate-500">{f.help}</p>}
                            {storedSecret && <p className="mt-1 text-[11px] text-slate-500">A value is stored encrypted on the server.</p>}
                          </div>
                        );
                      })}
                    </div>

                    {formError[p.id] && (
                      <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs text-rose-800">
                        {formError[p.id]}
                      </p>
                    )}

                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      <button type="button" onClick={() => connect(p)} disabled={!canEdit || busy} className={primaryButton}>
                        <Save size={15} /> {busy ? 'Connecting…' : 'Connect'}
                      </button>
                      {conn && (
                        <>
                          <button type="button" onClick={() => verify(p)} disabled={!canEdit || busy} className={secondaryButton}>
                            {testingId === p.id ? 'Verifying…' : 'Verify'}
                          </button>
                          <button
                            type="button"
                            onClick={() => remove(p)}
                            disabled={!canEdit || busy}
                            className={secondaryButton}
                          >
                            <Trash2 size={14} /> Remove
                          </button>
                        </>
                      )}
                      {!canEdit && <span className="text-xs text-slate-500">Only admins and sales managers can change connections.</span>}
                    </div>
                    {conn && (
                      <p className="mt-2 text-[11px] text-slate-500">
                        Saving fields does not mark the connection connected — use “{p.test_label || 'Verify'}” after connecting.
                      </p>
                    )}
                  </div>
                )}
              </Card>
            );
          })}

          {/* Executions */}
          <Card title="Executions">
            {executions.length === 0 ? (
              <EmptyState>No integration executions recorded yet.</EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-slate-500">
                    <tr className="border-b border-slate-200">
                      <th className="py-2 pr-3 font-semibold">Provider</th>
                      <th className="py-2 pr-3 font-semibold">Action</th>
                      <th className="py-2 pr-3 font-semibold">Status</th>
                      <th className="py-2 pr-3 font-semibold">Latency</th>
                      <th className="py-2 pr-3 font-semibold">Attempts</th>
                      <th className="py-2 font-semibold">Started</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {executions.map((e) => (
                      <tr key={e.id}>
                        <td className="py-2 pr-3 font-mono text-xs text-slate-900">{e.provider}</td>
                        <td className="py-2 pr-3 font-mono text-xs text-slate-700">{e.action}</td>
                        <td className="py-2 pr-3">
                          <Badge tone={toneForStatus(e.status)}>{e.status}</Badge>
                        </td>
                        <td className="py-2 pr-3 text-slate-600">{Number(e.latency_ms) || 0} ms</td>
                        <td className="py-2 pr-3 text-slate-600">{Number(e.attempts) || 0}</td>
                        <td className="py-2 text-slate-600">{e.created_at ? new Date(e.created_at).toLocaleString() : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* Approvals inbox */}
          <Card title="Approvals inbox">
            {approvals.length === 0 ? (
              <EmptyState>No pending approvals. Sensitive integration actions will appear here for a human decision.</EmptyState>
            ) : (
              <ul className="divide-y divide-slate-100">
                {approvals.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-start justify-between gap-2 py-2 text-sm">
                    <span className="min-w-0 break-words">
                      <span className="font-mono font-semibold text-slate-800">{a.provider}</span>{' '}
                      <span className="font-mono text-slate-700">{a.action}</span>
                      <span className="text-slate-500"> · agent {a.agent_id || '—'}</span>
                    </span>
                    <span className="flex shrink-0 flex-wrap gap-2">
                      <button type="button" className={primaryButton} disabled={decidingId !== null || !canEdit} onClick={() => decideApproval(a, 'approve')}>
                        Approve
                      </button>
                      <button type="button" className={secondaryButton} disabled={decidingId !== null || !canEdit} onClick={() => decideApproval(a, 'reject')}>
                        Reject
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* Agent action permissions */}
          <Card title="Agent action permissions">
            {!catalog || permRows.length === 0 ? (
              <EmptyState>No integration actions to grant. Create a connection first.</EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-slate-500">
                    <tr className="border-b border-slate-200">
                      <th className="py-2 pr-3 font-semibold">Agent</th>
                      <th className="py-2 pr-3 font-semibold">Integration</th>
                      <th className="py-2 pr-3 font-semibold">Action</th>
                      <th className="py-2 pr-3 font-semibold">Enabled</th>
                      <th className="py-2 pr-3 font-semibold">Approval</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {permRows.map((r) => (
                      <tr key={`${r.agent}|${r.provider}|${r.action.name}`}>
                        <td className="py-2 pr-3 text-slate-700">{r.agent}</td>
                        <td className="py-2 pr-3 font-mono text-xs text-slate-900">{r.provider}</td>
                        <td className="py-2 pr-3">
                          <span className="font-mono text-xs text-slate-800">{r.unified || r.action.name}</span>
                          <span className="block text-slate-500">{r.description}</span>
                        </td>
                        <td className="py-2 pr-3">
                          <input
                            type="checkbox"
                            checked={Boolean(r.perm?.enabled)}
                            disabled={!canEdit}
                            onChange={(e) => setPerm(r, Boolean(e.target.checked), Boolean(r.perm?.require_approval))}
                          />
                        </td>
                        <td className="py-2 pr-3">
                          <input
                            type="checkbox"
                            checked={Boolean(r.perm?.require_approval)}
                            disabled={!canEdit}
                            onChange={(e) => setPerm(r, Boolean(r.perm?.enabled), Boolean(e.target.checked))}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* Custom API builder */}
          <Card
            title="Custom API builder"
            actions={
              <div className="flex gap-1.5">
                <button type="button" className={secondaryButton} onClick={() => setCustomTab('simple')}>Simple</button>
                <button type="button" className={secondaryButton} onClick={() => setCustomTab('advanced')}>Advanced JSON</button>
              </div>
            }
          >
            {customs.length === 0 ? <EmptyState>No custom API integrations yet.</EmptyState> : (
              <ul className="divide-y divide-slate-100">
                {customs.map((c) => (
                  <li key={c.key} className="flex flex-wrap items-start justify-between gap-2 py-2 text-sm">
                    <span className="min-w-0 break-words">
                      <span className="font-semibold text-slate-900">{c.name}</span>
                      <span className="text-slate-500"> · {c.base_url}</span>
                      <span className="block text-slate-500">{c.description || `${c.auth_type} API`}</span>
                    </span>
                    <button type="button" className={secondaryButton} onClick={() => testCustom(c)}>Test</button>
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="cf-key" className={labelClass}>Key *</label>
                <input id="cf-key" className={inputClass} value={customForm.key} onChange={(e) => setCustomField('key', e.target.value)} disabled={!canEdit} placeholder="my_api" />
              </div>
              <div>
                <label htmlFor="cf-name" className={labelClass}>Name *</label>
                <input id="cf-name" className={inputClass} value={customForm.name} onChange={(e) => setCustomField('name', e.target.value)} disabled={!canEdit} placeholder="My API" />
              </div>
              <div>
                <label htmlFor="cf-base" className={labelClass}>Base URL * (https:// only)</label>
                <input id="cf-base" className={inputClass} value={customForm.base_url} onChange={(e) => setCustomField('base_url', e.target.value)} disabled={!canEdit} placeholder="https://api.example.com" />
              </div>
              <div>
                <label htmlFor="cf-auth" className={labelClass}>Auth type</label>
                <select id="cf-auth" className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900" value={customForm.auth_type} onChange={(e) => setCustomField('auth_type', e.target.value)} disabled={!canEdit}>
                  <option value="none">None</option>
                  <option value="bearer">Bearer token</option>
                  <option value="api_key">API key</option>
                  <option value="basic">Basic auth</option>
                  <option value="custom_headers">Custom headers</option>
                </select>
              </div>
              {customForm.auth_type === 'bearer' && (
                <div>
                  <label htmlFor="cf-token" className={labelClass}>Token</label>
                  <input id="cf-token" className={inputClass} value={customForm.token} onChange={(e) => setCustomField('token', e.target.value)} disabled={!canEdit} />
                </div>
              )}
              {customForm.auth_type === 'api_key' && (
                <div>
                  <label htmlFor="cf-apikey" className={labelClass}>API key</label>
                  <input id="cf-apikey" className={inputClass} value={customForm.api_key} onChange={(e) => setCustomField('api_key', e.target.value)} disabled={!canEdit} />
                </div>
              )}
              {customForm.auth_type === 'basic' && (
                <>
                  <div>
                    <label htmlFor="cf-user" className={labelClass}>Username</label>
                    <input id="cf-user" className={inputClass} value={customForm.username} onChange={(e) => setCustomField('username', e.target.value)} disabled={!canEdit} />
                  </div>
                  <div>
                    <label htmlFor="cf-pass" className={labelClass}>Password</label>
                    <input id="cf-pass" className={inputClass} type="password" value={customForm.password} onChange={(e) => setCustomField('password', e.target.value)} disabled={!canEdit} />
                  </div>
                </>
              )}
              {customForm.auth_type === 'custom_headers' && (
                <div>
                  <label htmlFor="cf-headers" className={labelClass}>Headers (JSON)</label>
                  <textarea id="cf-headers" className={textareaClass} value={customForm.headers} onChange={(e) => setCustomField('headers', e.target.value)} disabled={!canEdit} rows={2} />
                </div>
              )}
              <div>
                <label htmlFor="cf-desc" className={labelClass}>Description</label>
                <input id="cf-desc" className={inputClass} value={customForm.description} onChange={(e) => setCustomField('description', e.target.value)} disabled={!canEdit} />
              </div>
              <div>
                <label htmlFor="cf-cat" className={labelClass}>Category</label>
                <input id="cf-cat" className={inputClass} value={customForm.category} onChange={(e) => setCustomField('category', e.target.value)} disabled={!canEdit} placeholder="custom" />
              </div>
              <div>
                <label htmlFor="cf-testpath" className={labelClass}>Test path</label>
                <input id="cf-testpath" className={inputClass} value={customForm.test_path} onChange={(e) => setCustomField('test_path', e.target.value)} disabled={!canEdit} />
              </div>
              <div>
                <label htmlFor="cf-docs" className={labelClass}>Docs URL</label>
                <input id="cf-docs" className={inputClass} value={customForm.docs_url} onChange={(e) => setCustomField('docs_url', e.target.value)} disabled={!canEdit} />
              </div>
            </div>

            {customTab === 'simple' ? (
              <div className="mt-4 space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Actions (simple: name, method, path)</p>
                {simpleActions.map((a, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-2">
                    <input className={inputClass} style={{ flex: 1, minWidth: 140 }} placeholder="name" value={a.name} onChange={(e) => setSimpleActions((prev) => prev.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} disabled={!canEdit} />
                    <select className="h-11 rounded-lg border border-slate-300 bg-white px-2 text-sm" value={a.method} onChange={(e) => setSimpleActions((prev) => prev.map((x, j) => (j === i ? { ...x, method: e.target.value } : x)))} disabled={!canEdit}>
                      <option>GET</option>
                      <option>POST</option>
                      <option>PUT</option>
                      <option>PATCH</option>
                      <option>DELETE</option>
                    </select>
                    <input className={inputClass} style={{ flex: 2, minWidth: 160 }} placeholder="/path" value={a.path} onChange={(e) => setSimpleActions((prev) => prev.map((x, j) => (j === i ? { ...x, path: e.target.value } : x)))} disabled={!canEdit} />
                  </div>
                ))}
                <button type="button" className={secondaryButton} onClick={() => setSimpleActions((prev) => [...prev, { name: '', method: 'GET', path: '/' }])}>
                  + Add action
                </button>
              </div>
            ) : (
              <div className="mt-4">
                <label htmlFor="cf-actions-json" className={labelClass}>Actions (JSON array)</label>
                <textarea id="cf-actions-json" className={textareaClass} rows={5} value={advancedActionsJson} onChange={(e) => setAdvancedActionsJson(e.target.value)} disabled={!canEdit} />
                <p className="mt-1 text-[11px] text-slate-500">Example: an array of action objects.</p>
              </div>
            )}

            <div className="mt-4">
              <button type="button" onClick={createCustom} disabled={!canEdit || customSaving} className={primaryButton}>
                {customSaving ? 'Creating…' : 'Create custom integration'}
              </button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
