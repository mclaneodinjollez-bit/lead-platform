import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import crypto from 'crypto';
import config from './config';
import pool from './db/connection';
import { processDueFollowUps } from './services/followup';
import { processDueWorkflowRuns } from './services/automation';
import { logEvent } from './services/observability';

import authRoutes from './routes/auth';
import leadRoutes from './routes/leads';
import conversationRoutes from './routes/conversations';
import requirementRoutes from './routes/requirements';
import dashboardRoutes from './routes/dashboard';
import settingsRoutes from './routes/settings';
import webhookRoutes from './routes/webhooks';
import auditRoutes from './routes/audit';
import documentRoutes from './routes/documents';
import fileRoutes from './routes/files';
import userRoutes from './routes/users';
import integrationRoutes from './routes/integrations';
import knowledgeRoutes from './routes/knowledge';
import agentRoutes from './routes/agents';
import subscriptionRoutes from './routes/subscription';
import modelCentreRoutes from './routes/model-centre';
import automationRoutes from './routes/automations';
import marketplaceRoutes from './routes/marketplace';
import healthCentreRoutes from './routes/health-centre';
import aiLabRoutes from './routes/ai-lab';
import adminRoutes from './routes/admin';
import integrationEngineRoutes, { integrationEventRouter } from './routes/integration-engine';
import complianceRoutes from './routes/compliance';

const app = express();

app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

// Only the configured frontend origin(s) get CORS headers. Same-origin requests
// (the SPA calling the API on the same domain) do not need CORS headers.
const allowedOrigins = new Set(
  [config.frontendUrl, config.baseUrl]
    .flatMap((value) => String(value || '').split(','))
    .map((value) => value.trim().replace(/\/$/, ''))
    .filter(Boolean)
);
if (!config.isProduction) {
  allowedOrigins.add('http://localhost:5173');
  allowedOrigins.add('http://localhost:3000');
}
app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      const normalized = origin.replace(/\/$/, '');
      return callback(null, allowedOrigins.has(normalized));
    },
    credentials: true,
  })
);

// Keep the raw body so webhook signatures can be verified against what was sent.
app.use(
  express.json({
    limit: '10mb',
    verify: (req, _res, buf) => {
      (req as any).rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length > 0 && left.length === right.length && crypto.timingSafeEqual(left, right);
}

// Health check
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString(), service: 'halo-halo' });
});

// Serverless worker tick: sends due follow-ups, advances the workflow queue
// and publishes a heartbeat for the Command & Health Centre. Vercel sends
// "Authorization: Bearer <CRON_SECRET>" automatically when CRON_SECRET is set;
// an external scheduler (or the local Windows task) can call it more often.
app.get('/api/cron/followups', async (req, res) => {
  const secret = process.env.CRON_SECRET || '';
  if (secret) {
    const provided = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!safeEqual(provided, secret)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
  } else if (config.isProduction) {
    return res.status(503).json({ error: 'CRON_SECRET is not configured.' });
  }
  const started = Date.now();
  const workerName = String(process.env.CRON_WORKER_NAME || 'serverless-cron').slice(0, 80);
  let processed = 0;
  let workflows = 0;
  let integrationEvents = 0;
  let approvalsExpired = 0;
  try {
    processed = await processDueFollowUps(25);
    workflows = await processDueWorkflowRuns(25).catch((err) => {
      console.error('Workflow scan failed:', err);
      return 0;
    });
    // Drain due inbound integration events (retries, DLQ) and expire stale
    // approvals. These never block the follow-up/workflow tick.
    try {
      const { getIntegrationService } = await import('./services/integration-engine/service');
      const svc = getIntegrationService();
      const ev = await svc.processDue({ limit: 20 }).catch(() => ({ processed: 0, failed: 0, dlq: 0 }));
      integrationEvents = Number((ev as any)?.processed || 0);
      approvalsExpired = await svc.repo.expirePendingApprovals().catch(() => 0);
    } catch {
      // engine not migrated yet; skip
    }
    await pool
      .query(
        `INSERT INTO worker_heartbeats (worker_name, last_seen_at, status, meta)
         VALUES ($1, NOW(), 'ok', $2)
         ON CONFLICT (worker_name) DO UPDATE
           SET last_seen_at = NOW(), status = EXCLUDED.status, meta = EXCLUDED.meta`,
        [workerName, JSON.stringify({ followups: processed, workflows, integration_events: integrationEvents, approvals_expired: approvalsExpired, duration_ms: Date.now() - started, trigger: 'cron' })]
      )
      .catch(() => {});
    res.json({ ok: true, processed, workflows, integration_events: integrationEvents, approvals_expired: approvalsExpired });
  } catch (err: any) {
    await pool
      .query(
        `INSERT INTO worker_heartbeats (worker_name, last_seen_at, status, meta)
         VALUES ($1, NOW(), 'error', $2)
         ON CONFLICT (worker_name) DO UPDATE
           SET last_seen_at = NOW(), status = EXCLUDED.status, meta = EXCLUDED.meta`,
        [workerName, JSON.stringify({ error: String(err?.message || err).slice(0, 300), duration_ms: Date.now() - started, trigger: 'cron' })]
      )
      .catch(() => {});
    logEvent('error', 'cron', 'Scheduled worker tick failed', { error: String(err?.message || err).slice(0, 300) });
    res.status(500).json({ error: 'Follow-up processing failed' });
  }
});

