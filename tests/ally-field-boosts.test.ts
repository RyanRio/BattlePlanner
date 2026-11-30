import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { ResolvedPassiveText, TypedMechanic } from '../src/domain/mechanics.js';
import type { PlannerAction } from '../src/domain/battle-state.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { mechanicsForBuild, mechanicsByTeam } from '../src/engine/pair-mechanics.js';
import { validateGridSelection } from '../src/engine/grid.js';
import { initialBattleState, applyTeamEntryMechanics, applyActionWithTeamTriggers, applyActionWithTriggers } from '../src/engine/battle-state.js';
import { actionsForBuilds, evaluateActionDamage, type ActionDamageContext } from '../src/engine/action-damage.js';

const records: ResolvedPassiveText[] = [
  { id: 17075709, name: 'Ally Sets Circle: Team Phys & Spec Boost \u21911 9', description: 'Increases the Physical Moves \u2191 Next effect and Special Moves \u2191 Next effect of all allied sync pairs by one rank when an ally applies a circle to the allied field of play.', childIds: [] },
  { id: 17085009, name: 'Ally Sets WTZ: Team Phys & Spec Boost \u21911 9', description: 'Increases the Physical Moves \u2191 Next effect and Special Moves \u2191 Next effect of all allied sync pairs by one rank when an ally activates a weather, terrain, or zone effect.', childIds: [] },
  { id: 18046409, name: 'Mind Games 9', description: 'Lowers the target\u2019s Sp. Def by one stat rank when the user\u2019s attack move against it is successful.', childIds: [] },
];
const circle = decodeKnownDamagePassive(records[0]!);
const wtz = decodeKnownDamagePassive(records[1]!);
const mind = decodeKnownDamagePassive(records[2]!);
const boost = (kind: 'ally-circle-next' | 'field-triggered-next', next: 'physical' | 'special'): TypedMechanic => kind === 'ally-circle-next'
  ? { kind, next, ranks: 1, target: 'all-allies' }
  : { kind, trigger: 'ally-wtz', field: 'weather-terrain-zone', next, ranks: 1, target: 'all-allies' };
const action = (actorPairId = 'ally', effects: PlannerAction['effects'] = []): PlannerAction => ({ id: 'field', label: 'Field', actorPairId, kind: 'trainer-move', gaugeCost: 0, effects });
const field = (kind: 'circle' | 'weather' | 'terrain' | 'zone', id: string = kind): PlannerAction['effects'] => [
  { kind: 'apply-field', field: { kind, id, side: 'allies', remainingActions: null } },
];
const initial = () => ({ ...initialBattleState(['owner', 'ally', 'third']), enforceGauge: false });
const map = new Map<string, TypedMechanic[]>([['owner', [...circle, ...wtz]]]);

test('all three complete descriptions decode and validate; extra clauses and different triggers are rejected', () => {
  const expected = [
    [boost('ally-circle-next', 'physical'), boost('ally-circle-next', 'special')],
    [boost('field-triggered-next', 'physical'), boost('field-triggered-next', 'special')],
    [{ kind: 'attack-success-target-stat', stat: 'specialDefense', ranks: -1, condition: { kind: 'always' } }],
  ];
  for (const [i, record] of records.entries()) {
    assert.deepEqual(decodeKnownDamagePassive(record), expected[i]);
    assert.deepEqual(parseMechanicList(JSON.stringify(expected[i])), expected[i]);
    assert.deepEqual(decodeKnownDamagePassive({ ...record, name: 'Unrelated', description: record.description.replaceAll('\u2019', "'") }), expected[i]);
    for (const description of [record.description + ' Raises Speed.', record.description.replace('one rank', 'one rank sometimes').replace('one stat rank', 'one stat rank sometimes')]) {
      assert.equal(decodeKnownDamagePassive({ ...record, description })[0]!.kind, 'unsupported');
    }
    assert.equal(decodeKnownDamagePassive({ ...record, childIds: [123] })[0]!.kind, 'unsupported');
    const higher = decodeKnownDamagePassive({ ...record, description: record.description.replace('one rank', 'two ranks').replace('one stat rank', 'two stat ranks') });
    assert.ok(higher.every(m => 'ranks' in m && m.ranks === (i === 2 ? -2 : 2)));
  }
  assert.equal(decodeKnownDamagePassive({ ...records[0]!, description: records[0]!.description.replace('an ally', 'an opponent') })[0]!.kind, 'unsupported');
  assert.equal(decodeKnownDamagePassive({ ...records[2]!, description: records[2]!.description.replace('attack move', 'sync move') })[0]!.kind, 'unsupported');
  assert.throws(() => parseMechanicList(JSON.stringify([{ ...wtz[0], trigger: 'opponent' }])));
  assert.throws(() => parseMechanicList(JSON.stringify([{ ...mind[0], stat: 'hp' }])));
});

