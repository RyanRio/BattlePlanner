import { replaySequence } from '../src/search/replay-sequence.js';
import { searchActionSequences } from '../src/search/sequence-search.js';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { actionsForBuilds, evaluateActionDamage, maximumDamageTransition, type ActionDamageContext } from '../src/engine/action-damage.js';
import { applyActionWithTeamTriggers, initialBattleState } from '../src/engine/battle-state.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { mechanicsByTeam } from '../src/engine/pair-mechanics.js';

const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const mechanics = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));
const build = (name: string): PairBuildSelection => ({ pair: data.pairs.find((pair) => pair.displayName === name)!, moveLevel: 5,
  selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 }, isEx: true, exRoleUnlocked: true });
const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [
  build('Florian  (Anniversary 2026) & Ogerpon'), build('Urbain & Meganium'), build('Sygna Suit  Ball Guy & Electrode'),
];
const context: ActionDamageContext = { builds, mechanics, weaknessTypeId: 5, opponentCount: 3,
  enemy: { defense: 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, statReductionMitigation: 0.5 } };

test('max-move Dark Zone boosts subsequent matching attacks for owner and allies once', () => {
  const darkBuilds: typeof builds = builds.map(build => ({ ...build,
    pair: { ...build.pair, moves: build.pair.moves.map(move => ({ ...move, typeId: 16 })) },
  })) as typeof builds;
  const darkContext = { ...context, builds: darkBuilds };
  const initial = { ...initialBattleState(builds.map(build => build.pair.id)), enforceGauge: false };
  const owner = builds[0].pair.id;
  const after = applyActionWithTeamTriggers(initial, {
    id: 'explicit-max-use', label: 'Max move use', actorPairId: owner, kind: 'max', gaugeCost: 0, effects: [],
  }, new Map([[owner, [{ kind: 'max-move-field', field: { kind: 'zone', id: 'Dark Zone' } } as const]]]), []);
  for (const build of darkBuilds) {
    const attack = actionsForBuilds([build]).find(action => action.kind === 'move' && action.damageCategory)!;
    assert.ok(attack);
    const base = evaluateActionDamage(initial, attack, darkContext)!;
    const boosted = evaluateActionDamage(after, attack, darkContext)!;
    assert.equal(boosted.damage.environmentMultiplier, base.damage.environmentMultiplier * 1.5);
    assert.ok(boosted.scoreRolls.at(-1)!.damage > base.scoreRolls.at(-1)!.damage);
    assert.deepEqual(evaluateActionDamage({ ...after, fields: [...after.fields, ...after.fields] }, attack, darkContext), boosted);
    assert.deepEqual(evaluateActionDamage({ ...after, fields: after.fields.map(field => ({ ...field, remainingDurationSeconds: 0 })) }, attack, darkContext),
      evaluateActionDamage({ ...after, fields: [] }, attack, darkContext),
    );
  }
  const grassAttack = actionsForBuilds(builds).find(action => action.label === 'Lush Ivy Cudgel')!;
  assert.deepEqual(evaluateActionDamage(after, grassAttack, context), evaluateActionDamage({ ...after, fields: [] }, grassAttack, context));
});

test('Normal Zone boosts only matching attacks once and ignores expired zones', () => {
  const action = actionsForBuilds(builds).find(candidate => candidate.label === 'Lush Ivy Cudgel')!;
  const normalBuilds: typeof builds = [
    { ...builds[0], pair: { ...builds[0].pair, moves: builds[0].pair.moves.map(move => ({ ...move, typeId: 1 })) } },
    builds[1], builds[2],
  ];
  const normalContext = { ...context, builds: normalBuilds };
  const initial = { ...initialBattleState(builds.map(entry => entry.pair.id)), enforceGauge: false };
  const zone = { kind: 'zone' as const, id: 'Normal Zone', side: 'allies' as const, remainingActions: null };
  const base = evaluateActionDamage(initial, action, normalContext)!;
  const boosted = evaluateActionDamage({ ...initial, fields: [zone] }, action, normalContext)!;
  assert.equal(boosted.damage.environmentMultiplier, base.damage.environmentMultiplier * 1.5);
  assert.ok(boosted.scoreRolls.at(-1)!.damage > base.scoreRolls.at(-1)!.damage);
  assert.deepEqual(evaluateActionDamage({ ...initial, fields: [zone, zone] }, action, normalContext), boosted);
  assert.deepEqual(evaluateActionDamage({ ...initial, fields: [{ ...zone, remainingActions: 0 }] }, action, normalContext), base);
  assert.deepEqual(evaluateActionDamage({ ...initial, fields: [{ ...zone, remainingDurationSeconds: 0 }] }, action, normalContext), base);
  assert.deepEqual(evaluateActionDamage({ ...initial, fields: [zone] }, action, context), evaluateActionDamage(initial, action, context));
});

