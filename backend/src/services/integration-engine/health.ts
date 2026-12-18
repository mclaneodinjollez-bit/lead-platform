import { CONNECTION_STATE_LABEL, connectionState } from './auth';
import { customProviderId } from './custom';
import { listIntegrations } from './registry';
import type { IntegrationRepository } from './repository';

// Integration Health Centre aggregates only real rows from the engine tables:
// connection lifecycle, execution success/failure/latency, rate-limit and
// circuit events, token expiry, inbound event failures and pending approvals.
// No synthetic uptime or fabricated success rates are produced.

export interface IntegrationHealthAlert {
  severity: 'error' | 'warning' | 'info';
  provider: string | null;
  code: string;
  message: string;
}

export interface IntegrationHealthOptions {
  now?: () => number;
  executionLimit?: number;
  expiryWarningHours?: number;
  staleMinutes?: number;
}

export interface IntegrationHealthSnapshot {
  generated_at: string;
  status: 'ok' | 'degraded' | 'error';
  summary: {
    connections_total: number;
    connected: number;
    needs_attention: number;
    disabled: number;
    actions_total: number;
    executions_recent: number;
    failures_recent: number;
    rate_limit_hits: number;
    circuit_opens: number;
    events_dlq: number;
    events_failed: number;
    approvals_pending: number;
    alerts_total: number;
  };
  connections: any[];
  actions: any[];
  events: {
    total: number;
    received: number;
    processed: number;
    failed: number;
    dlq: number;
    recent: any[];
  };
  approvals: {
    pending: number;
    oldest_pending_at: string | null;
    pending_items: any[];
  };
  alerts: IntegrationHealthAlert[];
  recent_executions: any[];
}

function num(value: any): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function round(value: number, digits = 1): number {
  const p = Math.pow(10, digits);
  return Math.round(value * p) / p;
}

function iso(value: any): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function shortenExecution(row: any) {
  return {
    id: row.id,
    provider: row.provider,
    action: row.action,
    agent_id: row.agent_id || null,
    user_id: row.user_id || null,
    run_id: row.run_id || null,
    approval_id: row.approval_id || null,
    status: row.status,
    error: row.error || null,
    http_status: row.http_status ?? null,
    latency_ms: num(row.latency_ms),
    attempts: num(row.attempts),
    idempotency_key: row.idempotency_key || null,
    created_at: iso(row.created_at),
    finished_at: iso(row.finished_at),
  };
}

