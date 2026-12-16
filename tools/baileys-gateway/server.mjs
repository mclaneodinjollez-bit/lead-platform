// Halo Baileys Gateway — a minimal Evolution-API-compatible WhatsApp gateway
// for QR-code setup without running a full Evolution server.
// Implements the subset Halo Halo calls: instance create/connect/state,
// webhook set + delivery, sendText/sendMedia, sendPresence, logout.
// Auth: every route (except GET /) requires header `apikey: <GATEWAY_API_KEY>`.
// The key is read from GATEWAY_API_KEY env or generated into sessions/.gateway-key.

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import express from 'express';
import QRCode from 'qrcode';
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  Browsers,
} from '@whiskeysockets/baileys';
import axios from 'axios';

const here = path.dirname(fileURLToPath(import.meta.url));
const SESSIONS_DIR = process.env.GATEWAY_SESSIONS_DIR || path.join(here, 'sessions');
fs.mkdirSync(SESSIONS_DIR, { recursive: true });

const KEY_FILE = path.join(SESSIONS_DIR, '.gateway-key');
let API_KEY = String(process.env.GATEWAY_API_KEY || '').trim();
if (!API_KEY) {
  if (fs.existsSync(KEY_FILE)) {
    API_KEY = fs.readFileSync(KEY_FILE, 'utf8').trim();
  }
  if (!API_KEY) {
    API_KEY = crypto.randomBytes(24).toString('hex');
    fs.writeFileSync(KEY_FILE, API_KEY, { mode: 0o600 });
  }
}

const silentLogger = {
  level: 'silent',
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  trace: () => {},
  child: () => silentLogger,
};

const instances = new Map();

function webhookFile(name) {
  return path.join(SESSIONS_DIR, `${name}-webhook.json`);
}

function loadWebhook(name) {
  try {
    const data = JSON.parse(fs.readFileSync(webhookFile(name), 'utf8'));
    return typeof data?.url === 'string' ? data.url : null;
  } catch {
    return null;
  }
}

function saveWebhook(name, url) {
  try {
    fs.writeFileSync(webhookFile(name), JSON.stringify({ url }));
  } catch {}
}

async function deliverWebhook(record, name, msg) {
  if (!record.webhookUrl) return;
  const payload = {
    event: 'messages.upsert',
    instance: name,
    data: {
      key: msg.key,
      pushName: msg.pushName || null,
      message: msg.message || {},
      messageType: msg.messageType || null,
      messageTimestamp: msg.messageTimestamp || null,
    },
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(record.webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: API_KEY,
          'x-webhook-secret': API_KEY,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) return;
      console.error(`[gateway] webhook delivery ${res.status} (attempt ${attempt + 1})`);
    } catch (err) {
      console.error(`[gateway] webhook delivery failed (attempt ${attempt + 1}):`, err?.code || err?.message || err);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

async function initInstance(name) {
  let record = instances.get(name);
  if (record?.sock && record.state !== 'close') return record;
  if (record?.starting) return record.starting;

  if (!record) {
    record = {
      sock: null,
      state: 'connecting',
      qrString: null,
      qrDataUrl: null,
      qrUpdatedAt: 0,
      qrCount: 0,
      phone: null,
      pairingCode: null,
      webhookUrl: loadWebhook(name),
      starting: null,
      reconnecting: false,
    };
    instances.set(name, record);
  }

  record.starting = (async () => {
    record.state = 'connecting';
    const authDir = path.join(SESSIONS_DIR, name);
    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    let version;
    try {
      version = (await fetchLatestBaileysVersion()).version;
    } catch {}
    const sock = makeWASocket({
      auth: state,
      version,
      logger: silentLogger,
      printQRInTerminal: false,
      browser: Browsers.macOS('Chrome'),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      // Keep the socket alive long enough to type a pairing code into the
      // phone. The default (60s) closes the connection and invalidates the
      // code just as the user starts entering it.
      qrTimeout: 300000,
      connectTimeoutMs: 60000,
      keepAliveIntervalMs: 25000,
    });
    record.sock = sock;

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', (update) => {
      const { connection, qr, lastDisconnect } = update;
      if (qr) {
        record.qrString = qr;
        record.state = 'qr';
        record.qrCount += 1;
        record.qrUpdatedAt = Date.now();
        record.pairingCode = null;
        QRCode.toDataURL(qr)
          .then((url) => {
            record.qrDataUrl = url;
          })
          .catch(() => {});
        console.log(`[gateway] ${name} QR #${record.qrCount} generated`);
      }
      if (connection === 'open') {
        record.state = 'open';
        record.qrString = null;
        record.qrDataUrl = null;
        record.pairingCode = null;
        record.phone = String(sock.user?.id || '').split(':')[0].split('@')[0] || null;
        console.log(`[gateway] ${name} connected${record.phone ? ` as ${record.phone}` : ''}`);
      }
      if (connection === 'close') {
        record.state = 'close';
        record.sock = null;
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        console.log(
          `[gateway] ${name} closed (code ${statusCode ?? 'none'}: ${lastDisconnect?.error?.message || 'no reason'})`
        );
        if (statusCode !== DisconnectReason.loggedOut) {
          if (!record.reconnecting) {
            record.reconnecting = true;
            setTimeout(() => {
              record.reconnecting = false;
              initInstance(name).catch((err) => console.error(`[gateway] reconnect ${name} failed:`, err?.message || err));
            }, 3000);
          }
        } else {
          console.log(`[gateway] ${name} logged out`);
        }
      }
    });

    sock.ev.on('messages.upsert', (event) => {
      if (event.type !== 'notify') return;
      for (const msg of event.messages || []) {
        if (!msg.key || msg.key.fromMe) continue;
        // Direct chats only: group / channel / broadcast traffic never reaches
        // the platform, so the assistant can never answer in a group by mistake.
        if (!/@(s\.whatsapp\.net|c\.us)$/i.test(String(msg.key.remoteJid || ''))) continue;
        deliverWebhook(record, name, msg).catch((err) =>
          console.error(`[gateway] webhook deliver ${name} failed:`, err?.message || err)
        );
      }
    });

    return record;
  })();

  try {
    return await record.starting;
  } finally {
    record.starting = null;
  }
}

