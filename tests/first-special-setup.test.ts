import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { TypedMechanic, ResolvedPassiveText } from '../src/domain/mechanics.js';
import type { PlannerAction } from '../src/domain/battle-state.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import { decodeKnownDamagePassive as decode } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { mechanicsForBuild } from '../src/engine/pair-mechanics.js';
import { applyTeamEntryMechanics, applyActionWithTeamTriggers, initialBattleState } from '../src/engine/battle-state.js';

const debut: ResolvedPassiveText = { id: 18120506, name: 'Debut: Sp. Atk \u2191 6', childIds: [],
  description: 'Raises the user\u2019s Sp. Atk by six stat ranks the first time it enters a battle each battle.' };
const status: ResolvedPassiveText = { id: 18121902, name: '1st Use Status P-Move: Sp. Atk \u2191 2', childIds: [],
  description: 'Raises the user\u2019s Sp. Atk by two stat ranks the first time its Pok\u00e9mon uses a status move each battle.' };
const hit: ResolvedPassiveText = { id: 19072001, name: '1st Hit: Sinnoh C (Spec) on Field', childIds: [],
  description: 'Applies Sinnoh Circle (Special) to the allied field of play the first time the user\u2019s attack move is successful each battle.' };
const parent: ResolvedPassiveText = { id: 99046501, name: 'Total Control of Space', childIds: [19023301, 19060101, 18120506],
  description: 'Grants all of the following effects the first time the user enters a battle each battle: Turns the field of play\u2019s zone into a Dragon Zone. (A Dragon Zone powers up Dragon-type attacks.) Applies Sinnoh Circle (Special) to the allied field of play. Raises the user\u2019s Sp. Atk by six stat ranks.' };
const expected: TypedMechanic[][] = [
  [{ kind: 'entry-self-stat', stat: 'specialAttack', ranks: 6 }],
  [{ kind: 'first-status-self-stat', stat: 'specialAttack', ranks: 2, usesPerBattle: 1 }],
  [{ kind: 'first-attack-field', field: { kind: 'circle', id: 'Sinnoh Circle (Special)' }, usesPerBattle: 1 }],
];
const attack: PlannerAction = { id: '1', label: 'Attack', actorPairId: 'owner', kind: 'move', gaugeCost: 0, damageCategory: 'special', effects: [] };
const useStatus: PlannerAction = { id: '2', label: 'Status', actorPairId: 'owner', kind: 'move', gaugeCost: 0, pokemonStatusMove: true, effects: [] };
const run = (state: ReturnType<typeof initialBattleState>, action: PlannerAction, effects: readonly TypedMechanic[]) =>
  applyActionWithTeamTriggers(state, action, new Map([['owner', effects], ['ally', []]]), [action]);

test('all three clauses decode exactly, validate, and reject altered or compound rules', () => {
  for (const [i, passive] of [debut, status, hit].entries()) {
    assert.deepEqual(decode(passive), expected[i]);
    assert.deepEqual(decode({ ...passive, description: passive.description.replaceAll('\u2019', "'") }), expected[i]);
    assert.deepEqual(parseMechanicList(JSON.stringify(expected[i])), expected[i]);
    for (const description of [passive.description + ' Raises Speed by one rank.',
      passive.description.replace('first time', 'every time'), passive.description.replace('each battle', 'each turn')])
      assert.ok(decode({ ...passive, description }).some(m => m.kind === 'unsupported'));
    assert.ok(decode({ ...passive, childIds: [1] }).some(m => m.kind === 'unsupported'));
  }
  assert.ok(decode({ ...status, description: status.description.replace('its Pok\u00e9mon', 'its Trainer') }).some(m => m.kind === 'unsupported'));
  assert.ok(decode({ ...hit, description: hit.description.replace('attack move', 'status move') }).some(m => m.kind === 'unsupported'));
  for (const word of ['one', 'two', 'three', 'four', 'five', 'six']) {
    const rank = ['one', 'two', 'three', 'four', 'five', 'six'].indexOf(word) + 1;
    assert.deepEqual(decode({ ...debut, description: debut.description.replace('six', word) }), [{ ...expected[0]![0], ranks: rank }]);
    assert.deepEqual(decode({ ...status, description: status.description.replace('two', word) }), [{ ...expected[1]![0], ranks: rank }]);
  }
  for (const mechanic of [
    { ...expected[0]![0], ranks: 7 }, { ...expected[0]![0], stat: 'speed' },
    { ...expected[1]![0], ranks: 0 }, { ...expected[1]![0], ranks: 1.5 }, { ...expected[1]![0], usesPerBattle: 2 },
    { ...expected[1]![0], moveId: -1 }, { ...expected[1]![0], target: 'all-allies' },
    { ...expected[2]![0], field: { kind: 'circle', id: 'Unknown Circle' } },
  ]) assert.throws(() => parseMechanicList(JSON.stringify([mechanic])));
});

