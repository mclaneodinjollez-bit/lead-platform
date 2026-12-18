import { z } from 'zod';
import { CONNECTORS, type ConnectorProvider, type ConnectorField } from '../integrations/connectors';
import { isPublicHttpsUrl, isRetryableStatus, providerErrorMessage } from './http';
import { ValidationError, type AdapterContext, type ConfigFieldType, type IntegrationActionSpec, type IntegrationDefinition } from './types';

// Bridges the pre-engine connector catalogue into the universal contract so
// existing marketplace connections keep working and gain actions where real
// provider endpoints exist (Stripe PaymentIntents, HubSpot contact search).

function mapFieldType(t: ConnectorField['type']): ConfigFieldType {
  if (t === 'password') return 'password';
  if (t === 'url') return 'url';
  if (t === 'email') return 'email';
  return 'text';
}

function bridgeFields(connector: ConnectorProvider) {
  return connector.fields.map((f) => ({
    key: f.key,
    label: f.label,
    type: f.secret && f.type !== 'url' ? ('password' as ConfigFieldType) : mapFieldType(f.type),
    required: f.required,
    secret: Boolean(f.secret),
    placeholder: f.placeholder || '',
    help: f.help || '',
  }));
}

function legacyDetail(err: any): string {
  const raw = String(err?.response?.data?.message || err?.response?.data?.error_description || err?.response?.data?.error || err?.message || 'Verification failed');
  return raw.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').slice(0, 260);
}

const stripePaymentAction: IntegrationActionSpec = {
  name: 'create_payment',
  unified: 'CREATE_PAYMENT',
  toolName: 'create_payment',
  sideEffect: 'send',
  description: 'Create a Stripe PaymentIntent and return its client secret. Sensitive: requires human approval for agents.',
  sensitive: true,
  parameters: {
    type: 'object',
    properties: {
      amount: { type: 'number', description: 'Amount in the smallest currency unit (e.g. cents/pesewas)' },
      currency: { type: 'string', description: 'ISO currency code, e.g. usd, ghs, eur' },
      description: { type: 'string', description: 'What the payment is for' },
      customer_email: { type: 'string', description: 'Optional customer email for the receipt' },
    },
    required: ['amount', 'currency'],
    additionalProperties: false,
  },
  validate: (args: any) => {
    const parsed = z
      .object({
        amount: z.number().int().min(1).max(99_999_999),
        currency: z.string().trim().toLowerCase().regex(/^[a-z]{3}$/, 'currency must be a 3-letter code'),
        description: z.string().trim().max(300).optional(),
        customer_email: z.string().trim().email().optional(),
      })
      .strict()
      .safeParse(args);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; '));
    return parsed.data;
  },
  limits: { timeoutMs: 15000 },
};

const hubspotSearchAction: IntegrationActionSpec = {
  name: 'search_contacts',
  unified: 'SEARCH_CONTACTS',
  toolName: 'search_contacts',
  sideEffect: 'none',
  description: 'Search HubSpot CRM contacts by email, name or company.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Email, name or company text to search for' },
      limit: { type: 'number', description: 'Maximum results (1-20, default 5)' },
    },
    required: ['query'],
    additionalProperties: false,
  },
  validate: (args: any) => {
    const parsed = z
      .object({ query: z.string().trim().min(2).max(120), limit: z.number().int().min(1).max(20).optional() })
      .strict()
      .safeParse(args);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; '));
    return parsed.data;
  },
  limits: { timeoutMs: 12000, retries: 1 },
};

const legacyWebhookSendAction: IntegrationActionSpec = {
  name: 'send_webhook',
  unified: 'SEND_WEBHOOK',
  toolName: 'send_webhook',
  sideEffect: 'send',
  description: 'POST a JSON event to this webhook URL, signed with X-Halo-Signature when a signing secret is set.',
  parameters: {
    type: 'object',
    properties: {
      event: { type: 'string', description: 'Event name, e.g. lead.updated' },
      payload: { type: 'object', description: 'JSON data to deliver' },
    },
    required: ['payload'],
    additionalProperties: false,
  },
  validate: (args: any) => {
    const parsed = z
      .object({ event: z.string().trim().max(100).optional(), payload: z.record(z.any()) })
      .strict()
      .safeParse(args);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; '));
    return parsed.data;
  },
  limits: { timeoutMs: 10000, retries: 1 },
};

function stripeExecute(ctx: AdapterContext, args: any) {
  return (async () => {
    const key = String(ctx.secrets.secret_key || '');
    const form: Record<string, string> = {
      amount: String(args.amount),
      currency: String(args.currency),
      'automatic_payment_methods[enabled]': 'true',
      'metadata[tenant_id]': ctx.tenantId,
    };
    if (args.description) form.description = String(args.description);
    if (args.customer_email) form.receipt_email = String(args.customer_email);
    const res = await ctx.transport('https://api.stripe.com/v1/payment_intents', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Idempotency-Key': ctx.idempotencyKey || `halo-${ctx.tenantId}-${Date.now()}` },
      form,
      timeoutMs: 15000,
    });
    if (!res.ok) {
      return { ok: false, httpStatus: res.status, retryable: isRetryableStatus(res.status), detail: providerErrorMessage(res) };
    }
    const d = res.data || {};
    return {
      ok: true,
      httpStatus: res.status,
      data: { id: d.id, client_secret: d.client_secret, status: d.status, amount: d.amount, currency: d.currency },
    };
  })();
}