test('circle and every WTZ category grant both ranks to every ally, once per actual application', () => {
  for (const kind of ['circle', 'weather', 'terrain', 'zone'] as const) for (const actor of ['owner', 'ally']) {
    const move = action(actor, field(kind));
    const first = applyActionWithTeamTriggers(initial(), move, map, [move]);
    const second = applyActionWithTeamTriggers(first, move, map, [move]);
    for (const id of ['owner', 'ally', 'third']) {
      assert.equal(first.pairStates[id]!.physicalMovesUpNext, 1);
      assert.equal(first.pairStates[id]!.specialMovesUpNext, 1);
      assert.equal(second.pairStates[id]!.physicalMovesUpNext, 2);
      assert.equal(second.pairStates[id]!.specialMovesUpNext, 2);
    }
    const wrong = new Map([['owner', kind === 'circle' ? wtz : circle]]);
    assert.equal(applyActionWithTeamTriggers(initial(), move, wrong, [move]).pairStates.owner!.specialMovesUpNext, 0);
  }
  const noField = action();
  assert.equal(applyActionWithTeamTriggers(initial(), noField, map, [noField]).pairStates.owner!.specialMovesUpNext, 0);
  const enemyCircle = action('ally', [{ kind: 'apply-field', field: { kind: 'circle', id: 'Enemy Circle', side: 'opponents', remainingActions: null } }]);
  assert.equal(applyActionWithTeamTriggers(initial(), enemyCircle, map, [enemyCircle]).pairStates.owner!.specialMovesUpNext, 0);
});

test('entry and successful passive-created fields react once, preserving owner-only circle reactions', () => {
  const entry = applyTeamEntryMechanics(initial(), [
    { pairId: 'owner', themes: [], mechanics: [...circle, ...wtz] },
    { pairId: 'ally', themes: [], mechanics: [
      { kind: 'entry-field', field: { kind: 'circle', id: 'Sinnoh Circle (Special)' }, extensionSeconds: 0 },
      { kind: 'entry-field', field: { kind: 'zone', id: 'Dragon Zone' }, extensionSeconds: 0 },
    ] },
  ]);
  assert.equal(entry.pairStates.third!.physicalMovesUpNext, 2);
  assert.equal(entry.pairStates.third!.specialMovesUpNext, 2);
  const passiveMap = new Map<string, TypedMechanic[]>([
    ['owner', [...circle, ...wtz]],
    ['ally', [{ kind: 'move-success-field', field: { kind: 'circle', id: 'Sinnoh Circle (Special)' } }, { kind: 'ally-circle-next', next: 'special', ranks: 2, target: 'self' }]],
  ]);
  const move = action();
  const state = applyActionWithTeamTriggers(initial(), move, passiveMap, [move]);
  assert.equal(state.pairStates.owner!.specialMovesUpNext, 1);
  assert.equal(state.pairStates.ally!.specialMovesUpNext, 3);
  assert.equal(state.pairStates.ally!.physicalMovesUpNext, 1);
  const miss = applyActionWithTeamTriggers(initial(), { ...move, successful: false }, passiveMap, [move]);
  assert.equal(miss.pairStates.owner!.specialMovesUpNext, 0);
  const direct = action('owner', field('weather'));
  assert.equal(applyActionWithTriggers(initial(), direct, [...circle, ...wtz]).pairStates.third!.physicalMovesUpNext, 1);
  const zoneMap = new Map<string, TypedMechanic[]>([
    ['owner', [...circle, ...wtz]],
    ['ally', [{ kind: 'move-success-field', field: { kind: 'zone', id: 'Dragon Zone' } }]],
  ]);
  assert.equal(applyActionWithTeamTriggers(initial(), move, zoneMap, [move]).pairStates.third!.specialMovesUpNext, 1);
  assert.equal(applyActionWithTeamTriggers(initial(), { ...move, successful: false }, zoneMap, [move]).pairStates.third!.specialMovesUpNext, 0);
});

