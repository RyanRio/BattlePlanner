import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { PlannerAction } from '../src/domain/battle-state.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { advanceBattleTime, applyActionWithTeamTriggers, initialBattleState } from '../src/engine/battle-state.js';
import { actionsForBuilds, evaluateActionDamage, type ActionDamageContext } from '../src/engine/action-damage.js';

const description = 'Turns the field of play\u2019s zone into a Dragon Zone the first time the user\u2019s attack move is successful each battle. (A Dragon Zone powers up Dragon-type attacks.)';
const passive = { id: 19058201, name: '1st Hit: Dragon Zone', description, childIds: [] };
const field: TypedMechanic = { kind: 'first-attack-field', field: { kind: 'zone', id: 'Dragon Zone' }, usesPerBattle: 1 };

test('first hit decoder preserves the exact clause and rejects extra or altered rules', () => {
  assert.deepEqual(decodeKnownDamagePassive(passive), [field]);
  assert.deepEqual(decodeKnownDamagePassive({ ...passive, description: description.replaceAll('\u2019', "'") }), [field]);
  for (const text of [description + ' Raises Speed by one rank.', description.replace('attack move', 'move'),
    description.replace('first time', 'every time'), description.replace('Dragon Zone', 'Fire Zone')]) {
    assert.ok(decodeKnownDamagePassive({ ...passive, description: text }).some(m => m.kind === 'unsupported'));
  }
});

test('first attack field validates parameters instead of accepting unsupported targets or limits', () => {
  assert.deepEqual(parseMechanicList(JSON.stringify([field])), [field]);
  for (const value of [{ ...field, usesPerBattle: 2 }, { ...field, target: 'opponents' },
    { ...field, field: { kind: 'weather', id: 'Dragon Zone' } }, { ...field, field: { kind: 'zone', id: 'Unknown Zone' } }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([value])), /invalid first attack field/);
  }
});

const attack: PlannerAction = { id: 'attack', label: 'Attack', actorPairId: 'owner', kind: 'move',
  gaugeCost: 0, damageCategory: 'special', effects: [] };
const mechanics = new Map<string, readonly TypedMechanic[]>([['owner', [field]], ['ally', []]]);
const apply = (state: ReturnType<typeof initialBattleState>, action: PlannerAction) =>
  applyActionWithTeamTriggers(state, action, mechanics, [action]);

test('only first successful owner attack activates; usage is immutable and resets each battle', () => {
  const initial = initialBattleState(['owner', 'ally']);
  let state = initial;
  const { damageCategory: omittedCategory, ...statusMove } = attack;
  for (const action of [{ ...attack, successful: false }, { ...attack, actorPairId: 'ally' },
    { ...attack, kind: 'trainer-move' as const }, statusMove]) {
    state = apply(state, action);
    assert.equal(state.fields.length, 0);
  }
  state = apply({ ...state, syncCountdown: 0 }, { ...attack, kind: 'sync' });
  assert.equal(state.fields.length, 0);
  state = apply(state, attack);
  assert.equal(state.fields[0]?.id, 'Dragon Zone');
  assert.equal(state.fields[0]?.remainingDurationSeconds, 50);
  assert.equal(initial.pairStates.owner?.firstAttackFieldsUsed, undefined);
  const expired = advanceBattleTime(state, 51);
  assert.equal(apply(expired, attack).fields.length, 0);
  assert.equal(apply(initialBattleState(['owner']), attack).fields[0]?.id, 'Dragon Zone');
});

test('field extension and duplicate sources reuse field rules without double activation', () => {
  const effects: TypedMechanic[] = [field, field, { kind: 'field-duration-extension', field: 'Dragon Zone', seconds: 20 }];
  const state = applyActionWithTeamTriggers(initialBattleState(['owner']), attack, new Map([['owner', effects]]), [attack]);
  assert.equal(state.fields[0]?.remainingDurationSeconds, 70);
  assert.equal(state.fields[0]?.applications, 1);
});

test('relevant team replay applies Dragon Zone after the triggering attack, boosting Dragon only', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const ids = ['10116900000', '10360000000', '10000400000'];
  const build = (id: string): PairBuildSelection => {
    const pair = data.pairs.find(pair => pair.id === id);
    assert.ok(pair, `Missing relevant pair ${id}`);
    return { pair, moveLevel: 5, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  };
  const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [
    build('10116900000'), build('10360000000'), build('10000400000'),
  ];
  assert.ok(builds.every(build => build.pair));
  const context: ActionDamageContext = { builds, mechanics: { passives: new Map(), gridAbilities: new Map() }, weaknessTypeId: 0, opponentCount: 1,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, statReductionMitigation: 0.5 } };
  const actions = actionsForBuilds(builds);
  const dragon = actions.find(action => action.kind === 'move' && action.damageCategory && !action.requiresPriorActions && !action.requiresFieldPrefix
    && builds.find(build => build.pair.id === action.actorPairId)?.pair.moves.some(move => String(move.id) === action.id && move.typeId === 15))!;
  assert.ok(dragon, 'Relevant team must expose a Dragon attack');
  // All damaging moves on this team are Dragon-type. Change only the evaluated
  // move's type in a synthetic control, preserving its stats and damage category.
  const nonDragonBuild = (entry: PairBuildSelection): PairBuildSelection => ({ ...entry,
    pair: { ...entry.pair, moves: entry.pair.moves.map(move =>
      entry.pair.id === dragon.actorPairId && String(move.id) === dragon.id ? { ...move, typeId: 1 } : move) },
  });
  const nonDragonContext: ActionDamageContext = { ...context, builds: [
    nonDragonBuild(builds[0]), nonDragonBuild(builds[1]), nonDragonBuild(builds[2]),
  ] };
  const before = { ...initialBattleState(ids), enforceGauge: false };
  const after = applyActionWithTeamTriggers(before, dragon, new Map([[dragon.actorPairId, [field]]]), actions);
  const base = evaluateActionDamage(before, dragon, context)!;
  const boosted = evaluateActionDamage(after, dragon, context)!;
  assert.equal(boosted.damage.environmentMultiplier, base.damage.environmentMultiplier * 1.5);
  assert.equal(evaluateActionDamage(after, dragon, nonDragonContext)!.damage.environmentMultiplier,
    evaluateActionDamage(before, dragon, nonDragonContext)!.damage.environmentMultiplier);
  const expired = advanceBattleTime(after, 51);
  assert.equal(evaluateActionDamage(expired, dragon, context)!.damage.environmentMultiplier, base.damage.environmentMultiplier);
});
