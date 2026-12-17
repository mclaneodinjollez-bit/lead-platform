import { aiProviderChain } from './ai';
import { applyRoutingPolicy, checkBudget, recordUsageEvent } from './model-router';
import { estimateTokens } from './knowledge-retrieval';

// Small workflow-facing AI helper: one bounded provider call, routed through
// the tenant routing policy + budget guard and recorded in the usage ledger.
// Used for automation steps (classification) without the chat prompt builder.

export async function getAiResponseForWorkflow(input: {
  tenantId: string;
  settings: any;
  prompt: string;
  maxTokens?: number;
}): Promise<string> {
  const { tenantId, settings } = input;
  const prompt = String(input.prompt || '').trim().slice(0, 6000);
  if (!prompt) return '';

  const budget = await checkBudget(tenantId).catch(() => ({ allowed: true }));
  if (!budget.allowed) return '';

  const chain = applyRoutingPolicy(aiProviderChain(settings), settings?.ai_routing_policy).filter(
    (c) => c.provider !== 'dify'
  );
  for (const candidate of chain.slice(0, 3)) {
    const startedAt = Date.now();
    try {
      const OpenAI = (await import('openai')).default;
      const client = new OpenAI({
        apiKey: candidate.apiKey,
        baseURL: candidate.baseUrl || undefined,
        timeout: 15000,
        maxRetries: 0,
      });
      const res = await client.chat.completions.create({
        model: candidate.model,
        messages: [
          {
            role: 'system',
            content: 'You are an automation helper. Follow the instruction exactly and answer briefly.',
          },
          { role: 'user', content: prompt },
        ],
        temperature: 0,
        max_tokens: Math.min(Math.max(Number(input.maxTokens) || 40, 10), 300),
      });
      const text = String(res.choices?.[0]?.message?.content || '').trim();
      const usage: any = res.usage || {};
      void recordUsageEvent({
        tenantId,
        provider: candidate.provider,
        model: candidate.model,
        tokensIn: Number(usage.prompt_tokens || estimateTokens(prompt)),
        tokensOut: Number(usage.completion_tokens || estimateTokens(text)),
        latencyMs: Date.now() - startedAt,
        status: 'success',
      });
      return text;
    } catch {
      void recordUsageEvent({
        tenantId,
        provider: candidate.provider,
        model: candidate.model,
        tokensIn: 0,
        tokensOut: 0,
        latencyMs: Date.now() - startedAt,
        status: 'failed',
      });
    }
  }
  return '';
}
