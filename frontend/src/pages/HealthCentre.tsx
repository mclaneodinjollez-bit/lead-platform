import { useCallback, useEffect, useState } from 'react';
import { Activity, CheckCircle2, Database, HeartPulse, PlugZap, RefreshCw, ServerCog, XCircle } from 'lucide-react';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import {
  Badge,
  Card,
  EmptyState,
  ErrorAlert,
  PageHeader,
  Spinner,
  formatDate,
  formatUsd,
} from '../components/studio-ui';

interface Worker {
  name: string;
  last_seen_at: string | null;
  age_seconds: number | null;
  healthy: boolean;
  meta?: Record<string, unknown>;
}

interface SystemEvent {
  id: string;
  tenant_id?: string | null;
  level: string;
  source: string;
  message: string;
  context?: Record<string, unknown>;
  created_at: string;
}

interface Snapshot {
  status: string;
  checked_at: string;
  database: { ok: boolean; time: string | null };
  workers: Worker[];
  worker_online: boolean;
  followups: { due: number; pending: number; failed: number };
  workflows: { queued: number; waiting: number; running: number; failed: number; completed_24h: number };
  ai_24h: { calls: number; cost_usd: number; failed: number };
  events_24h: number;
  recent_errors: number;
  events: SystemEvent[];
}

interface EntitlementCheck {
  used: number;
  limit: number | null;
  allowed: boolean;
  pct: number | null;
}

interface Entitlement {
  plan: string;
  plan_status: string | null;
  usage: Record<string, number>;
  checks: Record<string, EntitlementCheck>;
}

interface IntegrationHealthAlert {
  severity: string;
  provider: string | null;
  code: string;
  message: string;
}

interface IntegrationHealthSnapshot {
  status: string;
  summary: Record<string, number>;
  alerts: IntegrationHealthAlert[];
}

const CHECK_LABELS: Record<string, string> = {
  leads: 'Leads',
  ai_calls: 'AI calls this month',
  workflows: 'Automations',
  marketplace: 'Integrations',
  storage: 'Storage (MB)',
};

const LEVEL_TONE: Record<string, 'ok' | 'warn' | 'error' | 'muted' | 'info'> = {
  error: 'error',
  warn: 'warn',
  info: 'info',
  debug: 'muted',
};

