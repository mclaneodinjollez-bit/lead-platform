import { Router } from 'express';
import { Request, Response } from 'express';
import crypto from 'crypto';
import pool from '../db/connection';
import config from '../config';
import { handleIncomingMessage, isMetaWebhook } from '../services/whatsapp';
import { getTenantSettings } from '../services/tenant-settings';

const router = Router();

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length > 0 && left.length === right.length && crypto.timingSafeEqual(left, right);
}

export function hmacHex(body: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(body).digest('hex');
}

export function validHmac(body: string, header: string, secret: string): boolean {
  const provided = String(header || '').replace(/^sha256=/i, '').trim().toLowerCase();
  if (!provided) return false;
  return safeEqual(provided, hmacHex(body, secret).toLowerCase());
}

function headerValues(value: string | string[] | undefined): string[] {
  if (!value) return [];
  return Array.isArray(value) ? value.map(String) : [String(value)];
}

// POST /api/webhooks/whatsapp/:tenantId?  (Meta Cloud API or Evolution API)
router.post('/whatsapp/:tenantId?', async (req: Request, res: Response) => {
  try {
    const payload = req.body || {};
    const rawBody: string = (req as any).rawBody
      ? Buffer.from((req as any).rawBody).toString('utf8')
      : JSON.stringify(payload);

    const urlTenantId = req.params.tenantId as string | undefined;
    const instanceName = payload.instance || payload.instanceName;
    const metaPhoneNumberId = payload?.entry?.[0]?.changes?.[0]?.value?.metadata?.phone_number_id;
    const meta = isMetaWebhook(payload);

    let resolvedTenantId = urlTenantId;
    if (!resolvedTenantId && instanceName) {
      const result = await pool.query(
        'SELECT tenant_id FROM tenant_settings WHERE whatsapp_instance_name = $1 LIMIT 1',
        [String(instanceName)]
      );
      resolvedTenantId = result.rows[0]?.tenant_id;
    }
    if (!resolvedTenantId && metaPhoneNumberId) {
      const result = await pool.query(
        'SELECT tenant_id FROM tenant_settings WHERE whatsapp_phone_number_id = $1 LIMIT 1',
        [String(metaPhoneNumberId)]
      );
      resolvedTenantId = result.rows[0]?.tenant_id;
    }

    if (!resolvedTenantId || !/^[0-9a-f-]{36}$/i.test(resolvedTenantId)) {
      return res.status(400).json({ error: 'Tenant not identified' });
    }

    const settings = await getTenantSettings(resolvedTenantId);
    if (!settings) return res.status(400).json({ error: 'Tenant settings not found' });

    // The payload must belong to the tenant that owns this webhook URL.
    if (meta && metaPhoneNumberId && settings.whatsapp_phone_number_id &&
        String(metaPhoneNumberId) !== String(settings.whatsapp_phone_number_id)) {
      return res.status(403).json({ error: 'Webhook phone number does not match this tenant' });
    }
    if (!meta && instanceName && settings.whatsapp_instance_name &&
        String(instanceName) !== String(settings.whatsapp_instance_name)) {
      return res.status(403).json({ error: 'Webhook instance does not match this tenant' });
    }

    if (meta) {
      // Meta signs the raw request body with the app secret (X-Hub-Signature-256).
      const secret = settings.whatsapp_webhook_secret || process.env.META_APP_SECRET || '';
      const signature = headerValues(req.headers['x-hub-signature-256'])[0] || '';
      if (secret) {
        if (!validHmac(rawBody, signature, secret)) {
          return res.status(403).json({ error: 'Invalid webhook signature' });
        }
      } else if (config.isProduction) {
        console.error('Meta webhook rejected: no app secret configured for tenant', resolvedTenantId);
        return res.status(403).json({ error: 'Webhook secret is not configured for this business.' });
      } else {
        console.warn('Meta webhook received without signature verification (development only).');
      }
    } else {
      // Evolution API can send the configured webhook secret or its API key in headers.
      const secrets = [settings.whatsapp_webhook_secret, settings.whatsapp_api_key]
        .filter((value: any) => typeof value === 'string' && value.length > 0) as string[];
      const signatures = [
        ...headerValues(req.headers['x-webhook-signature']),
        ...headerValues(req.headers['x-hub-signature-256']),
      ];
      const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
      const apiKeys = [
        ...headerValues(req.headers['apikey']),
        ...headerValues(req.headers['x-api-key']),
        ...headerValues(req.headers['x-webhook-secret']),
        ...(queryToken ? [queryToken] : []),
      ];
      const authorization = headerValues(req.headers.authorization)[0] || '';

      if (secrets.length === 0) {
        if (config.isProduction) {
          console.error('Evolution webhook rejected: no secret or API key configured for tenant', resolvedTenantId);
          return res.status(403).json({ error: 'Webhook secret is not configured for this business.' });
        }
        console.warn('Evolution webhook received without verification (development only).');
      } else {
        const verified = secrets.some((secret) => {
          if (signatures.some((sig) => validHmac(rawBody, sig, secret))) return true;
          if (apiKeys.some((key) => safeEqual(key, secret))) return true;
          if (authorization && safeEqual(authorization, `Bearer ${secret}`)) return true;
          return false;
        });
        if (!verified) {
          return res.status(403).json({ error: 'Invalid webhook credentials' });
        }
      }
    }

    // Acknowledge immediately and process in the background where the host
    // supports it (Vercel waitUntil keeps the function alive until done),
    // so providers never wait on AI generation. Falls back to awaiting the
    // work inline where waitUntil is unavailable (local dev).
    const work = handleIncomingMessage(resolvedTenantId, payload).catch((err) => {
      console.error('Webhook processing error:', err);
    });
    let scheduled = false;
    try {
      const vf: any = await import('@vercel/functions');
      if (vf && typeof vf.waitUntil === 'function') {
        vf.waitUntil(work);
        scheduled = true;
      }
    } catch {}
    if (!scheduled) await work;

    res.status(200).json({ status: 'received' });
  } catch (err: any) {
    console.error('Webhook error:', err);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
});

// GET /api/webhooks/whatsapp/:tenantId  (Meta Cloud API verification)
router.get('/whatsapp/:tenantId?', async (req: Request, res: Response) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  const tenantParam = req.params.tenantId;
  const tenantId = Array.isArray(tenantParam) ? tenantParam[0] : tenantParam;

  if (mode !== 'subscribe') {
    return res.status(403).send('Forbidden');
  }
  if (!tenantId || !/^[0-9a-f-]{36}$/i.test(tenantId)) {
    return res.status(403).send('Forbidden');
  }

  try {
    const settings = await getTenantSettings(tenantId);
    const expected = settings?.whatsapp_verify_token || settings?.whatsapp_webhook_secret || process.env.META_VERIFY_TOKEN;
    if (!expected || typeof token !== 'string' || !safeEqual(token, expected)) {
      return res.status(403).send('Forbidden');
    }
    res.status(200).send(String(challenge ?? ''));
  } catch (err) {
    console.error('Webhook verify error:', err);
    res.status(500).send('Verification failed');
  }
});

