import fs from 'fs';
import path from 'path';
import pool from './connection';

// Stable 32-bit key for pg_advisory_lock so concurrent serverless instances
// cannot apply the schema files at the same time.
const MIGRATION_LOCK_KEY = 742156031;

export interface MigrationResult {
  log: string[];
}

// Apply every idempotent schema step to the database this pool points at.
// Shared by the CLI (`npm run migrate`) and the token-gated ops route so a
// hosted deployment can migrate its own database without exposing credentials.
export async function runMigrations(onLog?: (message: string) => void): Promise<MigrationResult> {
  const client = await pool.connect();
  const log: string[] = [];
  const note = (message: string) => {
    log.push(message);
    if (onLog) onLog(message);
  };

  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);

    note('Running database migration...');
    const schemaPath = path.join(__dirname, 'schema.sql');
    const schema = fs.readFileSync(schemaPath, 'utf-8');
    await client.query(schema);
    note('Schema migration completed successfully.');

    // Stage 1a: RLS dark rollout (enabled without FORCE, so the owner role
    // keeps its bypass and nothing changes yet). Idempotent; its own
    // transaction aborts if the current role could not bypass RLS.
    const rlsPath = path.join(__dirname, 'rls.sql');
    const rls = fs.readFileSync(rlsPath, 'utf-8');
    await client.query(rls);
    note('RLS policies applied (dark mode: FORCE is off).');

    // Stage 1b-11: platform tables (agents, usage ledger, knowledge chunks,
    // automation, marketplace, eval lab, entitlements, integration engine).
    // Additive + idempotent.
    const platformPath = path.join(__dirname, 'platform.sql');
    const platform = fs.readFileSync(platformPath, 'utf-8');
    await client.query(platform);
    note('Platform tables applied.');

    // pgvector is optional: try to enable it, then add the embedding column and
    // index if the extension became available.
    try {
      await client.query('CREATE EXTENSION IF NOT EXISTS vector');
      await client.query('ALTER TABLE knowledge_chunks ADD COLUMN IF NOT EXISTS embedding vector(1536)');
      await client
        .query(
          `CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_embedding
           ON knowledge_chunks USING hnsw (embedding vector_cosine_ops)`
        )
        .catch(() => {});
      note('pgvector enabled.');
    } catch (err: any) {
      note('pgvector not available; knowledge retrieval falls back to lexical chunks: ' + (err?.message || err));
    }

    // Re-apply dark RLS so the newly created tenant tables are covered too.
    await client.query(rls);
    note('RLS policies extended to new tenant tables.');

    return { log };
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
    } catch {
      // The lock is released automatically if the connection dies.
    }
    client.release();
  }
}