function ageLabel(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return 'unknown';
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86400)}d ago`;
}

export default function HealthCentre() {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'super_admin';

  const [scope, setScope] = useState<'tenant' | 'platform'>('tenant');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [entitlement, setEntitlement] = useState<Entitlement | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const [levelFilter, setLevelFilter] = useState('');
  const [events, setEvents] = useState<SystemEvent[]>([]);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [integrationHealth, setIntegrationHealth] = useState<IntegrationHealthSnapshot | null>(null);

  const load = useCallback(
    async (quiet = false) => {
      if (quiet) setRefreshing(true);
      else setLoading(true);
      setError('');
      try {
        const qs = scope === 'platform' ? '?scope=platform' : '';
        const res = await api.get(`/health-centre${qs}`);
        setSnapshot(res.data?.snapshot || null);
        setEntitlement(res.data?.entitlement || null);
      } catch (e: any) {
        setError(e.response?.data?.error || 'Could not load the Command & Health Centre. Has the platform migration been applied?');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [scope]
  );

  const loadEvents = useCallback(async () => {
    setEventsLoading(true);
    try {
      const params = new URLSearchParams({ limit: '100' });
      if (scope === 'platform') params.set('scope', 'platform');
      if (levelFilter) params.set('level', levelFilter);
      const res = await api.get(`/health-centre/events?${params.toString()}`);
      setEvents(Array.isArray(res.data?.events) ? res.data.events : []);
    } catch {
      setEvents([]);
    } finally {
      setEventsLoading(false);
    }
  }, [scope, levelFilter]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      load(true);
      loadEvents();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [load, loadEvents]);

  // Universal Integration Engine health, refreshed on the same cadence.
  const refreshIntegrationHealth = async () => {
    try {
      const res = await api.get('/api/integration-engine/health');
      setIntegrationHealth(res.data || null);
    } catch {
      setIntegrationHealth(null);
    }
  };
  useEffect(() => {
    let cancelled = false;
    const loadIntegrationHealth = async () => {
      try {
        const res = await api.get('/api/integration-engine/health');
        if (!cancelled) setIntegrationHealth(res.data || null);
      } catch {
        if (!cancelled) setIntegrationHealth(null);
      }
    };
    loadIntegrationHealth();
    const timer = window.setInterval(loadIntegrationHealth, 30000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const status = snapshot?.status || 'unknown';

  return (
    <div className="min-w-0">
      <PageHeader
        icon={<HeartPulse size={22} />}
        title="Command & Health Centre"
        subtitle="Live operational state read from the database: worker heartbeats, due follow-ups, automation runs, AI spend and recent system errors. Auto-refreshes every 30 seconds."
        actions={
          <>
            {isSuperAdmin && (
              <div className="flex rounded-lg border border-slate-300 bg-white p-0.5" role="tablist" aria-label="Health scope">
                {(['tenant', 'platform'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    role="tab"
                    aria-selected={scope === s}
                    onClick={() => setScope(s)}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold capitalize transition-colors ${
                      scope === s ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {s === 'tenant' ? 'This workspace' : 'Whole platform'}
                  </button>
                ))}
              </div>
            )}
            <button type="button" onClick={() => { load(true); loadEvents(); }} disabled={refreshing} className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
              <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} /> {refreshing ? 'Refreshing…' : 'Refresh'}
            </button>
          </>
        }
      />

      <ErrorAlert message={error} onDismiss={() => setError('')} />

      {loading && !snapshot ? (
        <Spinner label="Reading system health…" />
      ) : !snapshot ? (
        <EmptyState>No health snapshot is available right now.</EmptyState>
      ) : (
        <div className="space-y-5">
          {/* Overall status */}
          <div
            className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 ${
              status === 'ok'
                ? 'border-emerald-200 bg-emerald-50'
                : status === 'degraded'
                  ? 'border-amber-200 bg-amber-50'
                  : 'border-rose-200 bg-rose-50'
            }`}
          >
            <div className="flex items-center gap-3">
              {status === 'ok' ? (
                <CheckCircle2 size={22} className="shrink-0 text-emerald-600" />
              ) : (
                <XCircle size={22} className={`shrink-0 ${status === 'degraded' ? 'text-amber-600' : 'text-rose-600'}`} />
              )}
              <div>
                <p className="text-base font-bold text-slate-900">
                  System status: <span className="capitalize">{status}</span>
                </p>
                <p className="text-xs text-slate-600">
                  {scope === 'platform' ? 'All workspaces' : 'This workspace'} · checked {formatDate(snapshot.checked_at)}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Badge tone={snapshot.database.ok ? 'ok' : 'error'}>
                <Database size={12} /> Database {snapshot.database.ok ? 'reachable' : 'unreachable'}
              </Badge>
              <Badge tone={snapshot.worker_online ? 'ok' : 'warn'}>
                <ServerCog size={12} /> {snapshot.worker_online ? 'Worker online' : 'No healthy worker heartbeat'}
              </Badge>
            </div>
          </div>

          {/* Counters */}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card title="Follow-ups">
              <p className="text-2xl font-bold text-slate-900">{Number(snapshot.followups?.due || 0)}</p>
              <p className="text-xs text-slate-500">due now</p>
              <p className="mt-2 text-xs text-slate-600">
                {Number(snapshot.followups?.pending || 0)} pending · <span className={Number(snapshot.followups?.failed || 0) > 0 ? 'text-rose-600' : ''}>{Number(snapshot.followups?.failed || 0)} failed</span>
              </p>
            </Card>
            <Card title="Automation runs">
              <p className="text-2xl font-bold text-slate-900">{Number(snapshot.workflows?.queued || 0)}</p>
              <p className="text-xs text-slate-500">queued</p>
              <p className="mt-2 text-xs text-slate-600">
                {Number(snapshot.workflows?.waiting || 0)} waiting · {Number(snapshot.workflows?.running || 0)} running ·{' '}
                <span className={Number(snapshot.workflows?.failed || 0) > 0 ? 'text-rose-600' : ''}>{Number(snapshot.workflows?.failed || 0)} failed</span>
              </p>
              <p className="mt-1 text-xs text-slate-500">{Number(snapshot.workflows?.completed_24h || 0)} completed in 24h</p>
            </Card>
            <Card title="AI calls · 24h">
              <p className="text-2xl font-bold text-slate-900">{Number(snapshot.ai_24h?.calls || 0)}</p>
              <p className="text-xs text-slate-500">{formatUsd(snapshot.ai_24h?.cost_usd)} estimated cost</p>
              <p className="mt-2 text-xs text-slate-600">
                <span className={Number(snapshot.ai_24h?.failed || 0) > 0 ? 'text-rose-600' : ''}>{Number(snapshot.ai_24h?.failed || 0)} failed</span>
              </p>
            </Card>
            <Card title="Events · 24h">
              <p className="text-2xl font-bold text-slate-900">{Number(snapshot.events_24h || 0)}</p>
              <p className="text-xs text-slate-500">automation trigger events</p>
              <p className="mt-2 text-xs text-slate-600">
                <span className={Number(snapshot.recent_errors || 0) > 0 ? 'text-rose-600' : ''}>{Number(snapshot.recent_errors || 0)} recent error-level logs</span>
              </p>
            </Card>
          </div>

          {/* Integration health (Universal Integration Engine) */}
          <Card
            title={
              <span className="inline-flex items-center gap-2">
                <PlugZap size={16} className="text-emerald-600" /> Integration health
              </span>
            }
            actions={
              <button type="button" onClick={() => void refreshIntegrationHealth()} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50">
                Refresh
              </button>
            }
          >
            {!integrationHealth ? (
              <EmptyState>Awaiting configuration — the integration engine health is unavailable.</EmptyState>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  <Badge tone={integrationHealth.status === 'ok' ? 'ok' : integrationHealth.status === 'degraded' ? 'warn' : 'error'}>
                    status: {integrationHealth.status}
                  </Badge>
                  {Object.entries(integrationHealth.summary || {}).map(([k, v]) => (
                    <Badge key={k} tone="muted">
                      {k}: {String(v)}
                    </Badge>
                  ))}
                </div>
                {integrationHealth.alerts && integrationHealth.alerts.length > 0 ? (
                  <ul className="divide-y divide-slate-100">
                    {integrationHealth.alerts.map((a, i) => (
                      <li key={i} className="flex flex-wrap items-start gap-2 py-2 text-xs">
                        <Badge tone={a.severity === 'error' ? 'error' : a.severity === 'warning' ? 'warn' : 'info'}>{a.severity}</Badge>
                        <span className="min-w-0 flex-1 break-words text-slate-700">{a.message}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-500">No alerts.</p>
                )}
              </div>
            )}
          </Card>

          {/* Workers */}
          <Card title="Worker heartbeats">
            {snapshot.workers.length === 0 ? (
              <EmptyState>
                Awaiting configuration — no worker has sent a heartbeat yet. Deploy or run the backend worker (<span className="font-mono">npm run worker</span>); due follow-ups and waiting automation steps only advance while a worker is running.
              </EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-slate-500">
                    <tr className="border-b border-slate-200">
                      <th className="py-2 pr-3 font-semibold">Worker</th>
                      <th className="py-2 pr-3 font-semibold">Last heartbeat</th>
                      <th className="py-2 pr-3 font-semibold">Age</th>
                      <th className="py-2 font-semibold">State</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {snapshot.workers.map((w) => (
                      <tr key={w.name}>
                        <td className="py-2 pr-3 font-mono text-xs text-slate-900">{w.name}</td>
                        <td className="py-2 pr-3 text-slate-600">{formatDate(w.last_seen_at)}</td>
                        <td className="py-2 pr-3 text-slate-600">{ageLabel(w.age_seconds)}</td>
                        <td className="py-2">
                          <Badge tone={w.healthy ? 'ok' : 'warn'}>{w.healthy ? 'healthy' : 'stale'}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-2 text-[11px] text-slate-500">A worker is considered healthy when its last heartbeat is under 3 minutes old.</p>
          </Card>

          {/* Plan usage */}
          {entitlement && (
            <Card title={`Plan usage — ${entitlement.plan}${entitlement.plan_status ? ` (${entitlement.plan_status})` : ''}`}>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                {Object.keys(CHECK_LABELS).map((key) => {
                  const check = entitlement.checks?.[key];
                  if (!check) return null;
                  const pct = check.pct ?? 0;
                  return (
                    <div key={key} className="rounded-xl border border-slate-200 p-3">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{CHECK_LABELS[key]}</p>
                      <p className="mt-1 text-lg font-bold text-slate-900">
                        {check.used.toLocaleString()}
                        {check.limit !== null && <span className="text-sm font-normal text-slate-500"> / {check.limit.toLocaleString()}</span>}
                      </p>
                      {check.limit !== null && (
                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full ${pct >= 100 ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                            style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                          />
                        </div>
                      )}
                      {!check.allowed && <p className="mt-1 text-[11px] font-medium text-rose-600">Limit reached — upgrade in Subscription.</p>}
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          {/* System events log */}
          <Card
            title={
              <span className="inline-flex items-center gap-2">
                <Activity size={16} className="text-emerald-600" /> System events
              </span>
            }
            actions={
              <select
                aria-label="Filter by level"
                value={levelFilter}
                onChange={(e) => setLevelFilter(e.target.value)}
                className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-700"
              >
                <option value="">All levels</option>
                <option value="error">Error</option>
                <option value="warn">Warn</option>
                <option value="info">Info</option>
                <option value="debug">Debug</option>
              </select>
            }
          >
            {eventsLoading && events.length === 0 ? (
              <Spinner label="Loading events…" />
            ) : events.length === 0 ? (
              <EmptyState>No system events recorded{levelFilter ? ` at level “${levelFilter}”` : ''} yet.</EmptyState>
            ) : (
              <ul className="divide-y divide-slate-100">
                {events.map((ev) => (
                  <li key={ev.id} className="flex flex-wrap items-start gap-2 py-2 text-xs">
                    <Badge tone={LEVEL_TONE[ev.level] || 'muted'}>{ev.level}</Badge>
                    <span className="font-mono font-semibold text-slate-800">{ev.source}</span>
                    <span className="min-w-0 flex-1 break-words text-slate-700">{ev.message}</span>
                    <span className="whitespace-nowrap text-slate-400">{formatDate(ev.created_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
