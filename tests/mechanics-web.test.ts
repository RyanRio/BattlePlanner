import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { mechanicsWebMiddleware, validateTeamRequest, webRunOptions, teamWebSession, researchEvidence } from '../src/development/mechanics-web.js';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { selectMechanicsPairs } from '../src/development/mechanics-selection.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';

test('web run options bound grouping and require explicit valid token limits', () => {
  assert.deepEqual(webRunOptions({}), { action: 'batch', maxTokens: 2000000, familiesPerPrompt: 3 });
  assert.equal(webRunOptions({ action: 'resume', maxTokens: 3000000 }).action, 'resume');
  for (const options of [{ action: 'delete' }, { maxTokens: '3000000' }, { maxTokens: 0 }, { familiesPerPrompt: 6 }])
    assert.throws(() => webRunOptions(options));
});

test('saved resume discovery is scoped to team identifiers and requires a failed thread', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mechanics-web-'));
  try {
    const pairs = [{ id: 'pair', trackerPairId: 'tracker', displayName: 'Pair' }] as StructuredPair[];
    await mkdir(join(root, 'data/normalized'), { recursive: true });
    await mkdir(join(root, '.mechanics-agent/sessions'), { recursive: true });
    await writeFile(join(root, 'data/normalized/structured-pairs.json'), JSON.stringify({ pairs }));
    const selected = selectMechanicsPairs(['pair'], pairs);
    const file = join(root, '.mechanics-agent/sessions', `${selected.id}-${selected.id.slice(6)}.json`);
    const session = { totalTokens: 1184390, attempts: {
      saved: { status: 'failed', threadId: 'thread', family: { passives: [{ name: 'Freebie' }] } },
      research: { status: 'needs-research', threadId: 'other' }, noThread: { status: 'failed' },
    } };
    await writeFile(file, JSON.stringify(session));
    assert.deepEqual((await teamWebSession(root, ['tracker'])).resumable,
      [{ familyId: 'saved', name: 'Freebie', totalTokens: 1184390 }]);
    await writeFile(file, JSON.stringify({ ...session, worktreeRemovedAt: 'removed' }));
    assert.deepEqual((await teamWebSession(root, ['pair'])).resumable, []);
    await writeFile(file, JSON.stringify({ totalTokens: 10, worktreeRemovedAt: 'removed', attempts: {
      group: { status: 'needs-research', family: { id: 'group', passives: [{ name: 'First Aid' }], memberFamilies: [{ id: 'healing' }, { id: 'immunity' }] },
        result: { questions: ['What threshold?'] } },
    } }));
    assert.deepEqual((await teamWebSession(root, ['pair'])).research, [{ familyId: 'group', name: 'First Aid',
      questions: ['What threshold?'], memberIds: ['healing', 'immunity'] }]);
    // A subsequent batch replaces the live session; research must remain visible
    // through the selected team's ledger and archived worker sessions.
    await writeFile(join(root, '.mechanics-agent/sessions/archive-worker.json'), JSON.stringify({
      branch: 'mechanics-agent/old', totalTokens: 20, attempts: {
        old: { status: 'needs-research', family: { id: 'old', passives: [{ name: 'Circle boost' }] },
          plan: { questions: ['How does this stack?'] } },
      },
    }));
    await mkdir(join(root, '.mechanics-agent/batches'), { recursive: true });
    await writeFile(join(root, '.mechanics-agent/batches', `${selected.id}-${selected.id.slice(6)}.json`), JSON.stringify({
      families: { old: { status: 'needs-research' } }, runs: [{ branch: 'mechanics-agent/old' }],
    }));
    assert.deepEqual((await teamWebSession(root, ['pair'])).research, [{ familyId: 'old', name: 'Circle boost',
      questions: ['How does this stack?'], memberIds: ['old'] }]);
    await writeFile(join(root, '.mechanics-agent/batches', `${selected.id}-${selected.id.slice(6)}.json`), JSON.stringify({
      families: { old: { status: 'verified' } }, runs: [{ branch: 'mechanics-agent/old' }],
    }));
    assert.deepEqual((await teamWebSession(root, ['pair'])).research, []);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('research evidence requires complete bounded answers to saved questions', () => {
  assert.equal(researchEvidence(['Threshold?', 'Rounding?'], [' half ', 'floor']),
    'Question: Threshold?\nUser answer: half\n\nQuestion: Rounding?\nUser answer: floor');
  for (const answers of [undefined, [], [''], ['yes', 'extra'], [1], ['x'.repeat(24001)]])
    assert.throws(() => researchEvidence(['Question'], answers));
});

test('web runner accepts a bounded team and deduplicates identifiers', () => {
  assert.deepEqual(validateTeamRequest({ pairs: ['094|0484', '245|1018', '094|0484'] }), ['094|0484', '245|1018']);
  for (const value of [null, {}, { pairs: [] }, { pairs: [1] }, { pairs: [''] }, { pairs: ['a', 'b', 'c', 'd'] }]) {
    assert.throws(() => validateTeamRequest(value), /one to three/);
  }
});

test('local endpoint reports status and rejects cross-site and malformed launches without starting a worker', async () => {
  const middleware = mechanicsWebMiddleware('missing');
  const server = createServer((req, res) => void middleware(req, res, () => { res.writeHead(404); res.end(); }));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address() as { port: number };
    const url = `http://127.0.0.1:${address.port}/api/mechanics-agent`;
    assert.deepEqual(await (await fetch(url)).json(), { available: true, job: null, resumable: [], research: [] });
    assert.equal((await fetch(url, { method: 'POST', headers: { Origin: 'https://elsewhere.example', 'Content-Type': 'application/json' }, body: '{}' })).status, 403);
    assert.equal((await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"pairs":[]}' })).status, 400);
    assert.deepEqual(await (await fetch(url)).json(), { available: true, job: null, resumable: [], research: [] });
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