// Rate limiting
const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => {
    const url = String(req.originalUrl || req.url || '');
    return url.startsWith('/api/webhooks/') || url.startsWith('/api/integration-events/');
  },
});
app.use('/api/', generalLimiter);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
});
app.use(['/api/auth/login', '/api/auth/register'], authLimiter);

// Webhooks can receive bursts from providers; give them their own generous limit.
const webhookLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 3000,
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api/webhooks/', webhookLimiter);

// Inbound integration events (signed webhook deliveries) also get a generous
// dedicated limit because they can arrive in bursts from provider systems.
const integrationEventLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 3000,
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api/integration-events/', integrationEventLimiter);

// Files saved in the database. Access requires a valid expiring signature or login.
app.use('/api/files', fileRoutes);

// Public routes
app.use('/api/auth', authRoutes);
app.use('/api/webhooks', webhookRoutes);
app.use('/api/integration-events', integrationEventRouter);
app.use('/api/compliance', complianceRoutes);

// On serverless hosts without Redis there is no long-running worker. When a warm
// instance receives normal API traffic, use the opportunity to send anything due.
// Never block webhooks, files, auth or cron requests with this scan.
let lastScan = 0;
app.use(async (req, _res, next) => {
  if (!process.env.REDIS_URL && Date.now() - lastScan > 60_000) {
    lastScan = Date.now();
    try {
      // Cap the wait so a slow mail/WhatsApp provider cannot hold up a user request.
      const timeBudget = new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 8000);
        if (typeof timer.unref === 'function') timer.unref();
      });
      await Promise.race([
        Promise.all([
          processDueFollowUps(5).catch((err) => console.error('Follow-up scan failed:', err)),
          processDueWorkflowRuns(5).catch((err) => console.error('Workflow scan failed:', err)),
          (async () => {
            try {
              const { getIntegrationService } = await import('./services/integration-engine/service');
              await getIntegrationService().processDue({ limit: 5 });
            } catch {
              // engine tables may not exist yet; ignore
            }
          })(),
        ]).then(() => undefined),
        timeBudget,
      ]);
    } catch (err) {
      console.error('Follow-up scan failed:', err);
    }
  }
  next();
});

// Authenticated API routes
app.use('/api/leads', leadRoutes);
app.use('/api/conversations', conversationRoutes);
app.use('/api/requirements', requirementRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/integrations', integrationRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/knowledge', knowledgeRoutes);
app.use('/api/agents', agentRoutes);
app.use('/api/subscription', subscriptionRoutes);
app.use('/api/users', userRoutes);
app.use('/api/model-centre', modelCentreRoutes);
app.use('/api/automations', automationRoutes);
app.use('/api/marketplace', marketplaceRoutes);
app.use('/api/health-centre', healthCentreRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/ai-lab', aiLabRoutes);
app.use('/api/integration-engine', integrationEngineRoutes);

// Error handler
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err?.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ error: 'The file is too large.' });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'The request body is too large.' });
  }
  if (err instanceof SyntaxError && 'body' in err) {
    return res.status(400).json({ error: 'Invalid JSON body.' });
  }
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

// 404
app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

export default app;
