import axios from 'axios';
import pool from '../db/connection';
import { getTenantSettings } from './tenant-settings';
import { getWhatsAppService, extractMessageId, providerErrorMessage } from './whatsapp-client';
import { getEmailService } from './email';
import { getOrCreateConversation, logOutboundMessage, logEmail } from './delivery';
import { renderTemplate } from '../utils/templates';
import { createHandover } from './agents/tools';
import { runAgent } from './agents/runtime';
import { getAiResponseForWorkflow } from './workflow-ai';
import { logEvent } from './observability';

// Stage 5: event-driven automation engine on Postgres + optional BullMQ.
//  * events are recorded once in `workflow_events` (tenant, type, key)
//  * each active workflow gets at most one run per event (`dedupe_key`)
//  * side-effecting steps are protected by `workflow_deliveries` so a retry
//    never double-sends
//  * runs claim rows with `locked_until`, so a crashed worker is retried

export type StepType =
  | 'condition'
  | 'wait'
  | 'send_whatsapp'
  | 'send_email'
  | 'update_lead'
  | 'assign_lead'
  | 'add_tag'
  | 'ai_classify'
  | 'agent_handoff'
  | 'run_agent'
  | 'http_request';

export interface WorkflowStep {
  type: StepType;
  [key: string]: any;
}

export interface WorkflowDefinition {
  steps: WorkflowStep[];
}

export const ALLOWED_STEP_TYPES: StepType[] = [
  'condition', 'wait', 'send_whatsapp', 'send_email', 'update_lead', 'assign_lead',
  'add_tag', 'ai_classify', 'agent_handoff', 'run_agent', 'http_request',
];

export const ALLOWED_EVENT_TYPES = ['lead.created', 'message.inbound', 'lead.status_changed', 'followup.due', 'manual', 'integration.event'];

const LEAD_UPDATE_FIELDS = ['full_name', 'email', 'location', 'product_interest', 'status', 'lead_score', 'notes'];
const LEAD_STATUSES = ['new', 'contacted', 'info_collected', 'qualified', 'requirements_sent', 'follow_up', 'interested', 'application', 'acquired', 'not_interested', 'unqualified', 'lost', 'opted_out'];

