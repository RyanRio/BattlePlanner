import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { PlannerAction, TimedField } from '../src/domain/battle-state.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { actionsForBuilds, evaluateActionDamage } from '../src/engine/action-damage.js';
import { applyActionWithTeamTriggers, applyOpponentAction, applyTeamEntryMechanics, initialBattleState, advanceBattleTime } from '../src/engine/battle-state.js';
import { mechanicsByTeam } from '../src/engine/pair-mechanics.js';
import { decodeMoveBattleEffects } from '../src/engine/decode-move-effects.js';

// Calculator: 99046701, LogicType.Berry, resolvePassiveSum (+200% additive).
// resolveEnvMultipliers: category-specific ordinary move Break x1.5.
// https://pomatools.site/assets/index-C82dByet.js
// SHA-256 56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54.
// User confirmation: failed status use activates; Break refreshes to two enemy
// moves (sync excluded); Berry consumed after current boosted sync; Circle DR
// is additive 20%, once regardless of circle count.
const sources = [
  { id: 19065401, name: '1st Use Status P-Move on Opp: Special Break & Dragon Zone', description: 'Applies the Special Move Break effect to the target the first time the user\u2019s Pok\u00e9mon uses a status move targeting the opponent each battle. Turns the field of play\u2019s zone into a Dragon Zone the first time the user\u2019s Pok\u00e9mon uses a status move targeting the opponent each battle. (A Dragon Zone powers up Dragon-type attacks.)', childIds: [] },
  { id: 19070401, name: 'Debut: EX Dragon Zone', description: 'Turns the field of play\u2019s zone into an EX Dragon Zone the first time the user enters a battle each battle. (An EX Dragon Zone powers up Dragon-type attacks.)', childIds: [] },
  { id: 19071901, name: 'Move: Dragon Zone', description: 'Turns the field of play\u2019s zone into a Dragon Zone when the user\u2019s move is successful. (A Dragon Zone powers up Dragon-type attacks.)', childIds: [] },
  { id: 99046701, name: 'Shared Positivity', description: 'Reduces the MP for the user\u2019s Lum Berry by one and powers up its sync move when it uses its sync move.', childIds: [] },
  { id: 13022402, name: 'Circle: Attack Move DR 2', description: 'Reduces damage when the user is hit by an attack move while a circle applies to the allied field of play.', childIds: [] },
];
const expected: TypedMechanic[] = [
  { kind: 'first-status-opponent-effects', usesPerBattle: 1, field: { kind: 'zone', id: 'Dragon Zone' }, break: { category: 'special', multiplier: 1.5, opponentMoves: 2 } },
  { kind: 'entry-field', field: { kind: 'zone', id: 'Dragon Zone', variant: 'ex' }, extensionSeconds: 0 },
  { kind: 'move-success-field', field: { kind: 'zone', id: 'Dragon Zone' } },
  { kind: 'sync-mp-power', moveName: 'Lum Berry', amount: 1, additive: 2 },
  { kind: 'incoming-damage-reduction', scope: 'move', additive: 0.2, condition: { kind: 'allied-circle-active' }, target: 'self' },
];

test('all five full descriptions decode, validate, and reject compounds and altered rules', () => {
  sources.forEach((source, index) => {
    assert.deepEqual(decodeKnownDamagePassive(source), [expected[index]]);
    assert.deepEqual(parseMechanicList(JSON.stringify([expected[index]])), [expected[index]]);
    assert.deepEqual(decodeKnownDamagePassive({ ...source, description: source.description.replaceAll('\u2019', "'") }), [expected[index]]);
    for (const change of [{ description: source.description + ' Raises Speed by one rank.' }, { childIds: [1] },
      { description: source.description.replace('Dragon', 'Flying').replace('Lum Berry', 'Oran Berry').replace('attack move', 'sync move') }])
      assert.ok(decodeKnownDamagePassive({ ...source, ...change }).some(m => m.kind === 'unsupported'));
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...expected[index], chance: 1 }])));
  });
  assert.equal(decodeKnownDamagePassive({ ...sources[4]!, id: 13022403, name: 'Circle: Attack Move DR 3' })[0]?.kind, 'unsupported');
  for (const invalid of [
    { ...expected[0], usesPerBattle: 2 }, { ...expected[0], break: { category: 'special', multiplier: 1.5, opponentMoves: 0 } },
    { ...expected[1], field: { kind: 'zone', id: 'Dragon Zone', variant: 'normal' } },
    { ...expected[2], moveId: -1 }, { ...expected[3], amount: 0 }, { ...expected[4], additive: 1.1 },
    { ...expected[4], target: 'all-allies' },
  ]) assert.throws(() => parseMechanicList(JSON.stringify([invalid])));
});

