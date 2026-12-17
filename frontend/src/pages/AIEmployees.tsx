import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bot, CheckCircle2, Play, Save, ShieldCheck, UserRound, Wrench } from 'lucide-react';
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
  inputClass,
  labelClass,
  primaryButton,
  secondaryButton,
  smallButton,
  textareaClass,
  toneForStatus,
} from '../components/studio-ui';

interface Agent {
  id: string;
  name: string;
  role: string;
  is_active: boolean;
}

interface ToolRow {
  name: string;
  description: string;
  sideEffect: string;
  parameters: Record<string, unknown>;
  enabled: boolean;
}

interface RunAction {
  id?: string;
  tool_name?: string;
  tool?: string;
  status: string;
  arguments?: unknown;
  result?: unknown;
  error?: string | null;
  created_at?: string;
}

interface RunResult {
  runId: string;
  status: 'completed' | 'failed' | 'blocked';
  reply: string;
  actions: { tool: string; status: string; arguments?: unknown; result?: unknown; error?: string }[];
  provider?: string;
  model?: string;
  error?: string;
}

interface AgentRun {
  id: string;
  agent_name?: string;
  trigger: string;
  status: string;
  input: string;
  output: string | null;
  provider?: string | null;
  model?: string | null;
  actions_count?: number;
  error?: string | null;
  created_at: string;
}

interface Handover {
  id: string;
  lead_name?: string | null;
  lead_phone?: string | null;
  reason: string;
  requested_by: string;
  status: string;
  conversation_id?: string | null;
  last_message?: string | null;
  created_at: string;
  resolved_at?: string | null;
}

const sideEffectTone = (effect: string) => (effect === 'write' || effect === 'send' ? 'warn' : 'info');

