// Мобильный доступ в локальной сети (LAN): проверка приватных подсетей, PIN-авторизация, сессии и адреса.
import os from 'node:os';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

export function normalizeIp(ip) {
  const s = String(ip || '').trim();
  return s.toLowerCase().startsWith('::ffff:') ? s.slice(7) : s;
}

export function isLoopbackIp(ip) {
  const n = normalizeIp(ip);
  return n === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(n);
}

export function isPrivateLanIp(ip) {
  const n = normalizeIp(ip).split('%')[0]; // отсекаем zone id у IPv6 link-local
  if (!n || isLoopbackIp(n)) return false;
  const m = n.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [, a, b, c, d] = m.map(Number);
    if ([a, b, c, d].some((x) => x > 255)) return false;
    if (a === 10) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
    return false;
  }
  return /^fe80:/i.test(n) || /^f[cd][0-9a-f]{2}:/i.test(n);
}

export const generatePin = () => String(crypto.randomInt(100000, 1000000));

export function ensureLanPin(getSettings, setSetting) {
  const cur = String(getSettings().lan_pin || '').trim();
  if (/^\d{6}$/.test(cur)) return cur;
  const pin = generatePin();
  setSetting('lan_pin', pin);
  return pin;
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function safePinEqual(a, b) {
  const sa = Buffer.from(String(a || '').trim().padEnd(16, '\0').slice(0, 16));
  const sb = Buffer.from(String(b || '').trim().padEnd(16, '\0').slice(0, 16));
  return /^\d{6}$/.test(String(a || '').trim()) && /^\d{6}$/.test(String(b || '').trim()) && crypto.timingSafeEqual(sa, sb);
}

function isAllowedLanHost(hostHeader, allowTunnelHost = false) {
  const m = String(hostHeader || '').match(/^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/);
  if (!m) return false;
  const h = m[1].replace(/^\[|\]$/g, '');
  if (h === 'localhost' || isLoopbackIp(h) || isPrivateLanIp(h)) return true;
  if (allowTunnelHost && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(h)) return true;
  return /^[a-z0-9-]+(\.local)?$/i.test(h);
}

const PUBLIC_LAN_PATHS = new Set(['/', '/index.html', '/mobile.css', '/mobile.js', '/favicon.ico', '/api/lan/status', '/api/lan/auth']);
const LOCAL_ONLY_PATHS = new Set(['/api/quit', '/api/backup', '/api/lan/info', '/api/lan/reset-pin', '/api/lan/revoke', '/api/cf/start', '/api/cf/stop', '/api/cf/status']);

export function createLanAuthManager({ maxFailures = 5, lockMs = 60_000, ttlMs = 7 * 86400_000 } = {}) {
  const sessions = new Map(); // token -> { ip, createdAt, lastSeen }
  const tries = new Map(); // ip -> { count, lockedUntil }

  function prune() {
    const now = Date.now();
    for (const [k, v] of sessions) if (now - v.lastSeen > ttlMs) sessions.delete(k);
    for (const [k, v] of tries) if (v.lockedUntil && now > v.lockedUntil + lockMs) tries.delete(k);
  }

  function login(rawIp, pinAttempt, expectedPin) {
    prune();
    const ip = normalizeIp(rawIp);
    if (!isLoopbackIp(ip) && !isPrivateLanIp(ip)) {
      return { ok: false, code: 403, error: 'Доступ разрешён только из локальной сети' };
    }
    return loginCore(ip, pinAttempt, expectedPin);
  }

  function loginTunnel(clientIp, pinAttempt, expectedPin) {
    prune();
    return loginCore('cf:' + normalizeIp(clientIp || 'tunnel'), pinAttempt, expectedPin);
  }

  function loginCore(rateKey, pinAttempt, expectedPin) {
    const now = Date.now();
    const rec = tries.get(rateKey) || { count: 0, lockedUntil: 0 };
    if (rec.lockedUntil > now) {
      const sec = Math.ceil((rec.lockedUntil - now) / 1000);
      return { ok: false, code: 429, error: `Слишком много неверных попыток. Подождите ${sec} с.` };
    }
    if (!safePinEqual(pinAttempt, expectedPin)) {
      rec.count = (rec.lockedUntil && now >= rec.lockedUntil ? 0 : rec.count) + 1;
      if (rec.count >= maxFailures) rec.lockedUntil = now + lockMs;
      tries.set(rateKey, rec);
      return {
        ok: false,
        code: 401,
        error: rec.lockedUntil > now
          ? 'Слишком много неверных попыток. Вход заблокирован на 1 минуту.'
          : `Неверный PIN-код (осталось попыток: ${Math.max(0, maxFailures - rec.count)})`,
      };
    }
    tries.delete(rateKey);
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, { ip: rateKey, createdAt: now, lastSeen: now });
    const maxAge = Math.floor(ttlMs / 1000);
    return {
      ok: true,
      token,
      cookie: `lad_sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}`,
    };
  }

  function isAuthenticated(req) {
    prune();
    const sid = parseCookies(req.headers?.cookie).lad_sid;
    if (!sid || !sessions.has(sid)) return false;
    const s = sessions.get(sid);
    s.lastSeen = Date.now();
    return true;
  }

  function logout(req) {
    const sid = parseCookies(req.headers?.cookie).lad_sid;
    if (sid) sessions.delete(sid);
    return 'lad_sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0';
  }

  function revokeAll() {
    const n = sessions.size;
    sessions.clear();
    return n;
  }

  function authorizeHttpRequest(req, settings) {
    const ip = req.socket?.remoteAddress || '';
    const host = req.headers?.host || '';
    const origin = req.headers?.origin || '';
    const pathname = new URL(req.url || '/', 'http://x').pathname;
    const isTunnelProxy = isLoopbackIp(ip) && Boolean(req.headers?.['cf-connecting-ip'] || req.headers?.['cf-ray']);

    if (isLoopbackIp(ip) && !isTunnelProxy) {
      if (!/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/i.test(host)) {
        return { allow: false, local: true, code: 403, error: 'Недопустимый заголовок Host' };
      }
      if (req.method !== 'GET' && origin && origin !== `http://${host}`) {
        return { allow: false, local: true, code: 403, error: 'Недопустимый заголовок Origin' };
      }
      return { allow: true, local: true };
    }

    if (isTunnelProxy) {
      if (settings?.cf_enabled !== '1') {
        return { allow: false, local: false, code: 403, error: 'Внешний доступ через Cloudflare выключен' };
      }
      if (!isAllowedLanHost(host, true)) {
        return { allow: false, local: false, code: 403, error: 'Недопустимый заголовок Host' };
      }
      if (req.method !== 'GET' && origin && origin !== `https://${host}` && origin !== `http://${host}`) {
        return { allow: false, local: false, code: 403, error: 'Недопустимый заголовок Origin' };
      }
      if (LOCAL_ONLY_PATHS.has(pathname)) {
        return { allow: false, local: false, code: 403, error: 'Это действие доступно только на самом компьютере' };
      }
      if (PUBLIC_LAN_PATHS.has(pathname)) {
        return { allow: true, local: false, tunnel: true };
      }
      if (!isAuthenticated(req)) {
        return { allow: false, local: false, tunnel: true, code: 401, error: 'Требуется вход по PIN-коду' };
      }
      return { allow: true, local: false, tunnel: true };
    }

    if (settings?.lan_enabled !== '1' || !isPrivateLanIp(ip)) {
      return { allow: false, local: false, code: 403, error: 'Доступ по сети выключен или адрес не локальный' };
    }
    if (!isAllowedLanHost(host, false)) {
      return { allow: false, local: false, code: 403, error: 'Недопустимый заголовок Host' };
    }
    if (req.method !== 'GET' && origin && origin !== `http://${host}`) {
      return { allow: false, local: false, code: 403, error: 'Недопустимый заголовок Origin' };
    }
    if (LOCAL_ONLY_PATHS.has(pathname)) {
      return { allow: false, local: false, code: 403, error: 'Это действие доступно только на самом компьютере' };
    }
    if (PUBLIC_LAN_PATHS.has(pathname)) {
      return { allow: true, local: false };
    }
    if (!isAuthenticated(req)) {
      return { allow: false, local: false, code: 401, error: 'Требуется вход по PIN-коду' };
    }
    return { allow: true, local: false };
  }

  return {
    login,
    loginTunnel,
    logout,
    revokeAll,
    isAuthenticated,
    authorizeHttpRequest,
    sessionCount: () => { prune(); return sessions.size; },
  };
}

