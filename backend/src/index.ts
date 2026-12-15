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

    // The database scan is always safe to run: claiming a due follow-up is atomic,
    // so it cannot double-send with a BullMQ worker. This also keeps follow-ups
    // flowing if Redis is configured but temporarily unreachable.
    const timer = setInterval(() => {
      processDueFollowUps().catch((err) => console.error('Follow-up scan failed:', err));
    }, 60_000);
    timer.unref();

    if (process.env.REDIS_URL) {
      try {
        startFollowUpWorker();
        await loadPendingFollowUps();
        console.log('Redis queue worker started for follow-ups');
      } catch (err) {
        console.error('Redis worker could not start; using database scan only:', err);
      }
    } else {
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
