// AI agent presets and configuration normalization (pure, tenant-safe).
// An "agent" is a named assistant configuration: role, tone, language, mode,
// prompt, welcome message and behaviour. Activating an agent copies this
// config into tenant_settings, which the WhatsApp engine already consumes.

export interface AgentConfig {
  assistantName: string;
  tone: string;
  language: string;
  mode: string;
  welcomeMessage: string;
  systemPrompt: string;
  about: string;
  services: string;
  extractEnabled: boolean;
  handoffKeywords: string[];
  model: string;
  temperature: number;
  maxTokens: number;
}

export interface AgentRolePreset {
  id: string;
  label: string;
  description: string;
  defaultName: string;
  config: AgentConfig;
}

const baseBehavior =
  'Never invent prices, discounts, dates, policies or documents. If you do not know something, say so and offer to connect them with a human team member. Keep replies short and easy to read on a phone.';

export const AGENT_ROLE_PRESETS: AgentRolePreset[] = [
  {
    id: 'sales',
    label: 'Sales Agent',
    description: 'Qualifies leads, answers product questions and guides buyers to requirements.',
    defaultName: 'Sales Assistant',
    config: {
      assistantName: '',
      tone: 'friendly',
      language: 'auto',
      mode: 'guided',
      welcomeMessage: '',
      systemPrompt: `You are a friendly sales assistant chatting on WhatsApp. Help prospects learn about our products and services, answer their questions using the approved business information, and guide them gently to the next step. ${baseBehavior}`,
      about: '',
      services: '',
      extractEnabled: true,
      handoffKeywords: [],
      model: '',
      temperature: 0.7,
      maxTokens: 500,
    },
  },
  {
    id: 'support',
    label: 'Support Agent',
    description: 'Answers support questions from the knowledge base and escalates sensitive issues.',
    defaultName: 'Support Assistant',
    config: {
      assistantName: '',
      tone: 'professional',
      language: 'auto',
      mode: 'conversational',
      welcomeMessage: '',
      systemPrompt: `You are a professional customer support assistant chatting on WhatsApp. Answer questions accurately using only the approved knowledge provided, give clear step-by-step help when asked, confirm you understand the problem, and escalate to a human whenever the issue is urgent or sensitive. ${baseBehavior}`,
      about: '',
      services: '',
      extractEnabled: true,
      handoffKeywords: ['complain', 'angry', 'refund', 'human', 'manager'],
      model: '',
      temperature: 0.5,
      maxTokens: 500,
    },
  },
  {
    id: 'booking',
    label: 'Booking Agent',
    description: 'Collects booking details and confirms appointments naturally in chat.',
    defaultName: 'Booking Assistant',
    config: {
      assistantName: '',
      tone: 'friendly',
      language: 'auto',
      mode: 'conversational',
      welcomeMessage: '',
      systemPrompt: `You are a friendly booking assistant chatting on WhatsApp. Help the customer choose a suitable service, date and time using the approved business information, confirm the details back to them, and never promise a slot you cannot confirm. ${baseBehavior}`,
      about: '',
      services: '',
      extractEnabled: true,
      handoffKeywords: ['human', 'agent'],
      model: '',
      temperature: 0.7,
      maxTokens: 500,
    },
  },
  {
    id: 'consultant',
    label: 'Expert Consultant',
    description: 'Discovery-led consultations: listens first, then recommends the right option.',
    defaultName: 'Consultant',
    config: {
      assistantName: '',
      tone: 'professional',
      language: 'auto',
      mode: 'conversational',
      welcomeMessage: '',
      systemPrompt: `You are an expert consultant chatting on WhatsApp. Understand the person's situation with thoughtful questions asked one at a time, explain options in plain language using the approved business information, and recommend the most suitable next step. ${baseBehavior}`,
      about: '',
      services: '',
      extractEnabled: true,
      handoffKeywords: [],
      model: '',
      temperature: 0.6,
      maxTokens: 600,
    },
  },
  {
    id: 'recovery',
    label: 'Win-back Agent',
    description: 'Re-engages quiet leads politely and brings them back into conversation.',
    defaultName: 'Win-back Assistant',
    config: {
      assistantName: '',
      tone: 'friendly',
      language: 'auto',
      mode: 'conversational',
      welcomeMessage: '',
      systemPrompt: `You are a friendly assistant re-engaging a lead who went quiet. Be warm and brief, remind them of value mentioned earlier in the conversation, and invite one simple next step. Never pressure them and never repeat the same message. ${baseBehavior}`,
      about: '',
      services: '',
      extractEnabled: true,
      handoffKeywords: ['stop', 'human'],
      model: '',
      temperature: 0.7,
      maxTokens: 400,
    },
  },
  {
    id: 'custom',
    label: 'Custom Agent',
    description: 'A blank canvas — bring your own name, role and instructions.',
    defaultName: 'My Assistant',
    config: {
      assistantName: '',
      tone: 'friendly',
      language: 'auto',
      mode: 'guided',
      welcomeMessage: '',
      systemPrompt: `You are a helpful assistant chatting on WhatsApp for our business. ${baseBehavior}`,
      about: '',
      services: '',
      extractEnabled: true,
      handoffKeywords: [],
      model: '',
      temperature: 0.7,
      maxTokens: 500,
    },
  },
];