async function fixture() {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const builds = ['10360000000', '10162900000', '10116900000'].map((id, index) => {
    const original = data.pairs.find(pair => pair.id === id); assert.ok(original);
    const pair = structuredClone(original);
    pair.passiveSkillIds = []; pair.teamSkills = []; delete pair.superawakening; delete pair.forms;
    assert.ok(pair.syncMove); pair.syncMove.basePower = 100; pair.syncMove.description = null;
    const template = pair.moves[0]!;
    pair.moves = [
      { ...template, id: 900001 + index * 10, name: 'Test special attack', category: 'Special', group: 'Move', typeId: 1, basePower: 100, gauge: 0, uses: 0, target: 'Opponent', description: null, tags: '', parameters: [] },
      { ...template, id: 900002 + index * 10, name: 'Lum Berry', category: 'Status', group: 'Regular', typeId: 0, basePower: 0, gauge: 0, uses: 3, target: 'Self', description: null, tags: '', parameters: [] },
    ];
    const center = { ...pair.grid[0]!, cellId: 0, abilityId: 'center', energyCost: 0, requiredMoveLevel: 1, x: 0, y: 0, z: 0 };
    pair.grid = [center, { ...center, cellId: 1, abilityId: 'zone-grid', energyCost: 5, x: 1, z: -1 }];
    return { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } } as PairBuildSelection;
  }) as [PairBuildSelection, PairBuildSelection, PairBuildSelection];
  const lookup = { passives: new Map(sources.map((s, i) => [s.id, [expected[i]!]])), gridAbilities: new Map<string, TypedMechanic>([
    ['center', { kind: 'stat-add', stat: 'attack', value: 0 }], ['zone-grid', { kind: 'passive-reference', passiveSkillId: 19071901 }],
  ]) };
  const state = initialBattleState(builds.map(build => build.pair.id));
  const actions = actionsForBuilds(builds);
  const target = { targetId: 'enemy', typeRebuffRanks: {} };
  const status: PlannerAction = { id: '8000', label: 'Opponent status', actorPairId: builds[0].pair.id, kind: 'move', gaugeCost: 0, pokemonStatusMove: true, targetsOpponents: true, effects: [] };
  const context = { builds, mechanics: lookup, weaknessTypeId: 99, opponentCount: 1 as const,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} } };
  return { builds, lookup, state, actions, target, status, context };
}

