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

// ---------------------------------------------------------------------------
// Platform WhatsApp (Baileys) gateway address.
//
// The gateway runs on a public tunnel that can change at any time (free
// tunnels move), so the address lives in the database and is refreshed on
// demand. A change from the UI (or one SQL UPDATE) takes effect immediately,
// with no Vercel redeploy. EVOLUTION_API_URL env stays as the fallback.
// ---------------------------------------------------------------------------
let evoCache: { url: string; key: string } | null = null;
let evoLoadedAt = 0;

export interface EvolutionTarget {
  url: string;
  key: string;
  source: 'database' | 'environment' | 'none';
}

// Synchronous read for code paths that cannot await (the WhatsApp client
// constructor). Always merged with env so a missing DB value still works.
export function evolutionTargetSync(): { url: string; key: string; managed: boolean } {
  const dbUrl = evoCache?.url || '';
  const dbKey = evoCache?.key || '';
  return {
    url: String(dbUrl || config.evolutionUrl || '').replace(/\/$/, ''),
    key: String(dbKey || config.evolutionApiKey || ''),
    managed: Boolean(dbUrl || dbKey),
  };
}

// Refresh the cache from the database. Call before building a WhatsApp client
// so an address changed a second ago is already in use.
export async function getEvolutionTarget(): Promise<EvolutionTarget> {
  const [dbUrl, dbKeyEnc] = await Promise.all([
    getPlatformConfigValue('evolution_url'),
    getPlatformConfigValue('evolution_api_key'),
  ]);
  const dbKey = safeDecrypt(dbKeyEnc);
  if (dbUrl || dbKey) {
    evoCache = { url: String(dbUrl || '').replace(/\/$/, ''), key: dbKey };
    evoLoadedAt = Date.now();
  }
  const merged = evolutionTargetSync();
  return {
    url: merged.url,
    key: merged.key,
    source: merged.managed ? 'database' : merged.url ? 'environment' : 'none',
  };
}

export async function saveEvolutionTarget(input: { url?: string; key?: string }): Promise<EvolutionTarget> {
  if (input.url !== undefined) {
    await setPlatformConfigValue('evolution_url', input.url.trim().replace(/\/$/, ''));
  }
  if (input.key && input.key.trim()) {
    await setPlatformConfigValue('evolution_api_key', encrypt(input.key.trim()));
  }
  evoCache = null;
  evoLoadedAt = 0;
  return getEvolutionTarget();
}

export function evolutionCacheAgeMs(): number {
  return evoLoadedAt ? Date.now() - evoLoadedAt : -1;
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
