import app from './app';
import config from './config';
import pool from './db/connection';
import { startFollowUpWorker, loadPendingFollowUps, processDueFollowUps } from './services/followup';

// Start server
async function start() {
  try {
    // Test DB connection
    await pool.query('SELECT 1');
    console.log('Database connected');

    if (process.env.REDIS_URL) {
      // Queue and worker available
      startFollowUpWorker();
      await loadPendingFollowUps();
    } else {
      // No Redis: check the database for due follow-ups every minute.
      const timer = setInterval(() => {
        processDueFollowUps().catch((err) => console.error('Follow-up scan failed:', err));
      }, 60_000);
      timer.unref();
      console.log('Redis not set: using database scan for follow-ups');
    }

    app.listen(config.port, '0.0.0.0', () => {
      console.log(`Server running on port ${config.port}`);
      console.log(`Environment: ${config.nodeEnv}`);
    });
  } catch (err) {
    console.error('Failed to start server:', err);
    process.exit(1);
  }
}

start();

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('SIGTERM received, shutting down...');
  await pool.end();
  process.exit(0);
});

process.on('SIGINT', async () => {
  console.log('SIGINT received, shutting down...');
  await pool.end();
  process.exit(0);
});