test('Drayton status compound activates on failed opponent use once; Break refreshes and expires on enemy moves', async () => {
  const f = await fixture(); const owner = f.status.actorPairId;
  const mechanics = new Map([[owner, [expected[0]!]]]);
  for (const action of [{ ...f.status, kind: 'trainer-move' as const }, { ...f.status, pokemonStatusMove: false }, { ...f.status, targetPairId: owner }, { ...f.status, targetsOpponents: false }]) {
    const next = applyActionWithTeamTriggers(f.state, action, mechanics, f.actions, f.target);
    assert.equal(next.fields.length, 0); assert.equal(next.opponentBreaks, undefined);
  }
  assert.throws(() => applyActionWithTeamTriggers(f.state, f.status, mechanics, f.actions), /explicit opponent/);
  const activated = applyActionWithTeamTriggers(f.state, { ...f.status, successful: false }, mechanics, f.actions, { ...f.target, successful: false });
  assert.equal(activated.fields[0]?.id, 'Dragon Zone');
  assert.deepEqual(activated.opponentBreaks?.enemy?.special, { multiplier: 1.5, remainingMoves: 2 });
  assert.equal(f.state.opponentBreaks, undefined);
  const ordinary = f.actions.find(a => a.actorPairId === owner && a.damageCategory)!;
  const statusMove = { ...f.builds[0].pair.moves[0]!, category: 'Status', typeId: 4, target: 'OpponentSingle' };
  assert.equal(decodeMoveBattleEffects(statusMove, owner).targetsOpponents, true);
  assert.equal(decodeMoveBattleEffects({ ...statusMove, target: 'Self' }, owner).targetsOpponents, false);
  const bound = { ...expected[0], moveId: 99 } as TypedMechanic;
  assert.equal(applyActionWithTeamTriggers(f.state, f.status, new Map([[owner, [bound]]]), f.actions, f.target).fields.length, 0);
  assert.equal(evaluateActionDamage(activated, ordinary, f.context)!.damage.environmentMultiplier, 1.5);
  const physicalContext = structuredClone(f.context); physicalContext.builds[0].pair.moves[0]!.category = 'Physical';
  assert.equal(evaluateActionDamage(activated, { ...ordinary, damageCategory: 'physical' }, physicalContext)!.damage.environmentMultiplier, 1);
  const sync = f.actions.find(a => a.actorPairId === owner && a.kind === 'sync')!;
  assert.equal(evaluateActionDamage({ ...activated, fields: [] }, sync, f.context)!.damage.environmentMultiplier, 1, 'Break does not affect sync; remove the separate Dragon Zone bonus');
  const afterSync = applyOpponentAction(activated, { actorTargetId: 'enemy', kind: 'sync' }, mechanics).state;
  assert.equal(afterSync.opponentBreaks?.enemy?.special?.remainingMoves, 2);
  const afterMove = applyOpponentAction(afterSync, { actorTargetId: 'enemy', kind: 'move', successful: false }, mechanics).state;
  assert.equal(afterMove.opponentBreaks?.enemy?.special?.remainingMoves, 1);
  const repeated = applyActionWithTeamTriggers(afterMove, f.status, mechanics, f.actions, f.target);
  assert.equal(repeated.opponentBreaks?.enemy?.special?.remainingMoves, 1, 'owner cannot refresh on second use');
  const secondOwner = f.builds[1].pair.id;
  const refreshed = applyActionWithTeamTriggers(afterMove, { ...f.status, actorPairId: secondOwner }, new Map([[secondOwner, [expected[0]!]]]), f.actions, f.target);
  assert.deepEqual(refreshed.opponentBreaks?.enemy?.special, { multiplier: 1.5, remainingMoves: 2 });
  const expired = applyOpponentAction(afterMove, { actorTargetId: 'enemy', kind: 'move' }, mechanics).state;
  assert.equal(expired.opponentBreaks?.enemy?.special, undefined);
  assert.equal(evaluateActionDamage(expired, ordinary, f.context)!.damage.environmentMultiplier, 1);
  const anotherEnemy = applyOpponentAction(activated, { actorTargetId: 'other', kind: 'move' }, mechanics).state;
  assert.equal(anotherEnemy.opponentBreaks?.enemy?.special?.remainingMoves, 2);
});

test('Lucas debut preserves EX zone, applies once, and powers Dragon attacks by x3', async () => {
  const f = await fixture(); const owner = f.builds[1].pair.id;
  const team = [{ pairId: owner, themes: [], mechanics: [expected[1]!] }];
  const next = applyTeamEntryMechanics(f.state, team);
  assert.equal(next.fields[0]?.variant, 'ex'); assert.equal(next.fields[0]?.remainingDurationSeconds, 50);
  applyTeamEntryMechanics(next, team);
  assert.equal(next.fields[0]?.applications, 1); assert.equal(next.fields[0]?.remainingDurationSeconds, 50);
  f.builds[1].pair.moves[0]!.typeId = 15;
  const attack = f.actions.find(a => a.actorPairId === owner && a.damageCategory)!;
  assert.equal(evaluateActionDamage(next, attack, f.context)!.damage.environmentMultiplier, 3);
});

