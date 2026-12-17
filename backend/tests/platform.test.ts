import test from 'node:test';
import assert from 'node:assert/strict';

// Stage 1b-11 unit coverage. Pure functions only: no database required.

import { chunkText, lexicalRank, estimateTokens } from '../src/services/knowledge-retrieval';
import { calculateCost, applyRoutingPolicy, normalizeRoutingPolicy } from '../src/services/model-router';
import { normalizeRubric, scoreEvalOutput } from '../src/services/eval-lab';
import { normalizePlanId, usageFor, limitMessage } from '../src/services/entitlements';
import { toolCatalogue, parseToolArguments, AGENT_TOOLS } from '../src/services/agents/tools';
import { parseJsonPlan } from '../src/services/agents/runtime';
import {
  validateWorkflowDefinition,
  evalCondition,
  isSafeHttpUrl,
  WORKFLOW_TEMPLATES,
  ALLOWED_STEP_TYPES,
} from '../src/services/automation';
import { encrypt, decrypt, encryptionVersion } from '../src/utils/crypto';
import { validateConnectorInput, connectorCatalogue, connectorById } from '../src/services/integrations/connectors';

// ---------- Stage 4: retrieval ----------

test('chunkText splits long text into bounded overlapping chunks', () => {
  const text = Array.from({ length: 12 }, (_, i) => `Paragraph ${i} about our pricing and delivery options.`).join('\n\n');
  const chunks = chunkText(text, 240, 60);
  assert.ok(chunks.length > 1);
  for (const c of chunks) {
    assert.ok(c.content.length > 0 && c.content.length <= 240);
    assert.equal(c.tokens, estimateTokens(c.content));
  }
  assert.deepEqual(chunks.map((c) => c.chunkIndex), chunks.map((_, i) => i));
});

test('chunkText returns [] for empty text and handles very long sentences', () => {
  assert.deepEqual(chunkText('   \n\n  '), []);
  const chunks = chunkText('word '.repeat(400), 200, 40);
  assert.ok(chunks.length >= 4);
  assert.ok(chunks.every((c) => c.content.length <= 200));
});

test('lexicalRank ranks matching chunks first and ignores stopwords only queries', () => {
  const chunks = [
    { knowledgeItemId: 'a', title: 'Delivery', chunkIndex: 0, content: 'We deliver in Accra within two days.' },
    { knowledgeItemId: 'b', title: 'Pricing', chunkIndex: 0, content: 'Pricing starts at 500 cedis per month.' },
  ];
  const ranked = lexicalRank('how much is the pricing?', chunks, 5);
  assert.equal(ranked[0].knowledgeItemId, 'b');
  assert.equal(lexicalRank('the and of', chunks, 5).length, 0);
});

// ---------- Stage 3: model router ----------

test('calculateCost handles zero, missing usage and rounds to 6 decimals', () => {
  assert.equal(calculateCost(0, 0, { input: 1, output: 2 }), 0);
  assert.equal(calculateCost(1_000_000, 1_000_000, { input: 0.59, output: 0.79 }), 1.38);
  assert.equal(calculateCost(1000, undefined as any, { input: 0.15, output: 0.6 }), 0.00015);
  assert.ok(calculateCost(-5, -5, { input: 1, output: 1 }) >= 0);
});

test('routing policy normalizes and only filters/reorders existing chain', () => {
  const policy = normalizeRoutingPolicy({
    allowed_providers: ['OpenAI', 'GROQ', 'openai'],
    preferred_provider: 'GROQ',
    max_output_tokens: 99999,
    disallow_platform: true,
  });
  assert.deepEqual(policy.allowed_providers, ['openai', 'groq']);
  assert.equal(policy.preferred_provider, 'groq');
  assert.equal(policy.max_output_tokens, 2000);
  assert.equal(policy.disallow_platform, true);

  const chain = [
    { provider: 'groq', apiKey: 'k', baseUrl: '', model: 'm1', source: 'platform' },
    { provider: 'openai', apiKey: 'k', baseUrl: '', model: 'm2', source: 'tenant' },
    { provider: 'gemini', apiKey: 'k', baseUrl: '', model: 'm3', source: 'tenant' },
  ];
  const out = applyRoutingPolicy(chain, policy);
  assert.deepEqual(out.map((c) => c.provider), ['openai']);
  const preferred = applyRoutingPolicy(chain, { preferred_provider: 'gemini' });
  assert.equal(preferred[0].provider, 'gemini');
  assert.equal(preferred.length, chain.length);
  assert.equal(applyRoutingPolicy(chain, { disallow_platform: true }).length, 2);
});

// ---------- Stage 11: AI lab scoring ----------

test('normalizeRubric strips unknown values and clamps threshold', () => {
  const r = normalizeRubric({ must_include: ['price', ' ', 12], match: 'regex', pass_threshold: 150 });
  assert.deepEqual(r.must_include, ['price', '12']);
  assert.equal(r.match, 'regex');
  assert.equal(r.pass_threshold, 100);
  assert.equal(normalizeRubric({ match: 'bogus' }).match, undefined);
});

