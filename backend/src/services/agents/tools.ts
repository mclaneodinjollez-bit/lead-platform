import { z } from 'zod';
import pool from '../../db/connection';

// Stage 2: agent tool registry.
// Default-deny: a tool is only callable when (a) it exists in this registry
// AND (b) the agent has an enabled row in `agent_tools` for it. Every execution
// is validated by the tool's zod schema and writes an `agent_actions` row via
// the runtime. Tools only ever act with the tenant/lead from the run context.

export type ToolSideEffect = 'none' | 'write' | 'send';

export interface ToolContext {
  tenantId: string;
  agentId: string;
  runId: string;
  userId?: string | null;
  leadId?: string | null;
  conversationId?: string | null;
  settings?: any;
}

export interface AgentTool {
  name: string;
  description: string;
  sideEffect: ToolSideEffect;
  parameters: Record<string, any>; // JSON Schema for the model
  schema: z.ZodTypeAny;
  execute: (ctx: ToolContext, args: any) => Promise<any>;
}

function jsonSchema(properties: Record<string, any>, required: string[] = []): Record<string, any> {
  return { type: 'object', properties, required, additionalProperties: false };
}

export const AGENT_TOOLS: Record<string, AgentTool> = {};

function registerTool(tool: AgentTool) {
  AGENT_TOOLS[tool.name] = tool;
}

registerTool({
  name: 'search_knowledge',
  description: 'Search the approved business knowledge base and return relevant snippets with titles.',
  sideEffect: 'none',
  parameters: jsonSchema(
    { query: { type: 'string', description: 'What to look up in the knowledge base' } },
    ['query']
  ),
  schema: z.object({ query: z.string().trim().min(2).max(500) }),
  async execute(ctx, args) {
    const { retrieveKnowledge } = await import('../knowledge-retrieval');
    const hits = await retrieveKnowledge(ctx.tenantId, args.query, { topK: 4, maxChars: 4000, settings: ctx.settings });
    return {
      results: hits.map((h) => ({ title: h.title, content: h.content.slice(0, 1200), score: Math.round(h.score * 1000) / 1000 })),
    };
  },
});

registerTool({
  name: 'get_lead',
  description: 'Read the profile of the lead in this conversation.',
  sideEffect: 'none',
  parameters: jsonSchema({}),
  schema: z.object({}).strict(),
  async execute(ctx) {
    if (!ctx.leadId) return { lead: null, note: 'No lead attached to this run.' };
    const res = await pool.query(
      `SELECT id, full_name, email, location, product_interest, status, lead_score, tags, notes, custom_data
       FROM leads WHERE id = $1 AND tenant_id = $2`,
      [ctx.leadId, ctx.tenantId]
    );
    return { lead: res.rows[0] || null };
  },
});

registerTool({
  name: 'get_requirements',
  description: 'List the active requirement/document items the business can send to leads.',
  sideEffect: 'none',
  parameters: jsonSchema(
    { query: { type: 'string', description: 'Optional keyword to filter requirements' } },
    []
  ),
  schema: z.object({ query: z.string().trim().max(200).optional() }),
  async execute(ctx, args) {
    const like = args.query ? `%${args.query}%` : null;
    const res = await pool.query(
      `SELECT id, title, description, category, external_link
       FROM requirements
       WHERE tenant_id = $1 AND is_active = true
         AND ($2::text IS NULL OR title ILIKE $2 OR COALESCE(description, '') ILIKE $2)
       ORDER BY sort_order, created_at LIMIT 20`,
      [ctx.tenantId, like]
    );
    return { requirements: res.rows };
  },
});

