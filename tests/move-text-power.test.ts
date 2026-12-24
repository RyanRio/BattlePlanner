import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { AttackState, EnemyState } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { pairInForm } from '../src/engine/forms.js';
import { resolveMoveTextPower } from '../src/engine/move-text-power.js';

const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };

const state: AttackState = { attackRank: 0, specialAttackRank: 0, critical: false, syncBuffRanks: 0, weather: 'none', terrainTypeId: null, zoneTypeId: null,
  superEffective: false, superEffectiveUpNext: false, physicalMovesUpNext: 0, specialMovesUpNext: 0, syncMoveUpNext: 0, targetCount: 1, ignoreAoeDecay: false };
const enemy: EnemyState = { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} };

function power(moveId: number, changes: { state?: Partial<AttackState>; enemy?: Partial<EnemyState>; rebuffRanks?: Record<number, number>; superEffective?: boolean; mega?: boolean } = {}) {
  const pair = pairs.find((candidate) => [...candidate.moves, candidate.syncMove, ...(candidate.inBattleMoves ?? []).map((x) => x.move)].some((move) => move?.id === moveId))!;
  const move = [...pair.moves, pair.syncMove!, ...(pair.inBattleMoves ?? []).map((x) => x.move)].find((candidate) => candidate.id === moveId)!;
  const mega = pair.forms?.find((form) => form.kind === 'mega')?.name;
  return resolveMoveTextPower({ move, isSync: move === pair.syncMove, pair: changes.mega ? pairInForm(pair, mega) : pair, state: { ...state, ...changes.state },
    enemy: { ...enemy, ...changes.enemy }, rebuffRanks: changes.rebuffRanks ?? {}, superEffective: changes.superEffective ?? false, escalatingMultistrike: false });
}
const multiplier = (...args: Parameters<typeof power>) => { const result = power(...args); assert.deepEqual(result.unsupported, []); return result.multiplier; };

test('sync moves scale with one stat, up to double at six ranks', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((speedRank) => multiplier(128800, { state: { speedRank } })), [1, 1.17, 1.33, 1.5, 1.67, 1.84, 2]);
  assert.equal(multiplier(128800, { state: { speedRank: -3 } }), 1);
  // Arc Suit Lance: "the target's Sp. Def is lowered".
  assert.equal(multiplier(107000, { enemy: { specialDefenseRank: -6 } }), 2);
  assert.equal(multiplier(107000, { enemy: { specialDefenseRank: 6 } }), 1);
});

test('"stats are raised / lowered" adds up every stat, critical-hit rate included, up to a limit', () => {
  assert.equal(multiplier(127900, { state: { criticalRateRank: 3 } }), 1.2);
  assert.equal(multiplier(127900, { state: { attackRank: 6, speedRank: 6, defenseRank: 6, evasivenessRank: 6 } }), 2.2);
  assert.equal(multiplier(500, { state: { attackRank: 2, specialAttackRank: -2, criticalRateRank: 1 } }), 4);
  assert.equal(multiplier(6111, { enemy: { attackRank: -2, evasivenessRank: -1, speedRank: 4 } }), 1.3);
});

test('buddy moves use their own size per rank', () => {
  assert.equal(multiplier(6024, { state: { speedRank: 6 } }), 4);
  assert.equal(multiplier(6083, { state: { speedRank: 6 } }), 1.6);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((defenseRank) => multiplier(6173, { state: { defenseRank } })), [1, 1, 2, 2, 3, 3]);
  assert.equal(multiplier(6143, { state: { specialMovesUpNext: 4 } }), 5);
  assert.equal(multiplier(6229, { state: { syncBuffRanks: 12 } }), 2);
  assert.equal(multiplier(6078, { enemy: { defenseRank: -1, specialDefenseRank: -6 } }), 2.4);
});

test("Dendra & Medicham's Tera Blast grows with Attack like the buddy move", () => {
  for (const attackRank of [-2, 0, 3, 6]) assert.equal(multiplier(4062, { state: { attackRank } }), multiplier(6245, { state: { attackRank } }));
  assert.equal(multiplier(4062, { state: { attackRank: 6 } }), 2.2);
});