test('replay state feeds Florian buffs and Grassy Terrain into actual three-target damage', () => {
  const actions = actionsForBuilds(builds);
  const tm = actions.find((action) => action.label === 'Shine, Teal Mask!')!;
  const lush = actions.find((action) => action.label === 'Lush Ivy Cudgel')!;
  const initial = { ...initialBattleState(builds.map((entry) => entry.pair.id)), enforceGauge: false };
  const base = evaluateActionDamage(initial, lush, context)!;
  const afterSetup = applyActionWithTeamTriggers(initial, tm, mechanicsByTeam(builds, mechanics), actions);
  const boosted = evaluateActionDamage(afterSetup, lush, context)!;
  assert.equal(boosted.targetsHit, 3);
  assert.ok(boosted.scoreRolls.at(-1)!.damage > base.scoreRolls.at(-1)!.damage);
  assert.equal(afterSetup.pairStates[builds[0].pair.id]?.attackRank, 6);
  assert.ok(afterSetup.fields.some((field) => field.id === 'Grassy Terrain'));
});

test('Urbain Four-Fleur Solar Beam doubles with both damage-reduction effects', () => {
  const action = actionsForBuilds(builds).find((candidate) => candidate.label === 'Four-Fleur Solar Beam')!;
  const initial = { ...initialBattleState(builds.map((entry) => entry.pair.id)), enforceGauge: false };
  const base = evaluateActionDamage(initial, action, context)!;
  const enabled = { ...initial, fields: [
    { kind: 'effect' as const, id: 'Physical Damage Reduction', side: 'allies' as const, remainingActions: null },
    { kind: 'effect' as const, id: 'Special Damage Reduction', side: 'allies' as const, remainingActions: null },
  ] };
  const doubled = evaluateActionDamage(enabled, action, context)!;
  assert.equal(doubled.damage.movePower, base.damage.movePower * 2);
});

test('Lush Ivy Cudgel gains 50% move power per positive user Grass rebuff rank', () => {
  const action = actionsForBuilds(builds).find((candidate) => candidate.label === 'Lush Ivy Cudgel')!;
  const initial = { ...initialBattleState(builds.map((entry) => entry.pair.id)), enforceGauge: false };
  initial.pairStates[builds[0].pair.id]!.actionsTaken = 1;
  const base = evaluateActionDamage(initial, action, context)!;
  const rankOne = structuredClone(initial);
  rankOne.pairStates[builds[0].pair.id]!.typeRebuffRanks[5] = 1;
  const rankTwo = structuredClone(initial);
  rankTwo.pairStates[builds[0].pair.id]!.typeRebuffRanks[5] = 2;
  assert.equal(evaluateActionDamage(rankOne, action, context)!.damage.movePower, Math.floor(base.damage.movePower * 1.5));
  assert.equal(evaluateActionDamage(rankTwo, action, context)!.damage.movePower, base.damage.movePower * 2);
});

test('EX Grassy Terrain is 3x while normal Grassy Terrain is 1.5x', () => {
  const action = actionsForBuilds(builds).find((candidate) => candidate.label === 'Lush Ivy Cudgel')!;
  const initial = { ...initialBattleState(builds.map((entry) => entry.pair.id)), enforceGauge: false };
  initial.pairStates[builds[0].pair.id]!.actionsTaken = 1;
  const withTerrain = (variant: 'normal' | 'ex') => ({ ...initial, fields: [{ kind: 'terrain' as const,
    id: 'Grassy Terrain', side: 'allies' as const, remainingActions: null, variant }] });
  const normal = evaluateActionDamage(withTerrain('normal'), action, context)!;
  const ex = evaluateActionDamage(withTerrain('ex'), action, context)!;
  assert.ok(Math.abs(ex.scoreRolls.at(-1)!.damage / normal.scoreRolls.at(-1)!.damage - 2) < 0.001);
  assert.equal(ex.damage.environmentMultiplier, normal.damage.environmentMultiplier * 2);
});

