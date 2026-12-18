import { z } from 'zod';
import { isPublicHttpsUrl, isRetryableStatus, providerErrorMessage, requirePublicHttpsUrl } from './http';
import type { CustomIntegrationRecord } from './repository';
import {
  ValidationError,
  type ActionOutcome,
  type AdapterContext,
  type AuthType,
  type ConfigField,
  type IntegrationActionSpec,
  type IntegrationDefinition,
  type UnifiedAction,
} from './types';

// Custom API integration builder: tenant-defined HTTPS APIs described by a
// base URL, auth method and a list of actions (method + path + optional input
// schema/templates). Every request goes through the SSRF guard, the universal
// auth layer and the executor's timeout/retry/audit pipeline. No arbitrary
// code executes; actions are declarative HTTP calls only.

export const CUSTOM_AUTH_TYPES: AuthType[] = ['bearer', 'api_key', 'basic', 'custom_headers', 'none'];
export const CUSTOM_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export const UNIFIED_ACTION_NAMES: UnifiedAction[] = [
  'SEND_WHATSAPP_MESSAGE',
  'SEND_EMAIL',
  'SEND_SMS',
  'CREATE_PAYMENT',
  'READ_SPREADSHEET',
  'SEARCH_CONTACTS',
  'GENERATE_AI_RESPONSE',
  'SEND_WEBHOOK',
  'HTTP_REQUEST',
];

export function customFieldsForAuth(authType: string): ConfigField[] {
  // Every custom integration can receive signed inbound events. The secret is
  // optional until the tenant creates an inbound subscription.
  const eventField: ConfigField = {
    key: 'webhook_secret',
    label: 'Inbound event signing secret (optional)',
    type: 'password',
    required: false,
    secret: true,
    placeholder: 'Shared secret used to verify X-Halo-Signature',
    help: 'When set, inbound events must carry X-Halo-Signature: sha256=<hmac-sha256 of raw body>.',
  };
  switch (authType) {
    case 'bearer':
      return [
        { key: 'token', label: 'Bearer token', type: 'password', required: true, secret: true, placeholder: 'Paste the API token' },
        eventField,
      ];
    case 'api_key':
      return [
        { key: 'api_key', label: 'API key', type: 'password', required: true, secret: true, placeholder: 'Paste the API key' },
        { key: 'api_key_header', label: 'Header name (optional)', type: 'text', required: false, default: 'x-api-key', placeholder: 'x-api-key' },
        eventField,
      ];
    case 'basic':
      return [
        { key: 'username', label: 'Username', type: 'text', required: true, secret: false, placeholder: 'API username' },
        { key: 'password', label: 'Password', type: 'password', required: true, secret: true, placeholder: 'API password' },
        eventField,
      ];
    case 'custom_headers':
      return [
        {
          key: 'headers',
          label: 'Custom headers (JSON)',
          type: 'textarea',
          required: true,
          secret: true,
          placeholder: '{"X-Api-Key": "...", "X-Account": "..."}',
          help: 'A JSON object of header names to values. Stored encrypted and never returned.',
        },
        eventField,
      ];
    default:
      return [eventField];
  }
}

function slug(value: any, fallback: string): string {
  const s = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_')
    .slice(0, 30);
  return /^[a-z]/.test(s) ? s : fallback;
}

function normalizeHeadersObject(raw: any): Record<string, any> {
  if (raw === undefined || raw === null || raw === '') return {};
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      throw new ValidationError('Custom headers must be a valid JSON object of header names to values.');
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('Custom headers must be a JSON object.');
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(value)) {
    if (!/^[A-Za-z0-9-]{1,64}$/.test(k)) throw new ValidationError(`Invalid header name: ${k}`);
    if (typeof v !== 'string' && typeof v !== 'number') throw new ValidationError(`Header ${k} must be a string.`);
    out[k] = String(v);
  }
  return out;
}

function normalizeQuery(raw: any): Record<string, string> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new ValidationError('Action query must be an object.');
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[k] = String(v);
  }
  return out;
}

export interface NormalizedCustomAction {
  name: string;
  method: (typeof CUSTOM_METHODS)[number];
  path: string;
  description: string;
  unified?: UnifiedAction;
  sensitive: boolean;
  toolName: string;
  query: Record<string, string>;
  body_template?: Record<string, any>;
  input_schema?: Record<string, any>;
}

