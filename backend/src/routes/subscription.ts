import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { z } from 'zod';
import config from '../config';
import pool from '../db/connection';
import { AuthRequest, authenticate, tenantScope, requireTenant, requireRole } from '../middleware/auth';
import auditLog from '../utils/audit';
import { parseBody } from '../utils/validation';
import { PLANS, PAID_PLAN_IDS, planById } from '../services/subscription';

const router = Router();

function frontendBase(): string {
  return String(config.frontendUrl || '').split(',')[0].trim().replace(/\/$/, '');
}

function priceIdFor(planId: string): string {
  if (planId === 'starter') return config.stripePriceStarter;
  if (planId === 'growth') return config.stripePriceGrowth;
  if (planId === 'pro') return config.stripePricePro;
  return '';
}

// ---------------------------------------------------------------------------
// Stripe webhook (no login; signature-verified). Mounted before auth.
// ---------------------------------------------------------------------------
function verifyStripeSignature(req: Request, secret: string): boolean {
  const header = String(req.headers['stripe-signature'] || '');
  const rawBody: string = (req as any).rawBody ? Buffer.from((req as any).rawBody).toString('utf8') : '';
  if (!header || !rawBody) return false;
  const parts = Object.fromEntries(
    header.split(',').map((p) => {
      const idx = p.indexOf('=');
      return [p.slice(0, idx), p.slice(idx + 1)];
    })
  );
  const timestamp = parts.t;
  const signature = parts.v1;
  if (!timestamp || !signature) return false;
  const ageSeconds = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isFinite(ageSeconds) || ageSeconds > 300) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function setTenantPlan(tenantId: string, plan: string, status: string, periodEnd: Date | null, customerId?: string | null) {
  await pool.query(
    `UPDATE tenants
     SET plan = $1, plan_status = $2,
         current_period_end = COALESCE($3, current_period_end),
         stripe_customer_id = COALESCE($4, stripe_customer_id),
         trial_ends_at = NULL,
         updated_at = NOW()
     WHERE id = $5`,
    [plan, status, periodEnd, customerId || null, tenantId]
  );
}

router.post('/webhook', async (req: Request, res: Response) => {
  const secret = config.stripeWebhookSecret;
  if (!secret) return res.status(500).json({ error: 'Stripe webhook is not configured.' });
  if (!verifyStripeSignature(req, secret)) return res.status(400).json({ error: 'Invalid signature.' });

  const event = (req.body || {}) as any;
  const type = String(event.type || '');
  const obj = event.data?.object || {};

  try {
    if (type === 'checkout.session.completed') {
      const tenantId = String(obj.metadata?.tenant_id || '');
      const plan = String(obj.metadata?.plan || '');
      if (tenantId && PAID_PLAN_IDS.includes(plan)) {
        const periodEnd = new Date(Date.now() + 30 * 24 * 3600 * 1000);
        await setTenantPlan(tenantId, plan, 'active', periodEnd, obj.customer ? String(obj.customer) : null);
        await auditLog({ tenantId, action: 'subscription.activated', entityType: 'tenant', entityId: tenantId, details: { plan } });
      }
    } else if (type === 'customer.subscription.updated') {
      const tenantId = String(obj.metadata?.tenant_id || '');
      const item = obj.items?.data?.[0];
      const periodEnd = item?.current_period_end ? new Date(Number(item.current_period_end) * 1000) : null;
      const status = obj.status === 'active' || obj.status === 'trialing' ? 'active' : obj.status === 'past_due' ? 'past_due' : null;
      if (tenantId && status) {
        await pool.query(
          `UPDATE tenants SET plan_status = $1, current_period_end = COALESCE($2, current_period_end),
              stripe_customer_id = COALESCE($3, stripe_customer_id), updated_at = NOW() WHERE id = $4`,
          [status, periodEnd, obj.customer ? String(obj.customer) : null, tenantId]
        );
      }
    } else if (type === 'invoice.payment_failed') {
      const customerId = obj.customer ? String(obj.customer) : '';
      if (customerId) {
        await pool.query("UPDATE tenants SET plan_status = 'past_due', updated_at = NOW() WHERE stripe_customer_id = $1", [customerId]);
      }
    } else if (type === 'customer.subscription.deleted') {
      const customerId = obj.customer ? String(obj.customer) : '';
      if (customerId) {
        await pool.query("UPDATE tenants SET plan_status = 'cancelled', updated_at = NOW() WHERE stripe_customer_id = $1", [customerId]);
      }
    }
    return res.json({ received: true });
  } catch (err: any) {
    console.error('Stripe webhook error:', err?.message || err);
    return res.status(500).json({ error: 'Webhook processing failed.' });
  }
});

