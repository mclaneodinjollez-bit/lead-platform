import { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, PlugZap, RefreshCw, Save, Trash2, XCircle } from 'lucide-react';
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
  inputClass,
  labelClass,
  primaryButton,
  secondaryButton,
} from '../components/studio-ui';

interface FieldDef {
  key: string;
  label: string;
  type: 'text' | 'url' | 'password' | 'email';
  required: boolean;
  secret?: boolean;
  placeholder?: string;
  help?: string;
}

interface Connection {
  provider: string;
  provider_name: string;
  connection_name: string;
  status: string;
  config: Record<string, unknown>;
  has_credentials: boolean;
  last_checked_at: string | null;
  last_error: string | null;
  connected_at: string | null;
  created_at: string;
  updated_at: string;
}

interface Provider {
  id: string;
  name: string;
  category: string;
  description: string;
  website: string;
  testLabel: string;
  fields: FieldDef[];
  connection: Connection | null;
}

const CATEGORY_LABEL: Record<string, string> = {
  messaging: 'Messaging',
  automation: 'Automation',
  crm: 'CRM',
  productivity: 'Productivity',
  commerce: 'Commerce',
  payments: 'Payments',
};

function statusTone(status: string | undefined): 'ok' | 'warn' | 'error' | 'muted' {
  if (status === 'connected') return 'ok';
  if (status === 'error') return 'error';
  if (status === 'configured') return 'warn';
  return 'muted';
}