test('conditions on the target, the user and the field', () => {
  assert.equal(multiplier(110200, { enemy: { conditions: ['Paralyzed'] } }), 2);
  assert.equal(multiplier(110200, { enemy: { conditions: ['Burned'] } }), 1);
  assert.equal(multiplier(61700, { enemy: { conditions: ['Poisoned'] } }), 2);
  assert.equal(multiplier(6052, { enemy: { conditions: ['Trapped'] } }), 2);
  assert.equal(multiplier(6133, { enemy: { conditions: ['Asleep'] } }), 1.5);
  assert.equal(multiplier(6247, { enemy: { conditions: ['Burned', 'Confused'] } }), 1.5);
  assert.equal(multiplier(72900), 2);
  assert.equal(multiplier(72900, { enemy: { criticalRateRank: 1 } }), 1);
  assert.equal(multiplier(98800, { rebuffRanks: { 2: -1 } }), 2);
  assert.equal(multiplier(263, { state: { userStatusConditions: ['burned'] } }), 2);
  assert.equal(multiplier(263, { state: { userStatusConditions: ['asleep'] } }), 1);
  assert.equal(multiplier(6010, { state: { currentHPPercent: 25 } }), 1.2);
  assert.equal(multiplier(6142), 2);
  assert.equal(multiplier(6142, { state: { syncBuffRanks: 1 } }), 1);
  assert.equal(multiplier(71100, { state: { weather: 'hail' } }), 2);
  assert.equal(multiplier(86600, { state: { zoneTypeId: 15 } }), 2);
  assert.equal(multiplier(86600, { state: { zoneTypeId: 14 } }), 1);
  assert.equal(multiplier(6035, { state: { terrainTypeId: 4 } }), 1.5);
  assert.equal(multiplier(97000, { state: { opponentDamageFields: ['Rock Damage Field'] } }), 2);
  assert.equal(multiplier(105900, { state: { alliedCircleActive: true } }), 2);
  assert.equal(multiplier(6241, { state: { targetMoveBreaks: { physical: 1.5 } } }), 2);
  assert.equal(multiplier(6105, { superEffective: true }), 1.3);
});

test('a sync move that wants an empty field loses its bonus to any field effect', () => {
  assert.equal(multiplier(62000), 2);
  assert.equal(multiplier(62000, { state: { weather: 'sun' } }), 1);
  assert.equal(multiplier(62000, { state: { opponentFieldEffects: ['Physical Damage Reduction'] } }), 1);
  assert.equal(multiplier(62000, { enemy: { damageReductions: [{ category: 'physical', fraction: 0.5, source: 'field' }] } }), 1);
});

test('the two allied damage reductions add 50% each', () => {
  assert.equal(multiplier(6217, { state: { physicalDamageReduction: true } }), 1.5);
  assert.equal(multiplier(6217, { state: { physicalDamageReduction: true, specialDamageReduction: true } }), 2);
});

test('Mega Evolution, spent MP, move gauge and fainted allies', () => {
  assert.deepEqual([multiplier(6158), multiplier(6158, { mega: true })], [1, 2]);
  assert.deepEqual([multiplier(6219), multiplier(6219, { mega: true })], [1, 1.5]);
  assert.deepEqual([0, 1, 2, 3].map((left) => multiplier(6107, { state: { moveUsesByName: { 'Lum Berry': left } } })), [1, 1.5, 3, 5]);
  assert.equal(multiplier(6120, { state: { moveUsesByName: { 'Evil Spirit Shadow Ball': 108 } } }), 6.4);
  assert.deepEqual([3, 6].map((moveGaugeUsed) => multiplier(6001, { state: { moveGaugeUsed } })), [1.75, 2.5]);
  assert.equal(multiplier(6210, { state: { faintedAllies: 1 } }), 1.5);
});

test('what the scenario does not record is reported, never assumed', () => {
  for (const [moveId, reason] of [[781, /sync buffs are not recorded/], [362, /remaining HP is not recorded/], [6001, /move gauge/], [6107, /Lum Berry/]] as const) {
    const result = power(moveId);
    assert.equal(result.multiplier, 1);
    assert.match(result.unsupported.join(), reason);
  }
  assert.equal(multiplier(781, { enemy: { syncBuffRanks: 1 } }), 1.5);
  assert.equal(multiplier(362, { enemy: { currentHPPercent: 50 } }), 2);
  // Eruption: exact at full HP only.
  assert.equal(multiplier(284), 1);
  assert.equal(power(284, { state: { currentHPPercent: 60 } }).unsupported.length, 1);
});

test('only these attacks still have text about their power that is not calculated', () => {
  const left = new Set<number>();
  for (const pair of pairs) for (const move of [...pair.moves, ...(pair.syncMove ? [pair.syncMove] : [])]) {
    const result = resolveMoveTextPower({ move, isSync: move === pair.syncMove, pair, state: { ...state, moveGaugeUsed: 6, moveUsesByName: { 'Lum Berry': 0, [move.name]: 0 } },
      enemy: { ...enemy, syncBuffRanks: 0, currentHPPercent: 100 }, rebuffRanks: {}, superEffective: false, escalatingMultistrike: move.name.endsWith('Triple Axel') });
    if (result.unsupported.length) left.add(move.id);
  }
  // Fury Cutter, Mirror Coat, Metal Burst, Avalanche, Stomping Tantrum, Ceaseless Edge, Absolute Zero Ice Avalanche,
  // Fighting Spirit Icicle Crash, Rage Fist of Friendship.
  assert.deepEqual([...left].sort((a, b) => a - b), [210, 243, 368, 419, 660, 6031, 6043, 6047, 6090]);
});
