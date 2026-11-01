import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { PlannerAction, PlannerBattleState } from '../src/domain/battle-state.js';
import type { TypedMechanic, ResolvedPassiveText } from '../src/domain/mechanics.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { decodeMoveBattleEffects } from '../src/engine/decode-move-effects.js';
import { applyActionWithTeamTriggers, initialBattleState, mpRefreshOutcomes } from '../src/engine/battle-state.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { mechanicsForBuild } from '../src/engine/pair-mechanics.js';
import { actionsForBuilds, damageAttackTargets, enemyStatRanks, evaluateActionDamage, type ActionDamageContext } from '../src/engine/action-damage.js';

const passives: ResolvedPassiveText[] = [
  { id: 18118709, name: 'Hit Paralyzed Opp: Attack \u21932 9', description: 'Lowers the target\u2019s Attack by two stat ranks when the user\u2019s attack move is successful against a paralyzed opponent.', childIds: [] },
  { id: 15012001, name: 'Afflicter\u2019s Fervor 1', description: 'Reduces the user\u2019s sync move countdown by one the first time its Pok\u00e9mon uses a status move each battle.', childIds: [] },
  { id: 18040709, name: 'Defense Crush 9', description: 'Lowers the target\u2019s Defense by one stat rank when the user\u2019s attack move against it is successful.', childIds: [] },
  { id: 13062101, name: '1st Berry MP 0: Restore Berry MP 1', description: 'Restores one MP of the user\u2019s moves that have the Berry effect tag the first time the remaining MP for its moves that have the Berry effect tag is zero each battle.', childIds: [] },
  { id: 13063401, name: '1st Paldea Analysis MP 0: Restore MP 1', description: 'Restores one MP of the user\u2019s Paldea Analysis the first time the remaining MP for that move is zero each battle.', childIds: [] },
  { id: 13063601, name: '1st \u201cSinnoh Solidarity\u201d MP 0: Restore MP 1', description: 'Restores one MP of the user\u2019s Sinnoh Solidarity the first time the remaining MP for that move is zero each battle.', childIds: [] },
];
const decoded = passives.map(p => decodeKnownDamagePassive(p));
const attack: PlannerAction = { id: '10', label: 'Attack', actorPairId: 'user', kind: 'move', damageCategory: 'physical', gaugeCost: 0, effects: [] };
const statusAction = (): PlannerAction => {
  const status = { ...attack, pokemonStatusMove: true };
  delete status.damageCategory;
  return status;
};
const berry: PlannerAction = { id: '18501@ally', label: 'Lum Berry \u2192 ally', moveName: 'Lum Berry', actorPairId: 'user', kind: 'trainer-move', gaugeCost: 0, maximumUses: 2, effectTags: ['Berry'], effects: [] };
const analysis: PlannerAction = { ...berry, id: '20', label: 'Paldea Analysis', moveName: 'Paldea Analysis', effectTags: [] };
const initial = () => ({ ...initialBattleState(['user', 'ally']), enforceGauge: false });
const target = { targetId: 'enemy', typeRebuffRanks: {}, statRanks: { attack: 0, defense: 0 }, conditions: ['paralyzed'] };
const run = (state: PlannerBattleState, action: PlannerAction, mechanics: readonly TypedMechanic[], actions: PlannerAction[] = [action]) =>
  applyActionWithTeamTriggers(state, action, new Map([['user', mechanics]]), actions, target);