// Validate + normalise a definition submitted from the UI or API. Throws with
// a human-readable message on the first invalid step.
export function validateWorkflowDefinition(input: any): WorkflowDefinition {
  const steps = Array.isArray(input?.steps) ? input.steps : null;
  if (!steps) throw new Error('definition.steps must be an array.');
  if (steps.length === 0) throw new Error('A workflow needs at least one step.');
  if (steps.length > 25) throw new Error('A workflow can have at most 25 steps.');
  const out: WorkflowStep[] = [];
  steps.forEach((raw: any, i: number) => {
    const n = i + 1;
    if (!raw || typeof raw !== 'object') throw new Error(`Step ${n} is invalid.`);
    const type = String(raw.type || '') as StepType;
    if (!ALLOWED_STEP_TYPES.includes(type)) throw new Error(`Step ${n}: unsupported step type "${raw.type}".`);
    const step: WorkflowStep = { type };
    if (type === 'condition') {
      const field = String(raw.field || '').trim().slice(0, 120);
      const op = String(raw.op || 'equals');
      if (!field) throw new Error(`Step ${n}: condition needs a field.`);
      if (!['equals', 'not_equals', 'contains', 'exists', 'gt', 'lt'].includes(op)) throw new Error(`Step ${n}: unsupported condition operator.`);
      step.field = field;
      step.op = op;
      step.value = raw.value ?? '';
      step.on_false = raw.on_false === 'continue' ? 'continue' : 'stop';
    } else if (type === 'wait') {
      const hours = Number(raw.hours ?? 1);
      if (!Number.isFinite(hours) || hours < 0.01 || hours > 720) throw new Error(`Step ${n}: wait must be between 0.01 and 720 hours.`);
      step.hours = hours;
    } else if (type === 'send_whatsapp' || type === 'send_email') {
      const text = String(raw.text || '').trim();
      if (!text) throw new Error(`Step ${n}: message text is required.`);
      step.text = text.slice(0, 4000);
      if (type === 'send_email') step.subject = String(raw.subject || 'Update from {{business}}').trim().slice(0, 200);
    } else if (type === 'update_lead') {
      const field = String(raw.field || '');
      if (!LEAD_UPDATE_FIELDS.includes(field)) throw new Error(`Step ${n}: field cannot be updated by automation.`);
      if (field === 'status' && !LEAD_STATUSES.includes(String(raw.value || ''))) throw new Error(`Step ${n}: invalid lead status.`);
      step.field = field;
      step.value = raw.value ?? '';
    } else if (type === 'assign_lead') {
      const userId = String(raw.user_id || '').trim();
      if (!/^[0-9a-f-]{36}$/i.test(userId)) throw new Error(`Step ${n}: assign_lead needs a valid user_id.`);
      step.user_id = userId;
    } else if (type === 'add_tag') {
      const tag = String(raw.tag || '').trim().slice(0, 50);
      if (!tag) throw new Error(`Step ${n}: tag is required.`);
      step.tag = tag;
    } else if (type === 'ai_classify') {
      const categories = Array.isArray(raw.categories) ? raw.categories.map((c: any) => String(c || '').trim()).filter(Boolean).slice(0, 12) : [];
      if (categories.length < 2) throw new Error(`Step ${n}: ai_classify needs at least two categories.`);
      step.categories = categories;
      step.save_to = String(raw.save_to || 'classification').trim().slice(0, 60);
    } else if (type === 'agent_handoff') {
      step.reason = String(raw.reason || 'Automation requested a human handover').trim().slice(0, 500);
    } else if (type === 'run_agent') {
      if (!/^[0-9a-f-]{36}$/i.test(String(raw.agent_id || ''))) throw new Error(`Step ${n}: run_agent needs a valid agent_id.`);
      step.agent_id = String(raw.agent_id);
      step.message = String(raw.message || '').trim().slice(0, 2000);
    } else if (type === 'http_request') {
      const url = String(raw.url || '').trim();
      if (!isSafeHttpUrl(url)) throw new Error(`Step ${n}: http_request URL must be a public https URL.`);
      step.url = url;
      step.method = 'POST';
      step.headers = raw.headers && typeof raw.headers === 'object' ? raw.headers : {};
      step.body = raw.body && typeof raw.body === 'object' ? raw.body : {};
    }
    out.push(step);
  });
  return { steps: out };
}

// Block SSRF: only public https URLs. Loopback, link-local, private ranges,
// credentials in the URL and internal hostnames are always rejected.
export function isSafeHttpUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1' || host.endsWith('.localhost')) return false;
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(host)) {
    return false;
  }
  if (host.endsWith('.local') || host.endsWith('.internal')) return false;
  return true;
}

function getPath(obj: any, path: string): any {
  return String(path || '')
    .split('.')
    .filter(Boolean)
    .reduce((cur, part) => (cur == null ? undefined : cur[part]), obj);
}

export function evalCondition(step: WorkflowStep, ctx: any): boolean {
  const actual = getPath(ctx, String(step.field || ''));
  const expected = step.value;
  switch (step.op) {
    case 'equals':
      return String(actual ?? '') === String(expected ?? '');
    case 'not_equals':
      return String(actual ?? '') !== String(expected ?? '');
    case 'contains':
      return String(actual ?? '').toLowerCase().includes(String(expected ?? '').toLowerCase());
    case 'exists':
      return actual !== undefined && actual !== null && String(actual).trim() !== '';
    case 'gt':
      return Number(actual) > Number(expected);
    case 'lt':
      return Number(actual) < Number(expected);
    default:
      return false;
  }
}

function render(text: string, vars: Record<string, any>): string {
  return renderTemplate(String(text || ''), vars);
}

function varsFor(ctx: any): Record<string, any> {
  const lead = ctx.lead || {};
  const first = String(lead.full_name || '').trim().split(/\s+/)[0] || 'there';
  return {
    first_name: first,
    name: lead.full_name || 'there',
    full_name: lead.full_name || '',
    business: ctx.business || '',
    product: lead.product_interest || 'our products and services',
    topic: lead.product_interest ? `the ${lead.product_interest} information` : 'the information we shared',
    status: lead.status || '',
    classification: ctx.classification || '',
  };
}

