import { Queue, Worker, Job } from 'bullmq';
import IORedis from 'ioredis';
import pool from '../db/connection';
import { getWhatsAppService } from './whatsapp';
import { getEmailService } from './email';
import { getSmsService } from './sms';
import { getTenantSettings } from '../routes/settings';

// Redis is optional. Without it, the database is scanned for due follow-ups.
const redisUrl = process.env.REDIS_URL || '';
let connection: IORedis | null = null;
let queue: Queue | null = null;
if (redisUrl) {
  connection = new IORedis(redisUrl, { maxRetriesPerRequest: null });
  queue = new Queue('followups', { connection });
}

export const followupQueue = queue;

// Schedule a follow-up job
export async function scheduleFollowUp(followUpId: string, scheduledAt: Date) {
  if (!queue) return; // The row is already saved; the database scan picks it up.
  const delay = scheduledAt.getTime() - Date.now();
  if (delay <= 0) {
    await queue.add('process-followup', { followUpId }, { jobId: followUpId });
  } else {
    await queue.add('process-followup', { followUpId }, { delay, jobId: followUpId });
  }
}

// Process a follow-up
export async function processFollowUp(followUpId: string) {
  const result = await pool.query('SELECT * FROM follow_ups WHERE id = $1', [followUpId]);
  if (result.rows.length === 0) return;

  const fu = result.rows[0];
  if (fu.status !== 'pending') return; // Already processed or cancelled

  // Check if lead has opted out or converted
  const leadRes = await pool.query('SELECT * FROM leads WHERE id = $1', [fu.lead_id]);
  if (leadRes.rows.length === 0) return;
  const lead = leadRes.rows[0];

  if (lead.opted_out || ['acquired', 'lost', 'not_interested', 'unqualified'].includes(lead.status)) {
    await pool.query("UPDATE follow_ups SET status = 'skipped' WHERE id = $1", [followUpId]);
    return;
  }

  // Check if lead has responded since follow-up was created
  const recentMsg = await pool.query(
    "SELECT COUNT(*) FROM messages WHERE lead_id = $1 AND direction = 'inbound' AND created_at > $2",
    [fu.lead_id, fu.created_at]
  );
  if (parseInt(recentMsg.rows[0].count) > 0) {
    await pool.query("UPDATE follow_ups SET status = 'skipped' WHERE id = $1", [followUpId]);
    return;
  }

  const settings = await getTenantSettings(fu.tenant_id);
  const tenantRes = await pool.query('SELECT name FROM tenants WHERE id = $1', [fu.tenant_id]);
  const businessName = tenantRes.rows[0]?.name || 'Our Business';

  const channel = fu.channel || 'whatsapp';
  let sent = false;

  // Send via WhatsApp
  if (channel === 'whatsapp' || channel === 'both') {
    const waService = await getWhatsAppService(fu.tenant_id);
    if (waService && lead.phone) {
      try {
        const message = fu.message_template || `Hi ${lead.full_name || ''}, just following up on our previous conversation. Is there anything I can help you with?`;
        await waService.sendText(lead.phone, message);
        sent = true;

        // Save message
        const convRes = await pool.query('SELECT id FROM conversations WHERE lead_id = $1 AND tenant_id = $2 ORDER BY created_at DESC LIMIT 1', [fu.lead_id, fu.tenant_id]);
        if (convRes.rows.length > 0) {
          await pool.query(
            `INSERT INTO messages (tenant_id, conversation_id, lead_id, direction, message_type, content, sent_by)
             VALUES ($1, $2, $3, 'outbound', 'text', $4, 'system')`,
            [fu.tenant_id, convRes.rows[0].id, fu.lead_id, message]
          );
        }
      } catch (err) {
        console.error('Follow-up WhatsApp error:', err);
      }
    }
  }

  // Send via Email
  if ((channel === 'email' || channel === 'both') && lead.email) {
    const emailService = await getEmailService(fu.tenant_id);
    if (emailService) {
      try {
        const message = fu.message_template || `Hi ${lead.full_name || ''}, just following up on our previous conversation. Is there anything I can help you with?`;
        await emailService.sendFollowUpEmail(lead.email, lead.full_name, businessName, message);
        sent = true;

        await pool.query(
          `INSERT INTO email_logs (tenant_id, lead_id, to_email, from_email, subject, body, status, sent_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'sent', NOW())`,
          [fu.tenant_id, fu.lead_id, lead.email, 'noreply', `Follow-up - ${businessName}`, message]
        );
      } catch (err) {
        console.error('Follow-up email error:', err);
      }
    }
  }

  // Send via SMS
  if (channel === 'sms' && lead.phone) {
    const smsService = await getSmsService(fu.tenant_id);
    if (smsService) {
      try {
        const message = fu.message_template || `Hi ${lead.full_name || ''}, just following up on our previous conversation. Is there anything I can help you with?`;
        await smsService.send(lead.phone, message);
        sent = true;
      } catch (err) {
        console.error('Follow-up SMS error:', err);
      }
    }
  }

  if (sent) {
    await pool.query("UPDATE follow_ups SET status = 'sent', sent_at = NOW() WHERE id = $1", [followUpId]);
    await pool.query(
      `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description)
       VALUES ($1, $2, 'followup_sent', $3)`,
      [fu.tenant_id, fu.lead_id, `Follow-up #${fu.followup_number} sent via ${channel}`]
    );
  } else {
    await pool.query("UPDATE follow_ups SET status = 'failed', error_message = 'No channel available' WHERE id = $1", [followUpId]);
  }
}

// Send every follow-up that is due now. Used when no worker runs.
export async function processDueFollowUps(limit = 50): Promise<number> {
  const result = await pool.query(
    "SELECT id FROM follow_ups WHERE status = 'pending' AND scheduled_at <= NOW() ORDER BY scheduled_at LIMIT $1",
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

// Worker to process follow-ups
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

  return worker;
}

// Load pending follow-ups on startup
export async function loadPendingFollowUps() {
  if (!queue) {
    await processDueFollowUps();
    return;
  }
  const result = await pool.query(
    "SELECT id, scheduled_at FROM follow_ups WHERE status = 'pending' AND scheduled_at > NOW()"
  );
  for (const row of result.rows) {
    await scheduleFollowUp(row.id, new Date(row.scheduled_at));
  }
  console.log(`Loaded ${result.rows.length} pending follow-ups`);
}

export default { followupQueue, scheduleFollowUp, processFollowUp, processDueFollowUps, startFollowUpWorker, loadPendingFollowUps };