test('all six full descriptions decode with independent expected parameters and validate', () => {
  const expected: TypedMechanic[][] = [
    [{ kind: 'attack-success-target-stat', stat: 'attack', ranks: -2, condition: { kind: 'target-status', status: 'paralyzed' } }],
    [{ kind: 'first-status-move-countdown', ranks: 1, usesPerBattle: 1 }],
    [{ kind: 'attack-success-target-stat', stat: 'defense', ranks: -1, condition: { kind: 'always' } }],
    [{ kind: 'first-mp-exhaustion', amount: 1, selector: { kind: 'tag', tag: 'Berry' }, usesPerBattle: 1 }],
    [{ kind: 'first-mp-exhaustion', amount: 1, selector: { kind: 'move-name', name: 'Paldea Analysis' }, usesPerBattle: 1 }],
    [{ kind: 'first-mp-exhaustion', amount: 1, selector: { kind: 'move-name', name: 'Sinnoh Solidarity' }, usesPerBattle: 1 }],
  ];
  assert.deepEqual(decoded, expected);
  for (const [i, passive] of passives.entries()) {
    assert.deepEqual(parseMechanicList(JSON.stringify(decoded[i])), expected[i]);
    assert.deepEqual(decodeKnownDamagePassive({ ...passive, name: 'Unrelated', description: passive.description.replaceAll('\u2019', "'") }), expected[i]);
    for (const description of [passive.description + ' Raises the user\u2019s Speed by one stat rank.',
      passive.description + ' Powers up moves by 20%.', passive.description.replace('user\u2019s', 'ally\u2019s')]) {
      assert.equal(decodeKnownDamagePassive({ ...passive, description })[0]!.kind, 'unsupported');
    }
    assert.equal(decodeKnownDamagePassive({ ...passive, childIds: [123] })[0]!.kind, 'unsupported');
  }
  assert.equal(decodeKnownDamagePassive({ ...passives[0]!, description: passives[0]!.description.replace('paralyzed', 'poisoned') })[0]!.kind, 'unsupported');
  assert.equal(decodeKnownDamagePassive({ ...passives[1]!, description: passives[1]!.description.replace('uses', 'successfully uses') })[0]!.kind, 'unsupported');
  assert.deepEqual(decodeKnownDamagePassive({ ...passives[2]!, description: passives[2]!.description.replace('one stat rank', 'three stat ranks') }),
    [{ kind: 'attack-success-target-stat', stat: 'defense', ranks: -3, condition: { kind: 'always' } }]);
});

test('Hit Paralyzed Opp lowers only successfully attacked paralyzed opponents, repeatedly and capped', () => {
  const before = initial();
  const effects = new Map([['user', decoded[0]!]]);
  const after = applyActionWithTeamTriggers(before, attack, effects, [attack], [target,
    { ...target, targetId: 'healthy', conditions: [] }, { ...target, targetId: 'miss', successful: false }]);
  assert.equal(after.opponentStatRanks!.enemy!.attack, -2);
  assert.equal(after.opponentStatRanks!.healthy!.attack, 0);
  assert.equal(after.opponentStatRanks!.miss!.attack, 0);
  assert.equal(before.opponentStatRanks, undefined);
  let state = after;
  for (let i = 0; i < 4; i++) state = run(state, attack, decoded[0]!);
  assert.equal(state.opponentStatRanks!.enemy!.attack, -6);
  for (const action of [{ ...attack, successful: false }, { ...attack, actorPairId: 'ally' },
    { ...attack, kind: 'trainer-move' as const }, { ...attack, kind: 'max' as const }, { ...attack, targetPairId: 'ally' }]) {
    assert.equal(run(initial(), action, decoded[0]!).opponentStatRanks!.enemy!.attack, 0);
  }
  assert.throws(() => applyActionWithTeamTriggers(initial(), attack, effects, [attack]), /explicit opponent/);
  const bound = decoded[0]!.map(m => ({ ...m, moveId: 11 }));
  assert.equal(run(initial(), attack, bound).opponentStatRanks!.enemy!.attack, 0);
});

test('Defense Crush lowers Defense on any successful attack and does not change other stats', () => {
  const first = run(initial(), attack, decoded[2]!);
  assert.deepEqual(first.opponentStatRanks!.enemy, { attack: 0, defense: -1 });
  assert.equal(run(first, attack, decoded[2]!).opponentStatRanks!.enemy!.defense, -2);
  assert.equal(run(initial(), { ...attack, successful: false }, decoded[2]!).opponentStatRanks!.enemy!.defense, 0);
  const state = initial(); state.syncCountdown = 0;
  assert.equal(run(state, { ...attack, kind: 'sync' }, decoded[2]!).opponentStatRanks!.enemy!.defense, 0);
  assert.equal(run(initial(), statusAction(), decoded[2]!).opponentStatRanks!.enemy!.defense, 0);
});

