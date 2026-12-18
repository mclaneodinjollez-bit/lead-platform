import { closePool } from './connection';
import { runMigrations } from './migrator';

runMigrations((message) => console.log(message))
  .then(async () => {
    await closePool();
  })
  .catch(async (err) => {
    console.error('Migration failed:', err);
    await closePool().catch(() => {});
    process.exitCode = 1;
  });
