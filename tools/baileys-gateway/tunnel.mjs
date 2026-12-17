#!/usr/bin/env node
// Halo Halo gateway connector.
//
// Starts a public tunnel to the local Baileys gateway and tells the platform
// its new address, so the app never points at a dead URL again.
//
//   HALO_PLATFORM_URL=https://lead-platform-one.vercel.app \
//   TUNNEL_PROVIDER=cloudflared node tunnel.mjs
//
// Providers:
//   cloudflared  quick tunnel (default when a cloudflared exe is present) -
//                no account needed, does not expire after 10 minutes
//   serveo       anonymous SSH tunnel (Serveo expires anonymous tunnels after
//                10 minutes; only use with a registered Serveo account key)
//   localhost.run / pinggy
//
// The connector health-checks the public URL and restarts the tunnel child
// when the provider drops or expires it, then announces the new URL.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.GATEWAY_PORT || '8080';
const PLATFORM = (process.env.HALO_PLATFORM_URL || '').replace(/\/$/, '');
const PROVIDER = (process.env.TUNNEL_PROVIDER || 'cloudflared').toLowerCase();
const ANNOUNCE_PATH = '/api/integrations/whatsapp/gateway/announce';
const HEALTH_INTERVAL_MS = 30 * 1000;
const REANNOUNCE_MS = 5 * 60 * 1000;
const MAX_FAILURES = 2; // ~60s unreachable -> cycle the tunnel child

function gatewayKey() {
  if (process.env.GATEWAY_API_KEY) return process.env.GATEWAY_API_KEY.trim();
  const file = process.env.GATEWAY_KEY_FILE || path.join(here, 'sessions', '.gateway-key');
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
}

function cloudflaredExe() {
  if (process.env.CLOUDFLARED_PATH) return process.env.CLOUDFLARED_PATH;
  try {
    const bundled = path.join(process.env.LOCALAPPDATA || '', 'HaloPlatform', 'cloudflared.exe');
    if (fs.existsSync(bundled)) return bundled;
  } catch {}
  return 'cloudflared';
}

function tunnelCommand() {
  if (PROVIDER === 'cloudflared') {
    return {
      cmd: cloudflaredExe(),
      args: ['tunnel', '--url', `http://127.0.0.1:${PORT}`, '--no-autoupdate'],
    };
  }
  const common = ['-o', 'StrictHostKeyChecking=accept-new', '-o', 'ServerAliveInterval=30', '-o', 'ExitOnForwardFailure=yes'];
  if (PROVIDER === 'localhost.run') {
    return { cmd: 'ssh', args: [...common, '-R', `80:127.0.0.1:${PORT}`, 'nokey@localhost.run'] };
  }
  if (PROVIDER === 'pinggy') {
    return { cmd: 'ssh', args: [...common, '-p', '443', '-R', `0:127.0.0.1:${PORT}`, 'a.pinggy.io'] };
  }
  // Serveo: permanent when a Serveo account SSH key is registered; anonymous
  // tunnels last only 10 minutes, so prefer cloudflared unless you have one.
  const key = path.join(process.env.USERPROFILE || '', '.ssh', 'serveo_halo');
  const keyArgs = fs.existsSync(key) && process.env.SERVEO_USE_KEY === '1' ? ['-i', key] : [];
  return { cmd: 'ssh', args: [...common, ...keyArgs, '-R', `80:127.0.0.1:${PORT}`, 'serveo.net'] };
}

function extractUrl(text) {
  const m = text.match(/https:\/\/[a-zA-Z0-9.-]+\.(?:serveousercontent\.com|lhr\.life|pinggy\.link|pinggy\.io|trycloudflare\.com)/);
  return m ? m[0] : null;
}

async function announce(url) {
  const key = gatewayKey();
  if (!key) {
    console.error('[connector] no gateway key found - set GATEWAY_API_KEY or run the gateway once');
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
let child = null;
let restartTimer = null;
let stopping = false;
let healthyUrl = null;
let consecutiveFailures = 0;

function scheduleRestart(reason, code) {
  if (stopping || restartTimer) return;
  console.error(`[connector] ${reason}; restarting in 3s`);
  currentUrl = null;
  healthyUrl = null;
  consecutiveFailures = 0;
  child = null;
  restartTimer = setTimeout(() => {
    restartTimer = null;
    start();
  }, 3000);
}

function cycleTunnel(reason) {
  if (stopping || restartTimer) return;
  console.error(`[connector] ${reason}; cycling tunnel child`);
  const old = child;
  if (!old) {
    scheduleRestart('no tunnel child', 'none');
    return;
  }
  try {
    old.kill();
  } catch {}
  // If the child ignores SIGTERM on Windows, force it after a moment.
  setTimeout(() => {
    if (child === old) {
      try {
        old.kill('SIGKILL');
      } catch {}
    }
  }, 5000).unref?.();
}

function start() {
  if (stopping) return;
  const { cmd, args } = tunnelCommand();
  console.log(`[connector] starting ${PROVIDER} tunnel to 127.0.0.1:${PORT}`);
  const proc = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  child = proc;

  const onChunk = (buf) => {
    const text = buf.toString();
    process.stdout.write(text);
    if (/tunnel expired|anonymous tunnels last|expired:/i.test(text)) {
      cycleTunnel('provider expired the tunnel');
      return;
    }
    const url = extractUrl(text);
    if (url && url !== currentUrl) {
      currentUrl = url;
      healthyUrl = null;
      consecutiveFailures = 0;
      lastAnnounced = 0;
      console.log(`[connector] public URL: ${url}`);
      announce(url).then((ok) => {
        if (ok) lastAnnounced = Date.now();
      });
    }
  };

  proc.stdout.on('data', onChunk);
  proc.stderr.on('data', onChunk);

  proc.on('error', (err) => {
    scheduleRestart(`failed to start ${PROVIDER}: ${err?.message || err}`, 'error');
  });

  proc.on('exit', (code, signal) => {
    if (child !== proc) return;
    scheduleRestart(`tunnel exited (code ${code}, signal ${signal})`, code);
  });
}

// Keep the platform pointed at the live tunnel. When the public URL stops
// answering, cycle the tunnel child so the provider hands us a fresh URL.
setInterval(async () => {
  if (!currentUrl || !PLATFORM || !child) return;
  try {
    const res = await fetch(`${currentUrl}/`, { signal: AbortSignal.timeout(12000) });
    if (!res.ok) throw new Error(`status ${res.status}`);
    healthyUrl = currentUrl;
    consecutiveFailures = 0;
    if (Date.now() - lastAnnounced > REANNOUNCE_MS) {
      if (await announce(currentUrl)) lastAnnounced = Date.now();
    }
  } catch (err) {
    if (healthyUrl === currentUrl) healthyUrl = null;
    consecutiveFailures++;
    console.error(`[connector] tunnel unhealthy (${consecutiveFailures}/${MAX_FAILURES}): ${err?.message || err}`);
    if (consecutiveFailures >= MAX_FAILURES) cycleTunnel('tunnel stayed unreachable');
  }
}, HEALTH_INTERVAL_MS).unref?.();

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    stopping = true;
    if (restartTimer) clearTimeout(restartTimer);
    try {
      child?.kill();
    } catch {}
    process.exit(0);
  });
}

start();
