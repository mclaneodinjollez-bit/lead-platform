import fs from 'fs';
import path from 'path';
import type { IntegrationDefinition } from './types';
import { buildLegacyDefinitions } from './legacy-bridge';

// Auto-discovered adapter registry. Every file in ./adapters (except partials
// starting with "_" or type declarations/tests) exports a default
// IntegrationDefinition. Dropping a new file in that folder is enough for the
// marketplace, executor and agent discovery to see it — no index edits.

const registry = new Map<string, IntegrationDefinition>();
let discovered = false;

export function registerIntegration(def: IntegrationDefinition): void {
  if (!def || !def.id || typeof def.verify !== 'function') {
    throw new Error('Integration definition needs an id and a verify function.');
  }
  registry.set(def.id, def);
}

export function getIntegration(id: string): IntegrationDefinition | null {
  ensureDiscovered();
  return registry.get(String(id || '')) || null;
}

export function listIntegrations(): IntegrationDefinition[] {
  ensureDiscovered();
  return Array.from(registry.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function ensureDiscovered(): void {
  if (discovered) return;
  discovered = true;
  const adaptersDir = path.join(__dirname, 'adapters');
  if (fs.existsSync(adaptersDir)) {
    const files = fs
      .readdirSync(adaptersDir)
      .filter((f) => /\.(ts|js)$/.test(f) && !/\.d\.ts$/.test(f) && !/\.test\./.test(f) && !f.startsWith('_'))
      .sort();
    for (const file of files) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const mod = require(path.join(adaptersDir, file));
        const def: IntegrationDefinition = mod.default || mod.definition;
        if (def && def.id) registerIntegration(def);
      } catch (err: any) {
        console.error(`Integration adapter ${file} failed to load:`, err?.message || err);
      }
    }
  }
  for (const def of buildLegacyDefinitions()) registerIntegration(def);
}

// Test helper: clears registry so discovery can be re-exercised in isolation.
export function resetRegistryForTests(): void {
  registry.clear();
  discovered = false;
}