test('entry special attack is owner-only, capped, first-entry-only and resets per battle', () => {
  const team = [{ pairId: 'owner', themes: [], mechanics: decode(debut) }];
  let state = initialBattleState(['owner', 'ally']);
  state.pairStates.owner!.specialAttackRank = -2;
  state = applyTeamEntryMechanics(state, team);
  assert.equal(state.pairStates.owner!.specialAttackRank, 4);
  assert.equal(state.pairStates.ally!.specialAttackRank, 0);
  state.pairStates.owner!.specialAttackRank = 0;
  assert.equal(applyTeamEntryMechanics(state, team).pairStates.owner!.specialAttackRank, 0);
  assert.equal(applyTeamEntryMechanics(initialBattleState(['owner']), team).pairStates.owner!.specialAttackRank, 6);
  assert.equal(run(initialBattleState(['owner']), attack, decode(debut)).pairStates.owner!.specialAttackRank, 0);
});

test('first Pokemon status use raises self only, including unsuccessful use, and preserves binding', () => {
  const effects = decode(status);
  let state = initialBattleState(['owner', 'ally']);
  for (const action of [attack, { ...useStatus, actorPairId: 'ally' }, { ...useStatus, kind: 'trainer-move' as const }, { ...useStatus, kind: 'sync' as const }]) {
    state.syncCountdown = 0;
    state = run(state, action, effects);
    assert.equal(state.pairStates.owner!.specialAttackRank, 0);
  }
  const before = state;
  state = run(state, { ...useStatus, successful: false }, effects);
  assert.equal(state.pairStates.owner!.specialAttackRank, 2);
  assert.equal(state.pairStates.ally!.specialAttackRank, 0);
  assert.equal(before.pairStates.owner!.statusMoveStatsUsed, undefined);
  assert.equal(run(state, useStatus, effects).pairStates.owner!.specialAttackRank, 2);
  assert.equal(run(initialBattleState(['owner']), useStatus, effects).pairStates.owner!.specialAttackRank, 2);
  const capped = initialBattleState(['owner']); capped.pairStates.owner!.specialAttackRank = 5;
  assert.equal(run(capped, useStatus, effects).pairStates.owner!.specialAttackRank, 6);
  const bound: TypedMechanic[] = [{ kind: 'first-status-self-stat', stat: 'specialAttack', ranks: 2, usesPerBattle: 1, moveId: 3 }];
  const unbound = run(initialBattleState(['owner']), useStatus, bound);
  assert.equal(unbound.pairStates.owner!.specialAttackRank, 0);
  assert.equal(run(unbound, { ...useStatus, id: '3@owner' }, bound).pairStates.owner!.specialAttackRank, 2);
});

test('first successful attack applies allied circle once with existing extension handling', () => {
  const effects: TypedMechanic[] = [...decode(hit), { kind: 'field-duration-extension', field: 'Sinnoh Circle (Special)', seconds: 30 }];
  let state = initialBattleState(['owner', 'ally']);
  for (const action of [useStatus, { ...attack, successful: false }, { ...attack, actorPairId: 'ally' },
    { ...attack, kind: 'trainer-move' as const }, { ...attack, kind: 'sync' as const }]) {
    state.syncCountdown = 0; state = run(state, action, effects); assert.equal(state.fields.length, 0);
  }
  const before = state;
  state = run(state, attack, effects);
  assert.equal(state.fields[0]?.id, 'Sinnoh Circle (Special)');
  assert.equal(state.fields[0]?.side, 'allies');
  assert.equal(state.fields[0]?.extensionSeconds, 30);
  assert.equal(before.pairStates.owner!.firstAttackFieldsUsed, undefined);
  state = run(state, attack, effects);
  assert.equal(state.history.filter(h => h === 'circle-applied:owner').length, 1);
  state.fields = [];
  assert.equal(run(state, attack, effects).fields.length, 0);
  assert.equal(run(initialBattleState(['owner']), attack, effects).fields.length, 1);
});