test('two Galar pairs make Defensive Circle power up physical and special damage by 15%', () => {
  const gloriaBuilds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [
    builds[0], build('Gloria  (Anniversary 2025) & Cinderace'), build('Sygna Suit  Ball Guy & Electrode'),
  ];
  const action = actionsForBuilds(gloriaBuilds).find((candidate) => candidate.label === 'Ivy Cudgel')!;
  const baseState = { ...initialBattleState(gloriaBuilds.map((entry) => entry.pair.id)), enforceGauge: false };
  const contextWithGalar = { ...context, builds: gloriaBuilds };
  const base = evaluateActionDamage(baseState, action, contextWithGalar)!;
  const circled = evaluateActionDamage({ ...baseState, fields: [{ kind: 'circle', id: 'Galar Circle (Defensive)',
    side: 'allies', remainingActions: null }] }, action, contextWithGalar)!;
  assert.equal(circled.damage.environmentMultiplier, base.damage.environmentMultiplier * 1.15);
  assert.ok(Math.abs(circled.scoreRolls.at(-1)!.damage / base.scoreRolls.at(-1)!.damage - 1.15) < 0.001);
  const physical = evaluateActionDamage({ ...baseState, fields: [{ kind: 'circle', id: 'Galar Circle (Physical)',
    side: 'allies', remainingActions: null }] }, action, contextWithGalar)!;
  assert.equal(physical.damage.environmentMultiplier, base.damage.environmentMultiplier * 1.3);
  for (const field of [{ side: 'opponents' as const, remainingActions: null }, { side: 'allies' as const, remainingActions: 0 }]) {
    const inactive = evaluateActionDamage({ ...baseState, fields: [{ kind: 'circle', id: 'Galar Circle (Physical)', ...field }] }, action, contextWithGalar)!;
    assert.equal(inactive.damage.environmentMultiplier, base.damage.environmentMultiplier);
  }
});

test('gear move and sync percentage boosts apply only to their matching scope', () => {
  const actions = actionsForBuilds(builds);
  const move = actions.find((candidate) => candidate.label === 'Ivy Cudgel')!;
  const sync = actions.find((candidate) => candidate.actorPairId === builds[0].pair.id && candidate.kind === 'sync')!;
  const state = { ...initialBattleState(builds.map((entry) => entry.pair.id)), enforceGauge: false };
  const boostedBuilds = structuredClone(builds);
  boostedBuilds[0].gear.moveDamagePercent = 10;
  boostedBuilds[0].gear.syncDamagePercent = 20;
  const boostedContext = { ...context, builds: boostedBuilds };
  const baseMove = evaluateActionDamage(state, move, context)!;
  const boostedMove = evaluateActionDamage(state, move, boostedContext)!;
  const ready = { ...state, syncCountdown: 0 };
  const baseSync = evaluateActionDamage(ready, sync, context)!;
  const boostedSync = evaluateActionDamage(ready, sync, boostedContext)!;
  assert.ok(boostedMove.scoreRolls.at(-1)!.damage > baseMove.scoreRolls.at(-1)!.damage);
  assert.ok(boostedSync.scoreRolls.at(-1)!.damage > baseSync.scoreRolls.at(-1)!.damage);
  assert.equal(boostedMove.damage.movePower, baseMove.damage.movePower);
  assert.equal(boostedSync.damage.movePower, baseSync.damage.movePower);
});

test('non-weakness attacks still calculate as neutral instead of disappearing', () => {
  const action = actionsForBuilds(builds).find((candidate) => candidate.label === 'Ivy Cudgel')!;
  const state = { ...initialBattleState(builds.map((entry) => entry.pair.id)), enforceGauge: false };
  const grassWeak = evaluateActionDamage(state, action, context)!;
  const fireWeak = evaluateActionDamage(state, action, { ...context, weaknessTypeId: 2 })!;
  assert.ok(Math.abs(grassWeak.scoreRolls.at(-1)!.damage - fireWeak.scoreRolls.at(-1)!.damage * 2) <= 1);
});