export const lanAuth = createLanAuthManager();

export function listLanAddresses(port) {
  const ifs = os.networkInterfaces();
  const out = [];
  for (const [name, list] of Object.entries(ifs)) {
    for (const item of list || []) {
      if (item.internal || item.family !== 'IPv4') continue;
      if (!isPrivateLanIp(item.address)) continue;
      const isVirt = /vethernet|wsl|hyper-v|docker|virtualbox|vmware|loopback/i.test(name);
      out.push({ name, ip: item.address, url: `http://${item.address}:${port}`, virtual: isVirt });
    }
  }
  out.sort((a, b) => Number(a.virtual) - Number(b.virtual) || Number(!a.ip.startsWith('192.168.')) - Number(!b.ip.startsWith('192.168.')));
  return out;
}

// ---------- Cloudflare Tunnel (бесплатный внешний доступ вне дома) ----------
let cfProc = null;
let cfState = { running: false, url: '', mode: 'quick', error: '', installed: false };

export function findCloudflared() {
  const cands = [
    'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
    'C:\\Program Files\\cloudflared\\cloudflared.exe',
  ];
  for (const p of cands) if (fs.existsSync(p)) return p;
  return 'cloudflared';
}

export function getCloudflareStatus() {
  const bin = findCloudflared();
  const hasExe = bin !== 'cloudflared' && fs.existsSync(bin);
  return { ...cfState, installed: hasExe || cfState.running };
}

