import { aiProviderChain, isCircuitOpen, orderChainBySpeedAsync, recordAiFailure, recordAiSuccess } from './ai';
import { applyRoutingPolicy, checkBudget, recordUsageEvent } from './model-router';
import { estimateTokens } from './knowledge-retrieval';

// Small workflow-facing AI helper: one bounded provider call, routed through
// the tenant routing policy + budget guard and recorded in the usage ledger.
// Used for automation steps (classification) and the AI Lab without the chat
// prompt builder. Uses the same automatic fallback chain as chat, so a busy
// free model does not stall the step.

export interface WorkflowAiResult {
  text: string;
  provider: string | null;
  model: string | null;
}

export async function getAiResponseForWorkflowDetailed(input: {
  tenantId: string;
  settings: any;
  prompt: string;
  maxTokens?: number;
}): Promise<WorkflowAiResult> {
  const { tenantId, settings } = input;
  const prompt = String(input.prompt || '').trim().slice(0, 6000);
  if (!prompt) return { text: '', provider: null, model: null };

  const budget = await checkBudget(tenantId).catch(() => ({ allowed: true }));
  if (!budget.allowed) return { text: '', provider: null, model: null };

  const chain = await orderChainBySpeedAsync(
    applyRoutingPolicy(aiProviderChain(settings), settings?.ai_routing_policy).filter((c) => c.provider !== 'dify')
  );
  const usable = chain.filter((c) => !isCircuitOpen(c));
  const attempts = (usable.length > 0 ? usable : chain).slice(0, 4);
  const startedAt = Date.now();
  for (const candidate of attempts) {
    if (candidate !== attempts[0] && Date.now() - startedAt > 15000) break;
    const attemptStart = Date.now();
    try {
      const OpenAI = (await import('openai')).default;
      const client = new OpenAI({
        apiKey: candidate.apiKey,
        baseURL: candidate.baseUrl || undefined,
        timeout: candidate.provider === 'ollama' || candidate.provider === 'lmstudio' ? 15000 : 8000,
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
      if (!text) {
        recordAiFailure(candidate);
        continue;
      }
      recordAiSuccess(candidate, Date.now() - attemptStart);
      const usage: any = res.usage || {};
      void recordUsageEvent({
        tenantId,
        provider: candidate.provider,
        model: candidate.model,
        tokensIn: Number(usage.prompt_tokens || estimateTokens(prompt)),
        tokensOut: Number(usage.completion_tokens || estimateTokens(text)),
        latencyMs: Date.now() - attemptStart,
        status: 'success',
      });
      return { text, provider: candidate.provider, model: candidate.model };
    } catch {
      recordAiFailure(candidate);
      void recordUsageEvent({
        tenantId,
        provider: candidate.provider,
        model: candidate.model,
        tokensIn: 0,
        tokensOut: 0,
        latencyMs: Date.now() - attemptStart,
        status: 'failed',
      });
    }
  }
  return { text: '', provider: null, model: null };
}

export async function getAiResponseForWorkflow(input: {
  tenantId: string;
  settings: any;
  prompt: string;
  maxTokens?: number;
}): Promise<string> {
  const result = await getAiResponseForWorkflowDetailed(input);
  return result.text;
}