async function waitForQr(record, timeoutMs = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (record.state === 'open') return record;
    if (record.qrDataUrl) return record;
    await new Promise((r) => setTimeout(r, 400));
  }
  return record;
}

function publicRecord(name, record) {
  return {
    name,
    instanceName: name,
    connectionState: { state: record?.state || 'close' },
    state: record?.state || 'close',
    phone: record?.phone || null,
  };
}

const app = express();
app.use(express.json({ limit: '10mb' }));

app.get('/', (_req, res) => {
  res.json({ status: 'ok', service: 'halo-baileys-gateway', instances: [...instances.keys()] });
});

app.use((req, res, next) => {
  const provided = String(req.headers['apikey'] || req.headers['x-api-key'] || '').trim();
  if (provided !== API_KEY) {
    return res.status(401).json({ error: 'Unauthorized: invalid apikey' });
  }
  next();
});

app.post('/instance/create', async (req, res) => {
  try {
    const name = String(req.body?.instanceName || req.body?.instance_name || '').trim();
    if (!name) return res.status(400).json({ error: 'instanceName is required' });
    const webhookUrl = req.body?.webhook?.url || req.body?.webhookUrl || null;
    const record = await initInstance(name);
    if (webhookUrl) {
      record.webhookUrl = webhookUrl;
      saveWebhook(name, webhookUrl);
    }
    await waitForQr(record, 2500);
    res.json({ instance: { instanceName: name, state: record.state }, qrcode: record.qrDataUrl ? { base64: record.qrDataUrl } : undefined });
  } catch (err) {
    res.status(500).json({ error: String(err?.message || err) });
  }
});

app.get('/instance/fetchInstances', (req, res) => {
  const only = String(req.query.instanceName || '');
  const list = [...instances.entries()]
    .filter(([name]) => !only || name === only)
    .map(([name, record]) => publicRecord(name, record));
  res.json(list);
});

app.get('/instance/connectionState/:name', (req, res) => {
  const name = String(req.params.name || '');
  const record = instances.get(name);
  res.json({ instance: { instanceName: name, state: record?.state || 'close' } });
});

app.post('/instance/pairingCode/:name', async (req, res) => {
  try {
    const name = String(req.params.name || '');
    const number = String(req.body?.number || req.body?.phone || '').replace(/\D/g, '');
    if (!number || number.length < 8) {
      return res.status(400).json({ error: 'Enter the WhatsApp number with country code, digits only (e.g. 256700000000).' });
    }
    const record = await initInstance(name);
    // The socket needs a few seconds before it can request a pairing code.
    const started = Date.now();
    while (!record.sock && Date.now() - started < 10000) {
      await new Promise((r) => setTimeout(r, 300));
    }
    if (!record.sock) {
      return res.status(409).json({ error: 'The WhatsApp connection is still starting. Wait a few seconds and try again.' });
    }
    if (record.state === 'open') {
      return res.status(409).json({ error: 'This number is already linked.' });
    }
    const code = await record.sock.requestPairingCode(number);
    record.pairingCode = code;
    console.log(`[gateway] ${name} pairing code requested for ${number}`);
    res.json({ pairingCode: code, number });
  } catch (err) {
    res.status(500).json({ error: String(err?.message || err) });
  }
});

