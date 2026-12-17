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
  } catch (err) {
    console.error('Migration failed:', err);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

migrate();
