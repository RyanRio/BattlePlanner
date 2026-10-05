import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findMechanicsSession } from '../src/development/mechanics-session-selection.js';

test('targeted retries find legacy pair sessions and ignore historical copies', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mechanics-scope-'));
  try {
    const session = { challengeId: 'pairs-abc', worktree: 'original-checkout', branch: 'mechanics-agent/original',
      attempts: { family: { family: { passives: [{ name: 'Named skill' }],
        pairs: [{ trackerPairId: '245|1018', name: 'Drayton & Archaludon' }] } } } };
    const filename = join(directory, 'pairs-abc-0123456789ab.json');
    await writeFile(filename, JSON.stringify(session));
    await writeFile(join(directory, 'archive-copy.json'), JSON.stringify(session));
    const found = await findMechanicsSession(directory, 'family');
    assert.equal(found.sessionFile, filename);
    assert.equal(found.selection.id, session.challengeId);
    assert.equal(found.selection.significantPairs[0]!.pairId, '245|1018');
    await assert.rejects(findMechanicsSession(directory, 'absent'), /No saved session/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('ambiguous scopes require an explicit file and preserve the saved full selection', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mechanics-scope-'));
  try {
    const selection = { id: 'scope', name: 'Original selection', significantPairs: [
      { pairId: 'one', label: 'One', category: 'explicit', leaderName: '' },
      { pairId: 'two', label: 'Two', category: 'explicit', leaderName: '' },
    ] };
    const session = { challengeId: 'scope', worktree: 'checkout', branch: 'branch', selection, attempts: { family: {} } };
    const first = join(directory, 'scope-0123456789ab.json');
    await writeFile(first, JSON.stringify(session));
    await writeFile(join(directory, 'scope-abcdef012345.json'), JSON.stringify(session));
    await assert.rejects(findMechanicsSession(directory, 'family'), /multiple sessions/);
    assert.deepEqual((await findMechanicsSession(directory, 'family', first)).selection, selection);
    await writeFile(first, JSON.stringify({ ...session, worktreeRemovedAt: 'earlier' }));
    await assert.rejects(findMechanicsSession(directory, 'family', first), /removed/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('missing session directories fail without selecting GVG or creating a session', async () => {
  await assert.rejects(findMechanicsSession(join(tmpdir(), 'absent-mechanics-scope-directory'), 'family'), /No session created/);
});