test('separate skill owners stack once each', () => {
  const owners = new Map<string, TypedMechanic[]>([['owner', circle], ['ally', circle]]);
  const move = action('third', field('circle'));
  const stacked = applyActionWithTeamTriggers(initial(), move, owners, [move]);
  assert.equal(stacked.pairStates.third!.specialMovesUpNext, 2);
  assert.equal(stacked.pairStates.third!.physicalMovesUpNext, 2);
});

test('WTZ reactions ignore blocked normal replacements and count EX reapplication once', () => {
  const state = initial();
  state.fields.push({ kind: 'zone', id: 'Dragon Zone', variant: 'ex', side: 'allies', remainingActions: null });
  const blocked = action('ally', field('zone', 'Fire Zone'));
  assert.equal(applyActionWithTeamTriggers(state, blocked, map, [blocked]).pairStates.owner!.specialMovesUpNext, 0);
  const repeat = action('ally', field('zone', 'Dragon Zone'));
  assert.equal(applyActionWithTeamTriggers(state, repeat, map, [repeat]).pairStates.owner!.specialMovesUpNext, 1);
});

const pairs = (JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] }).pairs;
const catalog = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));
const lookup = { ...catalog, passives: new Map([...catalog.passives, ...records.map(r => [r.id, decodeKnownDamagePassive(r)] as const)]) };
const builds = ['10116900000', '10162900000', '10360000000'].map(id => ({ pair: pairs.find(p => p.id === id)!, moveLevel: 5, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } } satisfies PairBuildSelection));
const lucas = builds[1]!;
const mindCell = lucas.pair.grid.find(cell => {
  const m = lookup.gridAbilities.get(cell.abilityId);
  return m && (m.kind === 'passive-reference' || m.kind === 'additional-move-effect') && m.passiveSkillId === 18046409;
});

test('real Lucas base and grid builds retain siblings and apply each team clause exactly once', () => {
  assert.ok(mindCell, 'real Lucas grid contains Mind Games');
  const base = mechanicsForBuild(lucas, lookup);
  assert.equal(base.filter(m => m.kind === 'ally-circle-next' && m.target === 'all-allies').length, 2);
  assert.equal(base.filter(m => m.kind === 'field-triggered-next' && m.trigger === 'ally-wtz').length, 2);
  const selected = mechanicsForBuild({ ...lucas, selectedGridCellIds: [mindCell.cellId] }, lookup);
  assert.deepEqual(selected.filter(m => m.kind === 'attack-success-target-stat' && m.stat === 'specialDefense'), [
    { kind: 'attack-success-target-stat', stat: 'specialDefense', ranks: -1, condition: { kind: 'always' }, moveId: 6223 },
  ]); // The real grid binds Mind Games to Shatterproof Dragon Breath.
  assert.deepEqual(selected.filter(m => m.kind !== 'attack-success-target-stat' && m.kind !== 'passive-reference' && m.kind !== 'additional-move-effect'), base.filter(m => m.kind !== 'attack-success-target-stat' && m.kind !== 'passive-reference' && m.kind !== 'additional-move-effect'));
  const byPair = mechanicsByTeam(builds, lookup);
  const state = { ...initialBattleState(builds.map(b => b.pair.id)), enforceGauge: false };
  const move = action(builds[2]!.pair.id, field('circle', 'Sinnoh Circle (Special)'));
  const after = applyActionWithTeamTriggers(state, move, byPair, [move]);
  for (const b of builds) assert.equal(after.pairStates[b.pair.id]!.physicalMovesUpNext, 1);
  assert.equal(after.pairStates[lucas.pair.id]!.specialMovesUpNext, 1);
  assert.equal(after.pairStates[builds[0]!.pair.id]!.specialMovesUpNext, 3); // Dawn's parent keeps its +2 self reaction.
  const entry = applyTeamEntryMechanics(state, builds.map(b => ({ pairId: b.pair.id, themes: b.pair.teamSkills.map(t => t.theme), mechanics: [...byPair.get(b.pair.id)!] })));
  // Three entry Circles and two Zones: five team boosts, plus Drayton's special boost.
  assert.equal(entry.pairStates[lucas.pair.id]!.physicalMovesUpNext, 5);
  assert.equal(entry.pairStates[lucas.pair.id]!.specialMovesUpNext, 6);
  assert.equal(entry.pairStates[builds[0]!.pair.id]!.specialMovesUpNext, 10); // Plus Dawn's three +2 self reactions, capped at ten.
  assert.equal(entry.pairStates[lucas.pair.id]!.defenseRank, 6); // +4 innate and +2 ML5 grid parent.
  assert.ok(entry.fields.some(f => f.id === 'Dragon Zone' && f.variant === 'ex'));
  assert.ok(entry.fields.some(f => f.id === 'Sinnoh Circle (Defensive)'));
});

