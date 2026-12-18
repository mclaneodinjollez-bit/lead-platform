import { useEffect, useState } from 'react';
import { FlaskConical, Pencil, Play, Plus, RefreshCw, Save, Trash2, X } from 'lucide-react';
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
  textareaClass,
  toneForStatus,
} from '../components/studio-ui';

interface EvalCase {
  id: string;
  name: string;
  input: string;
  expected: string | null;
  rubric: {
    must_include?: string[];
    must_not_include?: string[];
    match?: 'contains' | 'exact' | 'regex';
    pass_threshold?: number;
  };
  agent_id: string | null;
  created_at: string;
  runs?: number;
  best_score?: number | string | null;
}

interface EvalRun {
  id: string;
  case_id: string;
  case_name?: string;
  agent_id: string | null;
  provider: string | null;
  model: string | null;
  output: string | null;
  score: number | string;
  passed: boolean;
  latency_ms: number;
  cost_usd: number | string;
  notes: string | null;
  created_at: string;
}

interface Summary {
  total_runs: number;
  passed_runs: number;
  pass_rate: number | null;
  avg_score: number | null;
  avg_latency_ms: number | null;
  total_cost_usd: number;
}

interface AgentOption {
  id: string;
  name: string;
}

interface EditorState {
  id: string | null;
  name: string;
  input: string;
  expected: string;
  must_include: string;
  must_not_include: string;
  match: '' | 'contains' | 'exact' | 'regex';
  pass_threshold: string;
  agent_id: string;
}

const emptySummary: Summary = {
  total_runs: 0,
  passed_runs: 0,
  pass_rate: null,
  avg_score: null,
  avg_latency_ms: null,
  total_cost_usd: 0,
};

