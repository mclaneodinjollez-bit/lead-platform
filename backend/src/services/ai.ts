import axios from 'axios';
import pool from '../db/connection';

const DEFAULT_SYSTEM_PROMPT = `You are a friendly, professional sales assistant chatting on WhatsApp.
Help prospects learn about our products and services, answer their questions using the business information and conversation history provided, and guide them to the next step.
Never invent prices, requirements, company policies or documents. If you do not know something, say so and offer to connect them with a human team member.
Keep replies short and easy to read on a phone. Use plain language, not long essays or tables.`;

export interface AIResponseOptions {
  tenantId: string;
  lead: any;
  conversationId?: string | null;
  userMessage: string;
  settings: any;
  // Extra instruction for a specific situation, e.g. the lead is still in onboarding.
  extraInstruction?: string;
}

function historyRole(direction: string): 'user' | 'assistant' {
  return direction === 'inbound' ? 'user' : 'assistant';
}

async function buildLeadContext(opts: AIResponseOptions): Promise<{ context: string; history: { role: 'user' | 'assistant'; content: string }[] }> {
  const { tenantId, lead, conversationId } = opts;

  const [tenantRes, reqRes, historyRes] = await Promise.all([
    pool.query('SELECT name, website_url, industry FROM tenants WHERE id = $1', [tenantId]),
    pool.query(
      `SELECT title, description, external_link FROM requirements
       WHERE tenant_id = $1 AND is_active = true ORDER BY sort_order, created_at LIMIT 20`,
      [tenantId]
    ),
    conversationId
      ? pool.query(
          `SELECT direction, content, message_type FROM messages
           WHERE conversation_id = $1 AND tenant_id = $2
           ORDER BY created_at DESC, id DESC LIMIT 20`,
          [conversationId, tenantId]
        )
      : Promise.resolve({ rows: [] as any[] }),
  ]);

  const tenant = tenantRes.rows[0] || {};
  const requirements = reqRes.rows
    .map((r: any) => {
      const link = r.external_link ? ` (link: ${r.external_link})` : '';
      return `- ${r.title}${r.description ? `: ${r.description}` : ''}${link}`;
    })
    .join('\n');

  const context = [
    `Business: ${tenant.name || 'Our Business'}${tenant.industry ? ` (${tenant.industry})` : ''}${tenant.website_url ? ` - ${tenant.website_url}` : ''}`,
    `Lead profile: Name: ${lead.full_name || 'Not provided yet'}, Email: ${lead.email || 'Not provided yet'}, Location: ${lead.location || 'Not provided yet'}, Product interest: ${lead.product_interest || 'Not specified yet'}`,
    requirements ? `Available requirements/documents you can tell the lead about:\n${requirements}` : 'No requirements/documents are configured yet.',
  ].join('\n');

  const history = (historyRes.rows as any[])
    .reverse()
    .filter((m) => m.content && String(m.content).trim())
    .map((m) => ({
      role: historyRole(m.direction),
      content: String(m.content).slice(0, 2000),
    }));

  if (history.length === 0 || history[history.length - 1].role !== 'user') {
    history.push({ role: 'user', content: opts.userMessage });
  }

  return { context, history };
}

async function askDify(
  opts: AIResponseOptions,
  context: string,
  history: { role: 'user' | 'assistant'; content: string }[]
): Promise<string> {
  const { settings, lead, userMessage } = opts;
  const base = (settings.ai_api_url || 'https://api.dify.ai/v1').replace(/\/$/, '');
  const url = /\/chat-messages$/i.test(base) ? base : `${base}/chat-messages`;
  // Dify conversation ids are not persisted here, so include the recent transcript
  // in the query to keep the assistant aware of earlier messages.
  const transcript = history
    .slice(-12)
    .map((m) => `${m.role === 'user' ? 'Lead' : 'Assistant'}: ${m.content.slice(0, 600)}`)
    .join('\n');
  const query = [
    'Business and lead context:',
    context,
    opts.extraInstruction || '',
    'Conversation so far:',
    transcript || `Lead: ${userMessage}`,
    "Reply only with the assistant's next message to the lead. Keep it short and helpful.",
  ]
    .filter(Boolean)
    .join('\n\n');

  const res = await axios.post(
    url,
    {
      inputs: {
        lead_name: lead.full_name || '',
        lead_email: lead.email || '',
        product_interest: lead.product_interest || '',
        business_context: context,
      },
      query,
      response_mode: 'blocking',
      conversation_id: '',
      user: String(lead.id),
    },
    {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.ai_api_key}`,
      },
      timeout: 15000,
    }
  );
  return String(res.data?.answer || '').trim();
}

// Ask the configured AI provider. Recent conversation history and approved
// business/requirement information are included so replies keep context.
export async function getAIResponse(opts: AIResponseOptions): Promise<string> {
  const { settings, userMessage, lead } = opts;
  if (!settings?.ai_api_key) {
    return 'Thank you for your message! A member of our team will get back to you shortly.';
  }

  const fallback = "Thank you for your message! I've noted your question and a team member will respond shortly.";

  try {
    const { context, history } = await buildLeadContext(opts);
    if ((settings.ai_provider || 'openai') === 'dify') {
      const answer = await askDify(opts, context, history);
      return answer || fallback;
    }

    const systemPrompt = settings.ai_system_prompt || DEFAULT_SYSTEM_PROMPT;
    const extras = [
      context,
      opts.extraInstruction || '',
      'Use the conversation history above so you remember what the lead already told you. Do not repeat questions they already answered.',
    ]
      .filter(Boolean)
      .join('\n\n');

    const OpenAI = (await import('openai')).default;
    const client = new OpenAI({
      apiKey: settings.ai_api_key,
      baseURL: settings.ai_api_url || undefined,
      timeout: 15000,
      maxRetries: 0,
    });

    const temperature = Number.parseFloat(String(settings.ai_temperature ?? '0.7'));
    const maxTokens = Number.parseInt(String(settings.ai_max_tokens ?? '500'), 10);

    const result = await client.chat.completions.create({
      model: settings.ai_model || 'gpt-4o-mini',
      messages: [
        { role: 'system', content: `${systemPrompt}\n\n${extras}` },
        ...history.map((m) => ({ role: m.role, content: m.content })),
      ],
      temperature: Number.isFinite(temperature) ? Math.min(Math.max(temperature, 0), 2) : 0.7,
      max_tokens: Number.isFinite(maxTokens) ? Math.min(Math.max(maxTokens, 50), 2000) : 500,
    });

    const content = result.choices?.[0]?.message?.content;
    return content && content.trim() ? content.trim() : fallback;
  } catch (err: any) {
    console.error('AI response error:', err?.response?.data?.message || err?.message || err);
    return fallback;
  }
}

export default getAIResponse;
