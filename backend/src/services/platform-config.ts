import pool from '../db/connection';
import config from '../config';
import { encrypt, decrypt } from '../utils/crypto';

// Platform-wide settings that the super admin can manage from the UI
// (Settings -> Integrations), stored in platform_config so no redeploy or
// Vercel env edit is needed. Secrets are stored encrypted; env vars remain
// as a fallback when nothing has been saved in the database.

let ensurePromise: Promise<void> | null = null;

function ensureTable(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = pool
      .query(
        `CREATE TABLE IF NOT EXISTS platform_config (
           key TEXT PRIMARY KEY,
           value TEXT NOT NULL DEFAULT '',
           updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
         )`
      )
      .then(() => undefined)
      .catch((err) => {
        ensurePromise = null;
        throw err;
      });
  }
  return ensurePromise;
}

export async function getPlatformConfigValue(key: string): Promise<string> {
  try {
    await ensureTable();
    const res = await pool.query('SELECT value FROM platform_config WHERE key = $1', [key]);
    return String(res.rows[0]?.value || '');
  } catch {
    return '';
  }
}

export async function setPlatformConfigValue(key: string, value: string): Promise<void> {
  await ensureTable();
  await pool.query(
    `INSERT INTO platform_config (key, value, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [key, value]
  );
}

export interface MetaOAuthConfig {
  appId: string;
  appSecret: string;
  configId: string;
  secretSaved: boolean;
}

function safeDecrypt(value: string): string {
  if (!value) return '';
  try {
    return decrypt(value);
  } catch {
    return '';
  }
}

// Meta Embedded Signup credentials: values saved by the super admin in the
// UI win; META_APP_ID / META_APP_SECRET / META_EMBEDDED_CONFIG_ID env vars
// are the fallback.
export async function getMetaOAuthConfig(): Promise<MetaOAuthConfig> {
  const [dbAppId, dbSecretEnc, dbConfigId] = await Promise.all([
    getPlatformConfigValue('meta_app_id'),
    getPlatformConfigValue('meta_app_secret'),
    getPlatformConfigValue('meta_embedded_config_id'),
  ]);
  const dbSecret = safeDecrypt(dbSecretEnc);
  return {
    appId: dbAppId || config.metaAppId || '',
    appSecret: dbSecret || config.metaAppSecret || '',
    configId: dbConfigId || config.metaEmbeddedConfigId || '',
    secretSaved: Boolean(dbSecret || config.metaAppSecret),
  };
}

export async function saveMetaOAuthConfig(input: {
  appId?: string;
  appSecret?: string;
  configId?: string;
}): Promise<MetaOAuthConfig> {
  if (input.appId !== undefined) {
    await setPlatformConfigValue('meta_app_id', input.appId.trim());
  }
  if (input.configId !== undefined) {
    await setPlatformConfigValue('meta_embedded_config_id', input.configId.trim());
  }
  // Blank secret = keep the saved one (the UI never shows it back).
  if (input.appSecret && input.appSecret.trim()) {
    await setPlatformConfigValue('meta_app_secret', encrypt(input.appSecret.trim()));
  }
  return getMetaOAuthConfig();
}