export function stopCloudflareTunnel() {
  if (cfProc) {
    try { cfProc.kill(); } catch {}
    cfProc = null;
  }
  cfState = { ...cfState, running: false, url: '', error: '' };
  return getCloudflareStatus();
}

export async function startCloudflareTunnel(port, token = '', onUpdate) {
  stopCloudflareTunnel();
  const bin = findCloudflared();
  const tok = String(token || '').trim();
  const mode = tok ? 'token' : 'quick';
  const args = tok
    ? ['tunnel', '--no-autoupdate', 'run', '--token', tok]
    : ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`];

  cfState = { running: true, url: '', mode, error: '', installed: true };
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve(getCloudflareStatus());
    };
    try {
      cfProc = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      cfState = { running: false, url: '', mode, error: 'Не найден cloudflared: ' + e.message, installed: false };
      return finish();
    }

    const handleText = (chunk) => {
      const s = String(chunk || '');
      const m = s.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (m && !cfState.url) {
        cfState.url = m[0];
        onUpdate?.(getCloudflareStatus());
        finish();
      }
      if (tok && /Registered tunnel connection/i.test(s)) {
        onUpdate?.(getCloudflareStatus());
        finish();
      }
    };

    cfProc.stdout?.on('data', handleText);
    cfProc.stderr?.on('data', handleText);
    cfProc.on('error', (e) => {
      cfState = { running: false, url: '', mode, error: 'Ошибка запуска cloudflared: ' + e.message, installed: false };
      cfProc = null;
      onUpdate?.(getCloudflareStatus());
      finish();
    });
    cfProc.on('exit', (code) => {
      const prevErr = cfState.error;
      cfProc = null;
      cfState = { running: false, url: '', mode, error: prevErr || (code ? `cloudflared завершился с кодом ${code}` : ''), installed: true };
      onUpdate?.(getCloudflareStatus());
      finish();
    });

    setTimeout(() => {
      if (!settled && tok && cfProc) finish();
      else if (!settled) finish();
    }, 10000);
  });
}