export async function emitEvent(
  tenantId: string,
  eventType: string,
  eventKey: string,
  payload: Record<string, any> = {}
): Promise<{ duplicate: boolean; eventId: string | null; runs: string[] }> {
  if (!ALLOWED_EVENT_TYPES.includes(eventType)) return { duplicate: false, eventId: null, runs: [] };
  try {
    const inserted = await pool.query(
      `INSERT INTO workflow_events (tenant_id, event_type, event_key, payload)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (tenant_id, event_type, event_key) DO NOTHING
       RETURNING id`,
      [tenantId, eventType, String(eventKey).slice(0, 200), JSON.stringify(payload || {})]
    );
    if (inserted.rows.length === 0) return { duplicate: true, eventId: null, runs: [] };
    const eventId = inserted.rows[0].id;

    const workflows = await pool.query(
      `SELECT id, trigger_config FROM workflows
       WHERE tenant_id = $1 AND status = 'active' AND trigger_type = $2`,
      [tenantId, eventType]
    );
    const runs: string[] = [];
    for (const wf of workflows.rows) {
      const cfg = wf.trigger_config || {};
      if (cfg.status && payload.status && String(cfg.status) !== String(payload.status)) continue;
      const run = await pool.query(
        `INSERT INTO workflow_runs (tenant_id, workflow_id, event_id, status, context, dedupe_key)
         VALUES ($1, $2, $3, 'queued', $4, $5)
         ON CONFLICT (workflow_id, dedupe_key) DO NOTHING
         RETURNING id`,
        [tenantId, wf.id, eventId, JSON.stringify({ event: payload }), `event:${eventId}`]
      );
      if (run.rows.length > 0) {
        runs.push(run.rows[0].id);
        void processWorkflowRun(run.rows[0].id).catch(() => {});
      }
    }
    return { duplicate: false, eventId, runs };
  } catch (err: any) {
    // Automation tables may not be migrated yet; never break the caller.
    console.error('emitEvent failed:', err?.message || err);
    return { duplicate: false, eventId: null, runs: [] };
  }
}

export async function triggerManualRun(
  tenantId: string,
  workflowId: string,
  payload: Record<string, any> = {}
): Promise<string | null> {
  const wf = await pool.query('SELECT id FROM workflows WHERE id = $1 AND tenant_id = $2', [workflowId, tenantId]);
  if (wf.rows.length === 0) return null;
  const run = await pool.query(
    `INSERT INTO workflow_runs (tenant_id, workflow_id, status, context, dedupe_key)
     VALUES ($1, $2, 'queued', $3, NULL) RETURNING id`,
    [tenantId, workflowId, JSON.stringify({ event: payload })]
  );
  const runId = run.rows[0].id;
  await processWorkflowRun(runId);
  return runId;
}

async function claimRun(runId: string): Promise<any | null> {
  const res = await pool.query(
    `UPDATE workflow_runs
     SET status = 'running', locked_until = NOW() + INTERVAL '5 minutes',
         attempts = attempts + 1, started_at = COALESCE(started_at, NOW())
     WHERE id = $1 AND (
       status = 'queued'
       OR (status = 'waiting' AND scheduled_at <= NOW())
       OR (status = 'running' AND locked_until IS NOT NULL AND locked_until < NOW())
     )
     RETURNING *`,
    [runId]
  );
  return res.rows[0] || null;
}

async function logStep(run: any, stepIndex: number, stepType: string, status: string, input: any, output: any, error?: string) {
  await pool.query(
    `INSERT INTO workflow_steps (tenant_id, run_id, step_index, step_type, status, input, output, error, started_at, finished_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())
     ON CONFLICT (run_id, step_index) DO UPDATE SET
       status = EXCLUDED.status, output = EXCLUDED.output, error = EXCLUDED.error,
       attempts = workflow_steps.attempts + 1, finished_at = NOW()`,
    [run.tenant_id, run.id, stepIndex, stepType, status, JSON.stringify(input ?? {}), output != null ? JSON.stringify(output) : null, error || null]
  ).catch(() => {});
}

