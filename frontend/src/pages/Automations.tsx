import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock, GitBranch, Pause, Play, Plus, RefreshCw, Trash2, Zap } from 'lucide-react';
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
  smallButton,
  textareaClass,
  toneForStatus,
} from '../components/studio-ui';

interface WorkflowStepDef {
  type: string;
  [key: string]: unknown;
}

interface Workflow {
  id: string;
  name: string;
  description: string | null;
  status: 'draft' | 'active' | 'paused';
  trigger_type: string;
  trigger_config: Record<string, unknown>;
  definition: { steps: WorkflowStepDef[] };
  version: number;
  total_runs?: number;
  failed_runs?: number;
  last_run_at?: string | null;
  step_count?: number;
  updated_at: string;
}

interface WorkflowTemplate {
  key: string;
  name: string;
  description: string;
  trigger_type: string;
  trigger_config: Record<string, unknown>;
  definition: { steps: WorkflowStepDef[] };
}

interface WorkflowRun {
  id: string;
  workflow_id: string;
  workflow_name?: string;
  status: string;
  error?: string | null;
  created_at: string;
  finished_at?: string | null;
  definition?: { steps: WorkflowStepDef[] };
}

interface WorkflowStepRow {
  id: string;
  step_index: number;
  step_type: string;
  status: string;
  output?: unknown;
  error?: string | null;
  created_at?: string;
  finished_at?: string | null;
}

interface EditorState {
  id: string | null;
  name: string;
  description: string;
  trigger_type: string;
  status: 'draft' | 'active' | 'paused';
  definitionText: string;
}

const STEP_HELP: { type: string; summary: string }[] = [
  { type: 'condition', summary: 'field, op (equals | not_equals | contains | exists | gt | lt), value, on_false (stop | continue)' },
  { type: 'wait', summary: 'hours (0.01 – 720); pause the run and resume later' },
  { type: 'send_whatsapp', summary: 'text — supports {{first_name}}, {{business}}, {{product}}' },
  { type: 'send_email', summary: 'subject, text' },
  { type: 'update_lead', summary: 'field (full_name | email | location | product_interest | status | lead_score | notes), value' },
  { type: 'assign_lead', summary: 'user_id of a team member in this workspace' },
  { type: 'add_tag', summary: 'tag' },
  { type: 'ai_classify', summary: 'categories (2+), input (optional), save_to' },
  { type: 'agent_handoff', summary: 'reason — opens a human handover for the lead' },
  { type: 'run_agent', summary: 'agent_id, message' },
  { type: 'http_request', summary: 'url (public https), headers, body' },
];