test('Afflicter\u2019s Fervor counts first Pokemon status use, even failed, separately from Trainer moves', () => {
  const status: PlannerAction = { ...statusAction(), successful: false };
  const before = initial(); before.syncCountdown = 9;
  const first = run(before, status, decoded[1]!);
  assert.equal(first.syncCountdown, 7); // one ordinary action + one passive
  assert.equal(run(first, { ...status, id: '11' }, decoded[1]!).syncCountdown, 6);
  assert.equal(before.pairStates.user!.statusMoveCountdownUsed?.length ?? 0, 0);
  assert.equal(run(initial(), { ...status, kind: 'trainer-move' }, decoded[1]!).syncCountdown, 8);
  assert.equal(run(initial(), { ...status, actorPairId: 'ally' }, decoded[1]!).syncCountdown, 8);
  assert.equal(run(initial(), attack, decoded[1]!).syncCountdown, 8);
  const low = initial(); low.syncCountdown = 1;
  assert.equal(run(low, status, decoded[1]!).syncCountdown, 0);
  assert.equal(run(initial(), status, decoded[1]!).syncCountdown, 7);
  const bound = decoded[1]!.map(m => ({ ...m, moveId: 11 }));
  const skipped = run(initial(), status, bound);
  assert.equal(skipped.syncCountdown, 8);
  assert.equal(run(skipped, { ...status, id: '11' }, bound).syncCountdown, 6);
});

test('Berry exhaustion and selected MP refresh both restore, once, sharing target variants', () => {
  const refresh: TypedMechanic = { kind: 'mp-refresh', trigger: 'move-success', target: 'self', amount: 1, chance: 0.3 };
  const mechanics = [...decoded[3]!, refresh];
  const actions = [berry, { ...berry, id: '18501@user' }];
  const first = run(initial(), berry, mechanics, actions);
  assert.equal(first.pairStates.user!.remainingUses['18501'], 1);
  const outcome = mpRefreshOutcomes(berry, mechanics)[0]!;
  const both = run(first, { ...berry, selectedOutcomeIds: [outcome.id] }, mechanics, actions);
  assert.equal(both.pairStates.user!.remainingUses['18501'], 2);
  assert.equal(both.pairStates.user!.mpExhaustionUsed!.length, 1);
  assert.equal(first.pairStates.user!.mpExhaustionUsed?.length ?? 0, 0);
  const one = run(first, berry, mechanics, actions);
  assert.equal(one.pairStates.user!.remainingUses['18501'], 1); // optional refresh unselected
  const exhausted = run(one, actions[1]!, mechanics, actions);
  assert.equal(exhausted.pairStates.user!.remainingUses['18501'], 0);
  assert.throws(() => run(exhausted, berry, mechanics, actions), /no uses remaining/);
  assert.equal(run(initial(), { ...berry, maximumUses: 1, selectedOutcomeIds: [outcome.id] }, mechanics, actions).pairStates.user!.remainingUses['18501'], 1);
  const other = run(initial(), { ...berry, maximumUses: 1, effectTags: [] }, mechanics);
  assert.equal(other.pairStates.user!.remainingUses['18501'], 0);
  assert.equal(run(initial(), { ...berry, maximumUses: 1, actorPairId: 'ally' }, mechanics).pairStates.ally!.remainingUses['18501'], 0);
  assert.equal(run(initial(), { ...berry, maximumUses: 1, successful: false }, mechanics).pairStates.user!.remainingUses['18501'], 1);
  assert.equal(run(initial(), { ...berry, maximumUses: 1 }, decoded[3]!).pairStates.user!.remainingUses['18501'], 1);
});

