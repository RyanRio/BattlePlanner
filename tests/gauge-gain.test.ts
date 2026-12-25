// Move gauge that a pair's own passives give back, for the rotation search.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { startSession, type Builds, type SessionSetup } from '../src/engine/battle-session.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { freeOnEntry, gaugeGains } from '../src/search/gauge-gain.js';
import { searchRotation } from '../src/search/rotation-search.js';

const catalogUrl = new URL('../data/normalized/mechanics-catalog.json', import.meta.url);
const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const { passives } = JSON.parse(await readFile(catalogUrl, 'utf8')) as { passives: Array<{ id: number; childIds: number[] }> };
const lookup = await loadMechanicsCatalog(fileURLToPath(catalogUrl));
const gaugeGain = gaugeGains(lookup, passives);
const ARC_BLUE = '065|0018|2', TEAM = [ARC_BLUE, '065|0149', '084|0025|2'], cell = (id: number) => 1002191000 + id;
/** Sacred Hurricane: Move: MG ↑2 9, with the way to it. */
const WITH_REFUND = [110, 113, 114, 115, 117].map(cell);

function session(blueGrid: number[]) {
  const builds = TEAM.map((id): PairBuildSelection => {
    const pair = pairs.find((candidate) => candidate.trackerPairId === id)!;
    return { pair, level: 200, potential: 20, moveLevel: 5, superawakeningLevel: 0, luckySkillId: null, selectedGridCellIds: id === ARC_BLUE ? blueGrid : [],
      isEx: true, exRoleUnlocked: true, gear: { attack: 0, specialAttack: 0, moveDamagePercent: 0, syncDamagePercent: 0 } } as PairBuildSelection;
  }) as Builds;
  return startSession({ builds, lookup, opponentCount: 3, weaknessTypeId: 10, syncCountdown: 9, syncBuffRanks: 2, enforceGauge: false,
    enemy: { defense: 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} } } as SessionSetup);
}
const named = (s: ReturnType<typeof session>, label: string) => s.actions.find((action) => action.label === label)!;

test('a grid cell gives gauge back only for the move it names', () => {
  const s = session(WITH_REFUND);
  assert.deepEqual(gaugeGain(s, named(s, 'Sacred Hurricane')), { slots: 2, freeNext: [] });
  assert.equal(gaugeGain(s, named(s, 'Air Slash')).slots, 0);
  assert.equal(gaugeGain(session([]), named(s, 'Sacred Hurricane')).slots, 0);
});

test('compound passives count with their parts: Arc Suit Blue enters with a free move', () => {
  const s = session([]);
  assert.deepEqual(freeOnEntry(s, lookup, passives), [s.builds[0].pair.id]);
});

test('the search fits more of an attack that gives gauge back, and never spends more than the limit', () => {
  const s = session(WITH_REFUND), hurricane = named(s, 'Sacred Hurricane');
  const uses = (gain?: typeof gaugeGain) => searchRotation(s, { maxActions: 9, maxGauge: 12, beamWidth: 1, starts: 1, tries: 1,
    allow: (action) => action.id === hurricane.id, ...(gain ? { gaugeGain: gain } : {}) });
  assert.equal(uses().steps.length, 3);
  assert.equal(uses(gaugeGain).steps.length, 6);
  assert.ok(uses(gaugeGain).gauge <= 12);
});

test('Gloria\'s Get Excited! gives the whole team a free move with its grid cell, as a Trainer move only', () => {
  const pair = pairs.find((candidate) => candidate.trackerPairId === '111|0815|2')!, base = session([]);
  const builds = [{ ...base.builds[0], pair, selectedGridCellIds: [21, 24, 27].map((id) => 1024341000 + id) }, base.builds[1], base.builds[2]] as Builds;
  const s = { ...base, builds, battle: { ...base.battle, pairStates: { ...base.battle.pairStates, [pair.id]: base.battle.pairStates[base.builds[0].pair.id]! } } };
  const action = (kind: string) => ({ ...named(base, 'Air Slash'), id: '12436', kind, actorPairId: pair.id }) as (typeof base.actions)[number];
  assert.equal(gaugeGain(s, action('trainer-move')).freeNext.length, 3);
  assert.equal(gaugeGain(s, action('move')).freeNext.length, 0);
});

test('free moves from a move\'s own text and from a zone: Sygna Suit Lear and Poppy', () => {
  const builds = ['136|1000', '204|0990', '084|0025|2'].map((id) => ({ pair: pairs.find((pair) => pair.trackerPairId === id)!, level: 200, potential: 20, moveLevel: 5, superawakeningLevel: 0, luckySkillId: null,
    // Poppy: Steel Zone Hit: Free Move Next 9, with the way to it.
    selectedGridCellIds: id === '204|0990' ? [115, 116, 117, 119, 120, 121, 123, 125].map((cellId) => 1030300000 + cellId) : [],
    isEx: true, exRoleUnlocked: true, gear: { attack: 0, specialAttack: 0 } })) as unknown as Builds;
  const s = startSession({ builds, lookup, opponentCount: 3, weaknessTypeId: 17, syncCountdown: 9, syncBuffRanks: 2, enforceGauge: false,
    enemy: { defense: 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} } } as SessionSetup);
  const poppy = builds[1].pair.id, beam = named(s, 'Steel Beam');
  assert.deepEqual(gaugeGain(s, named(s, 'Precious Make It Rain')).freeNext, builds.map((build) => build.pair.id));
  assert.deepEqual(gaugeGain(s, named(s, 'Make It Rain')).freeNext, []);
  assert.deepEqual(gaugeGain(s, beam).freeNext, []);
  const zone = { ...s, battle: { ...s.battle, fields: [{ kind: 'zone' as const, id: 'Steel Zone', side: 'entire' as const, remainingActions: null }] } };
  assert.deepEqual(gaugeGain(zone as unknown as typeof s, beam).freeNext, [poppy]);
});

test('a trainer move can give a free move too: Rock-Hard Bond!', () => {
  const builds = ['002|0095|2', '237|0058', '258|0500'].map((id) => ({ pair: pairs.find((pair) => pair.trackerPairId === id)!, level: 200, potential: 20, moveLevel: 5, superawakeningLevel: 0, luckySkillId: null,
    selectedGridCellIds: [], isEx: true, exRoleUnlocked: true, gear: { attack: 0, specialAttack: 0 } })) as unknown as Builds;
  const s = startSession({ builds, lookup, opponentCount: 3, weaknessTypeId: 13, syncCountdown: 9, syncBuffRanks: 5, enforceGauge: false,
    enemy: { defense: 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} } } as SessionSetup);
  assert.deepEqual(gaugeGain(s, named(s, 'Rock-Hard Bond!')).freeNext, [builds[0].pair.id]);
});