function pretty(value: unknown): string {
  if (value === undefined || value === null) return '—';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export default function Automations() {
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'super_admin' || user?.role === 'sales_manager';

  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [templates, setTemplates] = useState<WorkflowTemplate[]>([]);
  const [triggers, setTriggers] = useState<string[]>([]);
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const [editor, setEditor] = useState<EditorState | null>(null);
  const [saving, setSaving] = useState(false);
  const [editorError, setEditorError] = useState('');

  const [runTarget, setRunTarget] = useState<Workflow | null>(null);
  const [runLeadId, setRunLeadId] = useState('');
  const [runMessage, setRunMessage] = useState('');
  const [runBusy, setRunBusy] = useState(false);
  const [runResult, setRunResult] = useState<{ run: WorkflowRun; steps: WorkflowStepRow[] } | null>(null);
  const [runError, setRunError] = useState('');

  const [openRun, setOpenRun] = useState<{ run: WorkflowRun; steps: WorkflowStepRow[] } | null>(null);
  const [runLoading, setRunLoading] = useState(false);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [wfRes, runsRes] = await Promise.all([api.get('/automations'), api.get('/automations/runs/recent?limit=20')]);
      setWorkflows(Array.isArray(wfRes.data?.workflows) ? wfRes.data.workflows : []);
      setTemplates(Array.isArray(wfRes.data?.templates) ? wfRes.data.templates : []);
      setTriggers(Array.isArray(wfRes.data?.triggers) ? wfRes.data.triggers : []);
      setRuns(Array.isArray(runsRes.data?.runs) ? runsRes.data.runs : []);
      setError('');
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not load automations. Has the platform migration been applied?');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const reloadRuns = async () => {
    try {
      const res = await api.get('/automations/runs/recent?limit=20');
      setRuns(Array.isArray(res.data?.runs) ? res.data.runs : []);
    } catch {
      // Keep existing list on a refresh hiccup.
    }
  };

  const startBlank = () => {
    setEditorError('');
    setEditor({
      id: null,
      name: '',
      description: '',
      trigger_type: triggers[0] || 'manual',
      status: 'draft',
      definitionText: JSON.stringify(
        {
          steps: [
            { type: 'condition', field: 'event.status', op: 'equals', value: 'new' },
            { type: 'add_tag', tag: 'new-lead' },
          ],
        },
        null,
        2
      ),
    });
    setNotice('');
  };

  const startFromTemplate = (tpl: WorkflowTemplate) => {
    setEditorError('');
    setEditor({
      id: null,
      name: tpl.name,
      description: tpl.description,
      trigger_type: tpl.trigger_type,
      status: 'draft',
      definitionText: JSON.stringify(tpl.definition, null, 2),
    });
    setNotice('');
  };

  const startEdit = (wf: Workflow) => {
    setEditorError('');
    setEditor({
      id: wf.id,
      name: wf.name,
      description: wf.description || '',
      trigger_type: wf.trigger_type,
      status: wf.status,
      definitionText: JSON.stringify(wf.definition, null, 2),
    });
    setNotice('');
  };

  const saveEditor = async () => {
    if (!editor) return;
    setEditorError('');
    let definition: unknown;
    try {
      definition = JSON.parse(editor.definitionText);
    } catch {
      setEditorError('The workflow definition must be valid JSON.');
      return;
    }
    if (!editor.name.trim()) {
      setEditorError('Give the automation a name.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: editor.name.trim(),
        description: editor.description.trim() || null,
        trigger_type: editor.trigger_type,
        status: editor.status,
        definition,
      };
      if (editor.id) await api.put(`/automations/${editor.id}`, payload);
      else await api.post('/automations', payload);
      setEditor(null);
      setNotice(editor.id ? 'Automation updated.' : 'Automation saved as draft. Activate it when you are ready.');
      await loadAll();
    } catch (e: any) {
      setEditorError(e.response?.data?.error || 'Could not save the automation.');
    } finally {
      setSaving(false);
    }
  };

  const setStatus = async (wf: Workflow, status: Workflow['status']) => {
    setBusyId(wf.id);
    setError('');
    try {
      await api.post(`/automations/${wf.id}/status`, { status });
      await loadAll();
      setNotice(
        status === 'active'
          ? `“${wf.name}” is active and will run on ${wf.trigger_type} events.`
          : status === 'paused'
            ? `“${wf.name}” is paused.`
            : `“${wf.name}” moved back to draft.`
      );
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not change the automation status.');
    } finally {
      setBusyId(null);
    }
  };

  const removeWorkflow = async (wf: Workflow) => {
    if (!confirm(`Delete the automation “${wf.name}” and its run history?`)) return;
    setBusyId(wf.id);
    setError('');
    try {
      await api.delete(`/automations/${wf.id}`);
      await loadAll();
      setNotice('Automation deleted.');
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not delete the automation.');
    } finally {
      setBusyId(null);
    }
  };

  const runNow = async () => {
    if (!runTarget) return;
    setRunBusy(true);
    setRunError('');
    setRunResult(null);
    try {
      const res = await api.post(`/automations/${runTarget.id}/run`, {
        leadId: runLeadId.trim() || undefined,
        message: runMessage.trim() || undefined,
      });
      setRunResult({ run: res.data.run as WorkflowRun, steps: Array.isArray(res.data.steps) ? res.data.steps : [] });
      await reloadRuns();
    } catch (e: any) {
      setRunError(e.response?.data?.error || 'The test run failed to start.');
    } finally {
      setRunBusy(false);
    }
  };

  const openRunDetail = async (run: WorkflowRun) => {
    setRunLoading(true);
    try {
      const res = await api.get(`/automations/runs/${run.id}`);
      setOpenRun({ run: res.data.run as WorkflowRun, steps: Array.isArray(res.data.steps) ? res.data.steps : [] });
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not load the run.');
    } finally {
      setRunLoading(false);
    }
  };

  const stepsFor = (run: WorkflowRun): WorkflowStepDef[] => {
    if (run.definition && Array.isArray(run.definition.steps)) return run.definition.steps;
    return workflows.find((w) => w.id === run.workflow_id)?.definition?.steps || [];
  };

  return (
    <div className="min-w-0">
      <PageHeader
        icon={<Zap size={22} />}
        title="Automations"
        subtitle="When something happens (a new lead, an inbound message, a status change), run a short sequence of allow-listed steps. Every send is idempotent and every step is logged."
        actions={
          canEdit && (
            <button type="button" onClick={startBlank} className={primaryButton}>
              <Plus size={16} /> New automation
            </button>
          )
        }
      />

      <ErrorAlert message={error} onDismiss={() => setError('')} />
      <Notice message={notice} />

      {loading ? (
        <Spinner label="Loading automations…" />
      ) : (
        <div className="space-y-5">
          {/* Templates */}
          {templates.length > 0 && (
            <Card title="Start from a template">
              <div className="grid gap-3 md:grid-cols-3">
                {templates.map((tpl) => (
                  <div key={tpl.key} className="flex flex-col rounded-xl border border-slate-200 p-3">
                    <p className="text-sm font-semibold text-slate-900">{tpl.name}</p>
                    <p className="mt-1 flex-1 text-xs text-slate-500">{tpl.description}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <Badge tone="info">{tpl.trigger_type}</Badge>
                      <Badge tone="muted">{tpl.definition.steps.length} steps</Badge>
                    </div>
                    {canEdit && (
                      <button type="button" onClick={() => startFromTemplate(tpl)} className={`${secondaryButton} mt-3`}>
                        Use template
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Editor */}
          {editor && (
            <Card
              title={editor.id ? 'Edit automation' : 'New automation'}
              actions={
                <button type="button" onClick={() => setEditor(null)} className={secondaryButton}>
                  Cancel
                </button>
              }
            >
              {editorError && <div role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{editorError}</div>}
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="space-y-3">
                  <div>
                    <label htmlFor="wf-name" className={labelClass}>Name</label>
                    <input id="wf-name" value={editor.name} onChange={(e) => setEditor({ ...editor, name: e.target.value })} maxLength={150} className={inputClass} placeholder="Welcome new leads" />
                  </div>
                  <div>
                    <label htmlFor="wf-desc" className={labelClass}>Description (optional)</label>
                    <input id="wf-desc" value={editor.description} onChange={(e) => setEditor({ ...editor, description: e.target.value })} maxLength={1000} className={inputClass} />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="wf-trigger" className={labelClass}>Trigger</label>
                      <select id="wf-trigger" value={editor.trigger_type} onChange={(e) => setEditor({ ...editor, trigger_type: e.target.value })} className={inputClass}>
                        {(triggers.length > 0 ? triggers : ['manual', 'lead.created', 'message.inbound', 'lead.status_changed', 'followup.due']).map((t) => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="wf-status" className={labelClass}>Status</label>
                      <select id="wf-status" value={editor.status} onChange={(e) => setEditor({ ...editor, status: e.target.value as EditorState['status'] })} className={inputClass}>
                        <option value="draft">Draft</option>
                        <option value="active">Active</option>
                        <option value="paused">Paused</option>
                      </select>
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Step reference</p>
                    <ul className="max-h-56 space-y-1.5 overflow-y-auto text-xs text-slate-600">
                      {STEP_HELP.map((s) => (
                        <li key={s.type}>
                          <span className="font-mono font-semibold text-slate-900">{s.type}</span> — {s.summary}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
                <div>
                  <label htmlFor="wf-def" className={labelClass}>Definition (JSON)</label>
                  <textarea
                    id="wf-def"
                    value={editor.definitionText}
                    onChange={(e) => setEditor({ ...editor, definitionText: e.target.value })}
                    rows={18}
                    spellCheck={false}
                    className={`${textareaClass} font-mono text-xs`}
                  />
                  <p className="mt-1 text-xs text-slate-500">
                    The server validates every step and rejects unknown types, unsafe URLs or protected fields.
                  </p>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" onClick={saveEditor} disabled={saving} className={primaryButton}>
                  {saving ? 'Saving…' : editor.id ? 'Save changes' : 'Save automation'}
                </button>
                <button type="button" onClick={() => setEditor(null)} className={secondaryButton}>
                  Cancel
                </button>
              </div>
            </Card>
          )}

          {/* Workflow list */}
          <Card
            title="Your automations"
            actions={
              <>
                <button type="button" onClick={reloadRuns} className={secondaryButton}>
                  <RefreshCw size={14} /> Refresh runs
                </button>
              </>
            }
          >
            {workflows.length === 0 ? (
              <EmptyState>
                No automations yet.{' '}
                {canEdit ? 'Pick a template above or create a blank one.' : 'Ask an admin or sales manager to create one.'}
              </EmptyState>
            ) : (
              <ul className="space-y-3">
                {workflows.map((wf) => (
                  <li key={wf.id} className="rounded-xl border border-slate-200 p-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold text-slate-900">{wf.name}</p>
                          <Badge tone={toneForStatus(wf.status)}>{wf.status}</Badge>
                          <Badge tone="info">{wf.trigger_type}</Badge>
                          <Badge tone="muted">v{wf.version}</Badge>
                        </div>
                        {wf.description && <p className="mt-1 text-sm text-slate-600">{wf.description}</p>}
                        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500">
                          <span>{Array.isArray(wf.definition?.steps) ? wf.definition.steps.length : wf.step_count || 0} steps</span>
                          <span>{wf.total_runs || 0} runs</span>
                          {(wf.failed_runs || 0) > 0 && <span className="text-rose-600">{wf.failed_runs} failed</span>}
                          <span className="inline-flex items-center gap-1"><Clock size={12} /> last run {formatDate(wf.last_run_at)}</span>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setRunTarget(wf);
                            setRunResult(null);
                            setRunError('');
                            setRunLeadId('');
                            setRunMessage('');
                          }}
                          className={secondaryButton}
                        >
                          <Play size={14} /> Run now
                        </button>
                        {canEdit && (
                          <>
                            <button type="button" onClick={() => startEdit(wf)} className={secondaryButton}>
                              Edit
                            </button>
                            {wf.status === 'active' ? (
                              <button type="button" onClick={() => setStatus(wf, 'paused')} disabled={busyId === wf.id} className={secondaryButton}>
                                <Pause size={14} /> Pause
                              </button>
                            ) : (
                              <button type="button" onClick={() => setStatus(wf, 'active')} disabled={busyId === wf.id} className={smallButton}>
                                <Play size={14} /> Activate
                              </button>
                            )}
                            <button type="button" onClick={() => removeWorkflow(wf)} disabled={busyId === wf.id} className={secondaryButton} aria-label={`Delete ${wf.name}`}>
                              <Trash2 size={14} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {runTarget?.id === wf.id && (
                      <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
                        <p className="mb-2 text-sm font-semibold text-slate-900">Test run “{wf.name}”</p>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label htmlFor={`run-lead-${wf.id}`} className={labelClass}>Lead ID (optional)</label>
                            <input id={`run-lead-${wf.id}`} value={runLeadId} onChange={(e) => setRunLeadId(e.target.value)} placeholder="Lead UUID" className={`${inputClass} font-mono text-xs`} />
                          </div>
                          <div>
                            <label htmlFor={`run-msg-${wf.id}`} className={labelClass}>Message / event text (optional)</label>
                            <input id={`run-msg-${wf.id}`} value={runMessage} onChange={(e) => setRunMessage(e.target.value)} maxLength={2000} className={inputClass} />
                          </div>
                        </div>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <button type="button" onClick={runNow} disabled={runBusy} className={primaryButton}>
                            <Play size={15} /> {runBusy ? 'Running…' : 'Start test run'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRunTarget(null);
                              setRunResult(null);
                            }}
                            className={secondaryButton}
                          >
                            Close
                          </button>
                        </div>
                        {runError && <p className="mt-2 rounded-lg border border-rose-200 bg-rose-50 p-2 text-sm text-rose-800">{runError}</p>}
                        {runResult && (
                          <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
                            <div className="mb-2 flex flex-wrap items-center gap-2">
                              <Badge tone={toneForStatus(runResult.run.status)}>{runResult.run.status}</Badge>
                              {runResult.run.error && <span className="text-xs text-rose-700">{runResult.run.error}</span>}
                            </div>
                            <StepList steps={runResult.steps} defs={stepsFor(runResult.run)} />
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* Recent runs */}
          <Card title="Recent runs">
            {runs.length === 0 ? (
              <EmptyState>No automation runs yet. Emit an event or use “Run now” to test a workflow.</EmptyState>
            ) : (
              <ul className="divide-y divide-slate-200">
                {runs.map((run) => (
                  <li key={run.id}>
                    <button
                      type="button"
                      onClick={() => openRunDetail(run)}
                      className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg px-1 py-2 text-left hover:bg-slate-50"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-slate-900">{run.workflow_name || 'Automation'}</span>
                        <span className="text-xs text-slate-500">{formatDate(run.created_at)}</span>
                        {run.error && <span className="block truncate text-xs text-rose-600">{run.error}</span>}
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
                  <p className="text-sm font-semibold text-slate-900">{openRun.run.workflow_name || 'Run detail'}</p>
                  <button type="button" onClick={() => setOpenRun(null)} className="text-xs font-medium text-slate-600 underline">Close</button>
                </div>
                <StepList steps={openRun.steps} defs={stepsFor(openRun.run)} />
              </div>
            )}
          </Card>

          <p className="text-xs text-slate-500">
            Need a connector to post to Slack, Zapier, Sheets or your CRM? Configure it in{' '}
            <Link to="/marketplace" className="font-semibold text-emerald-700 underline">Marketplace</Link> and use an{' '}
            <span className="font-mono">http_request</span> step.
          </p>
        </div>
      )}
    </div>
  );
}

function StepList({ steps, defs }: { steps: WorkflowStepRow[]; defs: WorkflowStepDef[] }) {
  if (!steps || steps.length === 0) {
    return <p className="text-xs text-slate-500">No steps were executed (or the run has not started yet).</p>;
  }
  return (
    <ol className="space-y-2">
      {steps.map((s) => {
        const def = defs[s.step_index];
        return (
          <li key={s.id || s.step_index} className="rounded-lg border border-slate-200 bg-white p-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 font-semibold text-slate-900">
                <GitBranch size={12} className="text-emerald-600" /> #{s.step_index + 1} {s.step_type}
              </span>
              <Badge tone={toneForStatus(s.status)}>{s.status}</Badge>
              {def && Object.keys(def).length > 1 && (
                <span className="text-[11px] text-slate-400">
                  {Object.entries(def)
                    .filter(([k]) => k !== 'type')
                    .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
                    .join(' · ')
                    .slice(0, 120)}
                </span>
              )}
            </div>
            {s.error && <p className="mt-1 text-rose-700">{s.error}</p>}
            {s.output != null && (
              <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-slate-600">{pretty(s.output)}</pre>
            )}
          </li>
        );
      })}
    </ol>
  );
}
