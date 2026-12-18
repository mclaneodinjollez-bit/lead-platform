import { Queue, Worker, Job } from 'bullmq';
import IORedis from 'ioredis';
import pool from '../db/connection';
import { getWhatsAppService, extractMessageId, providerErrorMessage } from './whatsapp-client';
import { getEmailService } from './email';
import { getSmsService } from './sms';
import { getTenantSettings } from './tenant-settings';
import { getOrCreateConversation, logOutboundMessage, logEmail } from './delivery';
import { renderTemplate } from '../utils/templates';

// Redis is optional. Without it (or when it is unreachable), the database is
// scanned for due follow-ups by the minute timer, cron endpoint or API requests.
const redisUrl = process.env.REDIS_URL || '';
let connection: IORedis | null = null;
let queue: Queue | null = null;
if (redisUrl) {
  connection = new IORedis(redisUrl, {
    maxRetriesPerRequest: null,
    lazyConnect: true,
    retryStrategy: (times) => Math.min(times * 500, 5000),
  });
  connection.on('error', (err) => console.error('Redis connection error:', err.message));
  queue = new Queue('followups', { connection });
}

export const followupQueue = queue;
export const redisEnabled = Boolean(queue);

export const DEFAULT_FOLLOWUP_TEMPLATES = [
  'Hi {first_name}, just checking in about {topic}. Do you have any questions, or would you like to take the next step?',
  'Hi {first_name}, have you had a chance to look over the information we shared about {topic}? I\'m happy to help with anything you need.',
  'Hi {first_name}, I wanted to follow up one more time about {topic}. Let me know if you\'d like to proceed or if you have any questions.',
  'Hi {first_name}, just a quick follow-up about {topic}. Is there anything I can help you with?',
];

export function defaultTemplateFor(followupNumber: number): string {
  const index = Math.min(Math.max((Number(followupNumber) || 1) - 1, 0), DEFAULT_FOLLOWUP_TEMPLATES.length - 1);
  return DEFAULT_FOLLOWUP_TEMPLATES[index];
}

export type FollowUpChannel = 'whatsapp' | 'email' | 'sms' | 'both';

export interface FollowUpRules {
  first_hours: number;
  second_days: number;
  third_days: number;
  max_followups: number;
  stop_on_reply: boolean;
  channel: FollowUpChannel;
  whatsapp_template_name: string;
}