test('allied master passive boosts the attacker and scales from the ally region count', () => {
  const gloriaBuilds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [
    builds[0], build('Gloria  (Anniversary 2025) & Cinderace'), builds[2],
  ];
  const action = actionsForBuilds(gloriaBuilds).find((candidate) => candidate.label === 'Ivy Cudgel')!;
  const state = { ...initialBattleState(gloriaBuilds.map((entry) => entry.pair.id)), enforceGauge: false };
  const withGloria = evaluateActionDamage(state, action, { ...context, builds: gloriaBuilds })!;
  const withoutGloria = evaluateActionDamage(state, action, context)!;
  assert.ok(withGloria.scoreRolls.at(-1)!.damage > withoutGloria.scoreRolls.at(-1)!.damage);
});

test('Super Powered 3 boosts only super-effective attacks', () => {
  const luckyBuilds = structuredClone(builds); luckyBuilds[0].luckySkillId = 13016403;
  const action = actionsForBuilds(luckyBuilds).find((candidate) => candidate.label === 'Ivy Cudgel')!;
  const state = { ...initialBattleState(luckyBuilds.map((entry) => entry.pair.id)), enforceGauge: false };
  const base = evaluateActionDamage(state, action, context)!;
  const boosted = evaluateActionDamage(state, action, { ...context, builds: luckyBuilds })!;
  assert.ok(boosted.scoreRolls.at(-1)!.damage > base.scoreRolls.at(-1)!.damage);
  const neutralBase = evaluateActionDamage(state, action, { ...context, weaknessTypeId: 2 })!;
  const neutralLucky = evaluateActionDamage(state, action, { ...context, builds: luckyBuilds, weaknessTypeId: 2 })!;
  assert.equal(neutralLucky.scoreRolls.at(-1)!.damage, neutralBase.scoreRolls.at(-1)!.damage);
});

test('recorded enemy conditions activate move-text status power multipliers', () => {
  const statusBuilds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [
    build('Drayton & Archaludon'), builds[1], builds[2],
  ];
  const action = actionsForBuilds(statusBuilds).find((candidate) => candidate.label === 'Steel Flash Dragon Pulse')!;
  const state = { ...initialBattleState(statusBuilds.map((entry) => entry.pair.id)), enforceGauge: false };
  state.pairStates[statusBuilds[0].pair.id]!.actionsTaken = 1;
  const moveType = statusBuilds[0].pair.moves.find((move) => move.name === 'Steel Flash Dragon Pulse')!.typeId;
  const plainContext: ActionDamageContext = { ...context, builds: statusBuilds, weaknessTypeId: moveType };
  const paralyzedContext: ActionDamageContext = { ...plainContext, enemy: { ...context.enemy, conditions: ['Paralyzed'] } };
  const plain = evaluateActionDamage(state, action, plainContext)!;
  const boosted = evaluateActionDamage(state, action, paralyzedContext)!;
  assert.equal(boosted.damage.movePower, Math.floor(plain.damage.movePower * 1.5));
});


test('rebuff replay and search score the triggering hit before the reduction and subsequent hits afterward', () => {
  const action = actionsForBuilds(builds).find(candidate => candidate.label === 'Energy Ball')!;
  const unlimited = { ...action, gaugeCost: 0, maximumUses: 10 };
  const team = new Map([[unlimited.actorPairId, [{ kind: 'first-attack-target-rebuff' as const,
    target: 'attack-target' as const, type: 'target-weakness' as const, ranks: -1 as const, usesPerBattle: 1 as const }]]]);
  const initial = { ...initialBattleState(builds.map(build => build.pair.id)), enforceGauge: false };
  const score = maximumDamageTransition(context);
  const base = evaluateActionDamage(initial, unlimited, context)!.scoreRolls.at(-1)!.damage;
  const steps = replaySequence(initial, [unlimited, unlimited], team, score);
  assert.equal(steps[0]!.scoreDelta, base);
  assert.ok(steps[1]!.scoreDelta > base);
  assert.equal(steps[1]!.after.opponentRebuffRanks?.enemy?.[5], -1);
  assert.deepEqual(context.enemy.typeRebuffRanks, {});
  const result = searchActionSequences(initial, [unlimited], team, () => 0, { maxActions: 2, scoreTransition: score });
  assert.equal(result.actions.length, 2);
  assert.equal(result.score, steps[1]!.cumulativeScore);
});
