import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import config from '../src/config';
import { normalizePhone, toE164 } from '../src/utils/phone';
import { renderTemplate } from '../src/utils/templates';
import { defaultTemplateFor, buildFollowUpMessage, normalizeFollowUpRules } from '../src/services/followup';
import { matchesProduct, isMetaWebhook, shouldRunExtraction } from '../src/services/whatsapp';
import { signFilePath, signFileUrl, verifyFilePath } from '../src/utils/file-links';
import { parseBody, httpUrlSchema, isUuid } from '../src/utils/validation';
import { uploadError } from '../src/utils/files';
import { escapeCsvCell } from '../src/utils/csv';
import { validHmac, hmacHex } from '../src/routes/webhooks';
import {
  normalizeQrResponse,
  ownerPhoneNumber,
  toMetaNumber,
  extractMessageId,
  classifyEvolutionCheckError,
  extractWabaFromDebugToken,
  pickPhoneNumberId,
} from '../src/services/whatsapp-client';
import { buildOAuthUrl, decodeJwtEmail, getEmailOAuthConfig, oauthRedirectUri } from '../src/services/email-oauth';
import {
  normalizeCollectFields,
  normalizeBotRules,
  normalizeHandoffKeywords,
  collectFieldsFor,
  slugifyFieldKey,
  toneInstruction,
  buildAssistantInstructions,
  DEFAULT_COLLECT_FIELDS,
} from '../src/utils/bot-config';
import { parseExtractionJson, effectiveAiConfig, aiProviderChain, cleanAssistantReply, isCircuitOpen, recordAiFailure, recordAiSuccess, orderChainBySpeed } from '../src/services/ai';
import { platformFreeConfig, defaultModelForProvider, presetById } from '../src/config/ai-providers';
import { extractDocumentText, understandMedia } from '../src/services/media-understanding';
import { validateFirebaseClaims } from '../src/services/firebase-auth';
import { PLANS, planById, subscriptionBlockReason, PAID_PLAN_IDS } from '../src/services/subscription';
import {
  AGENT_ROLE_PRESETS,
  agentRoleById,
  normalizeAgentConfig,
  agentConfigFromSettings,
  agentConfigToSettingsFields,
} from '../src/utils/agents';
import { z } from 'zod';

test('phone numbers are normalized to digits only', () => {
  assert.equal(normalizePhone('+234 801-234-5678'), '2348012345678');
  assert.equal(normalizePhone('(256) 700 000 000'), '256700000000');
  assert.equal(normalizePhone(null), '');
  assert.equal(toE164('+256 700 000 000'), '+256700000000');
  assert.equal(toE164(''), '');
});

test('template placeholders are replaced and unknown ones kept', () => {
  assert.equal(
    renderTemplate('Hi {first_name}, about {topic} from {business}. {unknown}', {
      first_name: 'Jane',
      topic: 'the loan information',
      business: 'Acme',
    }),
    'Hi Jane, about the loan information from Acme. {unknown}'
  );
  assert.equal(renderTemplate('', { first_name: 'Jane' }), '');
  assert.equal(renderTemplate('No placeholders', { first_name: 'Jane' }), 'No placeholders');
});

test('default follow-up templates are chosen by follow-up number', () => {
  assert.equal(defaultTemplateFor(0), defaultTemplateFor(1));
  assert.equal(defaultTemplateFor(1), defaultTemplateFor(1));
  assert.notEqual(defaultTemplateFor(1), defaultTemplateFor(2));
  assert.equal(defaultTemplateFor(99), defaultTemplateFor(4));
  assert.match(defaultTemplateFor(1), /\{first_name\}/);
});

test('follow-up message uses the lead details and business name', () => {
  const lead = { full_name: 'Jane Doe', product_interest: 'Solar Panels' };
  const message = buildFollowUpMessage(
    { followup_number: 1, message_template: 'Hi {first_name}, about {topic} from {business}. Unknown {nope}.' },
    lead,
    'Acme'
  );
  assert.equal(message, 'Hi Jane, about the Solar Panels information from Acme. Unknown {nope}.');

  const legacy = buildFollowUpMessage(
    { followup_number: 2, message_template: 'Follow-up #2 for Jane Doe' },
    lead,
    'Acme'
  );
  assert.ok(legacy.startsWith('Hi Jane,'));
  assert.ok(!legacy.includes('Follow-up #'));

  const unnamed = buildFollowUpMessage(
    { followup_number: 1, message_template: 'Hi {first_name} from {business}' },
    { full_name: '', product_interest: '' },
    'Acme'
  );
  assert.equal(unnamed, 'Hi there from Acme');
});