registerTool({
  name: 'update_lead_field',
  description: 'Update a whitelisted field on the lead in this conversation (name, email, location, product interest, notes or score).',
  sideEffect: 'write',
  parameters: jsonSchema(
    {
      field: {
        type: 'string',
        enum: ['full_name', 'email', 'location', 'product_interest', 'notes', 'lead_score'],
      },
      value: { type: 'string', description: 'New value for the field' },
    },
    ['field', 'value']
  ),
  schema: z.object({
    field: z.enum(['full_name', 'email', 'location', 'product_interest', 'notes', 'lead_score']),
    value: z.string().trim().max(2000),
  }),
  async execute(ctx, args) {
    if (!ctx.leadId) throw new Error('No lead attached to this run.');
    let value: any = args.value || null;
    if (args.field === 'email') {
      const email = String(args.value || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Not a valid email address.');
      value = email;
    }
    if (args.field === 'lead_score') {
      const n = Number.parseInt(String(args.value), 10);
      if (!Number.isFinite(n) || n < 0 || n > 1000) throw new Error('Lead score must be 0–1000.');
      value = n;
    }
    const res = await pool.query(
      `UPDATE leads SET ${args.field} = $1, updated_at = NOW(), last_activity_at = NOW()
       WHERE id = $2 AND tenant_id = $3 RETURNING id, ${args.field}`,
      [value, ctx.leadId, ctx.tenantId]
    );
    if (res.rows.length === 0) throw new Error('Lead not found.');
    await pool.query(
      `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description, metadata)
       VALUES ($1, $2, 'agent_updated', $3, $4)`,
      [ctx.tenantId, ctx.leadId, `Agent updated ${args.field.replace(/_/g, ' ')}`, JSON.stringify({ field: args.field, agentId: ctx.agentId })]
    ).catch(() => {});
    return { updated: true, field: args.field, value };
  },
});

registerTool({
  name: 'schedule_followup',
  description: 'Schedule one follow-up message to the lead after a delay (hours), replacing nothing else.',
  sideEffect: 'write',
  parameters: jsonSchema(
    {
      delay_hours: { type: 'number', description: 'Hours from now to send (1 to 168)' },
      message: { type: 'string', description: 'Follow-up message template; supports {first_name}' },
    },
    ['delay_hours', 'message']
  ),
  schema: z.object({
    delay_hours: z.number().min(1).max(168),
    message: z.string().trim().min(5).max(2000),
  }),
  async execute(ctx, args) {
    if (!ctx.leadId) throw new Error('No lead attached to this run.');
    const lead = await pool.query('SELECT id, opted_out FROM leads WHERE id = $1 AND tenant_id = $2', [ctx.leadId, ctx.tenantId]);
    if (lead.rows.length === 0) throw new Error('Lead not found.');
    if (lead.rows[0].opted_out) throw new Error('Lead has opted out; no follow-up can be scheduled.');
    const countRes = await pool.query(
      'SELECT COALESCE(MAX(followup_number), 0)::int AS n FROM follow_ups WHERE lead_id = $1 AND tenant_id = $2',
      [ctx.leadId, ctx.tenantId]
    );
    const nextNumber = Math.min((countRes.rows[0]?.n || 0) + 1, 99);
    const scheduledAt = new Date(Date.now() + args.delay_hours * 3600_000);
    const inserted = await pool.query(
      `INSERT INTO follow_ups (tenant_id, lead_id, followup_number, scheduled_at, channel, message_template, status, attempts)
       VALUES ($1, $2, $3, $4, 'whatsapp', $5, 'pending', 0) RETURNING id, scheduled_at`,
      [ctx.tenantId, ctx.leadId, nextNumber, scheduledAt, args.message]
    );
    try {
      const { scheduleFollowUp } = await import('../followup');
      await scheduleFollowUp(inserted.rows[0].id, scheduledAt);
    } catch {
      // DB scan picks it up when Redis is unavailable.
    }
    return { scheduled: true, followup_id: inserted.rows[0].id, scheduled_at: inserted.rows[0].scheduled_at };
  },
});

registerTool({
  name: 'request_human',
  description: 'Hand the conversation to a human team member and open a handover request.',
  sideEffect: 'write',
  parameters: jsonSchema(
    { reason: { type: 'string', description: 'Short reason the lead needs a human' } },
    ['reason']
  ),
  schema: z.object({ reason: z.string().trim().min(3).max(500) }),
  async execute(ctx, args) {
    const result = await createHandover({
      tenantId: ctx.tenantId,
      leadId: ctx.leadId || null,
      conversationId: ctx.conversationId || null,
      agentId: ctx.agentId,
      runId: ctx.runId,
      reason: args.reason,
    });
    return result;
  },
});

// Shared handover creator (used by tools, runtime heuristics and API).
export async function createHandover(input: {
  tenantId: string;
  leadId?: string | null;
  conversationId?: string | null;
  agentId?: string | null;
  runId?: string | null;
  reason: string;
  requestedBy?: string;
}): Promise<{ handover_id: string; conversation_status: string }> {
  const existing = await pool.query(
    `SELECT id FROM handover_requests
     WHERE tenant_id = $1 AND status IN ('open', 'assigned')
       AND ($2::uuid IS NULL OR conversation_id = $2)
     ORDER BY created_at DESC LIMIT 1`,
    [input.tenantId, input.conversationId || null]
  );
  if (existing.rows.length > 0) {
    if (input.conversationId) {
      await pool.query("UPDATE conversations SET status = 'human', updated_at = NOW() WHERE id = $1 AND tenant_id = $2", [
        input.conversationId,
        input.tenantId,
      ]);
    }
    return { handover_id: existing.rows[0].id, conversation_status: 'human' };
  }
  const res = await pool.query(
    `INSERT INTO handover_requests (tenant_id, lead_id, conversation_id, agent_id, run_id, reason, requested_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [
      input.tenantId,
      input.leadId || null,
      input.conversationId || null,
      input.agentId || null,
      input.runId || null,
      input.reason.slice(0, 1000),
      input.requestedBy || 'agent',
    ]
  );
  if (input.conversationId) {
    await pool.query("UPDATE conversations SET status = 'human', updated_at = NOW() WHERE id = $1 AND tenant_id = $2", [
      input.conversationId,
      input.tenantId,
    ]);
  }
  return { handover_id: res.rows[0].id, conversation_status: 'human' };
}

export function toolCatalogue() {
  return Object.values(AGENT_TOOLS).map((t) => ({
    name: t.name,
    description: t.description,
    sideEffect: t.sideEffect,
    parameters: t.parameters,
  }));
}

// All tools for an agent with their enabled flag (default false).
export async function getAgentTools(tenantId: string, agentId: string) {
  const rows = await pool.query('SELECT tool_name, enabled, config FROM agent_tools WHERE tenant_id = $1 AND agent_id = $2', [
    tenantId,
    agentId,
  ]);
  const byName = new Map(rows.rows.map((r: any) => [r.tool_name, r]));
  return toolCatalogue().map((t) => {
    const row: any = byName.get(t.name);
    return {
      ...t,
      enabled: Boolean(row?.enabled),
      config: row?.config || {},
    };
  });
}

// Only tools that exist in the registry AND are enabled for the agent.
export async function getEnabledTools(tenantId: string, agentId: string): Promise<AgentTool[]> {
  const rows = await pool.query(
    'SELECT tool_name FROM agent_tools WHERE tenant_id = $1 AND agent_id = $2 AND enabled = true',
    [tenantId, agentId]
  );
  return rows.rows.map((r: any) => AGENT_TOOLS[r.tool_name]).filter(Boolean);
}

export async function isToolAllowed(tenantId: string, agentId: string, toolName: string): Promise<boolean> {
  if (!AGENT_TOOLS[toolName]) return false;
  const res = await pool.query(
    'SELECT 1 FROM agent_tools WHERE tenant_id = $1 AND agent_id = $2 AND tool_name = $3 AND enabled = true LIMIT 1',
    [tenantId, agentId, toolName]
  );
  return res.rows.length > 0;
}

export function parseToolArguments(raw: unknown): Record<string, any> | null {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, any>;
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start === -1 || end <= start) return null;
    try {
      const parsed = JSON.parse(raw.slice(start, end + 1));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
}
