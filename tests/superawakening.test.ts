import assert from 'node:assert/strict';
import test from 'node:test';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { superawakeningBonuses } from '../src/engine/superawakening.js';

const pair = (roleId: number): StructuredPair => ({ roleId, displayName: 'Test Pair',
  superawakening: { maxLevel: 5, passiveId: 32000001, passiveSkillIds: [15010101] } } as StructuredPair);
const build = (roleId: number, level: 0 | 1 | 2 | 3 | 4 | 5): PairBuildSelection => ({ pair: pair(roleId), moveLevel: 5,
  superawakeningLevel: level, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } });

test('Field and Tech Superawakening milestones remain separate', () => {
  assert.deepEqual(superawakeningBonuses(build(5, 1)), {
    statMultiplier: 1.1, movePowerPercent: 0, syncPowerPercent: 0, passiveSkillIds: [],
  });
  assert.equal(superawakeningBonuses(build(5, 2)).syncPowerPercent, 10);
  assert.equal(superawakeningBonuses(build(5, 3)).movePowerPercent, 20);
  assert.equal(superawakeningBonuses(build(5, 4)).syncPowerPercent, 40);
  assert.deepEqual(superawakeningBonuses(build(5, 5)).passiveSkillIds, [15010101]);
});

test('Strike and Sprint use their move-first milestone track', () => {
  assert.equal(superawakeningBonuses(build(1, 2)).movePowerPercent, 10);
  assert.equal(superawakeningBonuses(build(4, 3)).syncPowerPercent, 20);
  assert.equal(superawakeningBonuses(build(1, 4)).movePowerPercent, 40);
});

test('rejects Superawakening on a pair without source metadata', () => {
  const { superawakening: _removed, ...unsupportedPair } = pair(1);
  const unsupported = { ...build(1, 1), pair: unsupportedPair } as PairBuildSelection;
  assert.throws(() => superawakeningBonuses(unsupported), /does not have Superawakening data/);
});