test('Dawn grid zone applies after successful moves, with binding, repetition, and EX refresh', async () => {
  const f = await fixture(); const owner = f.builds[2].pair.id;
  const attack = f.actions.find(a => a.actorPairId === owner && a.damageCategory)!;
  assert.equal(mechanicsByTeam(f.builds, f.lookup).get(owner)!.some(m => m.kind === 'move-success-field'), false);
  f.builds[2].selectedGridCellIds = [1];
  const mechanics = mechanicsByTeam(f.builds, f.lookup);
  assert.ok(mechanics.get(owner)!.some(m => m.kind === 'move-success-field'));
  const failed = applyActionWithTeamTriggers(f.state, { ...attack, successful: false }, mechanics, f.actions);
  assert.equal(failed.fields.length, 0);
  const first = applyActionWithTeamTriggers(f.state, attack, mechanics, f.actions);
  assert.equal(first.fields[0]?.remainingDurationSeconds, 50);
  const elapsed = advanceBattleTime(first, 10);
  const second = applyActionWithTeamTriggers(elapsed, attack, mechanics, f.actions);
  assert.equal(second.fields[0]?.remainingDurationSeconds, 50);
  const ex = applyTeamEntryMechanics(initialBattleState(f.builds.map(b => b.pair.id)), [{ pairId: owner, themes: [], mechanics: [expected[1]!] }]);
  const refreshed = applyActionWithTeamTriggers(ex, attack, mechanics, f.actions);
  assert.equal(refreshed.fields[0]?.variant, 'ex'); assert.equal(refreshed.fields[0]?.remainingDurationSeconds, 80);
  const sync = f.actions.find(a => a.actorPairId === owner && a.kind === 'sync')!;
  assert.equal(applyActionWithTeamTriggers({ ...f.state, syncCountdown: 0 }, sync, mechanics, f.actions).fields.length, 0);
  const bound = { ...expected[2], moveId: 42 } as TypedMechanic;
  assert.equal(applyActionWithTeamTriggers(f.state, attack, new Map([[owner, [bound]]]), f.actions).fields.length, 0);
  f.lookup.gridAbilities.set('zone-grid', { kind: 'additional-move-effect', passiveSkillId: 19071901, moveId: 42 });
  assert.ok(mechanicsByTeam(f.builds, f.lookup).get(owner)!.some(m => m.kind === 'move-success-field' && m.moveId === 42));
  const { damageCategory: _category, ...withoutDamage } = attack;
  const trainer = { ...withoutDamage, kind: 'trainer-move' as const };
  assert.equal(applyActionWithTeamTriggers(f.state, trainer, mechanics, f.actions).fields[0]?.id, 'Dragon Zone');
});