test('Paldea Analysis first exhaustion restores only that named move and honors binding', () => {
  const actions = [analysis, berry];
  const first = run(initial(), analysis, decoded[4]!, actions);
  assert.equal(first.pairStates.user!.remainingUses['20'], 1);
  const restored = run(first, analysis, decoded[4]!, actions);
  assert.equal(restored.pairStates.user!.remainingUses['20'], 1);
  assert.equal(restored.pairStates.user!.remainingUses['18501'], undefined);
  assert.equal(run(restored, analysis, decoded[4]!, actions).pairStates.user!.remainingUses['20'], 0);
  assert.equal(run(initial(), { ...berry, maximumUses: 1 }, decoded[4]!, actions).pairStates.user!.remainingUses['18501'], 0);
  assert.equal(run(initial(), { ...analysis, maximumUses: 1 }, decoded[4]!.map(m => ({ ...m, moveId: 21 }))).pairStates.user!.remainingUses['20'], 0);
  assert.equal(run(initial(), { ...analysis, maximumUses: 1, moveName: 'Different move' }, decoded[4]!).pairStates.user!.remainingUses['20'], 0);
});

test('Sinnoh Solidarity restores once at zero MP, without leaking or duplicating restoration', () => {
  const solidarity: PlannerAction = { ...analysis, id: '30', label: 'Sinnoh Solidarity', moveName: 'Sinnoh Solidarity' };
  const mechanics = decoded[5]!;
  const actions = [solidarity, analysis, { ...solidarity, actorPairId: 'ally' }];
  const first = run(initial(), solidarity, mechanics, actions);
  assert.equal(first.pairStates.user!.remainingUses['30'], 1);
  assert.equal(first.pairStates.user!.mpExhaustionUsed?.length ?? 0, 0);
  const restored = run(first, solidarity, [...mechanics, ...mechanics], actions);
  assert.equal(restored.pairStates.user!.remainingUses['30'], 1);
  assert.equal(restored.pairStates.user!.mpExhaustionUsed?.length, 1);
  assert.equal(restored.pairStates.user!.remainingUses['20'], undefined);
  assert.equal(restored.pairStates.ally!.remainingUses['30'], undefined);
  assert.equal(run(restored, solidarity, mechanics, actions).pairStates.user!.remainingUses['30'], 0);
  assert.equal(run(initial(), { ...analysis, maximumUses: 1 }, mechanics, actions).pairStates.user!.remainingUses['20'], 0);
  assert.equal(run(initial(), { ...solidarity, maximumUses: 1 }, mechanics.map(m => ({ ...m, moveId: 31 })), actions)
    .pairStates.user!.remainingUses['30'], 0);
  const other = { ...solidarity, maximumUses: 1, moveName: 'Different move' };
  assert.equal(run(initial(), other, mechanics, actions).pairStates.user!.remainingUses['30'], 0);
  for (const description of [
    passives[5]!.description.replace('the first time', 'every time'),
    passives[5]!.description.replace('is zero', 'is one'),
    passives[5]!.description + ' Powers up sync moves by 20%.',
  ]) assert.equal(decodeKnownDamagePassive({ ...passives[5]!, description })[0]!.kind, 'unsupported');
});

test('new mechanic validation rejects missing conditions, invalid ranks, selectors and lifecycle', () => {
  for (const [i, mechanics] of decoded.entries()) {
    const mechanic = mechanics[0]!;
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...mechanic, moveId: -1 }])));
    assert.throws(() => parseMechanicList(JSON.stringify([{ ...mechanic, unexpected: true }])));
    if (i === 0 || i === 2) {
      assert.throws(() => parseMechanicList(JSON.stringify([{ ...mechanic, ranks: 1 }])));
      assert.throws(() => parseMechanicList(JSON.stringify([{ ...mechanic, condition: { kind: 'target-status', status: 'burned' } }])));
    } else {
      assert.throws(() => parseMechanicList(JSON.stringify([{ ...mechanic, usesPerBattle: 2 }])));
    }
  }
  assert.throws(() => parseMechanicList(JSON.stringify([{ ...decoded[3]![0], selector: { kind: 'tag', tag: 'Other' } }])));
});

