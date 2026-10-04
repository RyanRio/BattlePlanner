import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { implementationContinuation } from '../src/development/worker-context.js';

test('bounded reads clip minified lines and isolate search hits without whole-file output', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'worker-context-test-'));
  const script = fileURLToPath(new URL('../scripts/read-mechanics-context.mjs', import.meta.url));
  const execute = promisify(execFile);
  try {
    await mkdir(join(cwd, 'src/engine'), { recursive: true });
    await writeFile(join(cwd, 'src/engine/large.js'), `${'x'.repeat(100000)}IMPORTANT${'y'.repeat(100000)}`);
    const result = await execute(process.execPath, [script, 'search', 'src/engine/large.js', 'IMPORTANT'], { cwd });
    assert.match(result.stdout, /IMPORTANT/);
    assert.ok(result.stdout.length < 1000);
    const lines = await execute(process.execPath, [script, 'lines', 'src/engine/large.js', '1', '1'], { cwd });
    assert.match(lines.stdout, /line clipped/);
    assert.ok(lines.stdout.length < 1000);
    await assert.rejects(execute(process.execPath, [script, 'lines', '../outside', '1', '1'], { cwd }), /inside this checkout/);
    await assert.rejects(execute(process.execPath, [script, 'lines', '.env', '1', '1'], { cwd }), /inside this checkout/);
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

test('short continuation retains scope and verification requirements without resending evidence', () => {
  const prompt = implementationContinuation('decoder-only');
  assert.match(prompt, /already in this thread/);
  assert.match(prompt, /explicit proc selection and move binding/);
  assert.match(prompt, /Leave catalog regeneration and tests\/checks to the controller/);
  assert.match(prompt, /6000 characters/);
  assert.doesNotMatch(prompt, /passiveModels/);
});