export function normalizeCustomActions(rawActions: any, key: string): NormalizedCustomAction[] {
  if (!Array.isArray(rawActions) || rawActions.length === 0) throw new ValidationError('Add at least one action.');
  if (rawActions.length > 20) throw new ValidationError('A custom integration can define at most 20 actions.');
  const seen = new Set<string>();
  const tools = new Set<string>();
  const out: NormalizedCustomAction[] = [];
  rawActions.forEach((raw, idx) => {
    if (!raw || typeof raw !== 'object') throw new ValidationError(`Action ${idx + 1} must be an object.`);
    const name = slug(raw.name, '');
    if (!name) throw new ValidationError(`Action ${idx + 1}: name must start with a letter and use letters, numbers or underscores.`);
    if (seen.has(name)) throw new ValidationError(`Duplicate action name: ${name}`);
    seen.add(name);
    const method = String(raw.method || 'GET').toUpperCase();
    if (!CUSTOM_METHODS.includes(method as any)) throw new ValidationError(`Action ${name}: method must be one of ${CUSTOM_METHODS.join(', ')}.`);
    let path = String(raw.path || '').trim();
    if (!path) throw new ValidationError(`Action ${name}: path is required (e.g. /v1/items or /v1/items/{id}).`);
    if (!path.startsWith('/')) path = `/${path}`;
    if (path.length > 300 || /[?#]/.test(path) || /\s/.test(path)) throw new ValidationError(`Action ${name}: path must be a relative API path without spaces, ? or #.`);
    if (path.includes('..')) throw new ValidationError(`Action ${name}: path segments cannot contain "..".`);
    const description = String(raw.description || `${method} ${path}`).trim().slice(0, 300);
    let unified: UnifiedAction | undefined;
    if (raw.unified) {
      const u = String(raw.unified).trim().toUpperCase();
      if (!UNIFIED_ACTION_NAMES.includes(u as UnifiedAction)) throw new ValidationError(`Action ${name}: unknown unified action ${raw.unified}.`);
      unified = u as UnifiedAction;
    }
    let toolName = slug(raw.tool_name || `${key}_${name}`, `${key}_${name}`).slice(0, 60);
    if (tools.has(toolName)) toolName = `${toolName}_${idx + 1}`.slice(0, 60);
    tools.add(toolName);
    const query = normalizeQuery(raw.query);
    let body_template: Record<string, any> | undefined;
    if (raw.body_template !== undefined && raw.body_template !== null) {
      if (typeof raw.body_template !== 'object' || Array.isArray(raw.body_template)) throw new ValidationError(`Action ${name}: body_template must be a JSON object.`);
      if (JSON.stringify(raw.body_template).length > 20000) throw new ValidationError(`Action ${name}: body_template is too large.`);
      body_template = raw.body_template;
    }
    let input_schema: Record<string, any> | undefined;
    if (raw.input_schema !== undefined && raw.input_schema !== null) {
      if (typeof raw.input_schema !== 'object' || Array.isArray(raw.input_schema)) throw new ValidationError(`Action ${name}: input_schema must be a JSON Schema object.`);
      if (JSON.stringify(raw.input_schema).length > 20000) throw new ValidationError(`Action ${name}: input_schema is too large.`);
      input_schema = raw.input_schema;
    }
    out.push({
      name,
      method: method as NormalizedCustomAction['method'],
      path,
      description,
      unified,
      sensitive: Boolean(raw.sensitive),
      toolName,
      query,
      body_template,
      input_schema,
    });
  });
  return out;
}

export interface NormalizedCustomIntegration {
  key: string;
  name: string;
  description: string | null;
  category: string;
  base_url: string;
  auth_type: AuthType;
  actions: NormalizedCustomAction[];
  test_method: (typeof CUSTOM_METHODS)[number];
  test_path: string;
  docs_url: string | null;
}

export function validateCustomIntegrationInput(input: any): NormalizedCustomIntegration {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ValidationError('Custom integration payload must be an object.');
  const key = slug(input.key || input.name, '');
  if (!key || key.length < 2) throw new ValidationError('Key must be 2-30 characters, start with a letter and use letters, numbers or underscores.');
  const name = String(input.name || '').trim();
  if (name.length < 2 || name.length > 120) throw new ValidationError('Name must be 2-120 characters.');
  const base_url = requirePublicHttpsUrl(input.base_url, 'Base URL');
  const auth_type = String(input.auth_type || 'bearer').toLowerCase() as AuthType;
  if (!CUSTOM_AUTH_TYPES.includes(auth_type)) throw new ValidationError(`auth_type must be one of ${CUSTOM_AUTH_TYPES.join(', ')}.`);
  const test_method = String(input.test_method || 'GET').toUpperCase();
  if (!CUSTOM_METHODS.includes(test_method as any)) throw new ValidationError('test_method must be GET, POST, PUT, PATCH or DELETE.');
  let test_path = String(input.test_path || '/').trim() || '/';
  if (!test_path.startsWith('/')) test_path = `/${test_path}`;
  if (/[?#\s]/.test(test_path) || test_path.includes('..')) throw new ValidationError('test_path must be a relative API path without spaces, ? or #.');
  let docs_url: string | null = null;
  if (input.docs_url) {
    const d = String(input.docs_url).trim();
    if (!/^https:\/\//i.test(d)) throw new ValidationError('docs_url must start with https://');
    docs_url = d.slice(0, 500);
  }
  const description = input.description ? String(input.description).trim().slice(0, 500) : null;
  const category = /^[a-z_]{2,30}$/.test(String(input.category || '')) ? String(input.category) : 'custom';
  return {
    key,
    name,
    description,
    category,
    base_url,
    auth_type,
    actions: normalizeCustomActions(input.actions, key),
    test_method: test_method as NormalizedCustomIntegration['test_method'],
    test_path,
    docs_url,
  };
}

export function customProviderId(key: string): string {
  return `custom_${key}`;
}

export function customKeyFromProvider(provider: string): string | null {
  return provider.startsWith('custom_') ? provider.slice('custom_'.length) : null;
}

function customParameters(action: NormalizedCustomAction): Record<string, any> {
  if (action.input_schema) return action.input_schema;
  return {
    type: 'object',
    properties: {
      params: { type: 'object', description: 'Values for {placeholders} in the path' },
      query: { type: 'object', description: 'Query string parameters' },
      body: { type: 'object', description: 'JSON request body (for non-GET requests)' },
    },
    additionalProperties: true,
  };
}

function validateCustomArgs(action: NormalizedCustomAction, args: any): Record<string, any> {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new ValidationError('Arguments must be a JSON object.');
  let serialized = '';
  try {
    serialized = JSON.stringify(args);
  } catch {
    throw new ValidationError('Arguments must be JSON-serialisable.');
  }
  if (serialized.length > 50000) throw new ValidationError('Arguments are too large (max 50 KB).');
  const params = args.params && typeof args.params === 'object' ? args.params : args;
  const placeholders = Array.from(action.path.matchAll(/\{([A-Za-z0-9_]+)\}/g)).map((m) => m[1]);
  for (const key of placeholders) {
    const value = params?.[key];
    if (value === undefined || value === null || String(value).trim() === '') throw new ValidationError(`Missing path parameter: ${key}`);
  }
  if (action.input_schema?.required && Array.isArray(action.input_schema.required)) {
    for (const field of action.input_schema.required) {
      if (typeof field === 'string' && (args[field] === undefined || args[field] === null || args[field] === '')) {
        throw new ValidationError(`Missing required field: ${field}`);
      }
    }
  }
  return args;
}

function substituteTemplate(template: any, args: Record<string, any>): any {
  if (typeof template === 'string') {
    const whole = template.match(/^\{\{\s*([A-Za-z0-9_.]+)\s*\}\}$/);
    const lookup = (path: string) => path.split('.').reduce<any>((acc, part) => (acc && typeof acc === 'object' ? acc[part] : undefined), args);
    if (whole) {
      const value = lookup(whole[1]);
      return value === undefined ? null : value;
    }
    return template.replace(/\{\{\s*([A-Za-z0-9_.]+)\s*\}\}/g, (_m, path) => {
      const value = lookup(path);
      return value === undefined || value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
    });
  }
  if (Array.isArray(template)) return template.map((item) => substituteTemplate(item, args));
  if (template && typeof template === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(template)) out[k] = substituteTemplate(v, args);
    return out;
  }
  return template;
}

export async function executeCustomAction(ctx: AdapterContext, action: NormalizedCustomAction, rawArgs: any): Promise<ActionOutcome> {
  const args = validateCustomArgs(action, rawArgs);
  const base = String(ctx.config.base_url || '').replace(/\/+$/, '');
  if (!isPublicHttpsUrl(base)) return { ok: false, detail: 'Custom integration base URL is not a public https:// URL.' };
  const params = args.params && typeof args.params === 'object' ? args.params : args;
  const path = action.path.replace(/\{([A-Za-z0-9_]+)\}/g, (_m: string, key: string) => encodeURIComponent(String(params[key])));
  const url = `${base}${path}`;
  if (!isPublicHttpsUrl(url)) return { ok: false, detail: 'Resolved URL is not allowed.' };
  const query: Record<string, any> = { ...action.query };
  if (args.query && typeof args.query === 'object' && !Array.isArray(args.query)) {
    for (const [k, v] of Object.entries(args.query)) {
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') query[k] = v;
    }
  }
  const method = action.method;
  let body: any;
  if (method !== 'GET') {
    if (action.body_template) body = substituteTemplate(action.body_template, args);
    else if (args.body && typeof args.body === 'object') body = args.body;
    else {
      const rest: Record<string, any> = {};
      for (const [k, v] of Object.entries(args)) if (!['params', 'query', 'body'].includes(k)) rest[k] = v;
      body = rest;
    }
    if (JSON.stringify(body ?? {}).length > 50000) return { ok: false, detail: 'Request body is too large (max 50 KB).' };
  }
  const res = await ctx.request(url, { method, query, body, timeoutMs: 15000 });
  if (!res.ok) {
    return { ok: false, httpStatus: res.status, retryable: isRetryableStatus(res.status), detail: providerErrorMessage(res) };
  }
  return { ok: true, httpStatus: res.status, data: { status: res.status, latency_ms: res.latencyMs, body: res.data } };
}

export function buildCustomDefinition(row: CustomIntegrationRecord): IntegrationDefinition {
  const providerId = customProviderId(row.key);
  const authType = (CUSTOM_AUTH_TYPES.includes(row.auth_type as AuthType) ? row.auth_type : 'bearer') as AuthType;
  const actions: NormalizedCustomAction[] = Array.isArray(row.actions) ? row.actions : [];
  const specList: IntegrationActionSpec[] = actions.map((a) => ({
    name: a.name,
    unified: a.unified || 'HTTP_REQUEST',
    toolName: a.toolName,
    description: a.description,
    sensitive: Boolean(a.sensitive),
    sideEffect: a.method === 'GET' ? 'none' : a.sensitive ? 'send' : 'write',
    parameters: customParameters(a),
    validate: (args: any) => validateCustomArgs(a, args),
  }));
  const byName = new Map(actions.map((a) => [a.name, a]));

  return {
    id: providerId,
    name: row.name,
    provider: row.name,
    description: row.description || `Custom API integration (${row.base_url})`,
    category: 'custom',
    website: row.base_url,
    docsUrl: row.docs_url || undefined,
    docsLabel: 'API documentation',
    badge: 'Custom',
    authTypes: [authType],
    fields: customFieldsForAuth(authType),
    actions: specList,
    triggers: [{ name: 'inbound_event', eventType: 'integration.event', description: 'Signed events delivered to the connection webhook URL' }],
    permissions: specList.map((a) => a.unified || a.name),
    limits: { timeoutMs: 15000, retries: 0 },
    testLabel: 'Test endpoint',
    baseUrl: row.base_url,
    custom: true,
    async verify(ctx) {
      const base = String(row.base_url || '').replace(/\/+$/, '');
      const url = `${base}${row.test_path || '/'}`;
      if (!isPublicHttpsUrl(url)) return { ok: false, detail: 'Test URL is not a public https:// URL.' };
      try {
        const res = await ctx.request(url, { method: String(row.test_method || 'GET').toUpperCase(), timeoutMs: 12000 });
        if (res.ok) {
          return {
            ok: true,
            detail: `Endpoint responded HTTP ${res.status} in ${res.latencyMs}ms.`,
            meta: { status: res.status, latency_ms: res.latencyMs },
            status: 'connected',
          };
        }
        return {
          ok: false,
          detail: providerErrorMessage(res),
          meta: { status: res.status },
          ...(res.status === 401 || res.status === 403 ? { status: 'reauth_required' as const } : {}),
        };
      } catch (err: any) {
        return { ok: false, detail: String(err?.message || 'Could not reach the endpoint').slice(0, 240) };
      }
    },
    async execute(ctx, action, args) {
      const def = byName.get(action.name);
      if (!def) throw new ValidationError(`Action ${action.name} is not defined for this custom integration.`);
      return executeCustomAction(ctx, def, args);
    },
    async handleEvent(ctx) {
      const payload = ctx.payload && typeof ctx.payload === 'object' ? ctx.payload : {};
      const eventType = typeof payload.event === 'string' && payload.event.trim() ? payload.event.trim().slice(0, 80) : 'integration.event';
      return { eventType, payload };
    },
  };
}

export { normalizeHeadersObject };
