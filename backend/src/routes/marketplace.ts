import { Router } from 'express';
import { z } from 'zod';
import { AuthRequest, authenticate, tenantScope, requireTenant, requireRole } from '../middleware/auth';
import auditLog from '../utils/audit';
import { parseBody } from '../utils/validation';
import {
  CONNECTORS,
  connectorById,
  connectorCatalogue,
  deleteConnection,
  listConnections,
  saveConnection,
  testConnection,
} from '../services/integrations/connectors';
import { checkEntitlement } from '../services/entitlements';

const router = Router();
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

// The whole marketplace in one call: catalogue + this workspace's connections.
router.get('/', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const connections = await listConnections(tenantId);
    const byProvider = new Map(connections.map((c: any) => [c.provider, c]));
    const providers = connectorCatalogue().map((p: any) => ({
      ...p,
      connection: byProvider.get(p.id) || null,
    }));
    res.json({ providers, connections });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/:provider', async (req: AuthRequest, res) => {
  const provider = connectorById(String(req.params.provider));
  if (!provider) return res.status(404).json({ error: 'Unknown integration provider' });
  try {
    const tenantId = (req as any).tenantId;
    const connections = await listConnections(tenantId);
    const connection = connections.find((c: any) => c.provider === provider.id) || null;
    const pub = connectorCatalogue().find((p: any) => p.id === provider.id);
    res.json({ provider: pub, connection });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Save (create or update) a provider connection. Credentials are encrypted at
// rest and never returned; blank secret fields keep the stored value.
router.put('/:provider', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const provider = connectorById(String(req.params.provider));
  if (!provider) return res.status(404).json({ error: 'Unknown integration provider' });
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return res.status(400).json({ error: 'Connection details must be an object.' });
  }
  try {
    const tenantId = (req as any).tenantId;
    const existing = await listConnections(tenantId);
    const hasExisting = existing.some((c: any) => c.provider === provider.id);
    if (!hasExisting) {
      const quota = await checkEntitlement(tenantId, 'marketplace');
      if (!quota.allowed) {
        return res.status(403).json({ error: quota.reason, code: 'plan_limit', limit: quota.limit, used: quota.used });
      }
    }
    const saved = await saveConnection(tenantId, provider, req.body, req.user!.id);
    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'integration.saved',
      entityType: 'integration_connection',
      entityId: provider.id,
      details: { provider: provider.id, secretsChanged: saved.secretsChanged, status: saved.connection.status },
    });
    res.json({ connection: saved.connection, provider: connectorCatalogue().find((p: any) => p.id === provider.id) });
  } catch (err: any) {
    // Validation messages from validateConnectorInput are safe to show.
    const message = String(err?.message || 'Could not save connection');
    const status = /required|must|too long|Missing/i.test(message) ? 400 : 500;
    res.status(status).json({ error: message });
  }
});

// Run the provider's real verification call and persist the outcome.
router.post('/:provider/test', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const provider = connectorById(String(req.params.provider));
  if (!provider) return res.status(404).json({ error: 'Unknown integration provider' });
  try {
    const tenantId = (req as any).tenantId;
    const result = await testConnection(tenantId, provider);
    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'integration.tested',
      entityType: 'integration_connection',
      entityId: provider.id,
      details: { provider: provider.id, ok: result.ok, detail: result.detail },
    });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:provider', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const provider = connectorById(String(req.params.provider));
  if (!provider) return res.status(404).json({ error: 'Unknown integration provider' });
  try {
    const tenantId = (req as any).tenantId;
    const removed = await deleteConnection(tenantId, provider.id);
    if (!removed) return res.status(404).json({ error: 'Connection not found' });
    await auditLog({ tenantId, userId: req.user!.id, action: 'integration.deleted', entityType: 'integration_connection', entityId: provider.id });
    res.json({ message: 'Connection removed' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

void CONNECTORS;
void z;

export default router;
