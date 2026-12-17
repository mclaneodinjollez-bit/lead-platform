import pool from './db/connection';
import { processDueFollowUps } from './services/followup';
import { processDueWorkflowRuns } from './services/automation';
import { logEvent } from './services/observability';

// Stage 5: always-on background worker. Runs the due follow-up scan and the
// automation run queue on a short interval and publishes a heartbeat in
// `worker_heartbeats` so the Health Centre can show whether it is alive.
// Deploy as a separate process (`npm run worker`); the serverless API keeps
// working without it via the cron endpoint and in-request scan.

const WORKER_NAME = process.env.WORKER_NAME || `worker-${process.pid}`;
const TICK_MS = Math.min(Math.max(Number(process.env.WORKER_TICK_MS || 15000), 2000), 60000);

let stopping = false;

async function heartbeat(status: 'ok' | 'error', meta: Record<string, any>) {
  await pool
    .query(
      `INSERT INTO worker_heartbeats (worker_name, last_seen_at, status, meta)
       VALUES ($1, NOW(), $2, $3)
       ON CONFLICT (worker_name) DO UPDATE SET last_seen_at = NOW(), status = EXCLUDED.status, meta = EXCLUDED.meta`,
      [WORKER_NAME, status, JSON.stringify(meta)]
    )
    .catch(() => {});
}

async function tick() {
  const started = Date.now();
  let followups = 0;
  let workflows = 0;
  let failed = false;
  try {
    followups = await processDueFollowUps(25);
  } catch (err: any) {
    failed = true;
    logEvent('error', 'worker', 'Follow-up scan failed', { error: String(err?.message || err).slice(0, 300) });
  }
  try {
    workflows = await processDueWorkflowRuns(25);
  } catch (err: any) {
    failed = true;
    logEvent('error', 'worker', 'Workflow run scan failed', { error: String(err?.message || err).slice(0, 300) });
  }
  await heartbeat(failed ? 'error' : 'ok', {
    followups,
    workflows,
    duration_ms: Date.now() - started,
    tick_ms: TICK_MS,
    pid: process.pid,
  });
}

async function main() {
  await pool.query('SELECT 1');
  await heartbeat('ok', { started_at: new Date().toISOString(), tick_ms: TICK_MS });
  logEvent('info', 'worker', 'Worker started', { worker: WORKER_NAME, tick_ms: TICK_MS });
  console.log(`[worker] ${WORKER_NAME} started (tick ${TICK_MS}ms)`);

  const runLoop = async () => {
    if (stopping) return;
    await tick();
    if (!stopping) setTimeout(runLoop, TICK_MS);
  };
  void runLoop();

  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    logEvent('info', 'worker', 'Worker stopping', { worker: WORKER_NAME });
    await pool.end().catch(() => {});
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch(async (err) => {
  console.error('[worker] failed to start:', err);
  await heartbeat('error', { error: String(err?.message || err).slice(0, 300) }).catch(() => {});
  process.exit(1);
});