test('real Dawn parent build executes all three clauses exactly once and grid circle remains independent', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const pair = data.pairs.find(p => p.id === '10116900000'); assert.ok(pair);
  assert.ok(pair.passiveSkillIds.includes(parent.id));
  const build: PairBuildSelection = { pair, moveLevel: 5, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  const lookup = { passives: new Map([[parent.id, decode(parent)], [debut.id, decode(debut)],
    [19023301, [{ kind: 'entry-field', field: { kind: 'zone', id: 'Dragon Zone' }, extensionSeconds: 0 } as TypedMechanic]], [19060101, [{ kind: 'entry-field', field: { kind: 'circle', id: 'Sinnoh Circle (Special)' }, extensionSeconds: 0 } as TypedMechanic]]]), gridAbilities: new Map<string, TypedMechanic>() };
  // The lookup includes the children: resolution must execute the complete parent without expanding them.
  const effects = mechanicsForBuild(build, lookup);
  assert.equal(effects.length, 3);
  assert.equal(effects.filter(m => m.kind === 'entry-self-stat').length, 1);
  const team = [{ pairId: 'owner', themes: [], mechanics: effects }];
  let state = initialBattleState(['owner', 'ally']); state.pairStates.owner!.specialAttackRank = -6;
  state = applyTeamEntryMechanics(state, team);
  assert.equal(state.pairStates.owner!.specialAttackRank, 0); // +6, not two capped +6 boosts
  assert.equal(state.pairStates.ally!.specialAttackRank, 0);
  assert.deepEqual(state.fields.map(f => f.id).sort(), ['Dragon Zone', 'Sinnoh Circle (Special)']);
  assert.equal(state.fields.find(f => f.kind === 'zone')?.remainingDurationSeconds, 50);
  applyTeamEntryMechanics(state, team);
  assert.equal(state.pairStates.owner!.specialAttackRank, 0);
  assert.equal(state.history.filter(h => h === 'circle-applied:owner').length, 1);
  state = run(state, attack, [...effects, ...decode(hit)]);
  assert.equal(state.history.filter(h => h === 'circle-applied:owner').length, 2);
  assert.equal(state.fields.find(f => f.kind === 'zone')?.id, 'Dragon Zone');
  assert.equal(run(state, attack, [...effects, ...decode(hit)]).history.filter(h => h === 'circle-applied:owner').length, 2);
  for (const description of [parent.description + ' Raises Speed by one rank.', parent.description.replace('six', 'five')])
    assert.ok(decode({ ...parent, description }).some(m => m.kind === 'unsupported'));
});

test('real Drayton and Dawn grids resolve their selected passives and retain move bindings', async () => {
  const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const catalog = JSON.parse(await readFile(new URL('../data/normalized/mechanics-catalog.json', import.meta.url), 'utf8')) as {
    passives: ResolvedPassiveText[]; gridAbilities: Array<{ abilityId: string; mechanic: TypedMechanic }> };
  const gridAbilities = new Map(catalog.gridAbilities.map(entry => [entry.abilityId, entry.mechanic]));
  const passives = new Map([debut, status, hit, parent].map(p => [p.id, decode(p)]));
  for (const [id, passive] of [['10360000000', status], ['10116900000', hit]] as const) {
    const pair = pairs.find(p => p.id === id); assert.ok(pair);
    const source = catalog.passives.find(p => p.id === passive.id); assert.ok(source);
    assert.deepEqual(decode(source), decode(passive));
    const cells = pair.grid.filter(cell => {
      const mechanic = gridAbilities.get(cell.abilityId);
      return (mechanic?.kind === 'passive-reference' || mechanic?.kind === 'additional-move-effect') && mechanic.passiveSkillId === passive.id;
    });
    assert.ok(cells.length > 0);
    for (const cell of cells) {
      const build: PairBuildSelection = { pair, moveLevel: 5, selectedGridCellIds: [cell.cellId], gear: { attack: 0, specialAttack: 0 } };
      const effects = mechanicsForBuild(build, { passives, gridAbilities });
      assert.ok(effects.some(m => m.kind === decode(passive)[0]!.kind));
      const initial = initialBattleState([pair.id, 'ally']);
      const cellMechanic = gridAbilities.get(cell.abilityId)!;
      // "<move>: <passive>" acts only when that move is used.
      const action = { ...(passive.id === status.id ? useStatus : attack), actorPairId: pair.id,
        ...(cellMechanic.kind === 'additional-move-effect' ? { id: String(cellMechanic.moveId) } : {}) };
      const result = applyActionWithTeamTriggers(initial, action, new Map([[pair.id, effects]]), [action]);
      if (passive.id === status.id) assert.equal(result.pairStates[pair.id]!.specialAttackRank, 2);
      else assert.equal(result.fields.find(f => f.kind === 'circle')?.id, 'Sinnoh Circle (Special)');
      if (passive.id === status.id) {
        const boundLookup = { passives, gridAbilities: new Map([[cell.abilityId,
          { kind: 'additional-move-effect', passiveSkillId: status.id, moveId: 3 } as TypedMechanic]]) };
        const bound = mechanicsForBuild(build, boundLookup);
        assert.ok(bound.some(m => m.kind === 'first-status-self-stat' && m.moveId === 3));
      }
    }
  }
});
