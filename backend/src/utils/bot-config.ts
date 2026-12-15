// Per-tenant bot configuration helpers. Pure functions so they can be unit
// tested and shared by the settings API, the WhatsApp engine and the AI service.
// Tenants customize these from Settings > AI Assistant; no code changes needed.

export interface CollectFieldDef {
  key: string;
  label: string;
  prompt: string;
  enabled: boolean;
}

export type BotRuleAction = 'none' | 'handoff' | 'requirements';

export interface BotRule {
  keyword: string;
  response: string;
  action: BotRuleAction;
  enabled: boolean;
}

export const BUILTIN_COLLECT_KEYS = ['full_name', 'email', 'location', 'product_interest'] as const;

export const DEFAULT_COLLECT_FIELDS: CollectFieldDef[] = [
  { key: 'full_name', label: 'Full name', prompt: 'Could you please tell me your full name?', enabled: true },
  { key: 'email', label: 'Email address', prompt: 'Could you please share your email address so we can send you more information?', enabled: true },
  { key: 'location', label: 'Location', prompt: 'Could you please share your location (city/country)?', enabled: true },
  { key: 'product_interest', label: 'Product or service', prompt: 'What product or service are you interested in?', enabled: true },
];

const BUILTIN_DEFAULTS: Record<string, CollectFieldDef> = Object.fromEntries(
  DEFAULT_COLLECT_FIELDS.map((f) => [f.key, f])
);

export function slugifyFieldKey(label: string): string {
  const slug = String(label || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return slug ? `custom_${slug}` : 'custom_field';
}

function cleanText(value: any, max: number): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

// Normalize a tenant's field-collection list. Unknown/duplicate keys are
// dropped, labels and prompts are capped, custom keys are slugified.
export function normalizeCollectFields(input: any): CollectFieldDef[] {
  if (!Array.isArray(input) || input.length === 0) {
    return DEFAULT_COLLECT_FIELDS.map((f) => ({ ...f }));
  }
  const seen = new Set<string>();
  const result: CollectFieldDef[] = [];

  for (const raw of input) {
    if (result.length >= 12) break;
    if (!raw || typeof raw !== 'object') continue;
    const builtin = BUILTIN_DEFAULTS[String(raw.key || '')];
    const label = cleanText(raw.label, 80) || builtin?.label || '';
    if (!label) continue;

    let key = String(raw.key || '').trim();
    if (builtin) {
      key = builtin.key;
    } else if (/^[a-z][a-z0-9_]{1,39}$/.test(key) && key.startsWith('custom_')) {
      // keep tenant-chosen custom key
    } else {
      key = slugifyFieldKey(label);
    }
    if (seen.has(key)) continue;
    seen.add(key);

    const prompt =
      cleanText(raw.prompt, 300) ||
      builtin?.prompt ||
      `Could you please share your ${label.toLowerCase()}?`;
    result.push({ key, label, prompt, enabled: raw.enabled !== false });
  }

  if (result.length === 0) return DEFAULT_COLLECT_FIELDS.map((f) => ({ ...f }));
  return result;
}

// Fields from settings, falling back to the defaults for older tenants.
export function collectFieldsFor(settings: any): CollectFieldDef[] {
  return normalizeCollectFields(settings?.bot_collect_fields);
}

const RULE_ACTIONS: BotRuleAction[] = ['none', 'handoff', 'requirements'];

export function normalizeBotRules(input: any): BotRule[] {
  if (!Array.isArray(input)) return [];
  const result: BotRule[] = [];
  for (const raw of input) {
    if (result.length >= 50) break;
    if (!raw || typeof raw !== 'object') continue;
    const keyword = cleanText(raw.keyword, 80).toLowerCase();
    if (!keyword) continue;
    const action = RULE_ACTIONS.includes(raw.action) ? (raw.action as BotRuleAction) : 'none';
    result.push({
      keyword,
      response: String(raw.response ?? '').trim().slice(0, 1000),
      action,
      enabled: raw.enabled !== false,
    });
  }
  return result;
}

export function normalizeHandoffKeywords(input: any): string[] {
  const list = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(',')
      : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of list) {
    const keyword = cleanText(raw, 50).toLowerCase();
    if (!keyword || seen.has(keyword)) continue;
    seen.add(keyword);
    result.push(keyword);
    if (result.length >= 30) break;
  }
  return result;
}

export const TONE_INSTRUCTIONS: Record<string, string> = {
  friendly: 'Be warm, friendly and conversational.',
  professional: 'Be professional, polite and concise.',
  playful: 'Be cheerful and playful, with light humour where appropriate.',
  formal: 'Be formal and respectful, with no slang or emojis.',
  concise: 'Be brief and to the point, with very short replies.',
};

export function toneInstruction(tone: any): string {
  const key = String(tone || 'friendly').trim().toLowerCase();
  return TONE_INSTRUCTIONS[key] || TONE_INSTRUCTIONS.friendly;
}

// Instruction lines appended to the AI system prompt from tenant settings.
export function buildAssistantInstructions(settings: any, businessName?: string): string {
  const business = String(businessName || '').trim() || 'the business';
  const assistantName = String(settings?.bot_assistant_name || '').trim().slice(0, 100);
  const lines: string[] = [];

  lines.push(
    assistantName
      ? `Your name is ${assistantName}. You are the WhatsApp assistant for ${business}.`
      : `You are the WhatsApp assistant for ${business}.`
  );
  lines.push(toneInstruction(settings?.bot_tone));

  const language = String(settings?.bot_language || 'auto').trim();
  if (language && language.toLowerCase() !== 'auto') {
    lines.push(`Always reply in ${language.slice(0, 60)}.`);
  } else {
    lines.push("Reply in the same language as the lead's last message.");
  }

  const about = String(settings?.bot_about || '').trim();
  if (about) lines.push(`About the business: ${about.slice(0, 1500)}`);

  const services = String(settings?.bot_services || '').trim();
  if (services) lines.push(`Products and services: ${services.slice(0, 1500)}`);

  lines.push(
    'Formatting: write like a person texting on WhatsApp. Short paragraphs, no long essays, no markdown tables or headings.',
    'Ask only one question at a time, and never repeat a question the lead already answered.',
    'Use only facts from the approved business information and knowledge provided. Never invent prices, discounts, dates, policies or documents.',
    'If you do not know something, say so honestly and tell the lead a team member will confirm it.',
    'When the lead seems ready, guide them gently to the next step instead of pushing hard.'
  );

  return lines.join('\n');
}
