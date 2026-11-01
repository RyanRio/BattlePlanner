import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertMergeReady, sessionMergePlan } from '../src/development/merge-mechanics-session.js';

const execute = promisify(execFile);

test('session merge preserves commit order, excludes unverified work, and skips equivalent patches', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'battle-planner-merge-test-'));
  const git = async (...args: string[]) => (await execute('git', args, { cwd })).stdout.trim();
  try {
    await git('init', '-b', 'main');
    await git('config', 'user.name', 'Test');
    await git('config', 'user.email', 'test@localhost');
    await git('commit', '--allow-empty', '-m', 'Baseline');
    await git('checkout', '-b', 'mechanics-agent/test');
    const commitFile = async (name: string, message: string) => {
      await writeFile(join(cwd, name), name);
      await git('add', name);
      await git('commit', '-m', message);
      return git('rev-parse', 'HEAD');
    };
    const first = await commitFile('first.txt', 'Support mechanic family first');
    await commitFile('unverified.txt', 'Support mechanic family unverified');
    const second = await commitFile('second.txt', 'Support mechanic family second');
    // Deliberately reverse session record order: branch history is authoritative.
    const session = { branch: 'mechanics-agent/test', attempts: {
      second: { status: 'verified', commit: second }, first: { status: 'verified' },
      unverified: { status: 'failed' },
    } };
    await assert.rejects(assertMergeReady(cwd), /main branch/);
    await git('checkout', 'main');
    await assertMergeReady(cwd);
    assert.deepEqual(await sessionMergePlan(cwd, session), { pending: [first, second], skipped: [] });
    await git('commit', '--allow-empty', '-m', 'Separate main history');
    await git('cherry-pick', first);
    assert.notEqual(await git('rev-parse', 'HEAD'), first);
    assert.deepEqual(await sessionMergePlan(cwd, session), { pending: [second], skipped: [first] });
    await git('cherry-pick', second);
    assert.deepEqual(await sessionMergePlan(cwd, session), { pending: [], skipped: [first, second] });
    // A resolved conflict produces a different patch, but -x provenance still
    // identifies the verified worker commit as applied.
    await writeFile(join(cwd, 'second.txt'), 'resolved with newer simulator changes');
    await git('add', 'second.txt');
    await git('commit', '--amend', '-m', `Support mechanic family second\n\n(cherry picked from commit ${second})`);
    assert.ok((await git('cherry', 'HEAD', session.branch)).includes(`+ ${second}`));
    assert.deepEqual(await sessionMergePlan(cwd, session), { pending: [], skipped: [first, second] });
    await assert.rejects(sessionMergePlan(cwd, { ...session, attempts: { first: { status: 'verified', commit: second } } }), /resolve verified commit/);
    await writeFile(join(cwd, 'dirty.txt'), 'local work');
    await assert.rejects(assertMergeReady(cwd), /Commit or stash/);
  } finally { await rm(cwd, { recursive: true, force: true }); }
});