test('Dawn Shared Positivity boosts current sync only while Berry MP exists, consumes afterwards and adds to other boosts', async () => {
  const f = await fixture(); const owner = f.builds[2].pair.id;
  f.builds[2].pair.passiveSkillIds = [99046701];
  const mechanics = mechanicsByTeam(f.builds, f.lookup);
  const sync = f.actions.find(a => a.actorPairId === owner && a.kind === 'sync')!;
  const berry = f.actions.find(a => a.actorPairId === owner && a.moveName === 'Lum Berry')!;
  assert.ok(berry);
  const initial = { ...f.state, syncCountdown: 0 };
  assert.equal(evaluateActionDamage(initial, sync, f.context)!.damage.movePower, 300);
  const next = applyActionWithTeamTriggers(initial, sync, mechanics, f.actions);
  assert.equal(next.pairStates[owner]!.remainingUses[berry.id], 2);
  assert.equal(initial.pairStates[owner]!.remainingUses[berry.id], undefined);
  const empty = structuredClone(initial); empty.pairStates[owner]!.remainingUses[berry.id] = 0;
  assert.equal(evaluateActionDamage(empty, sync, f.context)!.damage.movePower, 100);
  assert.equal(applyActionWithTeamTriggers(empty, sync, mechanics, f.actions).pairStates[owner]!.remainingUses[berry.id], 0);
  const last = structuredClone(initial); last.pairStates[owner]!.remainingUses[berry.id] = 1;
  assert.equal(evaluateActionDamage(last, sync, f.context)!.damage.movePower, 300);
  const spent = applyActionWithTeamTriggers(last, sync, mechanics, f.actions);
  assert.equal(spent.pairStates[owner]!.remainingUses[berry.id], 0);
  assert.equal(evaluateActionDamage(spent, sync, f.context)!.damage.movePower, 100);
  const attack = f.actions.find(a => a.actorPairId === owner && a.damageCategory && a.kind === 'move')!;
  assert.equal(evaluateActionDamage(initial, attack, f.context)!.damage.movePower, 100);
  const otherSync = f.actions.find(a => a.actorPairId === f.builds[0].pair.id && a.kind === 'sync')!;
  assert.equal(evaluateActionDamage(initial, otherSync, f.context)!.damage.movePower, 100);
  assert.equal(applyActionWithTeamTriggers(initial, otherSync, mechanics, f.actions).pairStates[owner]!.remainingUses[berry.id], undefined);
  f.lookup.passives.set(123, [{ kind: 'damage-boost', scope: 'sync', additive: 0.5, condition: { kind: 'always' } }]);
  f.builds[2].pair.passiveSkillIds.push(123);
  assert.equal(evaluateActionDamage(initial, sync, f.context)!.damage.movePower, 350);
});

test('Circle DR 2 executes personal additive 20% once with any live allied circle', async () => {
  const f = await fixture();
  const mechanics = new Map(f.builds.map(b => [b.pair.id, [expected[4]!]]));
  const circle: TimedField = { kind: 'circle', id: 'Sinnoh Circle (Special)', side: 'allies', remainingActions: null };
  for (const target of f.builds) for (const category of ['physical', 'special'] as const) {
    const action = { actorTargetId: 'enemy', kind: 'move' as const, damageCategory: category, baseDamage: 1000, targetPairId: target.pair.id };
    assert.equal(applyOpponentAction(f.state, action, mechanics).damage, 1000);
    assert.equal(applyOpponentAction({ ...f.state, fields: [circle] }, action, mechanics).damage, 800);
    assert.equal(applyOpponentAction({ ...f.state, fields: [circle, { ...circle, id: 'Unova Circle (Defensive)' }] }, action, mechanics).damage, 800);
    assert.equal(applyOpponentAction({ ...f.state, fields: [circle] }, { ...action, otherAdditiveReduction: 0.3 }, mechanics).damage, 500);
    assert.equal(applyOpponentAction({ ...f.state, fields: [circle] }, { ...action, kind: 'sync' }, mechanics).damage, 1000);
    assert.equal(applyOpponentAction({ ...f.state, fields: [circle] }, { ...action, kind: 'max' }, mechanics).damage, 1000);
    for (const inactive of [{ ...circle, side: 'opponents' as const }, { ...circle, remainingActions: 0 }, { ...circle, remainingDurationSeconds: 0 }])
      assert.equal(applyOpponentAction({ ...f.state, fields: [inactive] }, action, mechanics).damage, 1000);
    assert.equal(applyOpponentAction({ ...f.state, fields: [circle] }, action, new Map()).damage, 1000);
    assert.equal(applyOpponentAction({ ...f.state, fields: [circle] }, { ...action, successful: false }, mechanics).damage, 0);
  }
});
