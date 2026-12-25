// Sync-grid cells that add a passive to one move ("Hyper Beam: Propulsion 1") act only when that move is used.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlannerAction } from '../src/domain/battle-state.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import { applyActionWithTeamTriggers, initialBattleState } from '../src/engine/battle-state.js';
import { mechanicsForMove } from '../src/engine/bound-mechanics.js';
import { mechanicsForBuild } from '../src/engine/pair-mechanics.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';

const raise = (when: 'move-used' | 'trainer-move-used' = 'move-used'): TypedMechanic => ({ kind: 'spec-rule', family: 'test', clause: 0,
  rule: { kind: 'trigger', on: when === 'move-used' ? { kind: 'move-used', by: 'self', requiresSuccess: true } : { kind: 'trainer-move-used', by: 'self' },
    when: [], effects: [{ kind: 'raise-stat', stat: 'attack', ranks: 1, target: 'self' }] } } as unknown as TypedMechanic);
const use = (id: string, actor = 'user', kind: 'move' | 'trainer-move' = 'move') => ({ id, label: id, actorPairId: actor, kind, gaugeCost: 0, effects: [],
  ...(kind === 'move' ? { damageCategory: 'physical' } : {}) }) as unknown as PlannerAction;
const attackAfter = (mechanic: TypedMechanic, action: PlannerAction) => applyActionWithTeamTriggers(initialBattleState(['user', 'ally']), action,
  new Map([['user', [mechanic]], ['ally', []]]), [action]).pairStates.user!.attackRank;

test('a grid cell of one move gives its passive to that move only', () => {
  const pair = { id: 'user', passiveSkillIds: [], grid: [{ cellId: 1, abilityId: 'a', requiredMoveLevel: 1 }] };
  const build = { pair, moveLevel: 5, selectedGridCellIds: [1], gear: { attack: 0, specialAttack: 0 } } as unknown as PairBuildSelection;
  const mechanics = mechanicsForBuild(build, { passives: new Map([[9, [raise()]]]),
    gridAbilities: new Map([['a', { kind: 'additional-move-effect', passiveSkillId: 9, moveId: 7 } as TypedMechanic]]) });
  const bound = mechanics.find((mechanic) => mechanic.kind === 'spec-rule')!;
  assert.equal(bound.onlyMove, 7);
  assert.equal(attackAfter(bound, use('7')), 1);
  assert.equal(attackAfter(bound, use('8')), 0);
  assert.equal(attackAfter(bound, use('7', 'ally')), 0, 'an ally with the same move doesn’t set it off');
});

test('on a Trainer move, "when the user’s move is successful" is about that Trainer move', () => {
  const bound = { ...raise(), onlyMove: 7 } as TypedMechanic;
  assert.equal(attackAfter(bound, use('7@ally', 'user', 'trainer-move')), 1);
  assert.equal(attackAfter(raise(), use('7@ally', 'user', 'trainer-move')), 0);
});

test('passives of other moves keep their place in the list', () => {
  const list = [{ ...raise(), onlyMove: 7 } as TypedMechanic, raise()];
  assert.deepEqual(mechanicsForMove(list, 8).map((mechanic) => mechanic.kind), ['ignored-healing', 'spec-rule']);
});