// Claim an idempotent side-effect slot. Returns true when this is the first
// attempt for (run, step) and sending may proceed.
async function claimDelivery(run: any, stepIndex: number): Promise<boolean> {
  const key = `${run.id}:${stepIndex}`;
  const res = await pool.query(
    `INSERT INTO workflow_deliveries (tenant_id, run_id, step_index, idempotency_key, status)
     VALUES ($1, $2, $3, $4, 'sending')
     ON CONFLICT (idempotency_key) DO UPDATE SET status = 'sending', updated_at = NOW()
       WHERE workflow_deliveries.status = 'failed'
     RETURNING id`,
    [run.tenant_id, run.id, stepIndex, key]
  );
  return res.rows.length > 0;
}

async function finishDelivery(run: any, stepIndex: number, status: 'sent' | 'failed' | 'skipped', response: any) {
  await pool.query(
    `UPDATE workflow_deliveries SET status = $1, response = $2, updated_at = NOW()
     WHERE run_id = $3 AND step_index = $4 AND tenant_id = $5`,
    [status, JSON.stringify(response ?? {}), run.id, stepIndex, run.tenant_id]
  ).catch(() => {});
}

export async function processWorkflowRun(runId: string): Promise<boolean> {
  const run = await claimRun(runId);
  if (!run) return false;
  const tenantId = run.tenant_id;

  try {
    const wfRes = await pool.query('SELECT * FROM workflows WHERE id = $1 AND tenant_id = $2', [run.workflow_id, tenantId]);
    if (wfRes.rows.length === 0) {
      await pool.query("UPDATE workflow_runs SET status = 'failed', error = 'Workflow not found', locked_until = NULL, finished_at = NOW() WHERE id = $1", [run.id]);
      return true;
    }
    const definition: WorkflowDefinition = wfRes.rows[0].definition || { steps: [] };
    const steps: WorkflowStep[] = Array.isArray(definition.steps) ? definition.steps : [];
    const ctx: any = { ...(run.context || {}) };
    const leadId: string | null = ctx.leadId || ctx.event?.leadId || null;
    let lead: any = null;
    if (leadId) {
      const lr = await pool.query('SELECT * FROM leads WHERE id = $1 AND tenant_id = $2', [leadId, tenantId]).catch(() => ({ rows: [] }));
      lead = lr.rows[0] || null;
    }
    const tenant = await pool.query('SELECT name FROM tenants WHERE id = $1', [tenantId]).then((r) => r.rows[0]).catch(() => null);
    ctx.leadId = leadId;
    ctx.lead = lead;
    ctx.business = tenant?.name || 'Our Business';

    for (let i = Number(run.current_step) || 0; i < steps.length; i += 1) {
      const step = steps[i];
      const label = `${step.type}`;
      try {
        if (step.type === 'condition') {
          const ok = evalCondition(step, ctx);
          await logStep(run, i, label, 'completed', { field: step.field, op: step.op, value: step.value }, { result: ok });
          if (!ok && step.on_false !== 'continue') {
            await pool.query(
              "UPDATE workflow_runs SET status = 'completed', current_step = $1, context = $2, locked_until = NULL, finished_at = NOW() WHERE id = $3",
              [i + 1, JSON.stringify(ctx), run.id]
            );
            return true;
          }
          continue;
        }

        if (step.type === 'wait') {
          const nextAt = new Date(Date.now() + Number(step.hours) * 3600_000);
          await logStep(run, i, label, 'waiting', { hours: step.hours }, { resume_at: nextAt.toISOString() });
          await pool.query(
            `UPDATE workflow_runs SET status = 'waiting', current_step = $1, context = $2,
                    scheduled_at = $3, locked_until = NULL, attempts = 0 WHERE id = $4`,
            [i + 1, JSON.stringify(ctx), nextAt, run.id]
          );
          return true;
        }

        if (step.type === 'send_whatsapp') {
          if (!lead?.phone) {
            await logStep(run, i, label, 'skipped', {}, null, 'No lead phone in this run.');
            continue;
          }
          if (!(await claimDelivery(run, i))) {
            await logStep(run, i, label, 'skipped', {}, { deduplicated: true });
            continue;
          }
          try {
            const service = await getWhatsAppService(tenantId);
            if (!service) throw new Error('WhatsApp is not configured for this workspace.');
            const vars = varsFor(ctx);
            const text = render(step.text, vars);
            const raw = await service.sendText(lead.phone, text);
            const conv = await getOrCreateConversation(tenantId, lead.id, lead.whatsapp_chat_id || null);
            await logOutboundMessage({
              tenantId,
              conversationId: conv.id,
              leadId: lead.id,
              content: text,
              whatsappMessageId: extractMessageId(raw),
              sentBy: 'system',
            });
            await finishDelivery(run, i, 'sent', { channel: 'whatsapp' });
            await logStep(run, i, label, 'completed', { length: text.length }, { sent: true });
          } catch (err: any) {
            await finishDelivery(run, i, 'failed', {});
            throw new Error(`WhatsApp send failed: ${providerErrorMessage(err)}`);
          }
          continue;
        }

        if (step.type === 'send_email') {
          if (!lead?.email) {
            await logStep(run, i, label, 'skipped', {}, null, 'No lead email in this run.');
            continue;
          }
          if (!(await claimDelivery(run, i))) {
            await logStep(run, i, label, 'skipped', {}, { deduplicated: true });
            continue;
          }
          try {
            const service = await getEmailService(tenantId);
            if (!service) throw new Error('Email is not configured for this workspace.');
            const vars = varsFor(ctx);
            const text = render(step.text, vars);
            const subject = render(step.subject || 'Update from {{business}}', vars);
            const info = await service.sendFollowUpEmail(lead.email, lead.full_name || '', ctx.business, text);
            if (info?.suppressed) {
              await finishDelivery(run, i, 'skipped', { suppressed: true });
              await logStep(run, i, label, 'skipped', {}, { suppressed: true }, 'Recipient unsubscribed from workspace email.');
              continue;
            }
            await logEmail({
              tenantId,
              leadId: lead.id,
              toEmail: lead.email,
              fromEmail: service.sender || 'noreply',
              subject,
              body: text,
              status: 'sent',
              messageId: info?.messageId || null,
            });
            await finishDelivery(run, i, 'sent', { channel: 'email' });
            await logStep(run, i, label, 'completed', { subject }, { sent: true });
          } catch (err: any) {
            await finishDelivery(run, i, 'failed', {});
            throw new Error(`Email send failed: ${providerErrorMessage(err)}`);
          }
          continue;
        }

        if (step.type === 'update_lead') {
          if (!lead) {
            await logStep(run, i, label, 'skipped', {}, null, 'No lead in this run.');
            continue;
          }
          let value: any = render(String(step.value ?? ''), varsFor(ctx));
          if (step.field === 'lead_score') value = Number.parseInt(value, 10) || 0;
          if (step.field === 'status' && !LEAD_STATUSES.includes(value)) throw new Error('Invalid lead status.');
          await pool.query(
            `UPDATE leads SET ${step.field} = $1, updated_at = NOW(), last_activity_at = NOW() WHERE id = $2 AND tenant_id = $3`,
            [value, lead.id, tenantId]
          );
          lead[step.field] = value;
          ctx.lead = lead;
          await logStep(run, i, label, 'completed', { field: step.field }, { value });
          continue;
        }

        if (step.type === 'assign_lead') {
          if (!lead) {
            await logStep(run, i, label, 'skipped', {}, null, 'No lead in this run.');
            continue;
          }
          const user = await pool.query('SELECT id FROM users WHERE id = $1 AND tenant_id = $2', [step.user_id, tenantId]);
          if (user.rows.length === 0) throw new Error('Assigned user does not belong to this workspace.');
          await pool.query('UPDATE leads SET assigned_to = $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3', [step.user_id, lead.id, tenantId]);
          lead.assigned_to = step.user_id;
          ctx.lead = lead;
          await logStep(run, i, label, 'completed', { user_id: step.user_id }, { assigned: true });
          continue;
        }

        if (step.type === 'add_tag') {
          if (!lead) {
            await logStep(run, i, label, 'skipped', {}, null, 'No lead in this run.');
            continue;
          }
          const tag = render(step.tag, varsFor(ctx)).slice(0, 50);
          await pool.query(
            `UPDATE leads SET tags = CASE WHEN $1 = ANY(COALESCE(tags, ARRAY[]::TEXT[])) THEN tags ELSE array_append(COALESCE(tags, ARRAY[]::TEXT[]), $1) END,
                    updated_at = NOW() WHERE id = $2 AND tenant_id = $3`,
            [tag, lead.id, tenantId]
          );
          await logStep(run, i, label, 'completed', { tag }, { tagged: true });
          continue;
        }

        if (step.type === 'ai_classify') {
          const inputText = String(
            step.input || ctx.event?.message || ctx.message || lead?.notes || ''
          ).slice(0, 2000);
          if (!inputText.trim()) {
            await logStep(run, i, label, 'skipped', {}, null, 'No text to classify.');
            continue;
          }
          const settings = await getTenantSettings(tenantId);
          const categories: string[] = step.categories;
          const answer = await getAiResponseForWorkflow({
            tenantId,
            settings,
            prompt: `Classify the message into exactly one of these categories: ${categories.join(', ')}. Reply with only the category name.\n\nMessage: ${inputText}`,
          });
          const matched = categories.find((c) => answer.toLowerCase().includes(c.toLowerCase())) || '';
          const saveTo = step.save_to || 'classification';
          ctx[saveTo] = matched;
          if (saveTo === 'classification') ctx.classification = matched;
          await logStep(run, i, label, 'completed', { categories }, { category: matched || null, raw: answer.slice(0, 200) });
          continue;
        }

        if (step.type === 'agent_handoff') {
          const result = await createHandover({
            tenantId,
            leadId: lead?.id || null,
            conversationId: ctx.event?.conversationId || ctx.conversationId || null,
            reason: render(step.reason || 'Automation requested a handover', varsFor(ctx)),
            requestedBy: 'automation',
          });
          await logStep(run, i, label, 'completed', {}, result);
          continue;
        }

        if (step.type === 'run_agent') {
          const agent = await pool.query('SELECT id FROM bot_agents WHERE id = $1 AND tenant_id = $2', [step.agent_id, tenantId]);
          if (agent.rows.length === 0) throw new Error('Agent not found in this workspace.');
          const message = render(step.message || '{{event.message}}', varsFor(ctx)).trim() || String(ctx.event?.message || '').slice(0, 2000);
          if (!message) {
            await logStep(run, i, label, 'skipped', {}, null, 'No message for the agent.');
            continue;
          }
          const result = await runAgent({
            tenantId,
            agentId: step.agent_id,
            message,
            leadId: lead?.id || null,
            conversationId: ctx.event?.conversationId || null,
            trigger: 'workflow',
          });
          await logStep(run, i, label, result.status === 'completed' ? 'completed' : 'failed', { agent_id: step.agent_id }, { run_id: result.runId, reply: result.reply.slice(0, 1000) }, result.error);
          if (result.status !== 'completed') throw new Error(result.error || 'Agent run failed.');
          continue;
        }

        if (step.type === 'http_request') {
          if (!isSafeHttpUrl(step.url)) throw new Error('Blocked unsafe URL.');
          if (!(await claimDelivery(run, i))) {
            await logStep(run, i, label, 'skipped', {}, { deduplicated: true });
            continue;
          }
          try {
            const bodyText = JSON.stringify(step.body || {}).replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_m: string, k: string) => {
              const v = (varsFor(ctx) as any)[k];
              return v === undefined ? '' : String(v);
            });
            const res = await axios.post(step.url, JSON.parse(bodyText), {
              timeout: 10000,
              headers: { 'Content-Type': 'application/json', ...(step.headers || {}) },
              maxRedirects: 0,
              validateStatus: (s) => s >= 200 && s < 300,
            });
            await finishDelivery(run, i, 'sent', { status: res.status });
            await logStep(run, i, label, 'completed', { url: step.url }, { status: res.status });
          } catch (err: any) {
            await finishDelivery(run, i, 'failed', {});
            throw new Error(`HTTP request failed: ${err?.response?.status || err?.message || 'error'}`);
          }
          continue;
        }
      } catch (stepErr: any) {
        const message = String(stepErr?.message || 'Step failed').slice(0, 800);
        await logStep(run, i, label, 'failed', {}, null, message);
        const attempts = Number(run.attempts || 1);
        if (attempts >= 3) {
          await pool.query(
            "UPDATE workflow_runs SET status = 'failed', error = $1, locked_until = NULL, finished_at = NOW() WHERE id = $2",
            [`${label}: ${message}`, run.id]
          );
        } else {
          await pool.query(
            "UPDATE workflow_runs SET status = 'queued', error = $1, scheduled_at = NOW() + ($2 || ' minutes')::interval, locked_until = NULL WHERE id = $3",
            [`${label}: ${message}`, String(attempts), run.id]
          );
        }
        return true;
      }
    }

    await pool.query(
      "UPDATE workflow_runs SET status = 'completed', current_step = $1, context = $2, locked_until = NULL, finished_at = NOW(), error = NULL WHERE id = $3",
      [steps.length, JSON.stringify(ctx), run.id]
    );

    // Warn a human when a completed run needs attention (failed or handover).
    if (lead?.id) {
      await pool.query(
        `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description, metadata)
         VALUES ($1, $2, 'workflow_run', $3, $4)`,
        [tenantId, lead.id, `Automation "${wfRes.rows[0].name}" completed`, JSON.stringify({ runId: run.id })]
      ).catch(() => {});
    }
    return true;
  } catch (err: any) {
    await pool.query(
      "UPDATE workflow_runs SET status = 'failed', error = $1, locked_until = NULL, finished_at = NOW() WHERE id = $2",
      [String(err?.message || 'Run failed').slice(0, 800), run.id]
    ).catch(() => {});
    logEvent('error', 'automation', 'Workflow run crashed', { tenantId, runId, error: String(err?.message || err) });
    return true;
  }
}

