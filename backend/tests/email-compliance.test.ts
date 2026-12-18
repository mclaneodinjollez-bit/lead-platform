import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  signUnsubscribeToken,
  verifyUnsubscribeToken,
  buildUnsubscribeUrl,
  unsubscribeHeaders,
  appendUnsubscribeFooter,
  normalizeEmail,
  maskEmail,
  UnsubscribeTokenError,
} from '../src/services/email-compliance';
import { stripeCancelEligibility } from '../src/services/subscription';

// Pure-function coverage for the signed email unsubscribe flow and the
// in-app Stripe cancellation eligibility rules. No database or network needed.

const SECRET = crypto.createHash('sha256').update('test-unsubscribe-secret').digest('hex');

test('unsubscribe token round-trips tenant, normalized email and expiry', () => {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const token = signUnsubscribeToken({ tenantId: 'tenant-1', email: 'Jane@Example.COM ', exp }, SECRET);
  const verified = verifyUnsubscribeToken(token, SECRET);
  assert.equal(verified.tenantId, 'tenant-1');
  assert.equal(verified.email, 'jane@example.com');
  assert.equal(verified.exp, exp);
});

test('unsubscribe tokens without expiry stay valid and accept past timestamps', () => {
  const token = signUnsubscribeToken({ tenantId: 't', email: 'a@b.co' }, SECRET);
  assert.equal(verifyUnsubscribeToken(token, SECRET, Date.now() + 10 * 365 * 86400 * 1000).email, 'a@b.co');
});

test('tampered or wrongly signed tokens are rejected as invalid', () => {
  const token = signUnsubscribeToken({ tenantId: 't', email: 'a@b.co' }, SECRET);
  const [body, sig] = token.split('.');
  const forgedBody = Buffer.from(JSON.stringify({ t: 'other', e: 'victim@b.co' }), 'utf8').toString('base64url');
  assert.throws(
    () => verifyUnsubscribeToken(`${forgedBody}.${sig}`, SECRET),
    (err: any) => err instanceof UnsubscribeTokenError && err.code === 'invalid'
  );
  const otherSecret = crypto.createHash('sha256').update('another-secret').digest('hex');
  assert.throws(
    () => verifyUnsubscribeToken(`${body}.${sig}`, otherSecret),
    (err: any) => err instanceof UnsubscribeTokenError && err.code === 'invalid'
  );
  for (const bad of ['', 'not-a-token', 'a.b.c', '.sig', 'body.']) {
    assert.throws(() => verifyUnsubscribeToken(bad, SECRET), UnsubscribeTokenError);
  }
});

test('expired unsubscribe tokens report an expired code', () => {
  const exp = Math.floor(Date.now() / 1000) - 60;
  const token = signUnsubscribeToken({ tenantId: 't', email: 'a@b.co', exp }, SECRET);
  assert.throws(
    () => verifyUnsubscribeToken(token, SECRET),
    (err: any) => err instanceof UnsubscribeTokenError && err.code === 'expired'
  );
});

test('buildUnsubscribeUrl produces a signed public link with bounded lifetime', () => {
  const url = buildUnsubscribeUrl('https://halo.example/', 'tenant-9', 'User@Example.com', SECRET, {
    ttlDays: 30,
    nowMs: 1_700_000_000_000,
  });
  assert.match(url, /^https:\/\/halo\.example\/api\/compliance\/unsubscribe\?token=/);
  const token = decodeURIComponent(url.split('token=')[1]);
  const payload = verifyUnsubscribeToken(token, SECRET, 1_700_000_000_000);
  assert.equal(payload.tenantId, 'tenant-9');
  assert.equal(payload.email, 'user@example.com');
  assert.equal(payload.exp, 1_700_000_000 + 30 * 86400);
  assert.throws(() => buildUnsubscribeUrl('', 't', 'a@b.co', SECRET));
});