test('follow-up rules are normalized and clamped', () => {
  const defaults = normalizeFollowUpRules(undefined);
  assert.deepEqual(defaults, {
    first_hours: 24,
    second_days: 3,
    third_days: 7,
    max_followups: 3,
    stop_on_reply: true,
    channel: 'whatsapp',
    whatsapp_template_name: '',
  });

  const custom = normalizeFollowUpRules({
    first_hours: '48',
    second_days: 9999,
    third_days: 0,
    max_followups: 99,
    stop_on_reply: false,
    channel: 'sms',
    whatsapp_template_name: 'x'.repeat(200),
  });
  assert.equal(custom.first_hours, 48);
  assert.equal(custom.second_days, 365);
  assert.equal(custom.third_days, 1);
  assert.equal(custom.max_followups, 3);
  assert.equal(custom.stop_on_reply, false);
  assert.equal(custom.channel, 'sms');
  assert.equal(custom.whatsapp_template_name.length, 100);

  const clamped = normalizeFollowUpRules({ first_hours: 0, max_followups: -5, channel: 'fax' });
  assert.equal(clamped.first_hours, 1);
  assert.equal(clamped.max_followups, 0);
  assert.equal(clamped.channel, 'whatsapp');
  assert.equal(normalizeFollowUpRules({ stop_on_reply: true }).stop_on_reply, true);
});

test('requirements match products case-insensitively and tolerate plurals', () => {
  assert.equal(matchesProduct({ applies_to_products: [] }, ''), true);
  assert.equal(matchesProduct({ applies_to_products: [] }, 'anything'), true);
  assert.equal(matchesProduct({ applies_to_products: ['loan'] }, ''), false);
  assert.equal(matchesProduct({ applies_to_products: ['loan'] }, 'Loans'), true);
  assert.equal(matchesProduct({ applies_to_products: ['Solar Panels'] }, 'solar panel installation'), true);
  assert.equal(matchesProduct({ applies_to_products: ['Car Insurance'] }, 'health cover'), false);
  assert.equal(matchesProduct({ applies_to_products: ['business loan'] }, 'loan'), true);
  assert.equal(matchesProduct({ applies_to_products: ['farm inputs'] }, 'fertilizer'), false);
});

test('Meta webhook payloads are detected by object type', () => {
  assert.equal(isMetaWebhook({ object: 'whatsapp_business_account', entry: [] }), true);
  assert.equal(isMetaWebhook({ object: 'whatsapp_business_account_other' }), false);
  assert.equal(isMetaWebhook({ instance: 'my-business' }), false);
  assert.equal(isMetaWebhook(null), false);
});