app.get('/instance/connect/:name', async (req, res) => {
  try {
    const name = String(req.params.name || '');
    const record = await initInstance(name);
    await waitForQr(record, 8000);
    if (record.state === 'open') {
      return res.json({ count: 0, result: 'connected' });
    }
    res.json({
      count: record.qrDataUrl ? 1 : 0,
      qrcode: { base64: record.qrDataUrl || null, code: record.qrString || null },
      pairingCode: record.pairingCode || null,
      qrVersion: record.qrCount,
      qrUpdatedAt: record.qrUpdatedAt,
      result: record.state,
    });
  } catch (err) {
    res.status(500).json({ error: String(err?.message || err) });
  }
});

app.post('/webhook/set/:name', async (req, res) => {
  const name = String(req.params.name || '');
  const url = req.body?.webhook?.url || req.body?.url || '';
  const record = instances.get(name) || (await initInstance(name).catch(() => null));
  if (record) {
    record.webhookUrl = String(url || '');
    if (record.webhookUrl) saveWebhook(name, record.webhookUrl);
  }
  res.json({ success: true });
});

app.post('/message/sendText/:instance', async (req, res) => {
  try {
    const name = String(req.params.instance || '');
    const record = instances.get(name);
    if (!record?.sock || record.state !== 'open') return res.status(409).json({ error: 'Instance is not connected' });
    const number = String(req.body?.number || '').replace(/\D/g, '');
    const text = String(req.body?.text || '');
    if (!number || !text) return res.status(400).json({ error: 'number and text are required' });
    const result = await record.sock.sendMessage(`${number}@s.whatsapp.net`, { text });
    res.json(result || { success: true });
  } catch (err) {
    res.status(500).json({ error: String(err?.message || err) });
  }
});

app.post('/message/sendMedia/:instance', async (req, res) => {
  try {
    const name = String(req.params.instance || '');
    const record = instances.get(name);
    if (!record?.sock || record.state !== 'open') return res.status(409).json({ error: 'Instance is not connected' });
    const number = String(req.body?.number || '').replace(/\D/g, '');
    const mediatype = String(req.body?.mediatype || 'document');
    const mediaUrl = String(req.body?.media || '');
    const caption = String(req.body?.caption || '');
    const fileName = String(req.body?.fileName || 'file');
    if (!number || !mediaUrl) return res.status(400).json({ error: 'number and media are required' });

    const downloaded = await axios.get(mediaUrl, {
      responseType: 'arraybuffer',
      timeout: 30000,
      maxContentLength: 25 * 1024 * 1024,
    });
    const buffer = Buffer.from(downloaded.data);
    let content;
    if (mediatype === 'image') content = { image: buffer, ...(caption ? { caption } : {}) };
    else if (mediatype === 'audio') content = { audio: buffer, ptt: true, ...(caption ? { caption } : {}) };
    else if (mediatype === 'video') content = { video: buffer, ...(caption ? { caption } : {}) };
    else content = { document: buffer, fileName, ...(caption ? { caption } : {}) };

    const result = await record.sock.sendMessage(`${number}@s.whatsapp.net`, content);
    res.json(result || { success: true });
  } catch (err) {
    res.status(500).json({ error: String(err?.response?.data?.message || err?.message || err) });
  }
});

app.post('/sendPresence/:instance', async (req, res) => {
  try {
    const name = String(req.params.instance || '');
    const record = instances.get(name);
    if (!record?.sock || record.state !== 'open') return res.json({ success: false });
    const number = String(req.body?.number || '').replace(/\D/g, '');
    const presence = String(req.body?.presence || 'composing');
    if (number) await record.sock.sendPresenceUpdate(presence, `${number}@s.whatsapp.net`);
    res.json({ success: true });
  } catch {
    res.json({ success: false });
  }
});

app.delete('/instance/logout/:name', async (req, res) => {
  const name = String(req.params.name || '');
  const record = instances.get(name);
  try {
    if (record?.sock) await record.sock.logout();
  } catch {}
  if (record) {
    record.sock = null;
    record.state = 'close';
    record.qrString = null;
    record.qrDataUrl = null;
    record.phone = null;
  }
  res.json({ success: true });
});

const PORT = Number(process.env.GATEWAY_PORT || 8080);
app.listen(PORT, () => {
  console.log(`[gateway] halo-baileys-gateway listening on :${PORT} (key file: ${KEY_FILE})`);
  // Reconnect every saved session on boot. Without this the gateway comes back
  // empty after a restart or reboot and the number silently stays offline until
  // someone opens the app.
  try {
    const saved = fs
      .readdirSync(SESSIONS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(SESSIONS_DIR, entry.name, 'creds.json')))
      .map((entry) => entry.name);
    if (saved.length === 0) {
      console.log('[gateway] no saved sessions to restore');
    }
    for (const name of saved) {
      console.log(`[gateway] restoring session ${name}`);
      initInstance(name).catch((err) => console.error(`[gateway] restore ${name} failed:`, err?.message || err));
    }
  } catch (err) {
    console.error('[gateway] session restore scan failed:', err?.message || err);
  }
});
