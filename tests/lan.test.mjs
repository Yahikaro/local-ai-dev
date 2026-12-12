import test from 'node:test';
import assert from 'node:assert/strict';

let lanMod;
try { lanMod = await import('../src/lan.mjs'); } catch { lanMod = {}; }

test('isLoopbackIp and isPrivateLanIp strictly separate loopback, RFC1918 LAN and public internet IPs', () => {
  assert.equal(typeof lanMod.isLoopbackIp, 'function');
  assert.equal(typeof lanMod.isPrivateLanIp, 'function');

  assert.equal(lanMod.isLoopbackIp('127.0.0.1'), true);
  assert.equal(lanMod.isLoopbackIp('::ffff:127.0.0.1'), true);
  assert.equal(lanMod.isLoopbackIp('::1'), true);
  assert.equal(lanMod.isLoopbackIp('192.168.1.15'), false);

  assert.equal(lanMod.isPrivateLanIp('192.168.0.42'), true);
  assert.equal(lanMod.isPrivateLanIp('::ffff:10.0.0.5'), true);
  assert.equal(lanMod.isPrivateLanIp('172.16.5.9'), true);
  assert.equal(lanMod.isPrivateLanIp('172.31.255.1'), true);
  assert.equal(lanMod.isPrivateLanIp('172.32.0.1'), false);
  assert.equal(lanMod.isPrivateLanIp('8.8.8.8'), false);
  assert.equal(lanMod.isPrivateLanIp('93.184.216.34'), false);
});

test('LAN auth manager validates 6-digit PIN, blocks public IPs, and locks out after 5 failed attempts', () => {
  assert.equal(typeof lanMod.createLanAuthManager, 'function');
  const mgr = lanMod.createLanAuthManager({ maxFailures: 5, lockMs: 60_000 });

  // Public IP always denied even with valid PIN
  const pub = mgr.login('8.8.8.8', '123456', '123456');
  assert.equal(pub.ok, false);
  assert.equal(pub.code, 403);

  // 5 wrong attempts from LAN IP -> 401 then 429 on 6th attempt even with right PIN
  for (let i = 0; i < 5; i++) {
    const r = mgr.login('192.168.1.25', '000000', '654321');
    assert.equal(r.ok, false);
    assert.equal(r.code, 401);
  }
  const locked = mgr.login('192.168.1.25', '654321', '654321');
  assert.equal(locked.ok, false);
  assert.equal(locked.code, 429);

  // Different LAN device succeeds with valid PIN and gets HttpOnly cookie
  const ok = mgr.login('192.168.1.26', '654321', '654321');
  assert.equal(ok.ok, true);
  assert.match(ok.cookie, /lad_sid=[0-9a-f]{64}/);
  assert.match(ok.cookie, /HttpOnly/);

  // Request authorization check
  const settingsOff = { lan_enabled: '0', lan_pin: '654321' };
  const settingsOn = { lan_enabled: '1', lan_pin: '654321' };

  const mkReq = (ip, url, method = 'GET', cookie = '', host = '192.168.1.10:7471') => ({
    url, method,
    headers: { host, ...(cookie ? { cookie } : {}) },
    socket: { remoteAddress: ip },
  });

  // Denied when lan_enabled=0
  assert.equal(mgr.authorizeHttpRequest(mkReq('192.168.1.26', '/api/chats', 'GET', `lad_sid=${ok.token}`), settingsOff).allow, false);

  // Unauthenticated LAN allowed for login shell, denied for /api/chats
  assert.equal(mgr.authorizeHttpRequest(mkReq('192.168.1.27', '/'), settingsOn).allow, true);
  assert.equal(mgr.authorizeHttpRequest(mkReq('192.168.1.27', '/api/chats'), settingsOn).code, 401);

  // Authenticated LAN allowed for /api/chats, but denied for local-only admin /api/quit & /api/lan/info
  assert.equal(mgr.authorizeHttpRequest(mkReq('192.168.1.26', '/api/chats', 'GET', `lad_sid=${ok.token}`), settingsOn).allow, true);
  assert.equal(mgr.authorizeHttpRequest(mkReq('192.168.1.26', '/api/quit', 'POST', `lad_sid=${ok.token}`), settingsOn).code, 403);
  assert.equal(mgr.authorizeHttpRequest(mkReq('192.168.1.26', '/api/lan/info', 'GET', `lad_sid=${ok.token}`), settingsOn).code, 403);
});