test('signed file links verify, reject tampering and reject expiry', () => {
  const id = '123e4567-e89b-12d3-a456-426614174000';
  const signedPath = signFilePath(`/api/files/${id}`, 3600);
  const url = new URL(signedPath, 'https://example.com');
  assert.equal(url.pathname, `/api/files/${id}`);
  const exp = url.searchParams.get('exp');
  const sig = url.searchParams.get('sig');
  assert.ok(exp);
  assert.ok(sig);
  assert.equal(verifyFilePath(id, exp, sig), true);
  assert.equal(verifyFilePath(id, exp, sig!.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a'))), false);
  assert.equal(verifyFilePath('223e4567-e89b-12d3-a456-426614174000', exp, sig), false);

  const expiredExp = String(Math.floor(Date.now() / 1000) - 10);
  const expiredSig = crypto.createHmac('sha256', config.encryptionKey).update(`${id}:${expiredExp}`).digest('hex');
  assert.equal(verifyFilePath(id, expiredExp, expiredSig), false);

  const withBase = signFileUrl(`/api/files/${id}`, 'https://app.example.com/', 3600);
  assert.ok(withBase.startsWith(`https://app.example.com/api/files/${id}?exp=`));
  const absolute = signFileUrl(`https://app.example.com/api/files/${id}`, undefined, 3600);
  const absoluteUrl = new URL(absolute);
  assert.equal(verifyFilePath(id, absoluteUrl.searchParams.get('exp'), absoluteUrl.searchParams.get('sig')), true);
  // External links and non-file paths are left untouched.
  assert.equal(signFileUrl('https://other.example.com/doc.pdf'), 'https://other.example.com/doc.pdf');
  assert.equal(signFilePath('/something/else'), '/something/else');
  assert.equal(signFilePath(null), '');
});

test('request validation returns readable errors and blocks unsafe URLs', () => {
  const schema = z.object({ email: z.string().email('must be a valid email') });
  const ok = parseBody(schema, { email: 'jane@example.com' });
  assert.equal(ok.ok, true);
  const bad = parseBody(schema, { email: 'not-an-email' });
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.match(bad.error, /email/);

  assert.equal(httpUrlSchema.safeParse('https://example.com/file.pdf').success, true);
  assert.equal(httpUrlSchema.safeParse('http://example.com').success, true);
  assert.equal(httpUrlSchema.safeParse('javascript:alert(1)').success, false);
  assert.equal(httpUrlSchema.safeParse('data:text/html,<script>').success, false);
  assert.equal(httpUrlSchema.safeParse('').success, true);

  assert.equal(isUuid('123e4567-e89b-12d3-a456-426614174000'), true);
  assert.equal(isUuid('not-a-uuid'), false);
  assert.equal(isUuid(undefined), false);
});

test('uploads allow safe document types and block active content', () => {
  assert.equal(uploadError(undefined), 'No file uploaded');
  assert.equal(uploadError({ originalname: 'report.pdf', mimetype: 'application/pdf' }), null);
  assert.equal(uploadError({ originalname: 'photo.JPG', mimetype: 'image/jpeg' }), null);
  assert.equal(uploadError({ originalname: 'sheet.xlsx', mimetype: 'application/octet-stream' }), null);
  assert.equal(uploadError({ originalname: 'no-extension', mimetype: 'application/pdf' }), null);
  assert.ok(uploadError({ originalname: 'page.html', mimetype: 'text/html' }));
  assert.ok(uploadError({ originalname: 'vector.svg', mimetype: 'image/svg+xml' }));
  assert.ok(uploadError({ originalname: 'script.js', mimetype: 'application/javascript' }));
  assert.ok(uploadError({ originalname: 'no-extension', mimetype: 'text/html' }));
  assert.ok(uploadError({ originalname: 'no-extension', mimetype: 'application/octet-stream' }));
});

test('CSV cells are quoted and formula-safe', () => {
  assert.equal(escapeCsvCell('=SUM(A1)'), '"\'=SUM(A1)"');
  assert.equal(escapeCsvCell('+cmd'), '"\'+cmd"');
  assert.equal(escapeCsvCell('-2+3'), '"\'-2+3"');
  assert.equal(escapeCsvCell('@SUM'), '"\'@SUM"');
  assert.equal(escapeCsvCell('  =1'), '"\'  =1"');
  assert.equal(escapeCsvCell('He said "hi"'), '"He said ""hi"""');
  assert.equal(escapeCsvCell(null), '""');
  assert.equal(escapeCsvCell(undefined), '""');
  assert.equal(escapeCsvCell('Acme Ltd'), '"Acme Ltd"');
  assert.equal(escapeCsvCell(42), '"42"');
});

test('webhook HMAC signatures are checked against the raw body', () => {
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
  const secret = 'app-secret-value';
  const expected = crypto.createHmac('sha256', secret).update(body).digest('hex');
  assert.equal(hmacHex(body, secret), expected);
  assert.equal(validHmac(body, `sha256=${expected}`, secret), true);
  assert.equal(validHmac(body, `SHA256=${expected.toUpperCase()}`, secret), true);
  assert.equal(validHmac(body, expected, secret), true);
  assert.equal(validHmac(body, '', secret), false);
  assert.equal(validHmac(body, 'sha256=deadbeef', secret), false);
  assert.equal(validHmac(body + ' ', `sha256=${expected}`, secret), false);
  assert.equal(validHmac(body, `sha256=${expected}`, 'other-secret'), false);
});

test('Evolution QR, owner and message responses are normalized', () => {
  assert.deepEqual(normalizeQrResponse({ qrcode: { base64: ' iVBOR ', code: '2@abc' } }), {
    base64: 'iVBOR',
    code: '2@abc',
    pairingCode: null,
  });
  assert.deepEqual(normalizeQrResponse({ base64: 'abc', pairing_code: '12345' }), {
    base64: 'abc',
    code: null,
    pairingCode: '12345',
  });
  assert.deepEqual(normalizeQrResponse({ pairingCode: ' 999 ' }), {
    base64: null,
    code: null,
    pairingCode: '999',
  });
  assert.deepEqual(normalizeQrResponse(null), { base64: null, code: null, pairingCode: null });

  assert.equal(ownerPhoneNumber('2348012345678:12@s.whatsapp.net'), '2348012345678');
  assert.equal(ownerPhoneNumber('+256 700-000-000@s.whatsapp.net'), '256700000000');
  assert.equal(ownerPhoneNumber(null), '');

  assert.equal(toMetaNumber('+234 801-234-5678'), '2348012345678');
  assert.equal(extractMessageId({ messages: [{ id: 'wamid.1' }] }), 'wamid.1');
  assert.equal(extractMessageId({ key: { id: 'evo.1' } }), 'evo.1');
  assert.equal(extractMessageId({}), null);
});

test('email OAuth URLs and ID token email lookup are built safely', () => {
  const google = getEmailOAuthConfig('google');
  const microsoft = getEmailOAuthConfig('microsoft');
  assert.equal(google?.smtpHost, 'smtp.gmail.com');
  assert.equal(google?.smtpSecure, true);
  assert.equal(microsoft?.smtpHost, 'smtp.office365.com');
  assert.equal(getEmailOAuthConfig('unknown'), null);

  assert.equal(
    oauthRedirectUri('https://app.example.com/', 'google'),
    'https://app.example.com/api/integrations/email/oauth/google/callback'
  );

  if (!google) throw new Error('Google OAuth config missing');
  const cfg = { ...google, clientId: 'client-123' };
  const url = new URL(buildOAuthUrl(cfg, 'https://app.example.com/callback', 'state-xyz'));
  assert.equal(url.searchParams.get('client_id'), 'client-123');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://app.example.com/callback');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('state'), 'state-xyz');
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(url.searchParams.get('prompt'), 'consent');
  assert.ok(url.searchParams.get('scope')?.includes('mail.google.com'));

  const payload = Buffer.from(JSON.stringify({ email: 'owner@example.com' })).toString('base64url');
  assert.equal(decodeJwtEmail(`header.${payload}.sig`), 'owner@example.com');
  const usernameOnly = Buffer.from(JSON.stringify({ preferred_username: 'upn@example.com' })).toString('base64url');
  assert.equal(decodeJwtEmail(`header.${usernameOnly}.sig`), 'upn@example.com');
  assert.equal(decodeJwtEmail('not-a-token'), '');
  assert.equal(decodeJwtEmail('header.!!!.sig'), '');
  assert.equal(decodeJwtEmail(undefined), '');
});

test('collect fields are normalized with defaults, slugs and dedupe', () => {
  assert.deepEqual(normalizeCollectFields(undefined), DEFAULT_COLLECT_FIELDS);
  assert.deepEqual(normalizeCollectFields('nope'), DEFAULT_COLLECT_FIELDS);
  assert.deepEqual(normalizeCollectFields([]), DEFAULT_COLLECT_FIELDS);

  const custom = [
    { key: 'email', label: 'Work email', prompt: 'Work email?', enabled: true },
    { key: 'garbage', label: 'Company Name', prompt: '', enabled: false },
    { key: 'custom_company_name', label: 'Duplicate', prompt: 'Dup?', enabled: true },
    { key: 'full_name', label: 'Full name', prompt: 'Name?', enabled: true },
    { key: 'full_name', label: 'Again', prompt: 'Dup2?', enabled: true },
    null,
    { key: '', label: '', prompt: '', enabled: true },
  ];
  const normalized = normalizeCollectFields(custom);
  assert.deepEqual(normalized.map((f) => f.key), ['email', 'custom_company_name', 'full_name']);
  assert.equal(normalized[1].enabled, false);
  assert.match(normalized[1].prompt, /company name/i);
  assert.equal(normalized[0].label, 'Work email');

  assert.equal(slugifyFieldKey('  Loan Amount ($) '), 'custom_loan_amount');

  const fromSettings = collectFieldsFor({ bot_collect_fields: [{ key: 'location', label: 'Town', prompt: 'Town?', enabled: true }] });
  assert.deepEqual(fromSettings.map((f) => f.key), ['location']);
  assert.deepEqual(collectFieldsFor({}).map((f) => f.key), DEFAULT_COLLECT_FIELDS.map((f) => f.key));
});

test('bot rules and handoff keywords are normalized safely', () => {
  const rules = normalizeBotRules([
    { keyword: ' PRICE ', response: 'Our prices…', action: 'handoff', enabled: true },
    { keyword: '', response: 'x', action: 'none' },
    { keyword: 'docs', response: '', action: 'bogus' },
    'junk',
    { keyword: 'x'.repeat(200), response: 'y'.repeat(2000), action: 'requirements', enabled: false },
  ]);
  assert.equal(rules.length, 3);
  assert.deepEqual(rules[0], { keyword: 'price', response: 'Our prices…', action: 'handoff', enabled: true });
  assert.equal(rules[1].action, 'none');
  assert.equal(rules[2].keyword.length, 80);
  assert.equal(rules[2].response.length, 1000);
  assert.equal(rules[2].enabled, false);
  assert.deepEqual(normalizeBotRules(undefined), []);

  assert.deepEqual(normalizeHandoffKeywords(['Human', 'human', ' Agent ', '']), ['human', 'agent']);
  assert.deepEqual(normalizeHandoffKeywords('Manager, manager'), ['manager']);
  assert.deepEqual(normalizeHandoffKeywords(undefined), []);
});

test('assistant instructions carry name, tone, language and business info', () => {
  assert.match(toneInstruction('playful'), /playful/i);
  assert.match(toneInstruction('unknown'), /warm/i);

  const instructions = buildAssistantInstructions(
    {
      bot_assistant_name: 'Sofia',
      bot_tone: 'professional',
      bot_language: 'auto',
      bot_about: 'We sell solar kits.',
      bot_services: 'Solar panels, batteries',
    },
    'Acme Solar'
  );
  assert.match(instructions, /Your name is Sofia/);
  assert.match(instructions, /professional/i);
  assert.match(instructions, /same language/i);
  assert.match(instructions, /We sell solar kits/);
  assert.match(instructions, /Solar panels, batteries/);
  assert.match(instructions, /Never invent prices/i);

  const explicit = buildAssistantInstructions({ bot_language: 'Swahili' }, 'Acme');
  assert.match(explicit, /Always reply in Swahili/);
});

test('extraction JSON parsing tolerates fences and prose', () => {
  assert.deepEqual(parseExtractionJson('{"email":"a@b.com","full_name":null}'), { email: 'a@b.com', full_name: null });
  assert.deepEqual(parseExtractionJson('```json\n{"location":"Kampala"}\n```'), { location: 'Kampala' });
  assert.deepEqual(parseExtractionJson('Here is the result: {"product_interest":"loan"} done'), { product_interest: 'loan' });
  assert.equal(parseExtractionJson('no json here'), null);
  assert.equal(parseExtractionJson(''), null);
  assert.equal(parseExtractionJson(undefined), null);
  assert.equal(parseExtractionJson('[1,2]'), null);
  assert.equal(parseExtractionJson('{broken'), null);
});

test('subscription plans, trial and blocking rules behave', () => {
  assert.deepEqual(PAID_PLAN_IDS, ['starter', 'growth', 'pro']);
  assert.equal(planById('growth')?.priceMonthly, 49);
  assert.equal(planById('nope'), null);
  assert.equal(PLANS.find((p) => p.id === 'pro')?.limits.leads, null);

  const now = new Date('2026-12-15T00:00:00Z');
  // Legacy tenants are never blocked.
  assert.equal(subscriptionBlockReason({ plan_status: 'none' }, now), null);
  assert.equal(subscriptionBlockReason(null, now), null);
  // Active trial and paid plans pass.
  assert.equal(subscriptionBlockReason({ plan_status: 'trial', trial_ends_at: '2026-12-20T00:00:00Z' }, now), null);
  assert.equal(subscriptionBlockReason({ plan_status: 'active', current_period_end: '2027-01-01T00:00:00Z' }, now), null);
  // Expired trial blocks.
  assert.match(
    subscriptionBlockReason({ plan_status: 'trial', trial_ends_at: '2026-12-01T00:00:00Z' }, now) || '',
    /trial has ended/i
  );
  // Cancelled after period end blocks; within period passes.
  assert.equal(subscriptionBlockReason({ plan_status: 'cancelled', current_period_end: '2026-12-20T00:00:00Z' }, now), null);
  assert.match(
    subscriptionBlockReason({ plan_status: 'cancelled', current_period_end: '2026-12-01T00:00:00Z' }, now) || '',
    /no longer active/i
  );
  // Past due: 3-day grace, then blocks.
  assert.equal(subscriptionBlockReason({ plan_status: 'past_due', current_period_end: '2026-12-13T00:00:00Z' }, now), null);
  assert.match(
    subscriptionBlockReason({ plan_status: 'past_due', current_period_end: '2026-12-01T00:00:00Z' }, now) || '',
    /payment failed/i
  );
});

test('agent presets and config normalization are tenant-safe', () => {
  assert.ok(AGENT_ROLE_PRESETS.length >= 5);
  assert.equal(agentRoleById('sales')?.label, 'Sales Agent');
  assert.equal(agentRoleById('booking')?.config.mode, 'conversational');
  assert.equal(agentRoleById('unknown'), null);

  const normalized = normalizeAgentConfig({
    assistantName: '  Sofia ',
    tone: 'bogus',
    language: '',
    mode: 'conversational',
    welcomeMessage: 'Hi!',
    systemPrompt: 'Be helpful',
    extractEnabled: false,
    handoffKeywords: ['Human', 'human', ' Agent '],
    model: 'gpt-4o',
    temperature: 9,
    maxTokens: 10,
    apiKey: 'should-be-dropped',
    evil: { nested: true },
  });
  assert.equal(normalized.assistantName, 'Sofia');
  assert.equal(normalized.tone, 'friendly');
  assert.equal(normalized.language, 'auto');
  assert.equal(normalized.temperature, 2);
  assert.equal(normalized.maxTokens, 50);
  assert.deepEqual(normalized.handoffKeywords, ['human', 'agent']);
  assert.equal((normalized as any).apiKey, undefined);
  assert.equal((normalized as any).evil, undefined);

  const fromSettings = agentConfigFromSettings({
    bot_assistant_name: 'Max',
    bot_tone: 'formal',
    ai_system_prompt: 'Old prompt',
    ai_temperature: 0.3,
    bot_handoff_keywords: ['manager'],
  });
  assert.equal(fromSettings.assistantName, 'Max');
  assert.equal(fromSettings.systemPrompt, 'Old prompt');
  assert.deepEqual(fromSettings.handoffKeywords, ['manager']);

  const fields = agentConfigToSettingsFields(normalized);
  assert.equal(fields.bot_assistant_name, 'Sofia');
  assert.equal(fields.ai_model, 'gpt-4o');
  assert.equal(fields.bot_extract_enabled, false);
});

test('knowledge media uploads are allowed while active content stays blocked', () => {
  assert.equal(uploadError({ originalname: 'price-list.pdf', mimetype: 'application/pdf' }), null);
  assert.equal(uploadError({ originalname: 'product-photo.PNG', mimetype: 'image/png' }), null);
  assert.equal(uploadError({ originalname: 'training.mp4', mimetype: 'video/mp4' }), null);
  assert.equal(uploadError({ originalname: 'call-recording.mp3', mimetype: 'audio/mpeg' }), null);
  assert.equal(uploadError({ originalname: 'tour.webm', mimetype: 'video/webm' }), null);
  assert.ok(uploadError({ originalname: 'page.html', mimetype: 'text/html' }));
  assert.ok(uploadError({ originalname: 'icon.svg', mimetype: 'image/svg+xml' }));
  assert.ok(uploadError({ originalname: 'clip.exe', mimetype: 'application/octet-stream' }));
});

test('Firebase claim validation enforces issuer, audience, expiry and provider', () => {
  const now = 1_800_000_000;
  const valid = {
    iss: 'https://securetoken.google.com/halo-halo-b40cb',
    aud: 'halo-halo-b40cb',
    sub: 'uid-123',
    exp: now + 3600,
    email: 'Jane@Example.com',
    email_verified: true,
    given_name: 'Jane',
    family_name: 'Doe',
    firebase: { sign_in_provider: 'google.com' },
  };
  const claims = validateFirebaseClaims(valid, 'halo-halo-b40cb', now);
  assert.equal(claims.email, 'jane@example.com');
  assert.equal(claims.firstName, 'Jane');
  assert.equal(claims.lastName, 'Doe');
  assert.equal(claims.uid, 'uid-123');

  assert.throws(() => validateFirebaseClaims({ ...valid, iss: 'https://securetoken.google.com/other' }, 'halo-halo-b40cb', now), /issuer/i);
  assert.throws(() => validateFirebaseClaims({ ...valid, aud: 'other-project' }, 'halo-halo-b40cb', now), /audience/i);
  assert.throws(() => validateFirebaseClaims({ ...valid, exp: now - 1 }, 'halo-halo-b40cb', now), /expired/i);
  assert.throws(
    () => validateFirebaseClaims({ ...valid, firebase: { sign_in_provider: 'password' } }, 'halo-halo-b40cb', now),
    /not a Google/i
  );
  assert.throws(() => validateFirebaseClaims({ ...valid, email_verified: false }, 'halo-halo-b40cb', now), /not verified/i);
  assert.throws(() => validateFirebaseClaims(null, 'halo-halo-b40cb', now), /Invalid/i);
});

test('free and local AI provider resolution follows tenant then platform fallback', () => {
  const noEnv = {};
  // Tenant key wins over everything.
  const own = effectiveAiConfig({ ai_provider: 'openai', ai_api_key: 'sk-own', ai_api_url: '', ai_model: '' }, {
    groqApiKey: 'grok-key',
  });
  assert.equal(own?.provider, 'openai');
  assert.equal(own?.apiKey, 'sk-own');
  assert.equal(own?.model, 'gpt-4o-mini');
  assert.equal(own?.baseUrl, 'https://api.openai.com/v1');

  // Local runtimes work keyless with sensible defaults.
  const ollama = effectiveAiConfig({ ai_provider: 'ollama' }, noEnv);
  assert.equal(ollama?.model, 'qwen3:8b');
  assert.equal(ollama?.baseUrl, 'http://localhost:11434/v1');
  const lmstudio = effectiveAiConfig({ ai_provider: 'lmstudio', ai_model: 'lfm2.5-8b' }, noEnv);
  assert.equal(lmstudio?.model, 'lfm2.5-8b');

  // No tenant key -> platform free fallback (Groq first by default).
  const free = effectiveAiConfig({}, { groqApiKey: 'g1' });
  assert.equal(free?.provider, 'groq');
  assert.equal(free?.model, 'qwen/qwen3.8-27b');
  assert.match(free?.baseUrl || '', /groq\.com/);

  // Preferred free provider wins when configured.
  const preferred = platformFreeConfig({ groqApiKey: 'g1', openRouterApiKey: 'o1', preferred: 'openrouter' });
  assert.equal(preferred?.provider, 'openrouter');
  assert.equal(preferred?.model, 'google/gemma-4-26b-a4b-it:free');
  const override = platformFreeConfig({ groqApiKey: 'g1', modelOverride: 'openai/gpt-oss-20b' });
  assert.equal(override?.model, 'openai/gpt-oss-20b');

  // Tenant model is honoured only on the matching free provider.
  const matching = effectiveAiConfig({ ai_provider: 'groq', ai_model: 'custom-qwen' }, { groqApiKey: 'g1' });
  assert.equal(matching?.model, 'custom-qwen');
  const mismatched = effectiveAiConfig({ ai_provider: 'openai', ai_model: 'gpt-4o-mini' }, { groqApiKey: 'g1' });
  assert.equal(mismatched?.model, 'qwen/qwen3.8-27b');

  // Nothing configured anywhere -> null (caller uses the polite fallback).
  assert.equal(effectiveAiConfig({}, noEnv), null);
  assert.equal(effectiveAiConfig({ ai_provider: 'dify' }, noEnv), null);
  assert.equal(effectiveAiConfig({ ai_provider: 'dify', ai_api_key: 'dify-key' }, noEnv)?.provider, 'dify');

  // Endpoint-based defaults for custom providers.
  assert.equal(defaultModelForProvider('custom', 'https://api.groq.com/openai/v1'), 'qwen/qwen3.8-27b');
  assert.equal(defaultModelForProvider('custom', 'https://openrouter.ai/api/v1'), 'google/gemma-4-26b-a4b-it:free');
  assert.equal(defaultModelForProvider('custom', 'https://generativelanguage.googleapis.com/v1beta/openai'), 'gemini-3.8-flash');
  assert.equal(defaultModelForProvider('unknown-provider', ''), 'gpt-4o-mini');
  assert.equal(presetById('ollama')?.local, true);
  assert.equal(presetById('groq')?.free, true);
});

test('AI fallback chain switches providers and models in order without losing candidates', () => {
  // Tenant Groq key: primary, its alternate model, then OpenRouter free.
  const tenantChain = aiProviderChain(
    { ai_provider: 'groq', ai_api_key: 'own-groq-key' },
    { openRouterApiKey: 'or-key' }
  );
  assert.deepEqual(
    tenantChain.map((c) => `${c.provider}/${c.model}`),
    [
      'groq/qwen/qwen3.8-27b',
      'groq/openai/gpt-oss-20b',
      'openrouter/google/gemma-4-26b-a4b-it:free',
      'openrouter/google/gemma-4-31b-it:free',
      'openrouter/z-ai/glm-5.3:free',
      'openrouter/liquid/lfm-3-1.7b:free',
    ]
  );
  assert.equal(tenantChain[0].apiKey, 'own-groq-key');
  assert.equal(tenantChain[2].apiKey, 'or-key');

  // No tenant key: platform order honours the preferred provider first.
  const platformChain = aiProviderChain({}, { groqApiKey: 'g', geminiApiKey: 'gem', preferred: 'gemini' });
  assert.deepEqual(
    platformChain.map((c) => c.provider),
    ['gemini', 'gemini', 'groq', 'groq']
  );
  assert.equal(platformChain[0].model, 'gemini-3.8-flash');
  assert.equal(platformChain[1].model, 'gemini-3.5-flash-lite');
  assert.equal(platformChain[2].model, 'qwen/qwen3.8-27b');
  assert.equal(platformChain[3].model, 'openai/gpt-oss-20b');

  // Duplicate provider+model from tenant and platform collapses to one entry.
  const deduped = aiProviderChain(
    { ai_provider: 'groq', ai_api_key: 'own-key' },
    { groqApiKey: 'platform-key' }
  );
  assert.equal(deduped.filter((c) => c.model === 'qwen/qwen3.8-27b').length, 1);
  assert.equal(deduped[0].apiKey, 'own-key');

  // Local Ollama stays first and keyless when configured.
  const local = aiProviderChain({ ai_provider: 'ollama' }, { groqApiKey: 'g' });
  assert.equal(local[0].provider, 'ollama');
  assert.equal(local[0].model, 'qwen3:8b');

  // Platform Ollama endpoint is the final fallback after hosted free tiers.
  const withOllamaTail = aiProviderChain({}, { groqApiKey: 'g', ollamaUrl: 'https://ollama.example.com/v1' });
  assert.equal(withOllamaTail[withOllamaTail.length - 1].provider, 'ollama');
  assert.equal(withOllamaTail[withOllamaTail.length - 1].model, 'qwen3:8b');
  const ollamaOnly = aiProviderChain({}, { ollamaUrl: 'http://vps.local:11434/v1', ollamaModel: 'lfm2.5:8b' });
  assert.deepEqual(ollamaOnly.map((c) => `${c.provider}/${c.model}`), ['ollama/lfm2.5:8b']);
});

test('free AI candidates are ordered fastest first using measured latency', () => {
  // Workspace with a slow free OpenRouter key, plus fast platform Groq.
  const chain = aiProviderChain(
    { ai_provider: 'openrouter', ai_api_key: 'or-key' },
    { groqApiKey: 'g', geminiApiKey: 'gem' }
  );
  assert.equal(chain[0].provider, 'openrouter');

  // With no measurements yet, the default speed order puts Groq first.
  const byDefault = orderChainBySpeed(chain);
  assert.equal(byDefault[0].provider, 'groq');
  assert.equal(byDefault[0].model, 'qwen/qwen3.8-27b');

  // Measured slow OpenRouter vs fast Groq still puts Groq first.
  const measured = new Map<string, number>([
    ['openrouter|google/gemma-4-26b-a4b-it:free', 4500],
    ['groq|qwen/qwen3.8-27b', 300],
    ['groq|openai/gpt-oss-20b', 350],
    ['gemini|gemini-3.8-flash', 900],
    ['gemini|gemini-3.5-flash-lite', 800],
  ]);
  const ordered = orderChainBySpeed(chain, measured);
  assert.equal(ordered[0].provider, 'groq');
  assert.equal(ordered[1].provider, 'groq');
  assert.equal(ordered[2].provider, 'gemini');
  assert.ok(ordered.findIndex((c) => c.provider === 'openrouter') > 2);

  // If Groq is measured slow and OpenRouter fast, measured speed wins.
  const flipped = orderChainBySpeed(
    chain,
    new Map([
      ['groq|qwen/qwen3.8-27b', 5000],
      ['groq|openai/gpt-oss-20b', 5200],
      ['openrouter|google/gemma-4-26b-a4b-it:free', 250],
    ])
  );
  assert.equal(flipped[0].provider, 'openrouter');
  assert.equal(flipped[0].model, 'google/gemma-4-26b-a4b-it:free');

  // Paid workspace provider stays first; self-hosted fallback stays last.
  const withPaid = aiProviderChain(
    { ai_provider: 'openai', ai_api_key: 'sk-own' },
    { groqApiKey: 'g', ollamaUrl: 'https://ollama.example.com/v1' }
  );
  const orderedPaid = orderChainBySpeed(withPaid);
  assert.equal(orderedPaid[0].provider, 'openai');
  assert.equal(orderedPaid[orderedPaid.length - 1].provider, 'ollama');
});

test('extraction only runs for multi-detail messages, keeping simple replies instant', () => {
  // Simple single-field answers skip the AI extraction round-trip.
  assert.equal(shouldRunExtraction('Jane Doe'), false);
  assert.equal(shouldRunExtraction('jane@example.com'), false);
  assert.equal(shouldRunExtraction('Kampala'), false);
  assert.equal(shouldRunExtraction('solar panels'), false);
  assert.equal(shouldRunExtraction('hello'), false);
  assert.equal(shouldRunExtraction(''), false);

  // Multi-detail messages still get extracted.
  assert.equal(shouldRunExtraction("I'm Jane Doe, email jane@example.com, I want a loan"), true);
  assert.equal(shouldRunExtraction('My email is jane@example.com and I live in Kampala'), true);
  assert.equal(shouldRunExtraction('Please change my email to jane.new@example.com'), true);
  assert.equal(shouldRunExtraction('Actually, I am now interested in car insurance instead'), true);
  assert.equal(shouldRunExtraction('I live in Kampala, and I am looking for a business loan this month'), true);
});

test('document text extraction handles text files and rejects unsupported types', async () => {
  assert.equal(
    await extractDocumentText(Buffer.from('Hello world\n\n\nPrice list inside\n'), 'text/plain', 'notes.txt'),
    'Hello world\n\nPrice list inside'
  );
  assert.match(
    (await extractDocumentText(Buffer.from('item,price\nsolar,100'), 'text/csv', 'prices.csv')) || '',
    /solar,100/
  );
  // understandMedia routes documents through the same extractor.
  assert.match(
    (await understandMedia({ buffer: Buffer.from('Invoice total: 42'), mimeType: 'text/plain', fileName: 'invoice.txt', kind: 'document' }, {})) || '',
    /Invoice total: 42/
  );
  // Unsupported binary formats and unconfigured audio transcription degrade to null.
  assert.equal(await extractDocumentText(Buffer.from('x'), 'application/vnd.ms-excel', 'sheet.xls'), null);
  assert.equal(
    await understandMedia({ buffer: Buffer.from('not-audio'), mimeType: 'audio/ogg', fileName: 'voice.ogg', kind: 'audio' }, {}),
    null
  );
});

test('Evolution check errors are classified for plain-language guidance', () => {
  assert.equal(classifyEvolutionCheckError({ response: { status: 401 } }), 'unauthorized');
  assert.equal(classifyEvolutionCheckError({ response: { status: 403 } }), 'unauthorized');
  assert.equal(classifyEvolutionCheckError({ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' }), 'unreachable');
  assert.equal(classifyEvolutionCheckError({ code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND' }), 'unreachable');
  assert.equal(classifyEvolutionCheckError(new Error('Network Error')), 'unreachable');
  assert.equal(classifyEvolutionCheckError({ response: { status: 500 }, message: 'boom' }), 'unknown');
});

test('assistant replies are cleaned for WhatsApp and capped', () => {
  assert.equal(cleanAssistantReply('**Hello** Jane'), '*Hello* Jane');
  assert.equal(cleanAssistantReply('## Prices\nOur **solar kits** start low.'), 'Prices\nOur *solar kits* start low.');
  assert.equal(cleanAssistantReply('```\ncode line\n```\nDone'), 'code line\nDone');
  assert.equal(
    cleanAssistantReply('| Item | Price |\n|---|---|\n| Solar kit | 100 |'),
    'Item - Price\nSolar kit - 100'
  );
  assert.equal(cleanAssistantReply('a\n\n\n\n\nb'), 'a\n\nb');
  const long = cleanAssistantReply('word '.repeat(1200));
  assert.ok(long.length <= 3900, `expected capped reply, got ${long.length}`);
  assert.equal(cleanAssistantReply('   '), '');
});

test('circuit breaker opens after repeated failures and resets on success', () => {
  const candidate = { provider: 'groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'qwen/qwen3.8-27b' };
  const now = 1_800_000_000_000;
  recordAiSuccess(candidate);
  assert.equal(isCircuitOpen(candidate, now), false);
  recordAiFailure(candidate, now);
  recordAiFailure(candidate, now);
  assert.equal(isCircuitOpen(candidate, now), false);
  recordAiFailure(candidate, now);
  assert.equal(isCircuitOpen(candidate, now), true);
  assert.equal(isCircuitOpen(candidate, now + 61_000), false);
  recordAiFailure(candidate, now);
  recordAiSuccess(candidate);
  assert.equal(isCircuitOpen(candidate, now), false);
});

test('platform cap option removes hosted free candidates but keeps tenant and local', () => {
  const chain = aiProviderChain(
    { ai_provider: 'openai', ai_api_key: 'own-key' },
    { groqApiKey: 'g', ollamaUrl: 'https://ollama.example.com/v1' },
    { includePlatform: false }
  );
  assert.deepEqual(chain.map((c) => c.provider), ['openai', 'ollama']);
  assert.equal(chain[0].source, 'tenant');
  assert.equal(chain[1].source, 'platformLocal');
});

test('Embedded Signup helpers extract WABA and phone number ids', () => {
  assert.equal(
    extractWabaFromDebugToken({
      granular_scopes: [
        { scope: 'whatsapp_business_messaging', target_ids: ['111', '222'] },
        { scope: 'pages_show_list', target_ids: ['333'] },
      ],
    }),
    '111'
  );
  assert.equal(extractWabaFromDebugToken({ granular_scopes: [{ scope: 'pages_show_list', target_ids: ['333'] }] }), null);
  assert.equal(extractWabaFromDebugToken(null), null);
  assert.equal(extractWabaFromDebugToken({}), null);

  assert.equal(pickPhoneNumberId({ data: [{ id: 'p1' }, { id: 'p2', verified_name: 'Acme' }] }), 'p2');
  assert.equal(pickPhoneNumberId({ data: [{ id: 'p1' }] }), 'p1');
  assert.equal(pickPhoneNumberId([{ id: 'p9' }]), 'p9');
  assert.equal(pickPhoneNumberId({ data: [] }), null);
  assert.equal(pickPhoneNumberId(null), null);
});