function clampInt(value: any, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

export function normalizeFollowUpRules(raw: any): FollowUpRules {
  const source = raw && typeof raw === 'object' ? raw : {};
  const channel = ['whatsapp', 'email', 'sms', 'both'].includes(source.channel) ? source.channel : 'whatsapp';
  return {
    first_hours: clampInt(source.first_hours, 24, 1, 720),
    second_days: clampInt(source.second_days, 3, 1, 365),
    third_days: clampInt(source.third_days, 7, 1, 365),
    // There are three scheduled points; max_followups lets a business send fewer.
    max_followups: clampInt(source.max_followups, 3, 0, 3),
    stop_on_reply: source.stop_on_reply === undefined ? true : source.stop_on_reply !== false,
    channel: channel as FollowUpChannel,
    whatsapp_template_name: typeof source.whatsapp_template_name === 'string'
      ? source.whatsapp_template_name.trim().slice(0, 100)
      : '',
  };
}

// Schedule a follow-up job in BullMQ. Without Redis the database scan picks it up.
export async function scheduleFollowUp(followUpId: string, scheduledAt: Date) {
  if (!queue) return;
  try {
    const delay = Math.max(0, scheduledAt.getTime() - Date.now());
    const jobId = `followup-${followUpId}-${scheduledAt.getTime()}`;
    // Never let an unreachable Redis stall a webhook or API request. The database
    // scan still picks the row up because it remains 'pending' in PostgreSQL.
    await Promise.race([
      queue.add(
        'process-followup',
        { followUpId },
        { delay, jobId, removeOnComplete: true, removeOnFail: true, attempts: 1 }
      ),
      new Promise((_, reject) => setTimeout(() => reject(new Error('queue timeout')), 3000)),
    ]);
  } catch (err: any) {
    console.error('Could not queue follow-up:', err?.message || err);
  }
}

// Cancel any open follow-ups for a lead and create a fresh schedule. This keeps
// re-sending requirements idempotent instead of piling up duplicate follow-ups.
export async function scheduleLeadFollowUps(
  tenantId: string,
  leadId: string,
  passedSettings?: any
) {
  const settings = passedSettings || await getTenantSettings(tenantId);
  const rules = normalizeFollowUpRules(settings?.followup_rules);
  const count = Math.min(Math.max(rules.max_followups, 0), 3);
  // Always follow the business's configured follow-up channel. The channel used
  // to send the requirements (email, WhatsApp, etc.) does not override it.
  const channel: FollowUpChannel = rules.channel;

  const client = await pool.connect();
  const rows: any[] = [];
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE follow_ups SET status = 'cancelled', locked_until = NULL, updated_at = NOW()
       WHERE lead_id = $1 AND tenant_id = $2 AND status IN ('pending', 'processing')`,
      [leadId, tenantId]
    );

    if (count > 0) {
      const now = Date.now();
      const times = [
        new Date(now + rules.first_hours * 3600000),
        new Date(now + rules.second_days * 86400000),
        new Date(now + rules.third_days * 86400000),
      ].slice(0, count);

      for (let i = 0; i < times.length; i += 1) {
        const num = i + 1;
        const inserted = await client.query(
          `INSERT INTO follow_ups (tenant_id, lead_id, followup_number, scheduled_at, channel, message_template, status, attempts)
           VALUES ($1, $2, $3, $4, $5, $6, 'pending', 0) RETURNING *`,
          [tenantId, leadId, num, times[i], channel, defaultTemplateFor(num)]
        );
        rows.push(inserted.rows[0]);
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  for (const row of rows) {
    await scheduleFollowUp(row.id, new Date(row.scheduled_at));
  }
  return rows;
}

async function claimFollowUp(followUpId: string) {
  const result = await pool.query(
    `UPDATE follow_ups
     SET status = 'processing', locked_until = NOW() + INTERVAL '5 minutes',
         attempts = COALESCE(attempts, 0) + 1, updated_at = NOW()
     WHERE id = $1 AND (
       (status = 'pending' AND scheduled_at <= NOW() + INTERVAL '10 seconds')
       OR (status = 'processing' AND locked_until IS NOT NULL AND locked_until < NOW())
     )
     RETURNING *`,
    [followUpId]
  );
  return result.rows[0] || null;
}

async function finishSkipped(fu: any, reason: string) {
  await pool.query(
    `UPDATE follow_ups SET status = 'skipped', error_message = $1, locked_until = NULL, updated_at = NOW() WHERE id = $2`,
    [reason, fu.id]
  );
}

async function cancelOtherPending(tenantId: string, leadId: string, exceptId: string) {
  await pool.query(
    `UPDATE follow_ups SET status = 'cancelled', locked_until = NULL, updated_at = NOW()
     WHERE lead_id = $1 AND tenant_id = $2 AND status = 'pending' AND id <> $3`,
    [leadId, tenantId, exceptId]
  );
}

async function retryOrFail(fu: any, errors: string[]) {
  const attempts = Number(fu.attempts || 1);
  const message = (errors.filter(Boolean).join('; ') || 'Delivery failed').slice(0, 1000);
  if (attempts >= 3) {
    await pool.query(
      `UPDATE follow_ups SET status = 'failed', error_message = $1, locked_until = NULL, updated_at = NOW() WHERE id = $2`,
      [message, fu.id]
    );
    return;
  }
  const minutes = attempts === 1 ? 5 : 15;
  const retryAt = new Date(Date.now() + minutes * 60_000);
  await pool.query(
    `UPDATE follow_ups SET status = 'pending', scheduled_at = $1, error_message = $2, locked_until = NULL, updated_at = NOW() WHERE id = $3`,
    [retryAt, message, fu.id]
  );
  await scheduleFollowUp(fu.id, retryAt);
}

export function buildFollowUpMessage(fu: any, lead: any, businessName: string): string {
  const raw = String(fu.message_template || '').trim();
  const legacyPlaceholder = /^Follow-up #\d+ for /i.test(raw);
  const template = raw && !legacyPlaceholder ? raw : defaultTemplateFor(fu.followup_number);
  const fullName = String(lead.full_name || '').trim();
  const firstName = fullName ? fullName.split(/\s+/)[0] : 'there';
  const product = String(lead.product_interest || '').trim();
  return renderTemplate(template, {
    first_name: firstName,
    name: fullName || 'there',
    full_name: fullName || 'there',
    business: businessName,
    product: product || 'our products and services',
    topic: product ? `the ${product} information` : 'the information we shared',
  });
}

// Process a claimed follow-up.
export async function processFollowUp(followUpId: string): Promise<boolean> {
  const fu = await claimFollowUp(followUpId);
  if (!fu) return false;

  try {
    const leadRes = await pool.query('SELECT * FROM leads WHERE id = $1 AND tenant_id = $2', [fu.lead_id, fu.tenant_id]);
    if (leadRes.rows.length === 0) {
      await finishSkipped(fu, 'Lead no longer exists.');
      return true;
    }
    const lead = leadRes.rows[0];

    if (lead.opted_out || ['acquired', 'lost', 'not_interested', 'unqualified', 'opted_out'].includes(lead.status)) {
      await finishSkipped(fu, 'Lead opted out or is already closed.');
      return true;
    }

    const settings = await getTenantSettings(fu.tenant_id);
    const rules = normalizeFollowUpRules(settings?.followup_rules);

    const convRes = await pool.query(
      'SELECT * FROM conversations WHERE lead_id = $1 AND tenant_id = $2 ORDER BY created_at DESC LIMIT 1',
      [fu.lead_id, fu.tenant_id]
    );
    const latestConv = convRes.rows[0] || null;
    if (latestConv && latestConv.status === 'human') {
      await finishSkipped(fu, 'Conversation is being handled by a human.');
      await cancelOtherPending(fu.tenant_id, fu.lead_id, fu.id);
      return true;
    }

    if (rules.stop_on_reply) {
      // Do not talk over an unanswered inbound message.
      const lastMsg = await pool.query(
        `SELECT direction FROM messages WHERE lead_id = $1 AND tenant_id = $2
         ORDER BY created_at DESC, id DESC LIMIT 1`,
        [fu.lead_id, fu.tenant_id]
      );
      if (lastMsg.rows[0]?.direction === 'inbound') {
        await finishSkipped(fu, 'Lead replied, so follow-ups are stopped.');
        await cancelOtherPending(fu.tenant_id, fu.lead_id, fu.id);
        return true;
      }

      // If the lead replied after this follow-up sequence was scheduled, they are
      // already engaged. Stop the remaining scheduled nudges instead of sending
      // automated messages into an active conversation.
      const replied = await pool.query(
        `SELECT 1 FROM messages
         WHERE lead_id = $1 AND tenant_id = $2 AND direction = 'inbound' AND created_at > $3
         LIMIT 1`,
        [fu.lead_id, fu.tenant_id, fu.created_at]
      );
      if (replied.rows.length > 0) {
        await finishSkipped(fu, 'Lead replied after this follow-up was scheduled.');
        await cancelOtherPending(fu.tenant_id, fu.lead_id, fu.id);
        return true;
      }
    }

    const tenantRes = await pool.query('SELECT name FROM tenants WHERE id = $1', [fu.tenant_id]);
    const businessName = tenantRes.rows[0]?.name || 'Our Business';
    const message = buildFollowUpMessage(fu, lead, businessName);

    const errors: string[] = [];
    const sentChannels: string[] = [];
    const attempted = new Set<string>();

    const tryChannel = async (channel: string): Promise<boolean> => {
      if (attempted.has(channel)) return false;
      attempted.add(channel);

      if (channel === 'whatsapp') {
        const service = await getWhatsAppService(fu.tenant_id);
        if (!service) {
          errors.push('WhatsApp: not configured');
          return false;
        }
        if (!lead.phone) {
          errors.push('WhatsApp: lead has no phone number');
          return false;
        }
        try {
          let raw: any;
          const templateName = rules.whatsapp_template_name;
          const firstName = String(lead.full_name || '').trim().split(/\s+/)[0] || 'there';
          const sendApprovedTemplate = () => service.sendTemplate(lead.phone, templateName, { '1': firstName });

          // Meta only allows free-form text inside the 24-hour customer service window.
          // Business-initiated follow-ups outside that window must use an approved template.
          const inboundRes = await pool.query(
            `SELECT created_at FROM messages
             WHERE lead_id = $1 AND tenant_id = $2 AND direction = 'inbound'
             ORDER BY created_at DESC LIMIT 1`,
            [lead.id, fu.tenant_id]
          );
          const lastInbound = inboundRes.rows[0]?.created_at ? new Date(inboundRes.rows[0].created_at) : null;
          const outsideWindow = !lastInbound || Date.now() - lastInbound.getTime() > 23.5 * 3600 * 1000;

          if (service.providerName === 'meta_cloud' && templateName && outsideWindow) {
            raw = await sendApprovedTemplate();
          } else {
            try {
              raw = await service.sendText(lead.phone, message);
            } catch (textErr: any) {
              if (service.providerName === 'meta_cloud' && templateName) {
                raw = await sendApprovedTemplate();
              } else {
                throw textErr;
              }
            }
          }
          const conv = await getOrCreateConversation(
            fu.tenant_id,
            lead.id,
            lead.whatsapp_chat_id || latestConv?.whatsapp_chat_id || null
          );
          await logOutboundMessage({
            tenantId: fu.tenant_id,
            conversationId: conv.id,
            leadId: lead.id,
            content: message,
            whatsappMessageId: extractMessageId(raw),
            sentBy: 'system',
          });
          return true;
        } catch (err: any) {
          errors.push(`WhatsApp: ${providerErrorMessage(err)}`);
          return false;
        }
      }

      if (channel === 'email') {
        const service = await getEmailService(fu.tenant_id);
        if (!service) {
          errors.push('Email: not configured');
          return false;
        }
        if (!lead.email) {
          errors.push('Email: lead has no email address');
          return false;
        }
        try {
          const info = await service.sendFollowUpEmail(lead.email, lead.full_name || '', businessName, message);
          if (info?.suppressed) {
            errors.push('Email: lead unsubscribed from workspace email');
            return false;
          }
          await logEmail({
            tenantId: fu.tenant_id,
            leadId: lead.id,
            toEmail: lead.email,
            fromEmail: service.sender || 'noreply',
            subject: `Follow-up - ${businessName}`,
            body: message,
            status: 'sent',
            messageId: info?.messageId || null,
          });
          return true;
        } catch (err: any) {
          errors.push(`Email: ${providerErrorMessage(err)}`);
          return false;
        }
      }

      if (channel === 'sms') {
        const service = await getSmsService(fu.tenant_id);
        if (!service) {
          errors.push('SMS: not configured');
          return false;
        }
        if (!lead.phone) {
          errors.push('SMS: lead has no phone number');
          return false;
        }
        try {
          await service.send(lead.phone, message);
          return true;
        } catch (err: any) {
          errors.push(`SMS: ${providerErrorMessage(err)}`);
          return false;
        }
      }

      return false;
    };

    const preferred = fu.channel || rules.channel || 'whatsapp';
    const primaryChannels: string[] = preferred === 'both' ? ['whatsapp', 'email'] : [preferred];
    for (const ch of primaryChannels) {
      if (await tryChannel(ch)) sentChannels.push(ch);
    }
    // For a single chosen channel, fall back to other configured channels when it fails.
    if (sentChannels.length === 0) {
      for (const ch of ['whatsapp', 'email', 'sms']) {
        if (primaryChannels.includes(ch)) continue;
        if (await tryChannel(ch)) {
          sentChannels.push(ch);
          break;
        }
      }
    }

    if (sentChannels.length > 0) {
      const warning = errors.length > 0 ? errors.join('; ').slice(0, 1000) : null;
      await pool.query(
        `UPDATE follow_ups SET status = 'sent', sent_at = NOW(), error_message = $1, locked_until = NULL, updated_at = NOW() WHERE id = $2`,
        [warning, fu.id]
      );
      await pool.query(
        `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description)
         VALUES ($1, $2, 'followup_sent', $3)`,
        [fu.tenant_id, fu.lead_id, `Follow-up #${fu.followup_number} sent via ${sentChannels.join(' and ')}`]
      );
      await pool.query(
        `UPDATE leads SET status = CASE WHEN status = 'requirements_sent' THEN 'follow_up' ELSE status END,
                last_activity_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [fu.lead_id, fu.tenant_id]
      );
    } else {
      await retryOrFail(fu, errors);
    }
    return true;
  } catch (err: any) {
    console.error(`Follow-up ${followUpId} error:`, err?.message || err);
    await retryOrFail(fu, [providerErrorMessage(err)]).catch(() => {});
    return true;
  }
}

// Send every follow-up that is due now (or whose claim lock expired).
export async function processDueFollowUps(limit = 50): Promise<number> {
  const result = await pool.query(
    `SELECT id FROM follow_ups
     WHERE (status = 'pending' AND scheduled_at <= NOW())
        OR (status = 'processing' AND locked_until IS NOT NULL AND locked_until < NOW())
     ORDER BY scheduled_at LIMIT $1`,
    [limit]
  );
  for (const row of result.rows) {
    try {
      await processFollowUp(row.id);
    } catch (err) {
      console.error(`Follow-up ${row.id} failed:`, err);
    }
  }
  return result.rows.length;
}

// Worker to process follow-ups when Redis is available.
export function startFollowUpWorker() {
  if (!queue || !connection) return null;
  const worker = new Worker('followups', async (job: Job) => {
    await processFollowUp(job.data.followUpId);
  }, { connection, concurrency: 5 });

  worker.on('completed', (job) => {
    console.log(`Follow-up job ${job.id} completed`);
  });
  worker.on('failed', (job, err) => {
    console.error(`Follow-up job ${job?.id} failed:`, err.message);
  });
  worker.on('error', (err) => {
    console.error('Follow-up worker error:', err.message);
  });
  return worker;
}

// Load pending follow-ups on startup.
export async function loadPendingFollowUps() {
  if (!queue) {
    await processDueFollowUps();
    return;
  }
  const result = await pool.query(
    "SELECT id, scheduled_at FROM follow_ups WHERE status = 'pending' ORDER BY scheduled_at"
  );
  for (const row of result.rows) {
    await scheduleFollowUp(row.id, new Date(row.scheduled_at));
  }
  console.log(`Loaded ${result.rows.length} pending follow-ups`);
}

export default {
  followupQueue,
  scheduleFollowUp,
  scheduleLeadFollowUps,
  processFollowUp,
  processDueFollowUps,
  startFollowUpWorker,
  loadPendingFollowUps,
};
