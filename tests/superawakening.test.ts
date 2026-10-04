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
    statMultiplier: 1.1, movePowerMultiplier: 1, syncPowerMultiplier: 1, passiveSkillIds: [],
  });
  assert.equal(superawakeningBonuses(build(5, 2)).syncPowerMultiplier, 1.1);
  assert.equal(superawakeningBonuses(build(5, 3)).movePowerMultiplier, 1.2);
  assert.equal(superawakeningBonuses(build(5, 4)).syncPowerMultiplier, 1.3);
  assert.deepEqual(superawakeningBonuses(build(5, 5)).passiveSkillIds, [15010101]);
});

test('Strike and Sprint use their move-first milestone track', () => {
  assert.equal(superawakeningBonuses(build(1, 2)).movePowerMultiplier, 1.1);
  assert.equal(superawakeningBonuses(build(4, 3)).syncPowerMultiplier, 1.2);
  assert.equal(superawakeningBonuses(build(1, 4)).movePowerMultiplier, 1.3);
});

test('rejects Superawakening on a pair without source metadata', () => {
  const { superawakening: _removed, ...unsupportedPair } = pair(1);
  const unsupported = { ...build(1, 1), pair: unsupportedPair } as PairBuildSelection;
  assert.throws(() => superawakeningBonuses(unsupported), /does not have Superawakening data/);
});
