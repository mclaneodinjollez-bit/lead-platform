import { PgIntegrationRepository } from './repository';
import { createExecutor, type IntegrationExecutor } from './executor';
import { defaultTransport } from './http';
import { getTenantSettings } from '../tenant-settings';
import { logEvent } from '../observability';
import { recordUsageEvent } from '../model-router';
import { emitEvent } from '../automation';
import { receiveEvent, processDueEvents, type ProcessEventsDeps } from './events';
import { buildIntegrationHealth } from './health';
import type { IntegrationRepository } from './repository';
import type { ProcessEventsResult } from './events';

// Production singletons for the integration engine. Routes, the agent
// runtime and the cron tick all share one executor + repository so
// circuit breakers, idempotency keys and audit rows are global per tenant.

export interface IntegrationService {
  repo: IntegrationRepository;
  executor: IntegrationExecutor;
  receive: (input: any) => Promise<any>;
  processDue: (opts?: { limit?: number }) => Promise<ProcessEventsResult>;
  health: (tenantId: string) => ReturnType<typeof buildIntegrationHealth>;
  log: (level: 'info' | 'warn' | 'error', tenantId: string, provider: string, message: string, context?: Record<string, any>) => void;
}

let cached: IntegrationService | null = null;

export function getIntegrationService(): IntegrationService {
  if (cached) return cached;
  const repo = new PgIntegrationRepository();

  const log = (level: 'info' | 'warn' | 'error', tenantId: string, provider: string, message: string, context?: Record<string, any>) => {
    try {
      logEvent(level, 'integration-engine', message, { provider, ...(context || {}) }, tenantId);
    } catch {
      // logging must never break a flow
    }
  };

  const executor = createExecutor({
    repo,
    transport: defaultTransport,
    loadSettings: (tenantId: string) => getTenantSettings(tenantId),
    onUsage: async (tenantId: string, usage: any, meta: { provider: string; agentId?: string | null; executionId: string }) => {
      await recordUsageEvent({
        tenantId,
        agentId: meta.agentId || null,
        provider: usage.provider || meta.provider,
        model: usage.model || null,
        tokensIn: Number(usage.tokensIn || 0),
        tokensOut: Number(usage.tokensOut || 0),
        status: 'success',
      });
    },
    log,
  });

  const processDeps: ProcessEventsDeps = {
    repo,
    transport: defaultTransport,
    loadSettings: (tenantId: string) => getTenantSettings(tenantId).catch(() => null),
    emitEvent: (tenantId: string, eventType: string, eventKey: string, payload: Record<string, any>) =>
      emitEvent(tenantId, eventType, eventKey, payload),
    log,
  };

  const service: IntegrationService = {
    repo,
    executor,
    receive: (input: any) => receiveEvent({ repo, ...input }),
    processDue: (opts?: { limit?: number }) => processDueEvents({ ...processDeps, limit: opts?.limit }),
    health: (tenantId: string) => buildIntegrationHealth(repo, tenantId),
    log,
  };
  cached = service;
  return service;
}

export function resetIntegrationServiceForTests(): void {
  cached = null;
}