function hubspotExecute(ctx: AdapterContext, args: any) {
  return (async () => {
    const token = String(ctx.secrets.private_app_token || '');
    const limit = Number(args.limit) || 5;
    const body = {
      limit,
      properties: ['email', 'firstname', 'lastname', 'company', 'phone'],
      filterGroups: ['email', 'firstname', 'lastname', 'company'].map((propertyName) => ({
        filters: [{ propertyName, operator: 'CONTAINS_TOKEN', value: args.query }],
      })),
    };
    const res = await ctx.transport('https://api.hubapi.com/crm/v3/objects/contacts/search', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body,
      timeoutMs: 12000,
    });
    if (!res.ok) {
      return { ok: false, httpStatus: res.status, retryable: isRetryableStatus(res.status), detail: providerErrorMessage(res) };
    }
    const results = Array.isArray(res.data?.results) ? res.data.results : [];
    return {
      ok: true,
      httpStatus: res.status,
      data: {
        total: Number(res.data?.total || results.length),
        contacts: results.map((c: any) => ({
          id: c.id,
          email: c.properties?.email || null,
          first_name: c.properties?.firstname || null,
          last_name: c.properties?.lastname || null,
          company: c.properties?.company || null,
          phone: c.properties?.phone || null,
        })),
      },
    };
  })();
}

function legacyWebhookExecute(ctx: AdapterContext, args: any) {
  return (async () => {
    const url = String(ctx.secrets.url || ctx.config.url || '');
    if (!isPublicHttpsUrl(url)) return { ok: false, detail: 'Webhook URL is not a public https:// URL.' };
    const crypto = require('crypto') as typeof import('crypto');
    const body = JSON.stringify({
      event: args.event || 'integration.event',
      source: 'halo-halo',
      delivery_id: ctx.idempotencyKey || crypto.randomUUID(),
      sent_at: new Date().toISOString(),
      data: args.payload,
    });
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Halo-Event': args.event || 'integration.event',
      'X-Halo-Delivery': ctx.idempotencyKey || '',
    };
    const signingSecret = String(ctx.secrets.signing_secret || '');
    if (signingSecret) {
      headers['X-Halo-Signature'] = `sha256=${crypto.createHmac('sha256', signingSecret).update(body).digest('hex')}`;
    }
    const res = await ctx.transport(url, { method: 'POST', headers, rawBody: body, timeoutMs: 10000 });
    if (!res.ok) {
      return { ok: false, httpStatus: res.status, retryable: isRetryableStatus(res.status), detail: providerErrorMessage(res) };
    }
    return { ok: true, httpStatus: res.status, data: { delivered: true, status: res.status } };
  })();
}

export function bridgeLegacyConnector(connector: ConnectorProvider): IntegrationDefinition {
  const actions: IntegrationActionSpec[] = [];
  if (connector.id === 'stripe') actions.push(stripePaymentAction);
  if (connector.id === 'hubspot') actions.push(hubspotSearchAction);
  if (connector.id === 'webhook') actions.push(legacyWebhookSendAction);

  return {
    id: connector.id,
    name: connector.name,
    provider: connector.name,
    description: connector.description,
    category: connector.category,
    website: connector.website,
    authTypes: ['api_key'],
    fields: bridgeFields(connector),
    actions,
    triggers: connector.id === 'webhook' ? [{ name: 'inbound_event', eventType: 'integration.event', description: 'Signed inbound deliveries' }] : [],
    permissions: actions.map((a) => a.unified || a.name),
    testLabel: connector.testLabel,
    legacy: true,
    async verify(ctx) {
      try {
        const result = await connector.test({ ...ctx.config, ...ctx.secrets }, ctx.secrets);
        return { ok: Boolean(result.ok), detail: String(result.detail || (result.ok ? 'Verified' : 'Verification failed')).slice(0, 300), meta: result.meta };
      } catch (err: any) {
        return { ok: false, detail: legacyDetail(err) };
      }
    },
    async execute(ctx, action, args) {
      if (connector.id === 'stripe' && action.name === 'create_payment') return stripeExecute(ctx, args);
      if (connector.id === 'hubspot' && action.name === 'search_contacts') return hubspotExecute(ctx, args);
      if (connector.id === 'webhook' && action.name === 'send_webhook') return legacyWebhookExecute(ctx, args);
      throw new ValidationError(`Action ${action.name} is not implemented for ${connector.name}.`);
    },
    async handleEvent(ctx) {
      const payload = ctx.payload && typeof ctx.payload === 'object' ? ctx.payload : {};
      const eventType = typeof payload.event === 'string' && payload.event.trim() ? payload.event.trim().slice(0, 80) : 'integration.event';
      return { eventType, payload };
    },
  };
}

export function buildLegacyDefinitions(): IntegrationDefinition[] {
  return CONNECTORS.map(bridgeLegacyConnector);
}
