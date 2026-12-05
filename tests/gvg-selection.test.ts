import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadGvgSelection, selectionFromExport } from '../src/development/gvg-selection.js';
import { GVG_CHALLENGE_SCHEMA, gvgBattle, parseGvgChallengeExport, type GvgChallengeExport } from '../src/domain/gvg-challenge.js';

const doc: GvgChallengeExport = {
  schema: GVG_CHALLENGE_SCHEMA, exportedAt: '2026-12-03T00:00:00Z', source: 'hosted',
  challenge: { id: 'ch1', name: 'No. 5', draft: false },
  tickets: [{ tickets: 1, seconds: 90, syncBuff: 0 }],
  leaders: [{ slot: 1, name: 'Brock', bossType: 'Rock', weaknessType: 'Fighting', effects: [],
    importantPairs: [{ pairId: 'a', label: 'A', damageCategory: 'physical' }], rebuffPairs: [{ pairId: 'b', label: 'B' }] }],
  setupPairs: [{ pairId: 'c', label: 'C', category: 'cheer' }, { pairId: 'd', label: 'D', category: 'off_type' }],
  battles: [{ circuit: 1, slot: 1, tierLabel: 'Circuit 1', points: 10000, battleName: null, rule: 'No rules', ruleDescriptions: [], units: [] }],
};

test('selection covers leader important/rebuff pairs and every setup category, including cheer', () => {
  assert.deepEqual(selectionFromExport(doc).significantPairs.map((p) => `${p.pairId}:${p.category}:${p.leaderName}`),
    ['a:important:Brock', 'b:rebuff:Brock', 'c:cheer:', 'd:off_type:']);
  assert.equal(gvgBattle(doc, 1, 1)?.rule, 'No rules');
});

test('loader reads GVGPlanner exports/gvg-challenge.json and rejects unknown schemas', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gvg-'));
  await assert.rejects(loadGvgSelection(root), /challenge-export --remote/);
  await mkdir(join(root, 'exports'));
  await writeFile(join(root, 'exports', 'gvg-challenge.json'), JSON.stringify(doc));
  const loaded = await loadGvgSelection(root);
  assert.equal(loaded.selection.id, 'ch1');
  assert.equal(loaded.fetchedAt, doc.exportedAt);
  await assert.rejects(loadGvgSelection(root, { gymId: 'x' }), /no longer used/);
  assert.throws(() => parseGvgChallengeExport({ ...doc, schema: 'gvgplanner.challenge.v2' }), /Unsupported/);
});
