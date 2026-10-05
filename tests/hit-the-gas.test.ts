import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { applyActionWithTeamTriggers, applyActionWithTriggers, initialBattleState } from '../src/engine/battle-state.js';
import { resolveMovePowerMultiplier } from '../src/engine/move-power-multiplier.js';
import { calculateDamage } from '../src/engine/damage.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';

const description = 'Increases the amount of move gauge slots needed to use attack moves by one and powers up moves.';
const passive = (rank: 5 | 9) => ({ id: 13014500 + rank, name: `Hit the Gas ${rank}`, description, childIds: [] });
const attack = { id: 'attack', label: 'Attack', actorPairId: 'a', kind: 'move' as const,
  damageCategory: 'physical' as const, gaugeCost: 3, effects: [] };

for (const rank of [5, 9] as const) {
  const multiplier = rank === 5 ? 1.5 : 1.9;
  test(`Hit the Gas ${rank} retains both clauses and stacks separately from additive power`, () => {
    const mechanics = decodeKnownDamagePassive(passive(rank));
    assert.deepEqual(mechanics, [{ kind: 'attack-move-gauge-cost-add', amount: 1 },
      { kind: 'move-power-multiplier', multiplier }]);
    assert.equal(resolveMovePowerMultiplier(mechanics, false), multiplier);
    assert.equal(resolveMovePowerMultiplier(mechanics, true), 1);
    const result = calculateDamage({ basePower: 100, moveLevel: 1, gridPower: 0,
      additivePowerBoosts: [{ label: 'Other passive', value: 0.2 }],
      conditionalMoveMultiplier: resolveMovePowerMultiplier(mechanics, false),
      attackStat: 100, attackRank: 0, additiveAttack: 0, attackStatMultipliers: [],
      defenseStat: 100, defenseRank: 0, critical: false, environmentMultipliers: [], gearDamageMultiplier: 1 });
    assert.equal(result.movePower, rank === 5 ? 180 : 228);
    const state = applyActionWithTriggers(initialBattleState(['a']), attack, mechanics);
    assert.equal(state.moveGauge, 2);
    assert.equal(attack.gaugeCost, 3);
    assert.throws(() => applyActionWithTriggers({ ...initialBattleState(['a']), moveGauge: 3 }, attack, mechanics), /needs 4 gauge/);
    // Cost is paid even when the attack misses.
    assert.equal(applyActionWithTriggers(initialBattleState(['a']), { ...attack, successful: false }, mechanics).moveGauge, 2);
  });
}

test('Hit the Gas does not affect other owners, trainer moves, status moves or sync cost', () => {
  const mechanics = decodeKnownDamagePassive(passive(5));
  const { damageCategory, ...statusAction } = attack;
  assert.equal(applyActionWithTeamTriggers(initialBattleState(['a', 'b']), { ...attack, actorPairId: 'b' },
    new Map([['a', mechanics]]), [attack]).moveGauge, 3);
  assert.equal(applyActionWithTriggers(initialBattleState(['a']), { ...statusAction, kind: 'trainer-move' }, mechanics).moveGauge, 3);
  assert.equal(applyActionWithTriggers(initialBattleState(['a']), statusAction, mechanics).moveGauge, 3);
  assert.equal(applyActionWithTriggers({ ...initialBattleState(['a']), syncCountdown: 0 },
    { ...attack, kind: 'sync', gaugeCost: 0 }, mechanics).moveGauge, 6);
  assert.equal(resolveMovePowerMultiplier([], false), 1);
  assert.equal(resolveMovePowerMultiplier([{ kind: 'move-power-multiplier', multiplier: 1.5 },
    { kind: 'move-power-multiplier', multiplier: 1.9 }], false), 1.5 * 1.9);
});

test('Hit the Gas rejects mismatched ranks, identities, children and additional clauses', () => {
  for (const value of [
    { ...passive(5), name: 'Hit the Gas 9' },
    { ...passive(5), id: 1 },
    { ...passive(5), name: 'Other skill' },
    { ...passive(5), childIds: [123] },
    { ...passive(5), description: `${description} Also restores gauge.` },
    { ...passive(5), description: description.replace('one', 'two') },
  ]) assert.equal(decodeKnownDamagePassive(value)[0]?.kind, 'unsupported');
});

test('new mechanic parameters are validated and unknown cost stacking is rejected', () => {
  for (const amount of [0, -1, 0.5, NaN, Infinity]) {
    assert.throws(() => applyActionWithTriggers(initialBattleState(['a']), attack,
      [{ kind: 'attack-move-gauge-cost-add', amount }]), /positive integer/);
  }
  for (const multiplier of [0, -1, NaN, Infinity]) {
    assert.throws(() => resolveMovePowerMultiplier([{ kind: 'move-power-multiplier', multiplier }], false), /finite and positive/);
  }
  const doubled: TypedMechanic[] = [{ kind: 'attack-move-gauge-cost-add', amount: 1 },
    { kind: 'attack-move-gauge-cost-add', amount: 1 }];
  assert.throws(() => applyActionWithTriggers(initialBattleState(['a']), attack, doubled), /require research/);
});
