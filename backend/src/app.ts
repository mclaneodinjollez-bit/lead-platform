import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'path';
import fs from 'fs';
import config from './config';
import { processDueFollowUps } from './services/followup';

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

const app = express();

// Ensure upload dir exists (not possible on read-only hosts such as Vercel).
try {
  if (!fs.existsSync(config.uploadDir)) {
    fs.mkdirSync(config.uploadDir, { recursive: true });
  }
} catch {
  // Files are stored in the database, so this folder is only a local convenience.
}

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({
  origin: [config.frontendUrl, 'http://localhost:5173', 'http://localhost:3000'],
  credentials: true,
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 500,
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api/', limiter);

// Files saved in the database. Public, because WhatsApp and mail clients fetch them.
app.use('/api/files', fileRoutes);

// Local upload folder (development only)
app.use('/uploads', express.static(path.resolve(config.uploadDir)));

// Health check
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString(), service: 'whatsapp-lead-platform' });
});

// Daily cron on hosts without a background worker. Needs CRON_SECRET when set.
app.get('/api/cron/followups', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  try {
    const processed = await processDueFollowUps();
    res.json({ ok: true, processed });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Send due follow-ups now and then, even when no worker runs (serverless hosts).
let lastScan = 0;
app.use(async (req, _res, next) => {
  if (!process.env.REDIS_URL && Date.now() - lastScan > 60_000) {
    lastScan = Date.now();
    try {
      await processDueFollowUps(10);
    } catch (err) {
      console.error('Follow-up scan failed:', err);
    }
  }
  next();
});

app.use('/api/auth', authRoutes);
app.use('/api/leads', leadRoutes);
app.use('/api/conversations', conversationRoutes);
app.use('/api/requirements', requirementRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/webhooks', webhookRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/documents', documentRoutes);

// Error handler
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

// 404
app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

export default app;
