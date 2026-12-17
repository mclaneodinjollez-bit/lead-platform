import fs from 'fs';
import path from 'path';
import pool from './connection';
import dotenv from 'dotenv';

dotenv.config();

async function migrate() {
  const client = await pool.connect();
  try {
    console.log('Running database migration...');
    const schemaPath = path.join(__dirname, 'schema.sql');
    const schema = fs.readFileSync(schemaPath, 'utf-8');
    await client.query(schema);
    console.log('Schema migration completed successfully.');

    // Stage 1a: RLS dark rollout (enabled without FORCE, so the owner role
    // keeps its bypass and nothing changes yet). Idempotent; its own
    // transaction aborts if the current role could not bypass RLS.
    const rlsPath = path.join(__dirname, 'rls.sql');
    const rls = fs.readFileSync(rlsPath, 'utf-8');
    await client.query(rls);
    console.log('RLS policies applied (dark mode: FORCE is off).');

    // Stage 1b–11: platform tables (agents, usage ledger, knowledge chunks,
    // automation, marketplace, eval lab, entitlements). Additive + idempotent.
    const platformPath = path.join(__dirname, 'platform.sql');
    const platform = fs.readFileSync(platformPath, 'utf-8');
    await client.query(platform);
    console.log('Platform tables applied.');

    // pgvector is optional: try to enable it, then add the embedding column and
    // index if the extension became available.
    try {
      await client.query('CREATE EXTENSION IF NOT EXISTS vector');
      await client.query('ALTER TABLE knowledge_chunks ADD COLUMN IF NOT EXISTS embedding vector(1536)');
      await client.query(
        `CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_embedding
         ON knowledge_chunks USING hnsw (embedding vector_cosine_ops)`
      ).catch(() => {});
      console.log('pgvector enabled.');
    } catch (err: any) {
      console.log('pgvector not available; knowledge retrieval falls back to lexical chunks:', err?.message || err);
    }

    // Re-apply dark RLS so the newly created tenant tables are covered too.
    await client.query(rls);
    console.log('RLS policies extended to new tenant tables.');
  } catch (err) {
    console.error('Migration failed:', err);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

migrate();