test('selected real pairs preserve grid bindings, move tags and subsequent damage replay ranks', async () => {
  const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const catalog = JSON.parse(await readFile(new URL('../data/normalized/mechanics-catalog.json', import.meta.url), 'utf8'));
  for (const passive of passives) {
    const source = catalog.passives.find((p: ResolvedPassiveText) => p.id === passive.id);
    assert.ok(source, String(passive.id));
    assert.deepEqual(decodeKnownDamagePassive(source), decodeKnownDamagePassive(passive));
  }
  const build = (id: string): PairBuildSelection => {
    const pair = pairs.find(pair => pair.id === id)!;
    assert.ok(pair);
    return { pair, selectedGridCellIds: [], moveLevel: 5, gear: { attack: 0, specialAttack: 0 } } satisfies PairBuildSelection;
  };
  const builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [build('10360000000'), build('10162900000'), build('10116900000')];
  const actions = actionsForBuilds(builds);
  const gridAbilities = new Map<string, TypedMechanic>(catalog.gridAbilities.map((entry: { abilityId: string; mechanic: TypedMechanic }) => [entry.abilityId, entry.mechanic]));
  const lookup = { gridAbilities, passives: new Map(passives.map((p, i) => [p.id, decoded[i]!])) };
  for (const [i, p] of passives.entries()) {
    const build = builds[i === 2 || i === 5 ? 1 : i === 3 ? 2 : 0];
    const cells = build.pair.grid.filter(cell => {
      const m = gridAbilities.get(cell.abilityId);
      return (m?.kind === 'passive-reference' || m?.kind === 'additional-move-effect') && m.passiveSkillId === p.id;
    });
    assert.ok(cells.length > 0, `selected pair grid contains ${p.id}`);
    for (const cell of cells) assert.ok(mechanicsForBuild({ ...build, selectedGridCellIds: [cell.cellId] }, lookup)
      .some(m => m.kind === decoded[i]![0]!.kind));
  }
  const lucas = builds[1];
  const solidarityCells = lucas.pair.grid.filter(cell => {
    const mechanic = gridAbilities.get(cell.abilityId);
    return (mechanic?.kind === 'passive-reference' || mechanic?.kind === 'additional-move-effect')
      && mechanic.passiveSkillId === 13063601;
  });
  const parentLookup = { gridAbilities, passives: new Map<number, TypedMechanic[]>(
    catalog.passives.map((p: ResolvedPassiveText) => [p.id, decodeKnownDamagePassive(p)])) };
  // This zero-energy tile is automatic from move level 4, even without selection.
  assert.equal(mechanicsForBuild(lucas, parentLookup).filter(m => m.kind === 'first-mp-exhaustion').length, 1);
  assert.equal(mechanicsForBuild({ ...lucas, moveLevel: 3 }, parentLookup)
    .filter(m => m.kind === 'first-mp-exhaustion').length, 0);
  const controlPassives = new Map(parentLookup.passives);
  controlPassives.delete(13063601);
  const baseMechanics = mechanicsForBuild(lucas, { ...parentLookup, passives: controlPassives });
  const enabled = { ...lucas, selectedGridCellIds: solidarityCells.map(cell => cell.cellId) };
  const enabledMechanics = mechanicsForBuild(enabled, parentLookup);
  assert.equal(enabledMechanics.filter(m => m.kind === 'first-mp-exhaustion').length, 1);
  for (const mechanic of baseMechanics) assert.ok(enabledMechanics.some(m => JSON.stringify(m) === JSON.stringify(mechanic)));
  const solidarityActions = actionsForBuilds([enabled]);
  const solidarity = solidarityActions.find(a => a.moveName === 'Sinnoh Solidarity')!;
  assert.ok(solidarity);
  const moveKey = solidarity.id.split('@')[0]!;
  const start = { ...initialBattleState([lucas.pair.id]), enforceGauge: false };
  start.pairStates[lucas.pair.id]!.remainingUses[moveKey] = 1;
  const apply = (state: PlannerBattleState, mechanics: TypedMechanic[]) => applyActionWithTeamTriggers(
    state, solidarity, new Map([[lucas.pair.id, mechanics]]), solidarityActions);
  const restored = apply(start, enabledMechanics);
  const baseline = apply(start, baseMechanics);
  assert.equal(restored.pairStates[lucas.pair.id]!.remainingUses[moveKey], 1);
  assert.equal(baseline.pairStates[lucas.pair.id]!.remainingUses[moveKey], 0);
  assert.equal(apply(restored, enabledMechanics).pairStates[lucas.pair.id]!.remainingUses[moveKey], 0);
  // Every other state change, including Circle effects, matches the control lookup.
  const normalize = (state: PlannerBattleState) => ({ ...state, pairStates: Object.fromEntries(
    Object.entries(state.pairStates).map(([id, pair]) => {
      const { remainingUses, mpExhaustionUsed, ...rest } = pair;
      return [id, rest];
    })) });
  assert.deepEqual(normalize(restored), normalize(baseline));
  const lum = actions.find(a => a.moveName === 'Lum Berry')!;
  assert.ok(lum.effectTags?.includes('Berry'));
  assert.equal(lum.maximumUses, 3);
  const paldea = actions.find(a => a.moveName === 'Paldea Analysis')!;
  assert.ok(paldea);
  const wave = builds[0].pair.moves.find(m => m.category === 'Status' && m.typeId > 0)!;
  assert.ok(wave);
  assert.equal(decodeMoveBattleEffects(wave, builds[0].pair.id).pokemonStatusMove, true);
  assert.equal(lum.pokemonStatusMove, undefined);
  // An additional-move-effect must bind each new kind, not just MP Refresh.
  for (const mechanics of decoded) {
    const pair = { ...builds[0].pair, passiveSkillIds: [], grid: builds[0].pair.grid.map((cell, i) => i === 0 ? { ...cell, requiredMoveLevel: 1 } : cell) };
    const cell = pair.grid[0]!;
    const lookup = { passives: new Map([[999, mechanics]]), gridAbilities: new Map([[cell.abilityId,
      { kind: 'additional-move-effect', moveId: 77, passiveSkillId: 999 } as TypedMechanic]]) };
    const result = mechanicsForBuild({ ...builds[0], pair, selectedGridCellIds: [cell.cellId] }, lookup);
    assert.ok(result.some(m => 'moveId' in m && m.moveId === 77 && m.kind === mechanics[0]!.kind));
  }
  const context: ActionDamageContext = { builds, mechanics: { passives: new Map(), gridAbilities: new Map() },
    weaknessTypeId: 15, opponentCount: 1, enemy: { defense: 200, specialDefense: 200, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, conditions: ['paralyzed'] } };
  const user = builds[0].pair.id;
  const state = { ...initialBattleState(builds.map(b => b.pair.id)), enforceGauge: false };
  const acted = { ...attack, actorPairId: user };
  const after = applyActionWithTeamTriggers(state, acted, new Map([[user, [...decoded[0]!, ...decoded[2]!]]]), actions, damageAttackTargets(context)(state, acted));
  assert.equal(after.opponentStatRanks!.enemy!.attack, -2);
  assert.equal(after.opponentStatRanks!.enemy!.defense, -1);
  // A physical fixture isolates the Defense clause even when the selected
  // pairs' available attacks are special; no game move category is changed.
  const physicalBuilds: typeof builds = [{ ...builds[0], pair: { ...builds[0].pair,
    moves: builds[0].pair.moves.map(m => m.category === 'Special' ? { ...m, category: 'Physical' as const } : m) } }, builds[1], builds[2]];
  const physicalContext = { ...context, builds: physicalBuilds };
  const physical = actionsForBuilds(physicalBuilds).find(a => a.damageCategory === 'physical')!;
  assert.ok(physical);
  assert.deepEqual(evaluateActionDamage(after, physical, physicalContext), evaluateActionDamage(state, physical,
    { ...physicalContext, enemy: { ...context.enemy, attackRank: -2, defenseRank: -1 } }));
  assert.ok(evaluateActionDamage(after, physical, physicalContext)!.scoreRolls.at(-1)!.damage > evaluateActionDamage(state, physical, physicalContext)!.scoreRolls.at(-1)!.damage);
  assert.deepEqual(enemyStatRanks(context.enemy).defense, 0);
});