export async function buildIntegrationHealth(
  repo: IntegrationRepository,
  tenantId: string,
  opts: IntegrationHealthOptions = {}
): Promise<IntegrationHealthSnapshot> {
  const nowMs = (opts.now || Date.now)();
  const expiryWarningMs = Math.max(1, Number(opts.expiryWarningHours) || 72) * 3_600_000;
  const [connections, executions, events, pendingApprovals, customRows] = await Promise.all([
    repo.listConnections(tenantId),
    repo.listExecutions(tenantId, { limit: Math.min(Math.max(Number(opts.executionLimit) || 200, 1), 200) }),
    repo.listEvents(tenantId, 100),
    repo.listApprovals(tenantId, 'pending', 100),
    repo.listCustomIntegrations(tenantId).catch(() => []),
  ]);

  const nameByProvider = new Map<string, string>();
  for (const def of listIntegrations()) nameByProvider.set(def.id, def.name);
  for (const row of customRows) nameByProvider.set(customProviderId(row.key), row.name);

  const alerts: IntegrationHealthAlert[] = [];

  // ---------- Connections ----------
  const connectionCards = connections
    .map((row) => {
      const state = connectionState(row, nowMs);
      const name = nameByProvider.get(row.provider) || row.connection_name || row.provider;
      const expMs = row.token_expires_at ? new Date(row.token_expires_at).getTime() : NaN;
      const expiresInHours = Number.isFinite(expMs) ? round((expMs - nowMs) / 3_600_000, 2) : null;
      const needsReauth = state === 'auth_expired' || state === 'reauth_required';
      const card = {
        provider: row.provider,
        name,
        state,
        state_label: CONNECTION_STATE_LABEL[state],
        healthy: state === 'connected',
        needs_reauth: needsReauth,
        connection_name: row.connection_name || null,
        last_verified_at: iso(row.last_verified_at),
        last_checked_at: iso(row.last_checked_at),
        last_error: row.last_error || null,
        connected_at: iso(row.connected_at),
        token_expires_at: iso(row.token_expires_at),
        expires_in_hours: expiresInHours,
        auth_type: row.auth_type || null,
        has_credentials: Boolean(row.credentials_encrypted),
        webhook_enabled: Boolean(row.webhook_token),
      };
      if (state === 'error') {
        alerts.push({
          severity: 'error',
          provider: row.provider,
          code: 'connection_error',
          message: `${name} is in an error state${row.last_error ? `: ${row.last_error}` : '.'}`,
        });
      } else if (needsReauth) {
        alerts.push({
          severity: 'error',
          provider: row.provider,
          code: state,
          message: `${name} needs to be reauthorized before agents can use it.`,
        });
      } else if (state === 'connecting') {
        alerts.push({
          severity: 'warning',
          provider: row.provider,
          code: 'connecting',
          message: `${name} is saved but has not been verified yet.`,
        });
      } else if (state === 'connected' && expiresInHours !== null && expMs - nowMs <= expiryWarningMs) {
        alerts.push({
          severity: 'warning',
          provider: row.provider,
          code: 'token_expiring',
          message: `${name} credentials expire ${expiresInHours <= 0 ? 'now' : `in about ${Math.max(1, Math.round(expiresInHours))} hour(s)`}.`,
        });
      } else if (state === 'connected' && row.last_error) {
        alerts.push({
          severity: 'warning',
          provider: row.provider,
          code: 'last_error',
          message: `${name} reported an error on a recent check: ${String(row.last_error).slice(0, 160)}`,
        });
      }
      return card;
    })
    .sort((a, b) => {
      const rank = (s: string) => (s === 'connected' ? 2 : s === 'disabled' ? 1 : 0);
      return rank(a.state) - rank(b.state) || a.name.localeCompare(b.name);
    });

  // ---------- Execution aggregation ----------
  const agg = new Map<
    string,
    {
      provider: string;
      action: string;
      total: number;
      completed: number;
      failed: number;
      denied: number;
      awaiting_approval: number;
      rate_limited: number;
      circuit_open: number;
      reauth_required: number;
      latencySum: number;
      latencyCount: number;
      max_latency_ms: number;
      last_run_at: string | null;
      last_error: string | null;
    }
  >();
  for (const row of executions) {
    const key = `${row.provider}:${row.action}`;
    let item = agg.get(key);
    if (!item) {
      item = {
        provider: row.provider,
        action: row.action,
        total: 0,
        completed: 0,
        failed: 0,
        denied: 0,
        awaiting_approval: 0,
        rate_limited: 0,
        circuit_open: 0,
        reauth_required: 0,
        latencySum: 0,
        latencyCount: 0,
        max_latency_ms: 0,
        last_run_at: null,
        last_error: null,
      };
      agg.set(key, item);
    }
    item.total += 1;
    const status = String(row.status);
    if (status === 'completed') item.completed += 1;
    else if (status === 'failed') item.failed += 1;
    else if (status === 'denied') item.denied += 1;
    else if (status === 'awaiting_approval') item.awaiting_approval += 1;
    else if (status === 'rate_limited') item.rate_limited += 1;
    else if (status === 'circuit_open') item.circuit_open += 1;
    else if (status === 'reauth_required') item.reauth_required += 1;
    const latency = num(row.latency_ms);
    if (row.status === 'completed' || row.status === 'failed') {
      item.latencySum += latency;
      item.latencyCount += 1;
      if (latency > item.max_latency_ms) item.max_latency_ms = latency;
    }
    if (!item.last_run_at) item.last_run_at = iso(row.created_at);
    if (!item.last_error && row.error && (status === 'failed' || status === 'reauth_required')) {
      item.last_error = String(row.error).slice(0, 200);
    }
  }
  const actionCards = Array.from(agg.values())
    .map((item) => {
      const attempts = item.completed + item.failed;
      const successRate = attempts > 0 ? round((item.completed / attempts) * 100, 1) : null;
      const avgLatency = item.latencyCount > 0 ? Math.round(item.latencySum / item.latencyCount) : null;
      const name = nameByProvider.get(item.provider) || item.provider;
      if (item.circuit_open > 0) {
        alerts.push({
          severity: 'warning',
          provider: item.provider,
          code: 'circuit_open',
          message: `${name} / ${item.action} hit the failure circuit breaker ${item.circuit_open} time(s) recently.`,
        });
      }
      if (item.rate_limited > 0) {
        alerts.push({
          severity: 'warning',
          provider: item.provider,
          code: 'rate_limited',
          message: `${name} / ${item.action} reached its usage limit ${item.rate_limited} time(s) recently.`,
        });
      }
      if (attempts >= 3 && item.failed > item.completed) {
        alerts.push({
          severity: 'warning',
          provider: item.provider,
          code: 'high_error_rate',
          message: `${name} / ${item.action} failed ${item.failed} of its last ${attempts} attempts.`,
        });
      }
      return {
        provider: item.provider,
        provider_name: name,
        action: item.action,
        total: item.total,
        completed: item.completed,
        failed: item.failed,
        denied: item.denied,
        awaiting_approval: item.awaiting_approval,
        rate_limited: item.rate_limited,
        circuit_open: item.circuit_open,
        reauth_required: item.reauth_required,
        success_rate: successRate,
        avg_latency_ms: avgLatency,
        max_latency_ms: item.max_latency_ms,
        last_run_at: item.last_run_at,
        last_error: item.last_error,
      };
    })
    .sort((a, b) => (b.last_run_at || '').localeCompare(a.last_run_at || '') || a.provider.localeCompare(b.provider));

  // ---------- Inbound events ----------
  const eventCounts = { received: 0, processed: 0, failed: 0, dlq: 0 };
  for (const ev of events) {
    const status = String(ev.status) as keyof typeof eventCounts;
    if (status in eventCounts) eventCounts[status] += 1;
  }
  const recentEvents = events.slice(0, 20).map((ev) => ({
    id: ev.id,
    provider: ev.provider,
    event_type: ev.event_type,
    external_id: ev.external_id,
    status: ev.status,
    attempts: num(ev.attempts),
    last_error: ev.last_error || null,
    received_at: iso(ev.received_at),
    processed_at: iso(ev.processed_at),
  }));
  if (eventCounts.dlq > 0) {
    alerts.push({
      severity: 'error',
      provider: null,
      code: 'events_dlq',
      message: `${eventCounts.dlq} inbound integration event(s) failed permanently and are waiting in the dead-letter queue.`,
    });
  } else if (eventCounts.failed > 0) {
    alerts.push({
      severity: 'warning',
      provider: null,
      code: 'events_failed',
      message: `${eventCounts.failed} inbound integration event(s) failed and are scheduled for retry.`,
    });
  }

  // ---------- Approvals ----------
  const pendingItems = pendingApprovals.slice(0, 20).map((a) => ({
    id: a.id,
    provider: a.provider,
    action: a.action,
    agent_id: a.agent_id || null,
    status: a.status,
    created_at: iso(a.created_at),
    expires_at: iso(a.expires_at),
  }));
  const oldestPending = pendingApprovals.reduce<string | null>((oldest, a) => {
    const at = iso(a.created_at);
    if (!at) return oldest;
    return !oldest || at < oldest ? at : oldest;
  }, null);
  if (pendingApprovals.length > 0) {
    alerts.push({
      severity: 'info',
      provider: null,
      code: 'approvals_pending',
      message: `${pendingApprovals.length} agent action(s) are waiting for human approval.`,
    });
  }

  // ---------- Summary ----------
  const connected = connectionCards.filter((c) => c.state === 'connected').length;
  const disabled = connectionCards.filter((c) => c.state === 'disabled').length;
  const needsAttention = connectionCards.filter((c) => c.state === 'error' || c.state === 'auth_expired' || c.state === 'reauth_required').length;
  const failuresRecent = executions.filter((e) => e.status === 'failed').length;
  const rateLimitHits = executions.filter((e) => e.status === 'rate_limited').length;
  const circuitOpens = executions.filter((e) => e.status === 'circuit_open').length;
  const hasError = alerts.some((a) => a.severity === 'error');
  const hasWarning = alerts.some((a) => a.severity === 'warning');
  const status: IntegrationHealthSnapshot['status'] = hasError ? 'error' : hasWarning ? 'degraded' : 'ok';

  return {
    generated_at: new Date(nowMs).toISOString(),
    status,
    summary: {
      connections_total: connectionCards.length,
      connected,
      needs_attention: needsAttention,
      disabled,
      actions_total: actionCards.length,
      executions_recent: executions.length,
      failures_recent: failuresRecent,
      rate_limit_hits: rateLimitHits,
      circuit_opens: circuitOpens,
      events_dlq: eventCounts.dlq,
      events_failed: eventCounts.failed,
      approvals_pending: pendingApprovals.length,
      alerts_total: alerts.length,
    },
    connections: connectionCards,
    actions: actionCards,
    events: {
      total: events.length,
      received: eventCounts.received,
      processed: eventCounts.processed,
      failed: eventCounts.failed,
      dlq: eventCounts.dlq,
      recent: recentEvents,
    },
    approvals: {
      pending: pendingApprovals.length,
      oldest_pending_at: oldestPending,
      pending_items: pendingItems,
    },
    alerts,
    recent_executions: executions.slice(0, 20).map(shortenExecution),
  };
}

