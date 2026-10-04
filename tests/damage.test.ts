import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateDamage, mitigatedRankMultiplier, powerAtMoveLevel } from '../src/engine/damage.js';

test('calculates move-level power with intermediate flooring', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map((level) => powerAtMoveLevel(250, level as 1 | 2 | 3 | 4 | 5)), [250, 262, 275, 287, 300]);
  assert.equal(powerAtMoveLevel(38, 5), 45);
});

test('Enlightenment 5 halves the effect of negative defensive ranks', () => {
  assert.equal(mitigatedRankMultiplier(-6, 0), 0.55);
  assert.equal(mitigatedRankMultiplier(-6, 0.5), 0.775);
  assert.equal(Math.floor(83 * mitigatedRankMultiplier(-6, 0.5)), 64);
});

test('produces eleven replayable damage rolls', () => {
  const result = calculateDamage({
    basePower: 38, moveLevel: 5, gridPower: 0, additivePowerBoosts: [], conditionalMoveMultiplier: 1,
    attackStat: 510, additiveAttack: 40, attackRank: 6, attackStatMultipliers: [],
    defenseStat: 114, defenseRank: 0, critical: true,
    environmentMultipliers: [{ label: 'Critical hit', value: 1.5 }], gearDamageMultiplier: 1,
  });
  assert.equal(result.movePower, 45);
  assert.equal(result.attack, 990);
  assert.equal(result.defense, 114);
  assert.equal(result.rolls.length, 11);
  assert.deepEqual(result.rolls.map((roll) => roll.damage), [263, 266, 269, 272, 275, 278, 281, 284, 287, 290, 293]);
  assert.match(result.trace.at(-1)?.operation ?? '', /floor\(power/);
});

test('matches the PoMaTools Earth Myth Sand Tomb example', () => {
  const result = calculateDamage({
    basePower: 38,
    moveLevel: 5,
    gridPower: 0,
    additivePowerBoosts: [{ label: 'Earth Myth — one Ground pair', value: 0.1 }],
    conditionalMoveMultiplier: 1,
    attackStat: 510,
    additiveAttack: 40,
    attackRank: 6,
    attackStatMultipliers: [],
    defenseStat: 114,
    defenseRank: 0,
    critical: true,
    environmentMultipliers: [{ label: 'Critical hit', value: 1.5 }],
    gearDamageMultiplier: 1,
  });
  assert.equal(result.movePower, 49);
  assert.equal(result.attack, 990);
  assert.deepEqual([result.rolls[0]?.damage, result.rolls.at(-1)?.damage], [287, 319]);
});

test('scales Earth Myth with two and three Ground pairs', () => {
  const ranges = [0.2, 0.3].map((earthMyth) => {
    const result = calculateDamage({
      basePower: 38, moveLevel: 5, gridPower: 0,
      additivePowerBoosts: [{ label: 'Earth Myth', value: earthMyth }], conditionalMoveMultiplier: 1,
      attackStat: 510, additiveAttack: 40, attackRank: 6, attackStatMultipliers: [],
      defenseStat: 114, defenseRank: 0, critical: true,
      environmentMultipliers: [{ label: 'Critical hit', value: 1.5 }], gearDamageMultiplier: 1,
    });
    return { power: result.movePower, range: [result.rolls[0]!.damage, result.rolls.at(-1)!.damage] };
  });
  assert.deepEqual(ranges, [
    { power: 54, range: [316, 351] },
    { power: 58, range: [339, 377] },
  ]);
});