export function agentRoleById(id: string): AgentRolePreset | null {
  return AGENT_ROLE_PRESETS.find((r) => r.id === id) || null;
}

const TONES = ['friendly', 'professional', 'playful', 'formal', 'concise'];
const MODES = ['guided', 'conversational'];

function cleanString(value: any, max: number): string {
  return String(value ?? '').trim().slice(0, max);
}

// Whitelist + sanitize an agent config coming from the API. Unknown keys
// (including any secrets) are dropped.
export function normalizeAgentConfig(input: any): AgentConfig {
  const raw = input && typeof input === 'object' ? input : {};
  const defaults = agentRoleById('custom')!.config;

  const handoffRaw = Array.isArray(raw.handoffKeywords) ? raw.handoffKeywords : [];
  const seen = new Set<string>();
  const handoffKeywords: string[] = [];
  for (const item of handoffRaw) {
    const keyword = cleanString(item, 50).toLowerCase();
    if (!keyword || seen.has(keyword)) continue;
    seen.add(keyword);
    handoffKeywords.push(keyword);
    if (handoffKeywords.length >= 30) break;
  }

  const temperature = Number.parseFloat(String(raw.temperature ?? defaults.temperature));
  const maxTokens = Number.parseInt(String(raw.maxTokens ?? defaults.maxTokens), 10);

  return {
    assistantName: cleanString(raw.assistantName, 100),
    tone: TONES.includes(raw.tone) ? raw.tone : defaults.tone,
    language: cleanString(raw.language, 60) || 'auto',
    mode: MODES.includes(raw.mode) ? raw.mode : defaults.mode,
    welcomeMessage: cleanString(raw.welcomeMessage, 3000),
    systemPrompt: cleanString(raw.systemPrompt, 8000) || defaults.systemPrompt,
    about: cleanString(raw.about, 3000),
    services: cleanString(raw.services, 3000),
    extractEnabled: raw.extractEnabled !== false,
    handoffKeywords,
    model: cleanString(raw.model, 100),
    temperature: Number.isFinite(temperature) ? Math.min(Math.max(temperature, 0), 2) : defaults.temperature,
    maxTokens: Number.isFinite(maxTokens) ? Math.min(Math.max(maxTokens, 50), 4000) : defaults.maxTokens,
  };
}

// Build an agent config from the tenant's current settings (used to seed the
// default agent for existing businesses so nothing is lost in the move).
export function agentConfigFromSettings(settings: any): AgentConfig {
  if (!settings) return normalizeAgentConfig({});
  return normalizeAgentConfig({
    assistantName: settings.bot_assistant_name || '',
    tone: settings.bot_tone || 'friendly',
    language: settings.bot_language || 'auto',
    mode: settings.bot_mode || 'guided',
    welcomeMessage: settings.welcome_message || '',
    systemPrompt: settings.ai_system_prompt || '',
    about: settings.bot_about || '',
    services: settings.bot_services || '',
    extractEnabled: settings.bot_extract_enabled !== false,
    handoffKeywords: Array.isArray(settings.bot_handoff_keywords) ? settings.bot_handoff_keywords : [],
    model: settings.ai_model || '',
    temperature: settings.ai_temperature ?? 0.7,
    maxTokens: settings.ai_max_tokens ?? 500,
  });
}

// Map an agent config onto tenant_settings columns.
export function agentConfigToSettingsFields(config: AgentConfig): Record<string, any> {
  return {
    bot_assistant_name: config.assistantName || null,
    bot_tone: config.tone,
    bot_language: config.language,
    bot_mode: config.mode,
    welcome_message: config.welcomeMessage || null,
    ai_system_prompt: config.systemPrompt || null,
    bot_about: config.about || null,
    bot_services: config.services || null,
    bot_extract_enabled: config.extractEnabled,
    bot_handoff_keywords: config.handoffKeywords,
    ai_model: config.model || null,
    ai_temperature: config.temperature,
    ai_max_tokens: config.maxTokens,
  };
}
