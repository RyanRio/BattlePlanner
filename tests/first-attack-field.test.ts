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
const exDescription = 'Turns the field of play\u2019s zone into an EX Flying Zone the first time the user\u2019s attack move is successful each battle. (An EX Flying Zone powers up Flying-type attacks.)';
const exPassive = { id: 19057201, name: '1st Hit: EX Flying Zone', description: exDescription, childIds: [] };
const exField: TypedMechanic = { kind: 'first-attack-field', field: { kind: 'zone', id: 'Flying Zone', variant: 'ex' }, usesPerBattle: 1 };
const flyingDescription = 'Turns the field of play\u2019s zone into a Flying Zone the first time the user\u2019s attack move is successful each battle. (A Flying Zone powers up Flying-type attacks.)';
const flyingPassive = { id: 19067901, name: '1st Hit: Flying Zone', description: flyingDescription, childIds: [] };
const flyingField: TypedMechanic = { kind: 'first-attack-field', field: { kind: 'zone', id: 'Flying Zone' }, usesPerBattle: 1 };

test('ordinary Flying decoder preserves all clauses and validates the ordinary field', () => {
  assert.deepEqual(decodeKnownDamagePassive(flyingPassive), [flyingField]);
  assert.deepEqual(decodeKnownDamagePassive({ ...flyingPassive, description: flyingDescription.replaceAll('\u2019', "'") }), [flyingField]);
  assert.deepEqual(parseMechanicList(JSON.stringify([flyingField])), [flyingField]);
  for (const text of [flyingDescription + ' Raises Speed by one rank.',
    flyingDescription.replace('attack move', 'move'), flyingDescription.replace('first time', 'every time'),
    flyingDescription.replace('each battle', 'each turn'), flyingDescription.replace('Flying-type', 'Dragon-type')]) {
    assert.ok(decodeKnownDamagePassive({ ...flyingPassive, description: text }).some(m => m.kind === 'unsupported'));
  }
  assert.ok(decodeKnownDamagePassive({ ...flyingPassive, childIds: [1] }).some(m => m.kind === 'unsupported'));
});

test('EX Flying decoder preserves every clause and validates the EX parameter', () => {
  assert.deepEqual(decodeKnownDamagePassive(exPassive), [exField]);
  assert.deepEqual(decodeKnownDamagePassive({ ...exPassive, description: exDescription.replaceAll('\u2019', "'") }), [exField]);
  for (const text of [exDescription + ' Raises Speed by one rank.', exDescription.replace('attack move', 'move'),
    exDescription.replace('first time', 'every time'), exDescription.replace('Flying-type', 'Dragon-type')]) {
    assert.ok(decodeKnownDamagePassive({ ...exPassive, description: text }).some(m => m.kind === 'unsupported'));
  }
  assert.ok(decodeKnownDamagePassive({ ...exPassive, childIds: [1] }).some(m => m.kind === 'unsupported'));
  assert.deepEqual(parseMechanicList(JSON.stringify([exField])), [exField]);
  for (const value of [{ ...exField, usesPerBattle: 2 }, { ...exField, target: 'opponents' },
    { ...exField, field: { kind: 'zone', id: 'Flying Zone', variant: 'unknown' } },
    { ...exField, field: { kind: 'zone', id: 'Flying Zone', variant: 'normal' } },
    { ...exField, field: { kind: 'zone', id: 'Dragon Zone', variant: 'ex' } },
    { ...exField, field: { kind: 'weather', id: 'Flying Zone', variant: 'ex' } }]) {
    assert.throws(() => parseMechanicList(JSON.stringify([value])), /invalid first attack field/);
  }
});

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

