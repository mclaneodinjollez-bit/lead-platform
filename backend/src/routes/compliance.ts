import { Router, Request, Response } from 'express';
import {
  applyEmailUnsubscribe,
  maskEmail,
  UnsubscribeTokenError,
  unsubscribeSecret,
  verifyUnsubscribeToken,
} from '../services/email-compliance';

// Public, token-authenticated email unsubscribe endpoint.
//
// GET  shows a confirmation page so mail scanners and link prefetchers cannot
//      unsubscribe someone by opening a URL.
// POST performs the opt-out. This also satisfies RFC 8058 one-click
//      List-Unsubscribe-Post requests, which POST without a confirmation step.

const router = Router();

function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex,nofollow" />
<title>${escapeHtml(title)} — Halo Halo</title>
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f0fdf9;color:#1f2937;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:24px}
  main{max-width:460px;width:100%;background:#fff;border:1px solid #d1fae5;border-radius:20px;padding:28px;box-shadow:0 18px 40px -24px rgba(6,95,70,.35)}
  h1{margin:0 0 10px;font-size:22px;line-height:1.25;color:#064e3b}
  p{margin:0 0 12px;font-size:15px;line-height:1.55;color:#4b5563}
  .email{font-weight:600;color:#065f46;word-break:break-all}
  button{margin-top:8px;width:100%;height:46px;border:0;border-radius:999px;background:#047857;color:#fff;font-size:15px;font-weight:700;cursor:pointer}
  button:hover{background:#065f46}
  a{color:#047857}
  .muted{margin-top:16px;font-size:12px;color:#6b7280}
</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>`;
}

function sendPage(res: Response, status: number, html: string) {
  res.status(status);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  return res.send(html);
}

function tokenFromRequest(req: Request): string {
  const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
  const bodyToken = typeof (req.body as any)?.token === 'string' ? (req.body as any).token : '';
  return (queryToken || bodyToken || '').trim();
}

function readTokenOrFail(token: string):
  | { ok: true; tenantId: string; email: string }
  | { ok: false; expired: boolean } {
  try {
    const payload = verifyUnsubscribeToken(token, unsubscribeSecret());
    return { ok: true, tenantId: payload.tenantId, email: payload.email };
  } catch (err) {
    return { ok: false, expired: err instanceof UnsubscribeTokenError && err.code === 'expired' };
  }
}

router.get('/unsubscribe', (req: Request, res: Response) => {
  const token = tokenFromRequest(req);
  const verified = readTokenOrFail(token);
  if (!verified.ok) {
    const reason = verified.expired
      ? 'This unsubscribe link has expired.'
      : 'This unsubscribe link is not valid.';
    return sendPage(
      res,
      400,
      page(
        'Link not valid',
        `<h1>${escapeHtml(reason)}</h1>
         <p>Open the most recent email from the business and use the unsubscribe link in its footer, or reply to the business directly to ask them to stop emailing you.</p>
         <p class="muted"><a href="/">Go to Halo Halo</a></p>`
      )
    );
  }
  const action = `/api/compliance/unsubscribe?token=${encodeURIComponent(token)}`;
  return sendPage(
    res,
    200,
    page(
      'Unsubscribe',
      `<h1>Unsubscribe from emails?</h1>
       <p>Confirm that you no longer want to receive emails from this business at <span class="email">${escapeHtml(maskEmail(verified.email))}</span>.</p>
       <form method="POST" action="${escapeHtml(action)}">
         <button type="submit">Unsubscribe</button>
       </form>
       <p class="muted">If you did not request this, you can safely close this page.</p>`
    )
  );
});

router.post('/unsubscribe', async (req: Request, res: Response) => {
  const token = tokenFromRequest(req);
  const verified = readTokenOrFail(token);
  if (!verified.ok) {
    if (req.accepts(['html', 'json']) === 'json') {
      return res.status(400).json({ error: verified.expired ? 'Unsubscribe link has expired.' : 'Invalid unsubscribe link.' });
    }
    const reason = verified.expired
      ? 'This unsubscribe link has expired.'
      : 'This unsubscribe link is not valid.';
    return sendPage(res, 400, page('Link not valid', `<h1>${escapeHtml(reason)}</h1><p>No changes were made.</p>`));
  }

  try {
    const result = await applyEmailUnsubscribe(verified.tenantId, verified.email);
    if (req.accepts(['html', 'json']) === 'json') {
      return res.json({ unsubscribed: true, email: maskEmail(verified.email), updatedLeads: result.updatedLeads });
    }
    return sendPage(
      res,
      200,
      page(
        'Unsubscribed',
        `<h1>You have been unsubscribed</h1>
         <p><span class="email">${escapeHtml(maskEmail(verified.email))}</span> will no longer receive marketing or follow-up emails sent through this Halo Halo workspace.</p>
         <p>If this was a mistake, reply to the business directly and ask them to re-enable emails for you.</p>
         <p class="muted"><a href="/">Go to Halo Halo</a></p>`
      )
    );
  } catch (err: any) {
    console.error('Unsubscribe processing error:', err?.message || err);
    if (req.accepts(['html', 'json']) === 'json') {
      return res.status(500).json({ error: 'Could not process the unsubscribe request. Please try again.' });
    }
    return sendPage(
      res,
      500,
      page('Something went wrong', '<h1>We could not process that request</h1><p>Please try the link again in a moment.</p>')
    );
  }
});

export default router;
