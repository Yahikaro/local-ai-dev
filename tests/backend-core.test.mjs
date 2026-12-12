import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lad-test-core-'));
process.env.LAD_DATA = tmpDir;

const dbMod = await import('../src/db.mjs');
const sysMod = await import('../src/sys.mjs');

test('DEFAULTS includes LAN and granular permission keys', () => {
  const s = dbMod.getSettings();
  assert.equal(s.lan_enabled, '0');
  assert.equal(s.lan_pin, '');
  assert.equal(s.perm_fs_delete, 'ask');
  assert.equal(s.perm_git, 'ask');
  assert.equal(s.perm_network, 'ask');
  assert.match(s.perm_cmd_allowlist, /node --check/);
});

test('chats table supports ephemeral flag and cleanupEphemeralChats removes only ephemeral chats', () => {
  const now = Date.now();
  const keepId = Number(dbMod.run('INSERT INTO chats(title,model,ephemeral,created_at,updated_at) VALUES(?,?,?,?,?)', 'Постоянный', '', 0, now, now).lastInsertRowid);
  const tempId = Number(dbMod.run('INSERT INTO chats(title,model,ephemeral,created_at,updated_at) VALUES(?,?,?,?,?)', 'Временный', '', 1, now, now).lastInsertRowid);
  dbMod.run('INSERT INTO chat_messages(chat_id,ts,role,content) VALUES(?,?,?,?)', keepId, now, 'user', 'Привет');
  dbMod.run('INSERT INTO chat_messages(chat_id,ts,role,content) VALUES(?,?,?,?)', tempId, now, 'user', 'Секрет');

  assert.equal(typeof dbMod.cleanupEphemeralChats, 'function');
  const removed = dbMod.cleanupEphemeralChats();
  assert.equal(removed, 1);
  assert.ok(dbMod.get('SELECT id FROM chats WHERE id=?', keepId));
  assert.equal(dbMod.get('SELECT id FROM chats WHERE id=?', tempId), undefined);
  assert.equal(dbMod.get('SELECT id FROM chat_messages WHERE chat_id=?', tempId), undefined);
});

test('autoBackupIfDue creates auto backup when none is fresh and skips when recent', () => {
  assert.equal(typeof dbMod.autoBackupIfDue, 'function');
  const first = dbMod.autoBackupIfDue(3600_000, 3);
  assert.ok(first && fs.existsSync(first));
  assert.match(path.basename(first), /^auto-/);
  const second = dbMod.autoBackupIfDue(3600_000, 3);
  assert.equal(second, null);
});

test('ollamaCandidates normalizes OLLAMA_HOST and oget falls back when configured URL fails', async () => {
  assert.equal(typeof sysMod.ollamaCandidates, 'function');
  const cands = sysMod.ollamaCandidates('http://127.0.0.1:65432', '127.0.0.1:11435');
  assert.ok(cands.includes('http://127.0.0.1:65432'));
  assert.ok(cands.includes('http://127.0.0.1:11435'));
  assert.ok(cands.includes('http://localhost:11434'));

  // Mock Ollama server on an ephemeral port via OLLAMA_HOST while configured ollama_url points to dead port
  let unloadCalls = [];
  let loaded = [{ name: 'qwen3:8b' }];
  const srv = http.createServer((req, res) => {
    if (req.url === '/api/tags') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ models: [{ name: 'qwen3:8b', size: 1000 }] }));
    }
    if (req.url === '/api/ps') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ models: loaded }));
    }
    if (req.url === '/api/generate' && req.method === 'POST') {
      let b = '';
      req.on('data', (d) => { b += d; });
      req.on('end', () => {
        const j = JSON.parse(b);
        unloadCalls.push(j);
        if (j.keep_alive === 0) loaded = loaded.filter((m) => m.name !== j.model);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ done: true }));
      });
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;

  try {
    dbMod.setSetting('ollama_url', 'http://127.0.0.1:65431'); // dead port
    process.env.OLLAMA_HOST = `127.0.0.1:${port}`;
    sysMod.resetOllamaBaseCache?.();

    const tags = await sysMod.oget('/api/tags');
    assert.equal(tags.models[0].name, 'qwen3:8b');

    assert.equal(typeof sysMod.unloadAllModels, 'function');
    const unloaded = await sysMod.unloadAllModels();
    assert.deepEqual(unloaded, ['qwen3:8b']);
    assert.equal(unloadCalls[0].keep_alive, 0);
  } finally {
    delete process.env.OLLAMA_HOST;
    srv.closeAllConnections?.();
    srv.close();
  }
});

test.after(() => {
  try { dbMod.db.close(); } catch {}
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
});
