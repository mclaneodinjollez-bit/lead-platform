import { Router } from 'express';
import { z } from 'zod';
import { AuthRequest, authenticate, tenantScope, requireTenant, requireRole } from '../middleware/auth';
import pool from '../db/connection';
import auditLog from '../utils/audit';
import { isUuid, parseBody } from '../utils/validation';
import { getTenantSettings } from '../services/tenant-settings';
import { getEntitlementStatus } from '../services/entitlements';
import { AI_PROVIDER_PRESETS } from '../config/ai-providers';
import {
  getModelPrices,
  getRecentUsage,
  getUsageSummary,
  normalizeRoutingPolicy,
  saveBudget,
  setModelPrice,
} from '../services/model-router';

const router = Router();
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

// Everything the Model Centre page needs in one call.
router.get('/', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const [summary, prices, settings, entitlement] = await Promise.all([
      getUsageSummary(tenantId),
      getModelPrices(),
      getTenantSettings(tenantId).catch(() => ({} as any)),
      getEntitlementStatus(tenantId),
    ]);
    const routingPolicy = normalizeRoutingPolicy(settings?.ai_routing_policy);
    res.json({
      summary,
      prices,
      routing_policy: routingPolicy,
      entitlement,
      can_manage_prices: req.user?.role === 'super_admin',
      providers: AI_PROVIDER_PRESETS.map((p) => ({
        id: p.id,
        label: p.label,
        free: Boolean(p.free),
        local: Boolean(p.local),
      })),
      workspace_provider: {
        provider: settings?.ai_provider || null,
        model: settings?.ai_model || null,
        using_own_key: Boolean(settings?.ai_api_key),
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

const priceSchema = z.object({
  model: z.string().trim().min(1).max(160),
  provider: z.string().trim().max(40).nullable().optional(),
  input_per_1m: z.coerce.number().min(0).max(10000),
  output_per_1m: z.coerce.number().min(0).max(10000),
});

// Model prices are global platform settings: super_admin only.
router.put('/prices', requireRole('super_admin'), async (req: AuthRequest, res) => {
  const parsed = parseBody(priceSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    await setModelPrice(parsed.data);
    await auditLog({
      tenantId: (req as any).tenantId,
      userId: req.user!.id,
      action: 'model_price.updated',
      entityType: 'model_price',
      details: parsed.data as any,
    });
    res.json({ ok: true, prices: await getModelPrices() });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

const budgetSchema = z.object({
  monthly_budget_usd: z.coerce.number().min(0).max(100000),
  alert_threshold_pct: z.coerce.number().int().min(1).max(100).optional(),
  hard_stop: z.boolean().optional(),
});

router.put('/budget', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const parsed = parseBody(budgetSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    await saveBudget(tenantId, parsed.data);
    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'model_budget.updated',
      entityType: 'tenant_budget',
      entityId: tenantId,
      details: parsed.data as any,
    });
    const summary = await getUsageSummary(tenantId);
    res.json({ ok: true, budget: summary.budget });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

const routingSchema = z.object({
  allowed_providers: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  preferred_provider: z.string().trim().max(40).optional(),
  max_output_tokens: z.coerce.number().int().min(50).max(2000).optional(),
  disallow_platform: z.boolean().optional(),
});

router.put('/routing', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const parsed = parseBody(routingSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const policy = normalizeRoutingPolicy(parsed.data);
    await pool.query('INSERT INTO tenant_settings (tenant_id) VALUES ($1) ON CONFLICT (tenant_id) DO NOTHING', [tenantId]);
    await pool.query('UPDATE tenant_settings SET ai_routing_policy = $1, updated_at = NOW() WHERE tenant_id = $2', [
      JSON.stringify(policy),
      tenantId,
    ]);
    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'model_routing.updated',
      entityType: 'tenant_settings',
      entityId: tenantId,
      details: policy as any,
    });
    res.json({ ok: true, routing_policy: policy });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/usage/recent', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const limit = Number.parseInt(String(req.query.limit ?? '50'), 10);
    const events = await getRecentUsage(tenantId, Number.isFinite(limit) ? limit : 50);
    res.json({ events });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Clear a tenant's alert flag after the owner acknowledges a budget warning.
router.post('/budget/ack-alert', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    await pool.query('UPDATE tenant_budgets SET alert_sent_at = NOW(), updated_at = NOW() WHERE tenant_id = $1', [tenantId]);
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Silence unused helper warning while keeping it available for future filter endpoints.
void isUuid;

export default router;