test('Mind Games affects successful attack targets only, clamps ranks, preserves sibling debuffs and increases later special damage', () => {
  assert.ok(mindCell);
  // Real neighboring tiles connect the center to Mind Games without selecting
  // additional passives: Speed, Sp. Atk and two Dragon Breath power tiles.
  const selectedGridCellIds = [1016291008, 1016291009, 1016291012, 1016291014, mindCell.cellId];
  const gridValidation = validateGridSelection(lucas.pair, selectedGridCellIds, lucas.moveLevel);
  assert.deepEqual(gridValidation, { valid: true, energy: 18, errors: [] });
  const selectedBuilds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [
    builds[0]!,
    { ...lucas, selectedGridCellIds },
    builds[2]!,
  ];
  const selected = mechanicsForBuild(selectedBuilds[1]!, lookup).filter(m => m.kind === 'attack-success-target-stat');
  const sibling: TypedMechanic = { kind: 'attack-success-target-stat', stat: 'defense', ranks: -1, condition: { kind: 'always' } };
  const byPair = new Map([[lucas.pair.id, [...selected, sibling]]]);
  const move: PlannerAction = { ...action(lucas.pair.id), id: '6223', kind: 'move', damageCategory: 'special' };
  const state = { ...initialBattleState(builds.map(b => b.pair.id)), enforceGauge: false };
  const target = { targetId: 'enemy', statRanks: { specialDefense: 0, defense: 0 }, typeRebuffRanks: {} };
  const hit = applyActionWithTeamTriggers(state, move, byPair, [move], [target, { ...target, targetId: 'miss', successful: false }]);
  assert.equal(hit.opponentStatRanks!.enemy!.specialDefense, -1);
  assert.equal(hit.opponentStatRanks!.enemy!.defense, -1);
  assert.equal(hit.opponentStatRanks!.miss!.specialDefense, 0);
  const otherMove = { ...move, id: '42' };
  assert.equal(applyActionWithTeamTriggers(state, otherMove, byPair, [otherMove], target).opponentStatRanks!.enemy!.specialDefense, 0);
  const inactive = new Map([[lucas.pair.id, mechanicsForBuild(lucas, lookup).filter(m => m.kind === 'attack-success-target-stat')]]);
  assert.equal(applyActionWithTeamTriggers(state, move, inactive, [move], target).opponentStatRanks!.enemy!.specialDefense, 0);
  const nonAttacks: PlannerAction[] = [
    { ...move, successful: false },
    { ...move, kind: 'sync' },
    { ...action(lucas.pair.id), id: '42' },
  ];
  for (const wrong of nonAttacks) {
    const ready = { ...state, syncCountdown: 0 };
    assert.equal(applyActionWithTeamTriggers(ready, wrong, byPair, [wrong], target).opponentStatRanks!.enemy!.specialDefense, 0);
  }
  const capped = applyActionWithTeamTriggers(state, move, byPair, [move], { ...target, statRanks: { specialDefense: -6 } });
  assert.equal(capped.opponentStatRanks!.enemy!.specialDefense, -6);
  const bound = new Map([[lucas.pair.id, mind.map(m => ({ ...m, moveId: 77 }))]]);
  assert.equal(applyActionWithTeamTriggers(state, move, bound, [move], target).opponentStatRanks!.enemy!.specialDefense, 0);
  const context: ActionDamageContext = { builds: selectedBuilds, mechanics: { passives: new Map(), gridAbilities: new Map() }, weaknessTypeId: 15, opponentCount: 1,
    enemy: { defense: 200, specialDefense: 200, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, conditions: [] } };
  const special = actionsForBuilds(selectedBuilds).find(a => a.actorPairId === lucas.pair.id && a.damageCategory === 'special')!;
  assert.ok(special);
  assert.deepEqual(evaluateActionDamage(hit, special, context), evaluateActionDamage(state, special, { ...context, enemy: { ...context.enemy, defenseRank: -1, specialDefenseRank: -1 } }));
  assert.ok(evaluateActionDamage(hit, special, context)!.scoreRolls.at(-1)!.damage > evaluateActionDamage(state, special, context)!.scoreRolls.at(-1)!.damage);
});
