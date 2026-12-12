import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';

test('server boots, serves mobile UI and core API on loopback', async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'lad-smoke-'));
  const port = 7490 + Math.floor(Math.random() * 9);
  const srv = spawn(process.execPath, [path.join(import.meta.dirname, '..', 'src', 'server.mjs')], {
    env: { ...process.env, LAD_DATA: data, LAD_PORT: String(port) }, stdio: 'ignore', windowsHide: true,
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    let up = false;
    for (let i = 0; i < 30 && !up; i++) {
      await new Promise((r) => setTimeout(r, 200));
      try { up = (await fetch(base + '/api/lan/status')).ok; } catch {}
    }
    assert.ok(up, 'server did not start');

    const idx = await fetch(base + '/');
    assert.equal(idx.status, 200);
    assert.match(await idx.text(), /mobile\.js/);

    const guide = await (await fetch(base + '/api/skills/guide')).json();
    assert.ok(guide.templates.length >= 4);

    const created = await (await fetch(base + '/api/chats', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ephemeral: true }) })).json();
    assert.ok(created.id > 0);
    const list = await (await fetch(base + '/api/chats')).json();
    assert.equal(list.find((c) => c.id === created.id).ephemeral, 1);

    // LAN выключен по умолчанию: вход по PIN недоступен
    const auth = await fetch(base + '/api/lan/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin: '000000' }) });
    assert.equal(auth.status, 400);

    // Чужой Host отклоняется (fetch не даёт подменить Host, поэтому node:http)
    const status = await new Promise((resolve, reject) => {
      const rq = http.request({ host: '127.0.0.1', port, path: '/api/state', headers: { host: 'evil.example:80' } }, (res) => { res.resume(); resolve(res.statusCode); });
      rq.on('error', reject); rq.end();
    });
    assert.equal(status, 403);
  } finally {
    srv.kill();
    setTimeout(() => { try { fs.rmSync(data, { recursive: true, force: true }); } catch {} }, 1000).unref();
  }
});
