// Universal Integration Engine — shared contract.
// Every integration (built-in adapter, bridged legacy connector, or tenant
// custom API) is described by one IntegrationDefinition: auth, fields,
// actions, triggers, limits and a live verify function.

export type IntegrationCategory =
  | 'ai'
  | 'messaging'
  | 'email'
  | 'sms'
  | 'crm'
  | 'payments'
  | 'productivity'
  | 'commerce'
  | 'automation'
  | 'custom';

export type AuthType = 'api_key' | 'bearer' | 'basic' | 'oauth2' | 'custom_headers' | 'none';

export type UnifiedAction =
  | 'SEND_WHATSAPP_MESSAGE'
  | 'SEND_EMAIL'
  | 'SEND_SMS'
  | 'CREATE_PAYMENT'
  | 'READ_SPREADSHEET'
  | 'SEARCH_CONTACTS'
  | 'GENERATE_AI_RESPONSE'
  | 'SEND_WEBHOOK'
  | 'HTTP_REQUEST';

export type ConnectionState =
  | 'not_connected'
  | 'connecting'
  | 'connected'
  | 'auth_expired'
  | 'error'
  | 'reauth_required'
  | 'disabled';

export type ConfigFieldType = 'text' | 'password' | 'url' | 'email' | 'number' | 'select' | 'textarea' | 'bool';

export interface ConfigField {
  key: string;
  label: string;
  type: ConfigFieldType;
  required: boolean;
  secret?: boolean;
  placeholder?: string;
  help?: string;
  default?: any;
  options?: { value: string; label: string }[];
}

export interface ActionLimits {
  maxPerMinute?: number;
  maxPerHour?: number;
  maxPerDay?: number;
  timeoutMs?: number;
  retries?: number;
}

export interface IntegrationActionSpec {
  /** Canonical action name inside the integration, e.g. "send_message". */
  name: string;
  /** Unified cross-provider action name, when one applies. */
  unified?: UnifiedAction;
  /** Tool name exposed to agents (snake_case). */
  toolName: string;
  description: string;
  /** Sensitive actions always require human approval when invoked by an agent. */
  sensitive?: boolean;
  /** How the agent runtime classifies this action for write caps. */
  sideEffect?: 'none' | 'write' | 'send';
  /** JSON Schema shown to the model. */
  parameters: Record<string, any>;
  /** Optional strict validation/normalisation; throws on invalid input. */
  validate?: (args: any) => any;
  limits?: ActionLimits;
}

export interface IntegrationTriggerSpec {
  name: string;
  eventType: string;
  description: string;
}

export interface HttpRequestInit {
  method?: string;
  headers?: Record<string, string>;
  query?: Record<string, string | number | boolean | undefined | null>;
  /** JSON body (when rawBody/form are absent). */
  body?: any;
  rawBody?: string;
  form?: Record<string, string>;
  timeoutMs?: number;
  /** Do not follow redirects (always true for integration calls). */
  maxRedirects?: number;
}

export interface HttpResponse {
  ok: boolean;
  status: number;
  data: any;
  text: string;
  headers: Record<string, string>;
  latencyMs: number;
}

export type HttpTransport = (url: string, init?: HttpRequestInit) => Promise<HttpResponse>;

export interface AuthorizedRequest {
  (url: string, init?: HttpRequestInit): Promise<HttpResponse>;
}

export interface AdapterContext {
  tenantId: string;
  provider: string;
  /** Non-secret configuration (merged with definition baseUrl for custom APIs). */
  config: Record<string, any>;
  /** Decrypted credentials, only available server-side. */
  secrets: Record<string, any>;
  authType: AuthType;
  transport: HttpTransport;
  /** Transport call with the connection's auth automatically applied. */
  request: AuthorizedRequest;
  settings?: Record<string, any> | null;
  idempotencyKey?: string;
}

export interface VerifyResult {
  ok: boolean;
  detail: string;
  meta?: Record<string, any>;
  status?: 'connected' | 'auth_expired' | 'reauth_required';
  tokenExpiresAt?: string | null;
}

export interface UsageMeta {
  provider: string;
  model: string;
  tokensIn?: number;
  tokensOut?: number;
}

export interface ActionOutcome {
  ok?: boolean;
  data?: any;
  detail?: string;
  httpStatus?: number;
  retryable?: boolean;
  usage?: UsageMeta;
}

export interface EventContext extends AdapterContext {
  eventType: string;
  payload: any;
  headers: Record<string, any>;
}

export interface IntegrationDefinition {
  id: string;
  name: string;
  provider: string;
  description: string;
  category: IntegrationCategory;
  website?: string;
  docsUrl?: string;
  docsLabel?: string;
  badge?: string;
  authTypes: AuthType[];
  fields: ConfigField[];
  actions: IntegrationActionSpec[];
  triggers?: IntegrationTriggerSpec[];
  /** Human-readable permission scopes this integration exposes. */
  permissions?: string[];
  limits?: ActionLimits;
  testLabel?: string;
  /** Custom API base URL (tenant-owned definitions only). */
  baseUrl?: string;
  /** True when this definition bridges a pre-engine connector. */
  legacy?: boolean;
  custom?: boolean;
  verify: (ctx: AdapterContext) => Promise<VerifyResult>;
  execute?: (ctx: AdapterContext, action: IntegrationActionSpec, args: any) => Promise<ActionOutcome>;
  handleEvent?: (ctx: EventContext) => Promise<{ eventType: string; payload: any }>;
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export const MASKED_SECRET = '***encrypted***';

export function isMasked(value: any): boolean {
  return typeof value === 'string' && value.includes(MASKED_SECRET);
}

export function fieldVisibleToClient(field: ConfigField) {
  return {
    key: field.key,
    label: field.label,
    type: field.type,
    required: field.required,
    secret: Boolean(field.secret),
    placeholder: field.placeholder || '',
    help: field.help || '',
    default: field.default,
    options: field.options || [],
  };
}

export function publicActionSpec(action: IntegrationActionSpec) {
  return {
    name: action.name,
    unified: action.unified || null,
    toolName: action.toolName,
    description: action.description,
    sensitive: Boolean(action.sensitive),
    side_effect: action.sideEffect || null,
    parameters: action.parameters,
    limits: action.limits || {},
  };
}

export function publicDefinition(def: IntegrationDefinition) {
  return {
    id: def.id,
    name: def.name,
    provider: def.provider,
    description: def.description,
    category: def.category,
    website: def.website || null,
    docs_url: def.docsUrl || null,
    docs_label: def.docsLabel || 'Open setup guide',
    badge: def.badge || null,
    auth_types: def.authTypes,
    fields: def.fields.map(fieldVisibleToClient),
    actions: def.actions.map(publicActionSpec),
    triggers: def.triggers || [],
    permissions: def.permissions || [],
    limits: def.limits || {},
    test_label: def.testLabel || 'Save and verify',
    legacy: Boolean(def.legacy),
    custom: Boolean(def.custom),
    has_test_connection: def.id !== 'whatsapp', // WhatsApp is configured in Settings first
  };
}
