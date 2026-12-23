import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { addEarlyTrackerIds } from '../src/importers/structured-brybry.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';

// GVGPlanner's pair identity is SyncPairsTracker's dexNumber|pokemonNumber; BattlePlanner must use exactly those ids.
const tracker = JSON.parse(await readFile(new URL('../../GauntletPlanner/SyncPairsTracker/js/syncpairs.json', import.meta.url), 'utf8')).SYNCPAIRS as
  Array<{ trainerId: string; dexNumber: string; pokemonNumber: string; trainerName: string; pokemonName: string }>;
const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const report = JSON.parse(await readFile(new URL('../data/normalized/structured-import-report.json', import.meta.url), 'utf8')) as { unmappedPairs: string[]; trackerPairsWithoutData: string[] };

const early = JSON.parse(await readFile(new URL('../config/early-tracker-ids.json', import.meta.url), 'utf8')) as Record<string, string>;

test('early ids fill in for pairs the tracker lacks and never override it', () => {
  const ids = new Map([['1', '001|0001']]);
  assert.deepEqual(addEarlyTrackerIds(ids, { 1: '001|0001', 2: '001|0001|2' }), ['2']);
  assert.equal(ids.get('2'), '001|0001|2');
  assert.throws(() => addEarlyTrackerIds(new Map([['2', '001|0009']]), { 2: '001|0001|2' }), /SyncPairsTracker uses 001\|0009/);
  assert.throws(() => addEarlyTrackerIds(new Map([['1', '001|0001']]), { 2: '001|0001' }), /another pair/);
});

test('every pair uses its SyncPairsTracker id, an early id, or is explicitly unmapped; tracker ids are unique', () => {
  const byTrainer = new Map<string, string[]>();
  for (const p of tracker) byTrainer.set(p.trainerId, [...(byTrainer.get(p.trainerId) ?? []), `${p.dexNumber}|${p.pokemonNumber}`]);
  for (const pair of pairs) {
    const ids = byTrainer.get(pair.trainerId) ?? [];
    if (ids.length === 1) assert.equal(pair.trackerPairId, ids[0], pair.displayName);
    else if (!ids.length && early[pair.trainerId]) assert.equal(pair.trackerPairId, early[pair.trainerId], pair.displayName);
    else assert.ok(pair.trackerPairId.startsWith('unmapped:') && report.unmappedPairs.some((u) => u.includes(pair.trainerId)), pair.displayName);
  }
  const mapped = pairs.map((p) => p.trackerPairId).filter((id) => !id.startsWith('unmapped:'));
  assert.equal(new Set(mapped).size, mapped.length, 'no two pairs share a tracker id');
});

test('every SyncPairsTracker pair maps to exactly one pair, or is listed as having no battle data yet', () => {
  const ids = new Map(pairs.map((p) => [p.trackerPairId, p]));
  for (const p of tracker) {
    const id = `${p.dexNumber}|${p.pokemonNumber}`;
    if (ids.has(id)) continue;
    assert.ok(report.trackerPairsWithoutData.some((line) => line.startsWith(`${id} `))
      || tracker.filter((t) => t.trainerId === p.trainerId).length > 1, `${id} ${p.trainerName} & ${p.pokemonName}`);
  }
  // The two Urshifu styles are distinct pairs in SyncPairsTracker and here.
  const urshifu = pairs.filter((p) => /Urshifu/.test(p.displayName) && /Victor/.test(p.displayName));
  assert.equal(new Set(urshifu.map((p) => p.trackerPairId)).size, urshifu.length);
});