// ---------------------------------------------------------------------------
// Authenticated subscription management
// ---------------------------------------------------------------------------
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

router.get('/plans', async (_req: AuthRequest, res) => {
  res.json({ plans: PLANS, paymentsConfigured: Boolean(config.stripeSecretKey) });
});

router.get('/', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const tenantRes = await pool.query(
      'SELECT id, name, plan, plan_status, trial_ends_at, current_period_end FROM tenants WHERE id = $1',
      [tenantId]
    );
    const tenant = tenantRes.rows[0];
    if (!tenant) return res.status(404).json({ error: 'Tenant not found' });

    const [leads, users, agents, knowledge] = await Promise.all([
      pool.query('SELECT COUNT(*)::int AS c FROM leads WHERE tenant_id = $1', [tenantId]),
      pool.query('SELECT COUNT(*)::int AS c FROM users WHERE tenant_id = $1 AND is_active = TRUE', [tenantId]),
      pool.query('SELECT COUNT(*)::int AS c FROM bot_agents WHERE tenant_id = $1', [tenantId]).catch(() => ({ rows: [{ c: 0 }] })),
      pool.query('SELECT COUNT(*)::int AS c FROM knowledge_items WHERE tenant_id = $1 AND kind = $2', [tenantId, 'file']).catch(() => ({ rows: [{ c: 0 }] })),
    ]);

    res.json({
      plan: tenant.plan,
      planStatus: tenant.plan_status,
      trialEndsAt: tenant.trial_ends_at,
      currentPeriodEnd: tenant.current_period_end,
      paymentsConfigured: Boolean(config.stripeSecretKey),
      usage: {
        leads: leads.rows[0]?.c || 0,
        users: users.rows[0]?.c || 0,
        agents: agents.rows[0]?.c || 0,
        knowledgeFiles: knowledge.rows[0]?.c || 0,
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

const checkoutSchema = z.object({ plan: z.enum(['starter', 'growth', 'pro']) });

router.post('/checkout', requireRole('admin'), async (req: AuthRequest, res) => {
  const parsed = parseBody(checkoutSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  if (!config.stripeSecretKey) {
    return res.status(503).json({
      error: 'Online payments are not configured on this server yet. Ask the administrator to add STRIPE_SECRET_KEY (see .env.example), or contact support to upgrade manually.',
    });
  }

  const planId = parsed.data.plan;
  const plan = planById(planId);
  if (!plan) return res.status(400).json({ error: 'Unknown plan.' });
  const tenantId = (req as any).tenantId;
  const tenantRes = await pool.query('SELECT name FROM tenants WHERE id = $1', [tenantId]);
  const frontend = frontendBase();

  try {
    const params = new URLSearchParams();
    params.set('mode', 'subscription');
    params.set('success_url', `${frontend}/subscription?checkout=success`);
    params.set('cancel_url', `${frontend}/subscription?checkout=cancelled`);
    params.set('client_reference_id', tenantId);
    params.set('metadata[tenant_id]', tenantId);
    params.set('metadata[plan]', planId);
    params.set('subscription_data[metadata][tenant_id]', tenantId);
    params.set('subscription_data[metadata][plan]', planId);

    const priceId = priceIdFor(planId);
    if (priceId) {
      params.set('line_items[0][price]', priceId);
      params.set('line_items[0][quantity]', '1');
    } else {
      params.set('line_items[0][price_data][currency]', 'usd');
      params.set('line_items[0][price_data][unit_amount]', String(Math.round(plan.priceMonthly * 100)));
      params.set('line_items[0][price_data][recurring][interval]', 'month');
      params.set('line_items[0][price_data][product_data][name]', `Halo Halo ${plan.name}`);
      params.set('line_items[0][quantity]', '1');
    }

    const stripeRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.stripeSecretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });
    const data: any = await stripeRes.json().catch(() => ({}));
    if (!stripeRes.ok || !data.url) {
      const detail = data?.error?.message || 'Stripe refused the checkout session.';
      await auditLog({
        tenantId,
        userId: req.user!.id,
        action: 'subscription.checkout_failed',
        entityType: 'tenant',
        entityId: tenantId,
        details: { plan: planId, error: String(detail).slice(0, 200) },
      });
      return res.status(502).json({ error: `Could not start checkout: ${detail}` });
    }

    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'subscription.checkout_started',
      entityType: 'tenant',
      entityId: tenantId,
      details: { plan: planId },
    });
    return res.json({ url: data.url });
  } catch (err: any) {
    console.error('Stripe checkout error:', err?.message || err);
    return res.status(502).json({ error: 'Could not reach Stripe. Try again in a moment.' });
  }
});

export default router;
