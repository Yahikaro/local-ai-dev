import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lad-test-vision-'));
process.env.LAD_DATA = tmpDir;

const dbMod = await import('../src/db.mjs');
const sysMod = await import('../src/sys.mjs');
const attachMod = await import('../src/attach.mjs');
const checkMod = await import('../src/check.mjs');
const agentMod = await import('../src/agent.mjs');

test('modelCaps detects vision/tools and relayVisionAnalysis strictly swaps models in VRAM', async () => {
  let vram = ['qwen3:8b']; // main coding model currently in VRAM
  const timeline = [];

  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => { b += d; });
    req.on('end', () => {
      const j = b ? JSON.parse(b) : {};
      if (req.url === '/api/tags') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ models: [{ name: 'qwen3:8b', size: 5e9 }, { name: 'qwen2.5vl:7b', size: 6e9 }] }));
      }
      if (req.url === '/api/ps') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ models: vram.map((name) => ({ name })) }));
      }
      if (req.url === '/api/show') {
        res.writeHead(200, { 'content-type': 'application/json' });
        if (j.model === 'qwen2.5vl:7b') return res.end(JSON.stringify({ capabilities: ['completion', 'vision'] }));
        return res.end(JSON.stringify({ capabilities: ['completion', 'tools'] }));
      }
      if (req.url === '/api/generate') {
        if (j.keep_alive === 0) {
          timeline.push(`unload:${j.model}`);
          vram = vram.filter((m) => m !== j.model);
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ done: true }));
      }
      if (req.url === '/api/chat') {
        // Assert no two models are in VRAM when vision model runs!
        assert.deepEqual(vram, [], 'VRAM must be completely empty before vision model loads');
        assert.equal(j.tools, undefined, 'Vision helper request must never include tools');
        assert.equal(j.keep_alive, 0, 'Vision helper must set keep_alive: 0');
        timeline.push(`chat:${j.model}`);
        // Simulate keep_alive: 0 auto-unload after response, or lingering if buggy
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({
          message: { content: 'Описание: тёмная шапка, 2 кнопки.\nОшибки: у кнопки "Войти" слипся отступ слева (0px).' },
          done: true,
        }));
      }
      res.writeHead(404); res.end();
    });
  });

  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;

  try {
    dbMod.setSetting('ollama_url', `http://127.0.0.1:${port}`);
    dbMod.setSetting('model', 'qwen3:8b');
    dbMod.setSetting('vision_model', 'qwen2.5vl:7b');
    sysMod.resetOllamaBaseCache();
    attachMod.clearCapsCache?.();

    assert.equal(typeof attachMod.modelCaps, 'function');
    const vlCaps = await attachMod.modelCaps('qwen2.5vl:7b');
    assert.deepEqual(vlCaps, { vision: true, tools: false });
    const codeCaps = await attachMod.modelCaps('qwen3:8b');
    assert.deepEqual(codeCaps, { vision: false, tools: true });

    // Tool-support guard for Code mode
    assert.equal(typeof agentMod.assertCodeModelTools, 'function');
    await assert.rejects(() => agentMod.assertCodeModelTools('qwen2.5vl:7b'), /не поддерживает инструменты|Модель для изображений/i);

    // Run full VRAM relay
    assert.equal(typeof attachMod.relayVisionAnalysis, 'function');
    const stages = [];
    const png1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const report = await attachMod.relayVisionAnalysis({
      imagesB64: [png1x1],
      name: 'screen.png',
      mainModel: 'qwen3:8b',
      visionModel: 'qwen2.5vl:7b',
      isScreenshot: true,
      onStage: (st) => stages.push(st),
    });

    assert.match(report, /Ошибки:/);
    assert.deepEqual(timeline, ['unload:qwen3:8b', 'chat:qwen2.5vl:7b']);
    assert.deepEqual(vram, []);
    assert.deepEqual(stages, ['unload_main', 'analyze', 'reload_main']);
  } finally {
    srv.closeAllConnections?.();
    srv.close();
  }
});

test('captureProjectScreenshots validates page resolution and builds output path', async () => {
  assert.equal(typeof checkMod.captureProjectScreenshots, 'function');
  const emptyDir = fs.mkdtempSync(path.join(tmpDir, 'empty-'));
  await assert.rejects(() => checkMod.captureProjectScreenshots(emptyDir, { page: 'missing.html' }), /HTML-страница не найдена/);
});

test.after(() => {
  try { dbMod.db.close(); } catch {}
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
});
