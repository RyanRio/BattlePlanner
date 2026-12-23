import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { evaluateRecordedAttack, type RecordedCase } from '../src/development/pomatools-comparison.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { evaluateAttack } from '../src/engine/scenario.js';

const json = async (path: string) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const cases = await json('./fixtures/pomatools-attacks.json') as RecordedCase[];
const moveTextCases = await json('./fixtures/pomatools-move-text-attacks.json') as RecordedCase[];
// Recorded with game data 2.75: a grid is stored as positions, and 2.76 put these new cells before the end of this pair's grid.
const ADDED_SINCE: Record<string, readonly number[]> = { '10303400000': [1030340051, 1030340052, 1030340053, 1030340054, 1030340055, 1030340056] };
const pairs = new Map((await json('../data/normalized/structured-pairs.json') as { pairs: StructuredPair[] }).pairs
  .map((pair) => [pair.id, { ...pair, grid: pair.grid.filter((cell) => !ADDED_SINCE[pair.id]?.includes(cell.cellId)) }]));
const mechanics = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));

test('base damage formula matches attacks recorded from PoMaTools exactly', () => {
  let compared = 0;
  for (const recorded of cases) for (const attack of recorded.F) {
    const result = evaluateRecordedAttack(recorded, attack, pairs, mechanics, false);
    assert.ok(result, `move ${attack[0]} of ${recorded.p}`);
    const label = `${result.pair} | ${result.move} | ${JSON.stringify(recorded.b)}`;
    assert.deepEqual({ power: result.damage.movePower, attack: result.damage.attack, min: result.damage.rolls[0]!.damage, max: result.damage.rolls.at(-1)!.damage },
      { power: attack[2], attack: attack[3], min: attack[10], max: attack[11] }, label);
    compared++;
  }
  assert.ok(compared > 400);
});

const attackWith = (name: string, moveName: string, targetCount: 1 | 3, extra: Partial<PairBuildSelection> = {}) => {
  const pair = [...pairs.values()].find((candidate) => candidate.displayName === name)!;
  const move = [...pair.moves, pair.syncMove!].find((candidate) => candidate.name === moveName)!;
  const build = (id: string): PairBuildSelection => ({ pair: { ...pair, id, passiveSkillIds: [], grid: [], teamSkills: [] }, moveLevel: 5, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 }, ...extra });
  return evaluateAttack({ focal: build('a'), partners: [build('b'), build('c')], moveId: move.id,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} },
    state: { attackRank: 0, specialAttackRank: 0, critical: false, syncBuffRanks: 0, weather: 'none', terrainTypeId: null, zoneTypeId: null, superEffective: false,
      superEffectiveUpNext: false, physicalMovesUpNext: 0, specialMovesUpNext: 0, syncMoveUpNext: 0, targetCount, ignoreAoeDecay: false } }, mechanics);
};

test('"power and chance of applying additional effects … are not lowered" attacks have no multi-target decay', () => {
  assert.equal(attackWith('Arc Suit Brock & Onix', 'Almighty Rock Slide', 3).damage.environmentMultiplier, 1);
});

test('a Strike EX role makes the sync move hit every opponent', () => {
  const pair = [...pairs.values()].find((candidate) => candidate.exRoleId === 1 && candidate.roleId > 1 && candidate.syncMove!.target === 'OpponentSingle')!;
  const hits = (exRoleUnlocked: boolean) => attackWith(pair.displayName, pair.syncMove!.name, 3, { isEx: true, exRoleUnlocked }).targetsHit;
  assert.deepEqual([hits(false), hits(true)], [1, 3]);
});

test('attacks whose own text changes their power match the recorded PoMaTools damage exactly', () => {
  let compared = 0;
  for (const recorded of moveTextCases) for (const attack of recorded.F) {
    const result = evaluateRecordedAttack(recorded, attack, pairs, mechanics, false)!;
    assert.deepEqual([result.damage.movePower, result.damage.rolls[0]!.damage, result.damage.rolls.at(-1)!.damage], [attack[2], attack[10], attack[11]],
      `${result.pair} | ${result.move}`);
    compared++;
  }
  assert.ok(compared > 50);
});

test('an attack whose own power text is not calculated is never called exact', () => {
  const result = attackWith('Cynthia & Garchomp', 'Stomping Tantrum', 1);
  assert.equal(result.exact, false);
  assert.ok(result.warnings.some((warning) => warning.code === 'unsupported-move-power'));
  for (const [pair, move] of [['Lance & Charizard', 'Giga Impact'], ['Arc Suit Hau & Raichu', 'Hustle and Bustle Divine Gigavolt Havoc']] as const)
    assert.ok(!attackWith(pair, move, 1).warnings.some((warning) => warning.code === 'unsupported-move-power'));
});