// Key value pairs straight from the backend, so the test bench reflects exactly
// what the server will execute.
function pretty(value: unknown): string {
  if (value === undefined || value === null) return '—';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export default function AIEmployees() {
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'super_admin' || user?.role === 'sales_manager';

  const [agents, setAgents] = useState<Agent[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [tools, setTools] = useState<ToolRow[]>([]);
  const [toolsDirty, setToolsDirty] = useState(false);
  const [toolsLoading, setToolsLoading] = useState(false);
  const [savingTools, setSavingTools] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [testMessage, setTestMessage] = useState('');
  const [testLeadId, setTestLeadId] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<RunResult | null>(null);
  const [testError, setTestError] = useState('');

  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [openRun, setOpenRun] = useState<{ run: AgentRun; actions: RunAction[] } | null>(null);
  const [runLoading, setRunLoading] = useState(false);

  const [handoverFilter, setHandoverFilter] = useState<'open' | 'resolved' | 'all'>('open');
  const [handovers, setHandovers] = useState<Handover[]>([]);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolveNote, setResolveNote] = useState('');
  const [reopenChat, setReopenChat] = useState(false);

  const selectedAgent = useMemo(() => agents.find((a) => a.id === selectedId) || null, [agents, selectedId]);

  const loadAgents = async () => {
    setLoading(true);
    try {
      const res = await api.get('/agents');
      const list: Agent[] = Array.isArray(res.data) ? res.data : [];
      setAgents(list);
      setError('');
      setSelectedId((prev) => (prev && list.some((a) => a.id === prev) ? prev : list[0]?.id || ''));
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not load AI employees.');
    } finally {
      setLoading(false);
    }
  };

  const loadTools = async (agentId: string) => {
    if (!agentId) {
      setTools([]);
      return;
    }
    setToolsLoading(true);
    try {
      const res = await api.get(`/agents/${agentId}/tools`);
      setTools(Array.isArray(res.data?.tools) ? res.data.tools : []);
      setToolsDirty(false);
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not load tools for this employee.');
    } finally {
      setToolsLoading(false);
    }
  };

  const loadRuns = async () => {
    try {
      const res = await api.get('/agents/runs/recent?limit=20');
      setRuns(Array.isArray(res.data?.runs) ? res.data.runs : []);
    } catch {
      // Runs panel fails quietly; the main error banner covers the page state.
    }
  };

  const loadHandovers = async (filter: 'open' | 'resolved' | 'all' = handoverFilter) => {
    try {
      const res = await api.get(`/agents/handovers?status=${filter}`);
      setHandovers(Array.isArray(res.data?.handovers) ? res.data.handovers : []);
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not load handovers.');
    }
  };

  useEffect(() => {
    loadAgents();
    loadRuns();
  }, []);

  useEffect(() => {
    if (selectedId) loadTools(selectedId);
  }, [selectedId]);

  useEffect(() => {
    loadHandovers(handoverFilter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handoverFilter]);

  const toggleTool = (name: string, enabled: boolean) => {
    setTools((prev) => prev.map((t) => (t.name === name ? { ...t, enabled } : t)));
    setToolsDirty(true);
  };

  const saveTools = async () => {
    if (!selectedId) return;
    setSavingTools(true);
    setError('');
    setNotice('');
    try {
      const res = await api.put(`/agents/${selectedId}/tools`, {
        tools: tools.map((t) => ({ name: t.name, enabled: t.enabled })),
      });
      setTools(Array.isArray(res.data?.tools) ? res.data.tools : tools);
      setToolsDirty(false);
      setNotice(`Tool permissions saved for ${selectedAgent?.name || 'this employee'}.`);
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not save tool permissions.');
    } finally {
      setSavingTools(false);
    }
  };

  const runTest = async () => {
    if (!selectedId || !testMessage.trim()) return;
    setTesting(true);
    setTestError('');
    setTestResult(null);
    try {
      const res = await api.post(`/agents/${selectedId}/test`, {
        message: testMessage.trim(),
        leadId: testLeadId.trim() || null,
      });
      setTestResult(res.data as RunResult);
      loadRuns();
    } catch (e: any) {
      setTestError(e.response?.data?.error || 'The test run failed to start.');
    } finally {
      setTesting(false);
    }
  };

  const openRunDetail = async (run: AgentRun) => {
    setRunLoading(true);
    try {
      const res = await api.get(`/agents/runs/${run.id}`);
      setOpenRun({ run: res.data.run as AgentRun, actions: Array.isArray(res.data.actions) ? res.data.actions : [] });
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not load the run details.');
    } finally {
      setRunLoading(false);
    }
  };

  const resolveHandover = async (id: string) => {
    try {
      await api.post(`/agents/handovers/${id}/resolve`, { note: resolveNote.trim() || undefined, reopen: reopenChat });
      setResolvingId(null);
      setResolveNote('');
      setReopenChat(false);
      await loadHandovers(handoverFilter);
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not resolve the handover.');
    }
  };

  return (
    <div className="min-w-0">
      <PageHeader
        icon={<Bot size={22} />}
        title="AI Employees"
        subtitle="Give each AI employee an explicit set of tools, test it safely, and see every action it takes. Tools are off by default; enable only what the role needs."
        actions={
          <Link to="/assistant" className={secondaryButton}>
            Roles &amp; personality
          </Link>
        }
      />

      <ErrorAlert message={error} onDismiss={() => setError('')} />
      {notice && (
        <div role="status" className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          <span className="break-words">{notice}</span>
          <button type="button" onClick={() => setNotice('')} className="shrink-0 text-xs font-medium underline">
            Dismiss
          </button>
        </div>
      )}

      {loading ? (
        <Spinner label="Loading AI employees…" />
      ) : agents.length === 0 ? (
        <EmptyState>
          No AI employees yet. <Link to="/assistant" className="font-semibold text-emerald-700 underline">Create your first one in the Assistant studio</Link>.
        </EmptyState>
      ) : (
        <div className="grid gap-5 xl:grid-cols-2">
          {/* Left: employee picker + tool allow-list */}
          <div className="space-y-5">
            <Card title="Employees">
              <label htmlFor="ai-employee-select" className={labelClass}>
                Which employee are you configuring?
              </label>
              <select
                id="ai-employee-select"
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
                className={inputClass}
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} — {a.role}
                    {a.is_active ? ' (live)' : ''}
                  </option>
                ))}
              </select>
              {selectedAgent && (
                <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <Badge tone="muted">{selectedAgent.role}</Badge>
                  {selectedAgent.is_active ? <Badge tone="ok">Live on WhatsApp</Badge> : <Badge tone="muted">Not live</Badge>}
                  <span>Edit name, tone and prompt in Roles &amp; personality.</span>
                </p>
              )}
            </Card>

            <Card
              title={
                <span className="inline-flex items-center gap-2">
                  <Wrench size={16} className="text-emerald-600" /> Tool permissions
                </span>
              }
              actions={
                canEdit && (
                  <button type="button" onClick={saveTools} disabled={!toolsDirty || savingTools || toolsLoading} className={smallButton}>
                    <Save size={14} /> {savingTools ? 'Saving…' : 'Save tools'}
                  </button>
                )
              }
            >
              <p className="mb-3 text-xs text-slate-500">
                Default deny. When an employee has at least one enabled tool, WhatsApp replies run through the bounded agent
                runtime (step, write and time caps); every tool call is logged below.
              </p>
              {toolsLoading ? (
                <Spinner label="Loading tools…" />
              ) : tools.length === 0 ? (
                <EmptyState>No tools available from the server.</EmptyState>
              ) : (
                <ul className="space-y-2">
                  {tools.map((tool) => (
                    <li key={tool.name} className="flex items-start gap-3 rounded-xl border border-slate-200 p-3">
                      <input
                        id={`tool-${tool.name}`}
                        type="checkbox"
                        checked={tool.enabled}
                        disabled={!canEdit}
                        onChange={(e) => toggleTool(tool.name, e.target.checked)}
                        className="mt-1 h-4 w-4 shrink-0 accent-emerald-600"
                      />
                      <label htmlFor={`tool-${tool.name}`} className="min-w-0 flex-1 cursor-pointer">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-semibold text-slate-900">{tool.name}</span>
                          <Badge tone={sideEffectTone(tool.sideEffect)}>{tool.sideEffect} side effect</Badge>
                        </span>
                        <span className="mt-1 block text-xs text-slate-500">{tool.description}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
              {!canEdit && <p className="mt-3 text-xs text-slate-500">Only admins and sales managers can change tool permissions.</p>}
            </Card>
          </div>

          {/* Right: test bench + recent runs */}
          <div className="space-y-5">
            <Card
              title={
                <span className="inline-flex items-center gap-2">
                  <Play size={16} className="text-emerald-600" /> Test bench
                </span>
              }
            >
              <label htmlFor="test-message" className={labelClass}>
                Lead message
              </label>
              <textarea
                id="test-message"
                value={testMessage}
                onChange={(e) => setTestMessage(e.target.value)}
                maxLength={4000}
                rows={3}
                placeholder="e.g. What are your prices for the starter package?"
                className={textareaClass}
                disabled={!canEdit}
              />
              <div className="mt-3">
                <label htmlFor="test-lead" className={labelClass}>
                  Lead ID (optional)
                </label>
                <input
                  id="test-lead"
                  value={testLeadId}
                  onChange={(e) => setTestLeadId(e.target.value)}
                  placeholder="Paste a lead UUID to give the employee lead context"
                  className={`${inputClass} font-mono text-xs`}
                  disabled={!canEdit}
                />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={runTest}
                  disabled={!canEdit || testing || !testMessage.trim() || !selectedId}
                  className={primaryButton}
                >
                  <Play size={15} /> {testing ? 'Running…' : 'Run test'}
                </button>
                {!canEdit && <span className="text-xs text-slate-500">Test runs need admin or sales manager access.</span>}
              </div>
              {testError && <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{testError}</p>}

              {testResult && (
                <div className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={toneForStatus(testResult.status)}>{testResult.status}</Badge>
                    {testResult.provider && <Badge tone="muted">{testResult.provider}</Badge>}
                    {testResult.model && <Badge tone="muted">{testResult.model}</Badge>}
                  </div>
                  {testResult.error && <p className="text-sm text-rose-700">{testResult.error}</p>}
                  <div>
                    <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Reply</p>
                    <p className="whitespace-pre-wrap break-words text-sm text-slate-800">{testResult.reply || '(no reply)'}</p>
                  </div>
                  <div>
                    <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Tool actions ({testResult.actions.length})
                    </p>
                    {testResult.actions.length === 0 ? (
                      <p className="text-xs text-slate-500">No tools were called for this message.</p>
                    ) : (
                      <ul className="space-y-2">
                        {testResult.actions.map((a, i) => (
                          <li key={`${a.tool}-${i}`} className="rounded-lg border border-slate-200 bg-white p-2 text-xs">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-semibold text-slate-900">{a.tool}</span>
                              <Badge tone={toneForStatus(a.status)}>{a.status}</Badge>
                            </div>
                            <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-slate-600">
                              {pretty(a.arguments)}
                            </pre>
                            {a.error && <p className="mt-1 text-rose-700">{a.error}</p>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </Card>

            <Card
              title="Recent runs"
              actions={
                <button type="button" onClick={loadRuns} className={secondaryButton}>
                  Refresh
                </button>
              }
            >
              {runs.length === 0 ? (
                <EmptyState>No agent runs recorded yet. Run a test to create one.</EmptyState>
              ) : (
                <ul className="divide-y divide-slate-200">
                  {runs.map((run) => (
                    <li key={run.id} className="py-2">
                      <button
                        type="button"
                        onClick={() => openRunDetail(run)}
                        className="flex w-full items-start justify-between gap-3 rounded-lg px-1 py-1 text-left hover:bg-slate-50"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium text-slate-900">{run.input}</span>
                          <span className="mt-0.5 block text-xs text-slate-500">
                            {run.agent_name || 'Agent'} · {run.trigger} · {formatDate(run.created_at)}
                          </span>
                        </span>
                        <Badge tone={toneForStatus(run.status)}>{run.status}</Badge>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {runLoading && <Spinner label="Loading run…" />}
              {openRun && (
                <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-slate-900">Run detail</p>
                    <button type="button" onClick={() => setOpenRun(null)} className="text-xs font-medium text-slate-600 underline">
                      Close
                    </button>
                  </div>
                  <p className="text-xs text-slate-500">
                    {openRun.run.provider || '—'} · {openRun.run.model || '—'} · {formatDate(openRun.run.created_at)}
                  </p>
                  <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-800">{openRun.run.output || '(no output)'}</p>
                  {openRun.run.error && <p className="mt-1 text-xs text-rose-700">{openRun.run.error}</p>}
                  {openRun.actions.length > 0 && (
                    <ul className="mt-2 space-y-2">
                      {openRun.actions.map((a, i) => (
                        <li key={a.id || i} className="rounded-lg border border-slate-200 bg-white p-2 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-semibold text-slate-900">{a.tool_name || a.tool || 'tool'}</span>
                            <Badge tone={toneForStatus(a.status)}>{a.status}</Badge>
                          </div>
                          {a.error && <p className="mt-1 text-rose-700">{a.error}</p>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* Handovers */}
      <div className="mt-5">
        <Card
          title={
            <span className="inline-flex items-center gap-2">
              <UserRound size={16} className="text-emerald-600" /> Human handovers
            </span>
          }
          actions={
            <div className="flex flex-wrap gap-1" role="tablist" aria-label="Handover filter">
              {(['open', 'resolved', 'all'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  role="tab"
                  aria-selected={handoverFilter === f}
                  onClick={() => setHandoverFilter(f)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                    handoverFilter === f ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          }
        >
          {handovers.length === 0 ? (
            <EmptyState>No {handoverFilter === 'all' ? '' : handoverFilter} handover requests.</EmptyState>
          ) : (
            <ul className="space-y-3">
              {handovers.map((h) => (
                <li key={h.id} className="rounded-xl border border-slate-200 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900">
                        {h.lead_name || h.lead_phone || 'Lead'}
                        <span className="ml-2 font-normal text-xs text-slate-500">requested by {h.requested_by}</span>
                      </p>
                      <p className="mt-1 text-sm text-slate-700">{h.reason}</p>
                      {h.last_message && <p className="mt-1 line-clamp-2 text-xs italic text-slate-500">“{h.last_message}”</p>}
                      <p className="mt-1 text-xs text-slate-400">{formatDate(h.created_at)}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Badge tone={toneForStatus(h.status)}>{h.status}</Badge>
                      {canEdit && h.status !== 'resolved' && (
                        <button type="button" onClick={() => setResolvingId(resolvingId === h.id ? null : h.id)} className={secondaryButton}>
                          <CheckCircle2 size={14} /> Resolve
                        </button>
                      )}
                    </div>
                  </div>
                  {resolvingId === h.id && (
                    <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <label htmlFor={`resolve-note-${h.id}`} className={labelClass}>
                        Resolution note (optional)
                      </label>
                      <input
                        id={`resolve-note-${h.id}`}
                        value={resolveNote}
                        onChange={(e) => setResolveNote(e.target.value)}
                        maxLength={1000}
                        placeholder="What was agreed with the lead?"
                        className={inputClass}
                      />
                      <label className="mt-2 flex items-center gap-2 text-sm text-slate-700">
                        <input type="checkbox" checked={reopenChat} onChange={(e) => setReopenChat(e.target.checked)} className="h-4 w-4 accent-emerald-600" />
                        Hand the chat back to the AI assistant
                      </label>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button type="button" onClick={() => resolveHandover(h.id)} className={primaryButton}>
                          <ShieldCheck size={15} /> Confirm resolve
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResolvingId(null);
                            setResolveNote('');
                            setReopenChat(false);
                          }}
                          className={secondaryButton}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