// Email provider webhook for delivery/bounce status updates.
router.post('/email', async (req: Request, res: Response) => {
  try {
    const sharedSecret = process.env.EMAIL_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET || '';
    const provided =
      headerValues(req.headers['x-webhook-secret'])[0] ||
      headerValues(req.headers.authorization)[0]?.replace(/^Bearer\s+/i, '') ||
      '';
    if (!sharedSecret) {
      return res.status(403).json({ error: 'Email webhook is not configured.' });
    }
    if (!safeEqual(provided, sharedSecret)) {
      return res.status(403).json({ error: 'Invalid webhook credentials' });
    }

    const { messageId, status, error } = req.body || {};
    if (typeof messageId !== 'string' || !messageId.trim() || messageId.length > 255) {
      return res.status(400).json({ error: 'A valid messageId is required.' });
    }
    const allowed = ['sent', 'delivered', 'bounced', 'failed'];
    if (status !== undefined && !allowed.includes(String(status))) {
      return res.status(400).json({ error: 'Unknown email status.' });
    }
    if (status !== undefined) {
      await pool.query(
        'UPDATE email_logs SET status = $1, error_message = $2 WHERE message_id = $3',
        [String(status), typeof error === 'string' ? error.slice(0, 1000) : null, messageId.trim()]
      );
    }
    res.status(200).json({ status: 'received' });
  } catch (err: any) {
    res.status(500).json({ error: 'Email webhook failed' });
  }
});

export default router;
