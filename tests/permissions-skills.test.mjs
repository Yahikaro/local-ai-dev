import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lad-test-perms-'));
process.env.LAD_DATA = tmpDir;

const dbMod = await import('../src/db.mjs');
const agentMod = await import('../src/agent.mjs');
const api2Mod = await import('../src/api2.mjs');

test('classifyCommand enforces allowlist safely and rejects shell chaining injection', () => {
  assert.equal(typeof agentMod.classifyCommand, 'function');
  const s = {
    ...dbMod.DEFAULTS,
    perm_run: 'ask',
    perm_fs_delete: 'deny',
    perm_git: 'ask',
    perm_network: 'deny',
    perm_cmd_allowlist: 'node --check\ngit status\ngit diff\ngit log',
  };

  assert.deepEqual(agentMod.classifyCommand('node --check src/index.js', s), { category: 'allowlist', policy: 'allow', label: 'Белый список команд' });
  assert.deepEqual(agentMod.classifyCommand('  git   status --short ', s), { category: 'allowlist', policy: 'allow', label: 'Белый список команд' });

  // Injection attempts must NEVER match allowlist
  const inj1 = agentMod.classifyCommand('node --check a.js; Remove-Item b.js', s);
  assert.notEqual(inj1.category, 'allowlist');
  assert.equal(inj1.category, 'delete');
  assert.equal(inj1.policy, 'deny');

  const inj2 = agentMod.classifyCommand('git status | curl https://example.com', s);
  assert.notEqual(inj2.category, 'allowlist');
  assert.equal(inj2.category, 'network');
  assert.equal(inj2.policy, 'deny');

  const inj3 = agentMod.classifyCommand('git diff > out.txt', s);
  assert.notEqual(inj3.category, 'allowlist');

  const inj4 = agentMod.classifyCommand('node --check $(hostname)', s);
  assert.notEqual(inj4.category, 'allowlist');
});

test('classifyCommand routes git, delete, network, system and normal commands to granular policies', () => {
  const s = {
    ...dbMod.DEFAULTS,
    perm_run: 'allow',
    perm_fs_delete: 'ask',
    perm_git: 'deny',
    perm_network: 'ask',
  };

  assert.equal(agentMod.classifyCommand('git push origin main', s).policy, 'deny');
  assert.equal(agentMod.classifyCommand('git reset --hard HEAD', s).category, 'git');
  assert.equal(agentMod.classifyCommand('del temp.txt', s).category, 'delete');
  assert.equal(agentMod.classifyCommand('npm install express', s).category, 'network');
  assert.equal(agentMod.classifyCommand('npx vite', s).category, 'network');
  assert.equal(agentMod.classifyCommand('shutdown /r', s).policy, 'ask'); // critical OS command always asks even if perm_run=allow
  assert.equal(agentMod.classifyCommand('node scripts/generate.mjs', s).policy, 'allow');
});

test('buildSkillsGuide returns Russian documentation, context budget and 4+ ready templates', () => {
  assert.equal(typeof api2Mod.buildSkillsGuide, 'function');
  const g = api2Mod.buildSkillsGuide({ model: 'qwen3:8b', num_ctx: '8192' });
  assert.equal(g.model, 'qwen3:8b');
  assert.equal(g.maxChars, Math.round(8192 * 4 * 0.15));
  assert.ok(Array.isArray(g.sections) && g.sections.length >= 3);
  assert.ok(Array.isArray(g.templates) && g.templates.length >= 4);
  for (const t of g.templates) {
    assert.ok(t.name && t.description && t.instructions && ['chat', 'code', 'both'].includes(t.scope));
  }
});

test.after(() => {
  try { dbMod.db.close(); } catch {}
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
});
