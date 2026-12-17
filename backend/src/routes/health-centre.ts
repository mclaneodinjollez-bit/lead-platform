import { Router } from 'express';
import { AuthRequest, authenticate, tenantScope, requireTenant, requireRole } from '../middleware/auth';
import { getHealthSnapshot, listEvents } from '../services/observability';
import { getEntitlementStatus } from '../services/entitlements';

const router = Router();
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

// Command & Health Centre: live operational snapshot from the database.
// Tenant admins see their own workspace; super_admin may request the platform
// wide view with ?scope=platform.
router.get('/', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const isPlatform = req.query.scope === 'platform' && req.user?.role === 'super_admin';
    const [snapshot, entitlement] = await Promise.all([
      getHealthSnapshot(isPlatform ? null : tenantId),
      getEntitlementStatus(tenantId),
    ]);
    res.json({
      scope: isPlatform ? 'platform' : 'tenant',
      snapshot,
      entitlement,
      can_view_platform: req.user?.role === 'super_admin',
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/events', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const isPlatform = req.query.scope === 'platform' && req.user?.role === 'super_admin';
    const level = typeof req.query.level === 'string' && ['debug', 'info', 'warn', 'error'].includes(req.query.level) ? req.query.level : undefined;
    const rawLimit = Number.parseInt(String(req.query.limit ?? '50'), 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 200) : 50;
    const events = await listEvents({ tenantId: isPlatform ? null : tenantId, level, limit });
    res.json({ events });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