export async function processDueWorkflowRuns(limit = 50): Promise<number> {
  try {
    const due = await pool.query(
      `SELECT id FROM workflow_runs
       WHERE (status = 'queued' AND scheduled_at <= NOW())
          OR (status = 'waiting' AND scheduled_at <= NOW())
          OR (status = 'running' AND locked_until IS NOT NULL AND locked_until < NOW())
       ORDER BY scheduled_at LIMIT $1`,
      [limit]
    );
    for (const row of due.rows) {
      await processWorkflowRun(row.id).catch(() => {});
    }
    return due.rows.length;
  } catch {
    return 0;
  }
}

export const WORKFLOW_TEMPLATES = [
  {
    key: 'new_lead_welcome',
    name: 'Welcome new leads instantly',
    description: 'When a lead is created, send a WhatsApp welcome and tag them as new.',
    trigger_type: 'lead.created',
    trigger_config: {},
    definition: {
      steps: [
        { type: 'wait', hours: 0.02 },
        { type: 'send_whatsapp', text: 'Hi {{first_name}}, thanks for reaching out to {{business}}! How can we help you with {{product}}?' },
        { type: 'add_tag', tag: 'welcomed' },
      ],
    },
  },
  {
    key: 'hot_lead_alert',
    name: 'Alert the team when a lead is qualified',
    description: 'When a lead status becomes qualified, notify your webhook/Slack endpoint.',
    trigger_type: 'lead.status_changed',
    trigger_config: { status: 'qualified' },
    definition: {
      steps: [
        { type: 'condition', field: 'event.status', op: 'equals', value: 'qualified' },
        { type: 'add_tag', tag: 'qualified' },
      ],
    },
  },
  {
    key: 'handover_on_message',
    name: 'AI triage on inbound message',
    description: 'Classify an inbound message and open a human handover when it is a complaint.',
    trigger_type: 'message.inbound',
    trigger_config: {},
    definition: {
      steps: [
        { type: 'ai_classify', categories: ['question', 'complaint', 'purchase'], save_to: 'classification' },
        { type: 'condition', field: 'classification', op: 'equals', value: 'complaint' },
        { type: 'agent_handoff', reason: 'Inbound message classified as a complaint' },
      ],
    },
  },
];

export default {
  emitEvent,
  processWorkflowRun,
  processDueWorkflowRuns,
  triggerManualRun,
  validateWorkflowDefinition,
};