test('ordinary Flying activates once on owner attack, with duplicate sources and field extension', () => {
  const effects: TypedMechanic[] = [flyingField, flyingField,
    { kind: 'field-duration-extension', field: 'Flying Zone', seconds: 20 }];
  const trigger = (state: ReturnType<typeof initialBattleState>, action: PlannerAction) =>
    applyActionWithTeamTriggers(state, action, new Map([['owner', effects], ['ally', []]]), [action]);
  const initial = initialBattleState(['owner', 'ally']);
  let state = initial;
  const { damageCategory: omittedCategory, ...statusMove } = attack;
  for (const action of [{ ...attack, successful: false }, { ...attack, actorPairId: 'ally' },
    { ...attack, kind: 'trainer-move' as const }, statusMove]) {
    state = trigger(state, action);
    assert.equal(state.fields.length, 0);
  }
  state = trigger({ ...state, syncCountdown: 0 }, { ...attack, kind: 'sync' });
  assert.equal(state.fields.length, 0);
  state = trigger(state, attack);
  assert.equal(state.fields[0]?.id, 'Flying Zone');
  assert.equal(state.fields[0]?.variant, 'normal');
  assert.equal(state.fields[0]?.remainingDurationSeconds, 70);
  assert.equal(state.fields[0]?.applications, 1);
  assert.equal(trigger(state, attack).fields[0]?.applications, 1);
  assert.equal(initial.pairStates.owner?.firstAttackFieldsUsed, undefined);
  assert.equal(trigger(advanceBattleTime(state, 71), attack).fields.length, 0);
  assert.equal(trigger(initialBattleState(['owner']), attack).fields[0]?.id, 'Flying Zone');
});

test('EX Flying activates once for its owner and duplicate sources do not stack', () => {
  const effects: TypedMechanic[] = [exField, exField, { kind: 'field-duration-extension', field: 'Flying Zone', seconds: 20 }];
  const trigger = (state: ReturnType<typeof initialBattleState>, action: PlannerAction) =>
    applyActionWithTeamTriggers(state, action, new Map([['owner', effects], ['ally', []]]), [action]);
  const initial = initialBattleState(['owner', 'ally']);
  let state = initial;
  const { damageCategory: omittedCategory, ...statusMove } = attack;
  for (const action of [{ ...attack, successful: false }, { ...attack, actorPairId: 'ally' },
    { ...attack, kind: 'trainer-move' as const }, statusMove]) {
    state = trigger(state, action);
    assert.equal(state.fields.length, 0);
  }
  state = trigger({ ...state, syncCountdown: 0 }, { ...attack, kind: 'sync' });
  assert.equal(state.fields.length, 0);
  state = trigger(state, attack);
  assert.equal(state.fields[0]?.id, 'Flying Zone');
  assert.equal(state.fields[0]?.variant, 'ex');
  assert.equal(state.fields[0]?.remainingDurationSeconds, 70);
  assert.equal(state.fields[0]?.applications, 1);
  assert.equal(trigger(state, attack).fields[0]?.applications, 1);
  assert.equal(initial.pairStates.owner?.firstAttackFieldsUsed, undefined);
  assert.equal(trigger(advanceBattleTime(state, 71), attack).fields.length, 0);
  assert.equal(trigger(initialBattleState(['owner']), attack).fields[0]?.variant, 'ex');
});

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
  // Synthetic Flying control isolates the field's type and EX variant from pair identity.
  const flyingBuild = (entry: PairBuildSelection): PairBuildSelection => ({ ...entry,
    pair: { ...entry.pair, moves: entry.pair.moves.map(move =>
      entry.pair.id === dragon.actorPairId && String(move.id) === dragon.id ? { ...move, typeId: 10 } : move) },
  });
  const flyingContext: ActionDamageContext = { ...context, builds: [
    flyingBuild(builds[0]), flyingBuild(builds[1]), flyingBuild(builds[2]),
  ] };
  const exAfter = applyActionWithTeamTriggers(before, dragon, new Map([[dragon.actorPairId, [exField]]]), actions);
  const flyingBase = evaluateActionDamage(before, dragon, flyingContext)!.damage.environmentMultiplier;
  const flyingAfter = applyActionWithTeamTriggers(before, dragon, new Map([[dragon.actorPairId, [flyingField]]]), actions);
  assert.equal(evaluateActionDamage(flyingAfter, dragon, flyingContext)!.damage.environmentMultiplier, flyingBase * 1.5);
  assert.equal(evaluateActionDamage(flyingAfter, dragon, context)!.damage.environmentMultiplier, base.damage.environmentMultiplier);
  assert.equal(evaluateActionDamage(advanceBattleTime(flyingAfter, 51), dragon, flyingContext)!.damage.environmentMultiplier, flyingBase);
  assert.equal(evaluateActionDamage(exAfter, dragon, flyingContext)!.damage.environmentMultiplier, flyingBase * 3);
  assert.equal(evaluateActionDamage(exAfter, dragon, context)!.damage.environmentMultiplier, base.damage.environmentMultiplier);
  assert.equal(evaluateActionDamage(advanceBattleTime(exAfter, 51), dragon, flyingContext)!.damage.environmentMultiplier, flyingBase);
});
