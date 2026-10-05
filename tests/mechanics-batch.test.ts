import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, writeFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { batchEligible, batchWorkspaceTasks, freshFamilyCycle, removeBatchWorktree } from '../src/development/mechanics-batch.js';
import type { MechanicFamily } from '../src/development/mechanics-queue.js';

test('forty total families in prompts of five schedules eight separate workspace tasks', () => {
  const families: MechanicFamily[] = Array.from({ length: 43 }, (_, index) => ({
    id: `family-${index}`, pattern: String(index), passives: [], pairs: [], sources: [],
  }));
  const tasks = batchWorkspaceTasks(families, 40, 5);
  assert.equal(tasks.length, 8);
  assert.equal(new Set(tasks.map((task) => task.id)).size, 8);
  assert.ok(tasks.every((task) => task.memberFamilies?.length === 5));
  assert.deepEqual(tasks.flatMap((task) => task.memberFamilies!.map((member) => member.id)), families.slice(0, 40).map((family) => family.id));
  const smaller = batchWorkspaceTasks(families.slice(0, 12), 40, 5);
  assert.deepEqual(smaller.map((task) => task.memberFamilies?.length), [5, 5, 2]);
  assert.equal(batchWorkspaceTasks([], 40, 5).length, 0);
  assert.throws(() => batchWorkspaceTasks(families, 0, 5), /positive integer/);
});

test('fresh verified cycle merges and checks before deleting checkout; research skips merge', async () => {
  for (const status of ['verified', 'needs-research'] as const) {
    const events: string[] = [];
    assert.equal(await freshFamilyCycle({
      work: async () => { events.push('work'); return status; },
      merge: async () => { events.push('merge-and-check'); },
      cleanup: async () => { events.push('cleanup'); },
    }), status);
    assert.deepEqual(events, status === 'verified' ? ['work', 'merge-and-check', 'cleanup'] : ['work', 'cleanup']);
  }
});

test('failed worker or merge/check leaves checkout intact and stops cycle', async () => {
  for (const failAt of ['work', 'merge']) {
    let removed = false;
    await assert.rejects(freshFamilyCycle({
      work: async () => { if (failAt === 'work') throw new Error('worker failed'); return 'verified'; },
      merge: async () => { throw new Error('merge/check failed'); },
      cleanup: async () => { removed = true; },
    }), /failed/);
    assert.equal(removed, false);
  }
});

test('batch selection defers non-damage and unchanged research across fresh sessions', () => {
  const family: MechanicFamily = { id: 'family', pattern: 'test', passives: [], pairs: [], sources: [], damagePriority: 'direct-damage' };
  const evidence = { passiveModels: [{ models: [{ boost: { value: 0.2 } }] }] };
  assert.ok(batchEligible(family, undefined, evidence, false));
  assert.equal(batchEligible({ ...family, damagePriority: 'other' }, undefined, evidence, false), false);
  assert.ok(batchEligible({ ...family, damagePriority: 'other' }, undefined, evidence, true));
  assert.equal(batchEligible(family, { status: 'needs-research', pomaToolsEvidence: evidence }, evidence, false), false);
  assert.ok(batchEligible(family, { status: 'needs-research', pomaToolsEvidence: evidence }, evidence, false, true));
  assert.equal(batchEligible(family, { status: 'failed' }, evidence, false, true), false);
  assert.ok(batchEligible(family, { status: 'needs-research' }, evidence, false));
  assert.equal(batchEligible(family, { status: 'failed' }, evidence, false), false);
  assert.equal(batchEligible(family, { status: 'verified' }, evidence, false), false);
});

test('cleanup checks containment, registered branch and dirty files before Git removes the checkout', async () => {
  const execute = promisify(execFile);
  const cwd = await mkdtemp(join(tmpdir(), 'mechanics-batch-test-'));
  const git = async (...args: string[]) => (await execute('git', args, { cwd })).stdout.trim();
  try {
    await git('init', '-b', 'main');
    await git('config', 'user.name', 'Test');
    await git('config', 'user.email', 'test@localhost');
    await writeFile(join(cwd, '.gitignore'), 'node_modules/\n');
    await git('add', '.gitignore');
    await git('commit', '-m', 'Baseline');
    const worktree = join(cwd, '.mechanics-agent/workspaces/one');
    await mkdir(join(cwd, '.mechanics-agent/workspaces'), { recursive: true });
    await git('worktree', 'add', '-b', 'mechanics-agent/test', worktree);
    await assert.rejects(removeBatchWorktree(cwd, { worktree: cwd, branch: 'mechanics-agent/test' }), /outside/);
    await assert.rejects(removeBatchWorktree(cwd, { worktree, branch: 'mechanics-agent/wrong' }), /registry/);
    await writeFile(join(worktree, 'unfinished.txt'), 'preserve');
    await assert.rejects(removeBatchWorktree(cwd, { worktree, branch: 'mechanics-agent/test' }), /uncommitted/);
    await access(join(worktree, 'unfinished.txt'));
    await git('-C', worktree, 'add', 'unfinished.txt');
    await git('-C', worktree, 'commit', '-m', 'Verified result');
    // Match real worker checkouts, where ignored dependency files must be removed too.
    await mkdir(join(worktree, 'node_modules'), { recursive: true });
    await writeFile(join(worktree, 'node_modules/ignored.txt'), 'dependency');
    await removeBatchWorktree(cwd, { worktree, branch: 'mechanics-agent/test' });
    await assert.rejects(access(worktree), { code: 'ENOENT' });
    assert.ok(await git('rev-parse', 'mechanics-agent/test'));
  } finally { await rm(cwd, { recursive: true, force: true }); }
});