test('scoreEvalOutput passes, fails and scores deterministically', () => {
  const pass = scoreEvalOutput('Our price is 500 cedis, no hidden fees.', { must_include: ['500 cedis'], must_not_include: ['hidden fees'] });
  assert.equal(pass.score, 50);
  assert.equal(pass.passed, false);

  const ok = scoreEvalOutput('Delivery takes two days.', { must_include: ['two days'], must_not_include: ['never'] });
  assert.equal(ok.score, 100);
  assert.equal(ok.passed, true);

  const re = scoreEvalOutput('Order #A-123 confirmed', { must_include: ['[A-Z]-\\d{3}'], match: 'regex' });
  assert.equal(re.passed, true);

  const empty = scoreEvalOutput('   ', { must_include: ['x'] });
  assert.equal(empty.score, 0);
  assert.equal(empty.passed, false);
});

// ---------- Stage 10: entitlements ----------

test('entitlements normalize plans and build limit messages', () => {
  assert.equal(normalizePlanId('trial'), 'free');
  assert.equal(normalizePlanId('PRO'), 'pro');
  assert.equal(normalizePlanId('enterprise'), 'free');
  const usage = { leads: 10, ai_calls: 20, workflows: 3, marketplace: 4, storage_mb: 5 };
  assert.equal(usageFor(usage, 'leads'), 10);
  assert.equal(usageFor(usage, 'storage'), 5);
  assert.match(limitMessage('workflows', 2, 'starter'), /starter plan.*limit \(2/);
});

// ---------- Stage 2: agent tools + runtime parsing ----------

test('agent tools are default-deny and validated against the registry', () => {
  const catalogue = toolCatalogue();
  assert.ok(catalogue.length >= 5);
  assert.ok(catalogue.some((t) => t.name === 'request_human'));
  assert.ok(catalogue.some((t) => t.name === 'update_lead_field' && t.sideEffect === 'write'));
  // No tool may accept tenant/lead identity from the model.
  for (const tool of Object.values(AGENT_TOOLS)) {
    const props = (tool.parameters as any)?.properties || {};
    assert.equal(props.tenantId, undefined, `${tool.name} must not accept tenantId`);
    assert.equal(props.leadId, undefined, `${tool.name} must not accept leadId`);
  }
});

test('parseToolArguments accepts objects and embedded JSON, rejects garbage', () => {
  assert.deepEqual(parseToolArguments({ a: 1 }), { a: 1 });
  assert.deepEqual(parseToolArguments('{"a":2}'), { a: 2 });
  assert.deepEqual(parseToolArguments('sure: {"a":3} done'), { a: 3 });
  assert.equal(parseToolArguments('not json'), null);
  assert.equal(parseToolArguments('[1,2]'), null);
  assert.deepEqual(parseToolArguments(''), {});
});

test('parseJsonPlan extracts a tool plan or returns null', () => {
  assert.deepEqual(parseJsonPlan('{"tool":"get_lead","arguments":{"x":1}}'), { tool: 'get_lead', arguments: { x: 1 } });
  assert.deepEqual(parseJsonPlan('```json\n{"tool":"search_knowledge"}\n```'), { tool: 'search_knowledge', arguments: {} });
  assert.equal(parseJsonPlan('Just a normal reply'), null);
  assert.equal(parseJsonPlan('{bad json'), null);
});

// ---------- Stage 7: automation ----------

test('every built-in workflow template validates', () => {
  assert.ok(WORKFLOW_TEMPLATES.length >= 3);
  for (const tpl of WORKFLOW_TEMPLATES) {
    const def = validateWorkflowDefinition(tpl.definition);
    assert.ok(def.steps.length > 0);
    for (const step of def.steps) assert.ok(ALLOWED_STEP_TYPES.includes(step.type));
  }
});

test('validateWorkflowDefinition rejects invalid steps with clear messages', () => {
  assert.throws(() => validateWorkflowDefinition({ steps: [] }), /at least one step/);
  assert.throws(() => validateWorkflowDefinition({ steps: [{ type: 'shell_exec' }] }), /unsupported step type/);
  assert.throws(() => validateWorkflowDefinition({ steps: [{ type: 'wait', hours: 0 }] }), /between 0\.01 and 720/);
  assert.throws(() => validateWorkflowDefinition({ steps: [{ type: 'update_lead', field: 'id', value: 'x' }] }), /cannot be updated/);
  assert.throws(() => validateWorkflowDefinition({ steps: [{ type: 'add_tag', tag: '' }] }), /tag is required/);
  assert.throws(() => validateWorkflowDefinition({ steps: [{ type: 'ai_classify', categories: ['one'] }] }), /at least two categories/);
  assert.throws(
    () => validateWorkflowDefinition({ steps: [{ type: 'http_request', url: 'http://169.254.169.254/latest/meta-data' }] }),
    /public https URL/
  );
  const ok = validateWorkflowDefinition({
    steps: [
      { type: 'condition', field: 'event.status', op: 'equals', value: 'qualified' },
      { type: 'update_lead', field: 'status', value: 'interested' },
    ],
  });
  assert.equal(ok.steps.length, 2);
  assert.equal(ok.steps[0].on_false, 'stop');
});

test('isSafeHttpUrl blocks SSRF targets and non-https URLs', () => {
  assert.equal(isSafeHttpUrl('https://example.com/hook'), true);
  assert.equal(isSafeHttpUrl('http://example.com/hook'), false);
  assert.equal(isSafeHttpUrl('https://127.0.0.1/hook'), false);
  assert.equal(isSafeHttpUrl('https://10.0.0.5/hook'), false);
  assert.equal(isSafeHttpUrl('https://192.168.1.1/hook'), false);
  assert.equal(isSafeHttpUrl('https://172.16.0.1/hook'), false);
  assert.equal(isSafeHttpUrl('https://169.254.169.254/latest/meta-data'), false);
  assert.equal(isSafeHttpUrl('https://user:pass@example.com/hook'), false);
  assert.equal(isSafeHttpUrl('https://service.internal/hook'), false);
  assert.equal(isSafeHttpUrl('file:///etc/passwd'), false);
  assert.equal(isSafeHttpUrl('not a url'), false);
});

test('evalCondition evaluates operators against nested event context', () => {
  const ctx = { event: { status: 'qualified' }, classification: 'complaint', score: '42', empty: '' };
  assert.equal(evalCondition({ type: 'condition', field: 'event.status', op: 'equals', value: 'qualified' }, ctx), true);
  assert.equal(evalCondition({ type: 'condition', field: 'event.status', op: 'not_equals', value: 'new' }, ctx), true);
  assert.equal(evalCondition({ type: 'condition', field: 'classification', op: 'contains', value: 'PLAI' }, ctx), true);
  assert.equal(evalCondition({ type: 'condition', field: 'missing', op: 'exists' }, ctx), false);
  assert.equal(evalCondition({ type: 'condition', field: 'empty', op: 'exists' }, ctx), false);
  assert.equal(evalCondition({ type: 'condition', field: 'score', op: 'gt', value: '10' }, ctx), true);
  assert.equal(evalCondition({ type: 'condition', field: 'score', op: 'lt', value: '10' }, ctx), false);
  assert.equal(evalCondition({ type: 'condition', field: 'score', op: 'unknown' as any }, ctx), false);
});

// ---------- Stage 1b: encryption versioning ----------

test('encrypt writes v2 ciphertext and round-trips', () => {
  const secret = 'unit-test-secret-key-0123456789';
  const value = 'super-secret-token';
  const cipher = encrypt(value, secret);
  assert.ok(cipher.startsWith('v2:'));
  assert.equal(encryptionVersion(cipher), 'v2');
  assert.notEqual(cipher, encrypt(value, secret));
  assert.equal(decrypt(cipher, secret), value);
  assert.throws(() => decrypt(cipher, 'wrong-secret-key-0123456789'));
});

test('decrypt still reads legacy v1 ciphertext', () => {
  const crypto = require('node:crypto') as typeof import('node:crypto');
  const secret = 'unit-test-secret-key-0123456789';
  const key = crypto.scryptSync(secret, 'whatsapp-lead-salt', 32);
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update('legacy-value', 'utf8'), cipher.final()]);
  const legacy = Buffer.concat([iv, cipher.getAuthTag(), enc]).toString('base64');
  assert.equal(encryptionVersion(legacy), 'v1');
  assert.equal(decrypt(legacy, secret), 'legacy-value');
});