function toLines(value: string): string[] {
  return value
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function fromLines(value: string[] | undefined): string {
  return Array.isArray(value) ? value.join('\n') : '';
}

function prettyScore(value: number | string | null | undefined): string {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n.toFixed(1) : '0.0';
}

export default function AILab() {
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'super_admin' || user?.role === 'sales_manager';

  const [cases, setCases] = useState<EvalCase[]>([]);
  const [summary, setSummary] = useState<Summary>(emptySummary);
  const [runs, setRuns] = useState<EvalRun[]>([]);
  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [editor, setEditor] = useState<EditorState | null>(null);
  const [editorError, setEditorError] = useState('');
  const [saving, setSaving] = useState(false);

  const [runningId, setRunningId] = useState<string | null>(null);
  const [activeRun, setActiveRun] = useState<EvalRun | null>(null);
  const [runError, setRunError] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const [labRes, agentsRes] = await Promise.all([
        api.get('/ai-lab'),
        api.get('/agents').catch(() => ({ data: [] })),
      ]);
      setCases(Array.isArray(labRes.data?.cases) ? labRes.data.cases : []);
      setSummary(labRes.data?.summary || emptySummary);
      setRuns(Array.isArray(labRes.data?.recent_runs) ? labRes.data.recent_runs : []);
      setAgents(Array.isArray(agentsRes.data) ? agentsRes.data : []);
      setError('');
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not load the AI Lab. Has the platform migration been applied?');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const startNew = () => {
    setEditorError('');
    setActiveRun(null);
    setRunError('');
    setEditor({
      id: null,
      name: '',
      input: '',
      expected: '',
      must_include: '',
      must_not_include: '',
      match: '',
      pass_threshold: '',
      agent_id: '',
    });
    setNotice('');
  };

  const startEdit = (c: EvalCase) => {
    setEditorError('');
    setActiveRun(null);
    setRunError('');
    setEditor({
      id: c.id,
      name: c.name,
      input: c.input,
      expected: c.expected || '',
      must_include: fromLines(c.rubric?.must_include),
      must_not_include: fromLines(c.rubric?.must_not_include),
      match: c.rubric?.match || '',
      pass_threshold: c.rubric?.pass_threshold != null ? String(c.rubric.pass_threshold) : '',
      agent_id: c.agent_id || '',
    });
    setNotice('');
  };

  const saveCase = async () => {
    if (!editor) return;
    if (!editor.name.trim()) return setEditorError('Give this eval case a name.');
    if (!editor.input.trim()) return setEditorError('Enter the test input the AI should answer.');
    setSaving(true);
    setEditorError('');
    try {
      const rubric: Record<string, unknown> = {};
      const include = toLines(editor.must_include);
      const exclude = toLines(editor.must_not_include);
      if (include.length > 0) rubric.must_include = include;
      if (exclude.length > 0) rubric.must_not_include = exclude;
      if (editor.match) rubric.match = editor.match;
      const threshold = editor.pass_threshold.trim();
      if (threshold !== '') rubric.pass_threshold = Number(threshold);

      const payload = {
        name: editor.name.trim(),
        input: editor.input.trim(),
        expected: editor.expected.trim() || null,
        rubric,
        agent_id: editor.agent_id || null,
      };
      if (editor.id) await api.put(`/ai-lab/${editor.id}`, payload);
      else await api.post('/ai-lab', payload);
      setEditor(null);
      setNotice(editor.id ? 'Eval case updated.' : 'Eval case saved. Run it to score your assistant.');
      await load();
    } catch (e: any) {
      setEditorError(e.response?.data?.error || 'Could not save the eval case.');
    } finally {
      setSaving(false);
    }
  };

  const removeCase = async (c: EvalCase) => {
    if (!confirm(`Delete the eval case “${c.name}” and its run history?`)) return;
    setDeletingId(c.id);
    setError('');
    try {
      await api.delete(`/ai-lab/${c.id}`);
      if (activeRun?.case_id === c.id) setActiveRun(null);
      setNotice('Eval case deleted.');
      await load();
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not delete the eval case.');
    } finally {
      setDeletingId(null);
    }
  };

  const runCase = async (c: EvalCase) => {
    setRunningId(c.id);
    setRunError('');
    setActiveRun(null);
    setNotice('');
    try {
      const res = await api.post(`/ai-lab/${c.id}/run`);
      const run = res.data?.run as EvalRun | undefined;
      if (run) {
        setActiveRun({ ...run, case_name: run.case_name || c.name });
        setNotice(`“${c.name}” scored ${prettyScore(run.score)} — ${run.passed ? 'passed' : 'failed'}.`);
      }
      await load();
    } catch (e: any) {
      setRunError(e.response?.data?.error || 'The eval run failed to start.');
    } finally {
      setRunningId(null);
    }
  };

  return (
    <div className="min-w-0">
      <PageHeader
        icon={<FlaskConical size={22} />}
        title="AI Lab"
        subtitle="Turn real customer questions into repeatable eval cases. Each run uses the free AI automatically (with fallback to the next model if one is slow or busy) — no setup needed. It scores the answer against must-include, must-not-include and regex checks, and logs the output, latency and cost."
        actions={
          canEdit && (
            <button type="button" onClick={startNew} className={primaryButton}>
              <Plus size={16} /> New eval case
            </button>
          )
        }
      />

      <ErrorAlert message={error} onDismiss={() => setError('')} />
      <Notice message={notice} />

      {loading && cases.length === 0 ? (
        <Spinner label="Loading eval cases…" />
      ) : (
        <div className="space-y-5">
          {/* Metrics */}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card title="Pass rate">
              <p className="text-2xl font-bold tracking-tight text-slate-900">{summary.pass_rate === null ? '—' : `${summary.pass_rate}%`}</p>
              <p className="mt-1 text-xs text-slate-500">
                {summary.passed_runs} of {summary.total_runs} runs passed
              </p>
            </Card>
            <Card title="Average score">
              <p className="text-2xl font-bold tracking-tight text-slate-900">{summary.avg_score === null ? '—' : summary.avg_score.toFixed(1)}</p>
              <p className="mt-1 text-xs text-slate-500">out of 100</p>
            </Card>
            <Card title="Average latency">
              <p className="text-2xl font-bold tracking-tight text-slate-900">{summary.avg_latency_ms === null ? '—' : `${summary.avg_latency_ms} ms`}</p>
              <p className="mt-1 text-xs text-slate-500">per eval call</p>
            </Card>
            <Card title="Eval spend">
              <p className="text-2xl font-bold tracking-tight text-slate-900">{formatUsd(summary.total_cost_usd)}</p>
              <p className="mt-1 text-xs text-slate-500">estimated, recorded in the cost ledger</p>
            </Card>
          </div>

          {/* Editor */}
          {editor && (
            <Card
              title={editor.id ? 'Edit eval case' : 'New eval case'}
              actions={
                <button type="button" onClick={() => setEditor(null)} className={secondaryButton}>
                  <X size={14} /> Close
                </button>
              }
            >
              {editorError && (
                <div role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
                  {editorError}
                </div>
              )}
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="space-y-3">
                  <div>
                    <label htmlFor="lab-name" className={labelClass}>Name</label>
                    <input id="lab-name" value={editor.name} onChange={(e) => setEditor({ ...editor, name: e.target.value })} maxLength={150} placeholder="e.g. Asks about delivery time to Accra" className={inputClass} />
                  </div>
                  <div>
                    <label htmlFor="lab-input" className={labelClass}>Test input (what the lead says)</label>
                    <textarea id="lab-input" value={editor.input} onChange={(e) => setEditor({ ...editor, input: e.target.value })} maxLength={4000} rows={4} placeholder="How long does delivery to Accra take?" className={textareaClass} />
                  </div>
                  <div>
                    <label htmlFor="lab-expected" className={labelClass}>Reference answer (optional, for humans)</label>
                    <textarea id="lab-expected" value={editor.expected} onChange={(e) => setEditor({ ...editor, expected: e.target.value })} maxLength={1000} rows={2} className={textareaClass} />
                  </div>
                  <div>
                    <label htmlFor="lab-agent" className={labelClass}>Run with AI employee (optional)</label>
                    <select id="lab-agent" value={editor.agent_id} onChange={(e) => setEditor({ ...editor, agent_id: e.target.value })} className={inputClass}>
                      <option value="">Workspace default assistant</option>
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                    </select>
                    <p className="mt-1 text-[11px] text-slate-500">When an employee is chosen its system prompt is included in the test.</p>
                  </div>
                </div>
                <div className="space-y-3">
                  <div>
                    <label htmlFor="lab-include" className={labelClass}>Must include (one per line)</label>
                    <textarea id="lab-include" value={editor.must_include} onChange={(e) => setEditor({ ...editor, must_include: e.target.value })} rows={3} placeholder={'two days\nAccra'} className={textareaClass} />
                  </div>
                  <div>
                    <label htmlFor="lab-exclude" className={labelClass}>Must not include (one per line)</label>
                    <textarea id="lab-exclude" value={editor.must_not_include} onChange={(e) => setEditor({ ...editor, must_not_include: e.target.value })} rows={3} placeholder={'guaranteed\nfree'} className={textareaClass} />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="lab-match" className={labelClass}>Check style</label>
                      <select id="lab-match" value={editor.match} onChange={(e) => setEditor({ ...editor, match: e.target.value as EditorState['match'] })} className={inputClass}>
                        <option value="">Contains (case-insensitive)</option>
                        <option value="contains">Contains</option>
                        <option value="exact">Exact match</option>
                        <option value="regex">Regular expression</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="lab-threshold" className={labelClass}>Pass threshold (%)</label>
                      <input id="lab-threshold" type="number" min={0} max={100} step="1" value={editor.pass_threshold} onChange={(e) => setEditor({ ...editor, pass_threshold: e.target.value })} placeholder="Default" className={inputClass} />
                    </div>
                  </div>
                  <p className="rounded-lg border border-slate-200 bg-slate-50 p-2 text-[11px] text-slate-500">
                    An empty rubric checks that the answer is non-empty. Rules are scored evenly; default threshold is 100%.
                  </p>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" onClick={saveCase} disabled={saving} className={primaryButton}>
                  <Save size={15} /> {saving ? 'Saving…' : editor.id ? 'Save changes' : 'Save eval case'}
                </button>
                <button type="button" onClick={() => setEditor(null)} className={secondaryButton}>
                  Cancel
                </button>
              </div>
            </Card>
          )}

          {/* Cases */}
          <Card title="Eval cases">
            {cases.length === 0 ? (
              <EmptyState>
                No eval cases yet.{' '}
                {canEdit ? 'Create one from a real customer question to start tracking answer quality.' : 'Ask an admin or sales manager to add one.'}
              </EmptyState>
            ) : (
              <ul className="space-y-3">
                {cases.map((c) => {
                  const rubric = c.rubric || {};
                  const rules =
                    (rubric.must_include?.length || 0) +
                    (rubric.must_not_include?.length || 0) +
                    (rubric.match ? 1 : 0);
                  const agent = agents.find((a) => a.id === c.agent_id);
                  return (
                    <li key={c.id} className="rounded-xl border border-slate-200 p-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-semibold text-slate-900">{c.name}</p>
                            <Badge tone="muted">{rules > 0 ? `${rules} rubric rule${rules > 1 ? 's' : ''}` : 'non-empty check'}</Badge>
                            {rubric.pass_threshold != null && <Badge tone="info">threshold {rubric.pass_threshold}%</Badge>}
                            {Number(c.runs || 0) > 0 && <Badge tone="info">{c.runs} runs</Badge>}
                          </div>
                          <p className="mt-1 line-clamp-2 text-sm text-slate-600">{c.input}</p>
                          <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-slate-500">
                            <span>{agent ? `Agent: ${agent.name}` : 'Workspace default assistant'}</span>
                            {c.best_score != null && <span>Best score: {prettyScore(c.best_score)}</span>}
                            <span>Created {formatDate(c.created_at)}</span>
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          {canEdit && (
                            <button type="button" onClick={() => runCase(c)} disabled={runningId === c.id} className={smallButton}>
                              <Play size={14} /> {runningId === c.id ? 'Running…' : 'Run'}
                            </button>
                          )}
                          {canEdit && (
                            <>
                              <button type="button" onClick={() => startEdit(c)} className={secondaryButton} aria-label={`Edit ${c.name}`}>
                                <Pencil size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={() => removeCase(c)}
                                disabled={deletingId === c.id}
                                className={secondaryButton}
                                aria-label={`Delete ${c.name}`}
                              >
                                <Trash2 size={14} />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {runError && <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-2 text-sm text-rose-800">{runError}</p>}
          </Card>

          {/* Active run result */}
          {activeRun && (
            <Card
              title={
                <span className="inline-flex flex-wrap items-center gap-2">
                  Latest result · {activeRun.case_name || 'Eval run'}
                  <Badge tone={activeRun.passed ? 'ok' : 'error'}>{activeRun.passed ? 'passed' : 'failed'}</Badge>
                  <Badge tone="muted">score {prettyScore(activeRun.score)}</Badge>
                </span>
              }
              actions={
                <button type="button" onClick={() => setActiveRun(null)} className={secondaryButton}>
                  Close
                </button>
              }
            >
              <p className="text-xs text-slate-500">
                Answered by {activeRun.provider || '—'} · {activeRun.model || '—'} · {activeRun.latency_ms} ms · {formatUsd(activeRun.cost_usd)} · {formatDate(activeRun.created_at)}
              </p>
              {activeRun.notes && <p className="mt-2 text-sm text-slate-700">{activeRun.notes}</p>}
              <div className="mt-3">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">AI output</p>
                <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-slate-200 bg-slate-50 p-3 font-sans text-sm text-slate-800">
                  {activeRun.output || '(empty output)'}
                </pre>
              </div>
            </Card>
          )}

          {/* Recent runs */}
          <Card
            title="Recent eval runs"
            actions={
              <button type="button" onClick={load} className={secondaryButton}>
                <RefreshCw size={14} /> Refresh
              </button>
            }
          >
            {runs.length === 0 ? (
              <EmptyState>No eval runs yet. Run a case to see the output, score and cost here.</EmptyState>
            ) : (
              <ul className="divide-y divide-slate-100">
                {runs.map((r) => (
                  <li key={r.id} className="py-2">
                    <button
                      type="button"
                      onClick={() => setActiveRun(r)}
                      className="flex w-full flex-wrap items-start justify-between gap-2 rounded-lg px-1 py-1 text-left hover:bg-slate-50"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-slate-900">{r.case_name || 'Eval case'}</span>
                        <span className="text-xs text-slate-500">
                          Answered by {r.provider || '—'} · {r.model || '—'} · {r.latency_ms} ms · {formatUsd(r.cost_usd)} · {formatDate(r.created_at)}
                        </span>
                        {r.notes && <span className="mt-0.5 block line-clamp-1 text-xs text-slate-600">{r.notes}</span>}
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        <Badge tone={toneForStatus(r.passed ? 'passed' : 'failed')}>{r.passed ? 'passed' : 'failed'}</Badge>
                        <Badge tone="muted">{prettyScore(r.score)}</Badge>
                      </span>
                    </button>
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