export default function Marketplace() {
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'super_admin' || user?.role === 'sales_manager';

  const [providers, setProviders] = useState<Provider[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [openId, setOpenId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<Record<string, string>>({});
  const [testResult, setTestResult] = useState<Record<string, { ok: boolean; detail: string }>>({});

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.get('/marketplace');
      const list: Provider[] = Array.isArray(res.data?.providers) ? res.data.providers : [];
      setProviders(list);
      setError('');
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not load the integration marketplace. Has the platform migration been applied?');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openConfig = (p: Provider) => {
    if (openId === p.id) {
      setOpenId(null);
      return;
    }
    setOpenId(p.id);
    setFormError((prev) => ({ ...prev, [p.id]: '' }));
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

  const save = async (p: Provider) => {
    const draft = drafts[p.id] || {};
    setSavingId(p.id);
    setFormError((prev) => ({ ...prev, [p.id]: '' }));
    setTestResult((prev) => {
      const next = { ...prev };
      delete next[p.id];
      return next;
    });
    try {
      const body: Record<string, string> = {};
      for (const f of p.fields) {
        const raw = (draft[f.key] ?? '').trim();
        // Blank fields are omitted so stored secrets and config survive edits.
        if (raw !== '') body[f.key] = raw;
      }
      const res = await api.put(`/marketplace/${encodeURIComponent(p.id)}`, body);
      const saved: Connection = res.data?.connection;
      setProviders((prev) =>
        prev.map((item) =>
          item.id === p.id
            ? { ...item, connection: saved, fields: item.fields }
            : item
        )
      );
      // Clear secret inputs after a successful save; keep non-secret values.
      setDrafts((prev) => {
        const current = prev[p.id] || {};
        const next: Record<string, string> = {};
        for (const f of p.fields) next[f.key] = f.secret ? '' : current[f.key] ?? '';
        return { ...prev, [p.id]: next };
      });
      setNotice(`${p.name} connection saved. Run “${p.testLabel}” to verify it and mark it connected.`);
    } catch (e: any) {
      setFormError((prev) => ({ ...prev, [p.id]: e.response?.data?.error || 'Could not save the connection.' }));
    } finally {
      setSavingId(null);
    }
  };

  const test = async (p: Provider) => {
    setTestingId(p.id);
    setFormError((prev) => ({ ...prev, [p.id]: '' }));
    try {
      const res = await api.post(`/marketplace/${encodeURIComponent(p.id)}/test`);
      const result = { ok: Boolean(res.data?.ok), detail: String(res.data?.detail || (res.data?.ok ? 'Connected.' : 'Test failed.')) };
      setTestResult((prev) => ({ ...prev, [p.id]: result }));
      if (res.data?.connection) {
        const conn: Connection = res.data.connection;
        setProviders((prev) => prev.map((item) => (item.id === p.id ? { ...item, connection: conn } : item)));
      }
    } catch (e: any) {
      setTestResult((prev) => ({ ...prev, [p.id]: { ok: false, detail: e.response?.data?.error || 'The test request failed.' } }));
    } finally {
      setTestingId(null);
    }
  };

  const remove = async (p: Provider) => {
    if (!confirm(`Remove the ${p.name} connection and its stored credentials?`)) return;
    setSavingId(p.id);
    setFormError((prev) => ({ ...prev, [p.id]: '' }));
    try {
      await api.delete(`/marketplace/${encodeURIComponent(p.id)}`);
      setProviders((prev) => prev.map((item) => (item.id === p.id ? { ...item, connection: null } : item)));
      setDrafts((prev) => ({ ...prev, [p.id]: {} }));
      setTestResult((prev) => {
        const next = { ...prev };
        delete next[p.id];
        return next;
      });
      setNotice(`${p.name} connection removed.`);
    } catch (e: any) {
      setFormError((prev) => ({ ...prev, [p.id]: e.response?.data?.error || 'Could not remove the connection.' }));
    } finally {
      setSavingId(null);
    }
  };

  const configuredCount = providers.filter((p) => p.connection).length;
  const connectedCount = providers.filter((p) => p.connection?.status === 'connected').length;

  return (
    <div className="min-w-0">
      <PageHeader
        icon={<PlugZap size={22} />}
        title="Integration Marketplace"
        subtitle="Connect the tools your team already uses. Credentials are encrypted at rest and never returned to the browser. A connection is only marked connected after its live test succeeds."
        actions={
          <button type="button" onClick={load} className={secondaryButton}>
            <RefreshCw size={15} /> Refresh
          </button>
        }
      />

      <ErrorAlert message={error} onDismiss={() => setError('')} />
      <Notice message={notice} />

      {loading ? (
        <Spinner label="Loading integrations…" />
      ) : providers.length === 0 ? (
        <EmptyState>No integrations are available from the server yet.</EmptyState>
      ) : (
        <div className="space-y-5">
          <p className="text-xs text-slate-500">
            {connectedCount} connected · {configuredCount} saved · {providers.length} available
          </p>

          <div className="grid gap-4 lg:grid-cols-2">
            {providers.map((p) => {
              const conn = p.connection;
              const isOpen = openId === p.id;
              const draft = drafts[p.id] || {};
              const busy = savingId === p.id || testingId === p.id;
              const result = testResult[p.id];
              return (
                <Card key={p.id} className={isOpen ? 'ring-1 ring-emerald-200' : ''}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-slate-900">{p.name}</h3>
                        <Badge tone="info">{CATEGORY_LABEL[p.category] || p.category}</Badge>
                        <Badge tone={statusTone(conn?.status)}>
                          {conn ? conn.status : 'not configured'}
                        </Badge>
                      </div>
                      <p className="mt-1 text-sm text-slate-600">{p.description}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                        <a
                          href={p.website}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="inline-flex items-center gap-1 font-medium text-emerald-700 underline"
                        >
                          {p.website.replace(/^https?:\/\//, '')} <ExternalLink size={12} />
                        </a>
                        {conn && (
                          <span>
                            saved {formatDate(conn.updated_at)}
                            {conn.last_checked_at ? ` · checked ${formatDate(conn.last_checked_at)}` : ''}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {conn && (
                        <button
                          type="button"
                          onClick={() => test(p)}
                          disabled={!canEdit || busy}
                          className={secondaryButton}
                        >
                          {testingId === p.id ? 'Testing…' : p.testLabel}
                        </button>
                      )}
                      <button type="button" onClick={() => openConfig(p)} className={secondaryButton} aria-expanded={isOpen}>
                        {isOpen ? 'Close' : conn ? 'Edit' : 'Configure'}
                      </button>
                    </div>
                  </div>

                  {conn?.status === 'error' && conn.last_error && !result && (
                    <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs text-rose-800">
                      Last test failed: {conn.last_error}
                    </p>
                  )}
                  {result && (
                    <p
                      role="status"
                      className={`mt-3 flex items-start gap-2 rounded-lg border p-2 text-xs ${
                        result.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-800'
                      }`}
                    >
                      {result.ok ? <CheckCircle2 size={14} className="mt-0.5 shrink-0" /> : <XCircle size={14} className="mt-0.5 shrink-0" />}
                      <span className="min-w-0 break-words">{result.detail}</span>
                    </p>
                  )}

                  {/* In-place configuration */}
                  {isOpen && (
                    <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
                      {!conn && (
                        <p className="mb-3 text-xs text-slate-500">
                          Awaiting configuration — fill in the fields below and save. Nothing is sent to {p.name} until you run the test.
                        </p>
                      )}
                      <div className="space-y-3">
                        {p.fields.map((f) => {
                          const id = `mp-${p.id}-${f.key}`;
                          const value = draft[f.key] ?? '';
                          const hasStoredSecret = Boolean(f.secret && conn?.has_credentials) || Boolean(f.secret && conn?.config && (conn.config as any)[f.key]);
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
                                placeholder={
                                  f.secret && conn?.has_credentials
                                    ? 'Saved — leave blank to keep the stored value'
                                    : f.placeholder || ''
                                }
                                className={inputClass}
                              />
                              {f.help && <p className="mt-1 text-[11px] text-slate-500">{f.help}</p>}
                              {f.secret && conn?.has_credentials && !hasStoredSecret && (
                                <p className="mt-1 text-[11px] text-slate-500">A value is stored encrypted on the server.</p>
                              )}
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
                        <button type="button" onClick={() => save(p)} disabled={!canEdit || busy} className={primaryButton}>
                          <Save size={15} /> {savingId === p.id ? 'Saving…' : 'Save connection'}
                        </button>
                        {conn && (
                          <>
                            <button type="button" onClick={() => test(p)} disabled={!canEdit || busy} className={secondaryButton}>
                              {testingId === p.id ? 'Testing…' : p.testLabel}
                            </button>
                            <button
                              type="button"
                              onClick={() => remove(p)}
                              disabled={!canEdit || busy}
                              className={secondaryButton}
                              aria-label={`Remove ${p.name} connection`}
                            >
                              <Trash2 size={14} /> Remove
                            </button>
                          </>
                        )}
                        {!canEdit && <span className="text-xs text-slate-500">Only admins and sales managers can change connections.</span>}
                      </div>
                      {conn && (
                        <p className="mt-2 text-[11px] text-slate-500">
                          Saving a field does not mark the connection connected — use “{p.testLabel}” after saving.
                        </p>
                      )}
                    </div>
                  )}
                </Card>
              );
            })}
          </div>

          <p className="text-xs text-slate-500">
            Connected integrations can be used by automations (for example an <span className="font-mono">http_request</span> step) and are counted against your plan’s marketplace limit.
          </p>
        </div>
      )}
    </div>
  );
}
