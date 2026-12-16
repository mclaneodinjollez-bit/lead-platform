#!/usr/bin/env node
// Halo Halo gateway connector.
//
// Starts a public tunnel to the local Baileys gateway and tells the platform
// its new address, so the app never points at a dead URL again.
//
//   HALO_PLATFORM_URL=https://lead-platform-one.vercel.app \
//   node tunnel.mjs
//
// This is what makes a laptop-resident gateway usable: the address may change
// every time the tunnel reconnects, and the platform is updated within seconds
// instead of needing a redeploy.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.GATEWAY_PORT || '8080';
const PLATFORM = (process.env.HALO_PLATFORM_URL || '').replace(/\/$/, '');
const PROVIDER = (process.env.TUNNEL_PROVIDER || 'serveo').toLowerCase();
const ANNOUNCE_PATH = '/api/integrations/whatsapp/gateway/announce';

function gatewayKey() {
  if (process.env.GATEWAY_API_KEY) return process.env.GATEWAY_API_KEY.trim();
  const file = process.env.GATEWAY_KEY_FILE || path.join(here, 'sessions', '.gateway-key');
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
}

function tunnelCommand() {
  const common = ['-o', 'StrictHostKeyChecking=accept-new', '-o', 'ServerAliveInterval=30', '-o', 'ExitOnForwardFailure=yes'];
  if (PROVIDER === 'localhost.run') {
    return { cmd: 'ssh', args: [...common, '-R', `80:127.0.0.1:${PORT}`, 'nokey@localhost.run'] };
  }
  if (PROVIDER === 'pinggy') {
    return { cmd: 'ssh', args: [...common, '-p', '443', '-R', `0:127.0.0.1:${PORT}`, 'a.pinggy.io'] };
  }
  // Serveo: permanent when an SSH key on this machine is registered to a free
  // account, otherwise a 10-minute anonymous tunnel.
  return { cmd: 'ssh', args: [...common, '-R', `80:127.0.0.1:${PORT}`, 'serveo.net'] };
}

function extractUrl(text) {
  const m = text.match(/https:\/\/[a-zA-Z0-9.-]+\.(?:serveousercontent\.com|lhr\.life|pinggy\.link|pinggy\.io|trycloudflare\.com)/);
  return m ? m[0] : null;
}

async function announce(url) {
  const key = gatewayKey();
  if (!key) {
    console.error('[connector] no gateway key found — set GATEWAY_API_KEY or run the gateway once');
    return false;
  }
  if (!PLATFORM) {
    console.log(`[connector] HALO_PLATFORM_URL not set; skip announce. Public URL: ${url}`);
    return false;
  }
  try {
    const res = await fetch(`${PLATFORM}${ANNOUNCE_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, key }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok && body.ok) {
      console.log(`[connector] platform now points at ${url} (${body.instances} instance(s), ${body.connected} connected)`);
      return true;
    }
    console.error(`[connector] announce rejected (${res.status}): ${body.error || 'unknown error'}`);
  } catch (err) {
    console.error(`[connector] announce failed: ${err?.message || err}`);
  }
  return false;
}

let currentUrl = null;
let lastAnnounced = 0;

function start() {
  const { cmd, args } = tunnelCommand();
  console.log(`[connector] starting ${PROVIDER} tunnel to 127.0.0.1:${PORT}`);
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });

  const onChunk = (buf) => {
    const text = buf.toString();
    process.stdout.write(text);
    const url = extractUrl(text);
    if (url && url !== currentUrl) {
      currentUrl = url;
      console.log(`[connector] public URL: ${url}`);
      announce(url).then((ok) => {
        if (ok) lastAnnounced = Date.now();
      });
    }
  };

  child.stdout.on('data', onChunk);
  child.stderr.on('data', onChunk);

  child.on('exit', (code, signal) => {
    console.error(`[connector] tunnel exited (code ${code}, signal ${signal}); restarting in 5s`);
    const url = currentUrl;
    currentUrl = null;
    setTimeout(() => {
      if (url) {
        // Re-announce immediately once the replacement tunnel reports its URL.
      }
      start();
    }, 5000);
  });
}

// Keep the platform pointed at the live tunnel even if a provider rotates it
// without printing a new URL, and quietly confirm health every minute.
setInterval(async () => {
  if (!currentUrl || !PLATFORM) return;
  try {
    const res = await fetch(`${currentUrl}/`, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`status ${res.status}`);
    if (Date.now() - lastAnnounced > 5 * 60 * 1000) {
      if (await announce(currentUrl)) lastAnnounced = Date.now();
    }
  } catch (err) {
    console.error(`[connector] tunnel unhealthy: ${err?.message || err} — waiting for the provider to reconnect`);
  }
}, 60 * 1000).unref?.();

start();