// ---------- Stage 6: marketplace connectors ----------

test('connector catalogue has unique ids and validates URL formats before saving', () => {
  const ids = connectorCatalogue().map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) {
    const provider = connectorById(id)!;
    assert.equal(typeof provider.test, 'function');
    assert.ok(provider.fields.some((f) => f.required), `${id} needs a required field`);
    // Unknown keys are ignored; no credentials are stored from unknown fields.
    assert.deepEqual(validateConnectorInput(provider, { unexpected: 'value' }), { config: {}, secrets: {} });
  }
  const slack = connectorById('slack')!;
  const bad = () => validateConnectorInput(slack, { webhook_url: 'http://hooks.slack.com/x' });
  assert.throws(bad, /must start with https/);
  const slackInput = validateConnectorInput(slack, { webhook_url: 'https://hooks.slack.com/services/T/B/X', default_channel: '#sales' });
  assert.equal(slackInput.secrets.webhook_url, 'https://hooks.slack.com/services/T/B/X');
  assert.equal(slackInput.config.default_channel, '#sales');
  assert.equal(slackInput.config.webhook_url, undefined);
  // Encrypted placeholder from the UI is ignored instead of overwriting a stored secret.
  const kept = validateConnectorInput(slack, { webhook_url: '***encrypted***' });
  assert.equal(kept.secrets.webhook_url, undefined);
});
