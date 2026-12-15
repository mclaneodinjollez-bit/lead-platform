import { Router } from 'express';
import { Request, Response } from 'express';
import pool from '../db/connection';
import { handleIncomingMessage } from '../services/whatsapp';
import crypto from 'crypto';

const router = Router();

// WhatsApp webhook (Evolution API)
router.post('/whatsapp/:tenantId?', async (req: Request, res: Response) => {
  try {
    const tenantId = req.params.tenantId as string;
    const payload = req.body;

    // Verify webhook secret if configured
    const signature = req.headers['x-webhook-signature'] || req.headers['x-hub-signature-256'];
    // For now, accept all (verify in production)

    // Determine tenant
    let resolvedTenantId = tenantId;
    if (!resolvedTenantId) {
      // Try to find tenant by instance name
      const instanceName = payload.instance || payload.instanceName;
      if (instanceName) {
        const result = await pool.query(
          'SELECT tenant_id FROM tenant_settings WHERE whatsapp_instance_name = $1',
          [instanceName]
        );
        if (result.rows.length > 0) {
          resolvedTenantId = result.rows[0].tenant_id;
        }
      }
    }

    if (!resolvedTenantId) {
      return res.status(400).json({ error: 'Tenant not identified' });
    }

    // Process before we answer. On Vercel the function stops when the response is sent,
    // so background work started here would be lost. Meta waits a few seconds for this.
    await handleIncomingMessage(resolvedTenantId, payload).catch(err => {
      console.error('Webhook processing error:', err);
    });

    res.status(200).json({ status: 'received' });
  } catch (err: any) {
    console.error('Webhook error:', err);
    res.status(500).json({ error: err.message });
  }
});

// WhatsApp webhook verification (Meta Cloud API calls this once)
router.get('/whatsapp/:tenantId?', async (req: Request, res: Response) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode !== 'subscribe') {
    return res.status(403).send('Forbidden');
  }

  // If the tenant set a verify token, it must match.
  try {
    if (req.params.tenantId) {
      const result = await pool.query(
        'SELECT whatsapp_verify_token, whatsapp_webhook_secret FROM tenant_settings WHERE tenant_id = $1',
        [req.params.tenantId]
      );
      const expected = result.rows[0]?.whatsapp_verify_token || result.rows[0]?.whatsapp_webhook_secret;
      if (expected && token !== expected) {
        return res.status(403).send('Forbidden');
      }
    }
  } catch (err) {
    console.error('Webhook verify error:', err);
  }

  res.status(200).send(challenge);
});

// Email webhook (for delivery status)
router.post('/email', async (req: Request, res: Response) => {
  try {
    const { messageId, status, error } = req.body;
    if (messageId) {
      await pool.query(
        'UPDATE email_logs SET status = $1, error_message = $2 WHERE message_id = $3',
        [status || 'delivered', error, messageId]
      );
    }
    res.status(200).json({ status: 'received' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