test('RFC 8058 one-click headers carry the unsubscribe URL', () => {
  const headers = unsubscribeHeaders('https://halo.example/api/compliance/unsubscribe?token=abc');
  assert.deepEqual(headers, {
    'List-Unsubscribe': '<https://halo.example/api/compliance/unsubscribe?token=abc>',
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  });
});

test('unsubscribe footer is appended once, to both html and text, with an escaped link', () => {
  const url = 'https://halo.example/api/compliance/unsubscribe?token=a&b=<x>';
  const html = '<p>Hello</p>';
  const text = 'Hello';
  const out = appendUnsubscribeFooter({ html, text }, url);
  assert.match(out.html || '', /unsubscribe\?token=a&amp;b=&lt;x&gt;/);
  assert.doesNotMatch(out.html || '', /b=<x>/);
  assert.ok((out.html || '').startsWith(html));
  assert.ok((out.text || '').startsWith(text));
  assert.ok((out.text || '').includes(url));

  const again = appendUnsubscribeFooter(out, url);
  assert.equal(again.html, out.html);
  assert.equal(again.text, out.text);

  assert.equal(appendUnsubscribeFooter({ html: `<a href="${url}">x</a>`, text }, url).html, `<a href="${url}">x</a>`);
});

test('email normalization and masking never expose the full mailbox', () => {
  assert.equal(normalizeEmail('  Jane.Doe@Example.COM '), 'jane.doe@example.com');
  assert.equal(maskEmail('Jane.Doe@Example.com'), 'j***@example.com');
  assert.equal(maskEmail('not-an-email'), '***');
});

test('in-app cancellation is offered only for Stripe-billed paid workspaces', () => {
  const paidWithSub = {
    plan: 'growth',
    plan_status: 'active',
    stripe_subscription_id: 'sub_123',
    stripe_customer_id: 'cus_123',
    cancel_at_period_end: false,
  };
  assert.deepEqual(stripeCancelEligibility(paidWithSub, true), { canManageBilling: true, reason: null });

  // Only the customer id is stored (legacy paid workspaces): Stripe lookup resolves the subscription.
  assert.equal(
    stripeCancelEligibility({ ...paidWithSub, stripe_subscription_id: null }, true).canManageBilling,
    true
  );

  // A pending cancellation can always be undone from the app while Stripe is configured.
  assert.equal(
    stripeCancelEligibility({ ...paidWithSub, cancel_at_period_end: true }, true).canManageBilling,
    true
  );

  // An already-ended subscription (Stripe deletion webhook) is not offered a cancel button.
  for (const endedStatus of ['cancelled', 'expired']) {
    const ended = stripeCancelEligibility({ ...paidWithSub, plan_status: endedStatus }, true);
    assert.equal(ended.canManageBilling, false);
    assert.match(ended.reason || '', /ended/i);
  }
  assert.equal(
    stripeCancelEligibility({ ...paidWithSub, plan_status: 'cancelled', cancel_at_period_end: true }, true).canManageBilling,
    false
  );

  // Trial/free workspaces have nothing to cancel.
  assert.equal(stripeCancelEligibility({ plan: 'trial', cancel_at_period_end: false }, true).canManageBilling, false);

  // Without a Stripe key the button would only fail, so it is not offered.
  const noKey = stripeCancelEligibility(paidWithSub, false);
  assert.equal(noKey.canManageBilling, false);
  assert.match(noKey.reason || '', /not connected/i);
  assert.equal(stripeCancelEligibility({ ...paidWithSub, cancel_at_period_end: true }, false).canManageBilling, false);

  // Manually upgraded workspaces (no Stripe ids) are pointed to support instead.
  const manual = stripeCancelEligibility(
    { plan: 'pro', plan_status: 'active', stripe_subscription_id: null, stripe_customer_id: null, cancel_at_period_end: false },
    true
  );
  assert.equal(manual.canManageBilling, false);
  assert.match(manual.reason || '', /not billed through Stripe/i);

  assert.equal(stripeCancelEligibility(null, true).canManageBilling, false);
});
