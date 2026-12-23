import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { assertStableIds, assignTrackerIds, buildPairCatalog, type CatalogPair, type CatalogTables } from '../src/importers/pair-catalog.js';
import { savedCellId } from '../src/importers/structured-brybry.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';

// GVGPlanner's pair identity is SyncPairsTracker's dexNumber|pokemonNumber; BattlePlanner must use exactly those ids.
const json = async (path: string) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const tracker = (await json('../../GauntletPlanner/SyncPairsTracker/js/syncpairs.json')).SYNCPAIRS as
  Array<CatalogPair & { trainerName: string; pokemonName: string }>;
const { pairs } = await json('../data/normalized/structured-pairs.json') as { pairs: StructuredPair[] };
const report = await json('../data/normalized/structured-import-report.json') as { unmappedPairs: string[]; derivedTrackerIds: string[]; trackerPairsWithoutData: string[] };
const catalog = (await json('../data/normalized/pair-catalog.json')).pairs as CatalogPair[];

const tables: CatalogTables = {
  trainers: [
    { trainerId: '10', number: 25900, monsterId: 'm1', scheduleId: 'new' },
    { trainerId: '11', number: 23402, monsterId: 'm2', scheduleId: 'new' },
    { trainerId: '12', number: 23403, monsterId: 'm2', scheduleId: 'newer' },
    { trainerId: '13', number: 110, monsterId: 'm1', scheduleId: 'new' },
    { trainerId: '14', number: 700, monsterId: 'm3', scheduleId: 'new' },
  ],
  trainerBases: [], monsterNames: {}, trainerNames: {},
  monsters: [{ monsterId: 'm1', monsterBaseId: 1 }, { monsterId: 'm2', monsterBaseId: 2 }, { monsterId: 'm3', monsterBaseId: 3 }, { monsterId: 'm4', monsterBaseId: 4 }],
  monsterBases: [{ monsterBaseId: 1, dexNumber: 545 }, { monsterBaseId: 2, dexNumber: 1019 }, { monsterBaseId: 3, dexNumber: 252 }, { monsterBaseId: 4, dexNumber: 254 }],
  evolutions: [{ trainerId: '14', monsterIdNext: 'm4' }],
  schedules: [{ scheduleId: 'new', startDate: '100' }, { scheduleId: 'newer', startDate: '200' }],
};

test('a pair the tracker lacks gets the id the tracker’s numbering gives', () => {
  const { ids, derived } = assignTrackerIds([{ trainerId: '1', dexNumber: '234', pokemonNumber: '1019' }], new Set(['10', '11', '12', '13', '14']), tables);
  assert.equal(ids.get('10'), '259|0545');
  assert.deepEqual([ids.get('11'), ids.get('12')], ['234|1019|2', '234|1019|3'], 'same trainer and Pokémon: numbered in release order');
  assert.equal(ids.get('14'), '007|0254', 'a pair that evolves is numbered by its last evolution');
  assert.ok(!ids.has('13'), "Scottie/Bettie's pairs are never guessed");
  assert.deepEqual(derived.sort(), ['10', '11', '12', '14']);
});

test('the tracker’s own id wins, and an id that would move stops the import', () => {
  const own = assignTrackerIds([{ trainerId: '10', dexNumber: '259', pokemonNumber: '9999' }], new Set(['10']), tables);
  assert.equal(own.ids.get('10'), '259|9999');
  assert.throws(() => assertStableIds([{ id: '10', trackerPairId: '259|0545', displayName: 'X' }], own.ids), /259\|0545 → 259\|9999/);
  assert.throws(() => assertStableIds([{ id: '99', trackerPairId: '001|0001', displayName: 'X' }], own.ids), /none/);
  assertStableIds([{ id: '10', trackerPairId: '259|9999', displayName: 'X' }, { id: '99', trackerPairId: 'unmapped:99', displayName: 'Y' }], own.ids);
});

test('Academy grid cells keep the 32-bit ids saved builds use', () => {
  assert.equal(savedCellId('10317002100'), 1727067508);
  assert.equal(savedCellId(1031700200), 1031700200);
  assert.ok(pairs.every((pair) => pair.grid.every((cell) => cell.cellId < 2 ** 32) && new Set(pair.grid.map((cell) => cell.cellId)).size === pair.grid.length));
});

test('every pair uses its SyncPairsTracker id, a derived id, or is explicitly unmapped; ids are unique', () => {
  const byTrainer = new Map<string, string[]>();
  for (const p of tracker) byTrainer.set(p.trainerId, [...(byTrainer.get(p.trainerId) ?? []), `${p.dexNumber}|${p.pokemonNumber}`]);
  for (const pair of pairs) {
    const ids = byTrainer.get(pair.trainerId) ?? [];
    if (ids.length === 1) assert.equal(pair.trackerPairId, ids[0], pair.displayName);
    else if (pair.trackerPairId.startsWith('unmapped:')) assert.ok(report.unmappedPairs.some((u) => u.includes(pair.trainerId)), pair.displayName);
    else assert.ok(!ids.length && report.derivedTrackerIds.some((d) => d.startsWith(`${pair.trackerPairId} `)), pair.displayName);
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

test('the pair catalog agrees with SyncPairsTracker on every pair both list', () => {
  const own = new Map(tracker.map((p) => [`${p.dexNumber}|${p.pokemonNumber}`, p]));
  let compared = 0;
  for (const pair of catalog) {
    const listed = own.get(`${pair.dexNumber}|${pair.pokemonNumber}`);
    if (!listed) continue;
    compared++;
    for (const field of ['trainerId', 'pokemonName', 'pokemonType', 'pokemonWeak', 'syncPairRole', 'syncPairRoleEX', 'syncPairRarity', 'syncPairRegion', 'syncPairSuperawakening'] as const)
      assert.equal(pair[field], listed[field], `${pair.trainerName} & ${pair.pokemonName} ${field}`);
    assert.deepEqual([...pair.themes].sort(), [...listed.themes].sort(), `${pair.trainerName} & ${pair.pokemonName} themes`);
    if (pair.releaseDate) assert.equal(pair.releaseDate, Number(listed.releaseDate), `${pair.trainerName} & ${pair.pokemonName} release`);
  }
  assert.ok(compared > 600);
});

test('catalog names split the outfit from the trainer', () => {
  const named = (id: string) => { const p = catalog.find((c) => c.trainerId === id)!; return [p.trainerName, p.trainerAlt, p.pokemonName]; };
  assert.deepEqual(named('10357900000'), ['Kieran', 'Arc Suit', 'Hydrapple']);
  assert.deepEqual(named('10244400000'), ['Hop', "New Year's 2027", 'Dubwool']);
  assert.deepEqual(named('10196110000'), ['Lysandre', 'Sygna Suit (Alt.)', 'Chi-Yu']);
  assert.deepEqual(buildPairCatalog([], tables), []);
});
