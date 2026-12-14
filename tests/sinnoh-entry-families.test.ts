import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ResolvedPassiveText, TypedMechanic } from '../src/domain/mechanics.js';
import type { PlannerAction } from '../src/domain/battle-state.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { mechanicsForBuild, mechanicsByTeam } from '../src/engine/pair-mechanics.js';
import { initialBattleState, applyTeamEntryMechanics, applyActionWithTeamTriggers, applyActionWithTriggers, applyOpponentAction, advanceBattleTime } from '../src/engine/battle-state.js';
import { resolveMovePowerMultiplier } from '../src/engine/move-power-multiplier.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { evaluateActionDamage, type ActionDamageContext } from '../src/engine/action-damage.js';

const shared = 'Powers up the moves and sync moves of all allied sync pairs by 20%. Reduces attack move and sync move damage taken by all allied sync pairs by 25%. The more allied sync pairs with the Sinnoh theme you have on your team, the higher these percentages are. (Each additional sync pair powers up moves and sync moves by 15% and reduces damage by 3%. The maximum power-up is 50%, and the maximum damage reduction is 31%.)';
const circleNext = 'Increases the user\u2019s Special Moves \u2191 Next effect by two ranks when an ally applies a circle to the allied field of play.';
const extension = 'Extends the duration of Sinnoh Circle (Defensive) when Sinnoh Circle (Defensive) is applied to the allied field of play.';
const defense = (ranks: 'two' | 'four') => 'Raises the Defense and Sp. Def of all allied sync pairs by ' + ranks + ' stat ranks the first time the user enters a battle each battle.';
const records: ResolvedPassiveText[] = [
  { id: 18020301, name: 'Dauntless', description: 'Sp. Atk cannot be lowered.', childIds: [] },
  { id: 28030401, name: 'Passive 28030401', description: '', childIds: [] },
  { id: 33011501, name: 'Debut: Dragon S-Tera', description: 'The user Sync Terastallizes into Dragon type the first time it enters a battle each battle.', childIds: [] },
  { id: 18126704, name: 'Debut: Team Defense \u2191 & Sp. Def \u2191 4', description: defense('four'), childIds: [] },
  { id: 18126702, name: 'Debut: Team Defense \u2191 & Sp. Def \u2191 2', description: defense('two'), childIds: [] },
  { id: 28041401, name: 'Sinnoh\u2019s Shining Pearl', description: shared + ' ' + circleNext, childIds: [28030401, 17097809] },
  { id: 28041501, name: 'Sinnoh\u2019s Unbreakable Brilliance', description: shared + ' ' + extension, childIds: [28030401, 19027905] },
  { id: 17097809, name: 'Ally Sets Circle: Special Boost \u21912 9', description: circleNext, childIds: [] },
  { id: 19027905, name: 'Sinnoh C (Defensive) Extension 5', description: extension, childIds: [] },
  { id: 99047201, name: 'Total Control of Time', description: 'Grants all of the following effects the first time the user enters a battle each battle: Turns the field of play\u2019s zone into an EX Dragon Zone. (An EX Dragon Zone powers up Dragon-type attacks.) Applies Sinnoh Circle (Defensive) to the allied field of play. Raises the Defense and Sp. Def of all allied sync pairs by four stat ranks.', childIds: [19070401, 19057101, 18126704] },
  { id: 99052401, name: 'Our World\u2019s Flowing Time', description: 'Reduces the user\u2019s sync move countdown by three the first time it enters a battle each battle. ' + defense('two'), childIds: [15010103, 18126702] },
  { id: 19070401, name: 'Debut: EX Dragon Zone', description: 'Turns the field of play\u2019s zone into an EX Dragon Zone the first time the user enters a battle each battle. (An EX Dragon Zone powers up Dragon-type attacks.)', childIds: [] },
  { id: 19057101, name: 'Debut: Sinnoh C (Def) on Field', description: 'Applies Sinnoh Circle (Defensive) to the allied field of play the first time the user enters a battle each battle.', childIds: [] },
  { id: 15010103, name: 'Head Start 3', description: 'Reduces the user\u2019s sync move countdown by three the first time it enters a battle each battle.', childIds: [] },
];
const decoded = (id: number) => decodeKnownDamagePassive(records.find(r => r.id === id)!);
const pairs = (JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] }).pairs;
const catalog = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));
// Exercise the actual loader's parent/child ownership, without relying on regeneration.
const directory = await mkdtemp(join(tmpdir(), 'battleplanner-sinnoh-'));
let familyLookup: Awaited<ReturnType<typeof loadMechanicsCatalog>>;
try {
  const filename = join(directory, 'mechanics.json');
  // Debut: Dragon S-Tera (33011501) is a mechanic spec now: keep the catalog's spec for it.
  await writeFile(filename, JSON.stringify({ passives: records.filter(r => r.id !== 33011501).map(r => ({ ...r, mechanics: decoded(r.id) })), gridAbilities: [] }));
  familyLookup = await loadMechanicsCatalog(filename);
} finally { await rm(directory, { recursive: true, force: true }); }
const lookup = { passives: new Map([...catalog.passives, ...familyLookup!.passives]), gridAbilities: catalog.gridAbilities };
const build = (id: string): PairBuildSelection => ({ pair: pairs.find(pair => pair.id === id)!, moveLevel: 5, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } });
const realBuilds: [PairBuildSelection, PairBuildSelection, PairBuildSelection] = [build('10116900000'), build('10162900000'), build('10360000000')];
const entry = (builds = realBuilds) => {
  const byPair = mechanicsByTeam(builds, lookup);
  const state = applyTeamEntryMechanics(initialBattleState(builds.map(b => b.pair.id)), builds.map(b => ({ pairId: b.pair.id, themes: b.pair.teamSkills.map(t => t.theme), mechanics: [...byPair.get(b.pair.id)!] })));
  return { state, byPair };
};
const action = (owner: string, effects: PlannerAction['effects'] = []): PlannerAction => ({ id: 'explicit', label: 'Explicit effect', actorPairId: owner, kind: 'trainer-move', gaugeCost: 0, effects });

test('the family records decode fully, preserve evidence scopes, and reject changed clauses', () => {
  // Debut: Dragon S-Tera moved to a mechanic spec (sync-terastallize + Tera form), like every other Sync Terastallize.
  assert.ok(decoded(33011501).every(m => m.kind === 'unsupported'));
  assert.ok(catalog.passives.get(33011501)!.some(m => m.kind === 'spec-rule'));
  for (const id of [18020301, 28030401, 18126704, 18126702]) {
    assert.ok(decoded(id).length);
    assert.ok(decoded(id).every(m => m.kind !== 'unsupported'));
    assert.deepEqual(parseMechanicList(JSON.stringify(decoded(id))), decoded(id));
    const record = records.find(r => r.id === id)!;
    assert.ok(decodeKnownDamagePassive({ ...record, description: record.description + ' Additional unknown effect.' }).some(m => m.kind === 'unsupported'));
  }
  assert.deepEqual(decoded(18020301), [{ kind: 'stat-lowering-immunity', stat: 'specialAttack', target: 'self' }]);
  assert.deepEqual(decoded(18126702), [{ kind: 'entry-team-stat', stat: 'defense', ranks: 2 }, { kind: 'entry-team-stat', stat: 'specialDefense', ranks: 2 }]);
  assert.deepEqual(decoded(18126704), [{ kind: 'entry-team-stat', stat: 'defense', ranks: 4 }, { kind: 'entry-team-stat', stat: 'specialDefense', ranks: 4 }]);
  assert.deepEqual(decoded(28030401), [
    { kind: 'team-scaled-damage-boost', scope: 'move-and-sync', theme: 'Sinnoh', base: 0.2, perAdditionalPair: 0.15, maximum: 0.5 },
    { kind: 'team-scaled-incoming-damage-reduction', scope: 'move-and-sync', theme: 'Sinnoh', base: 0.25, perAdditionalPair: 0.03, maximum: 0.31 },
  ]);
  assert.ok(decodeKnownDamagePassive({ id: 123, name: 'Unnamed', description: '', childIds: [] }).some(m => m.kind === 'unsupported'));
  for (const id of [28041401, 28041501, 99047201, 99052401]) {
    const record = records.find(r => r.id === id)!;
    assert.ok(decoded(id).every(m => m.kind !== 'unsupported'));
    assert.ok(decodeKnownDamagePassive({ ...record, description: record.description + ' Unknown clause.' }).some(m => m.kind === 'unsupported'));
  }
});

test('real Dawn and Lucas parent builds preserve every sibling without duplicate shared mechanics', () => {
  const dawn = mechanicsForBuild(realBuilds[0], lookup);
  const lucas = mechanicsForBuild(realBuilds[1], lookup);
  for (const mechanics of [dawn, lucas]) {
    assert.equal(mechanics.filter(m => m.kind === 'team-scaled-damage-boost' && m.theme === 'Sinnoh').length, 1);
    assert.equal(mechanics.filter(m => m.kind === 'team-scaled-incoming-damage-reduction').length, 1);
  }
  assert.equal(dawn.filter(m => m.kind === 'ally-circle-next').length, 1);
  assert.equal(lucas.filter(m => m.kind === 'field-duration-extension' && m.field === 'Sinnoh Circle (Defensive)').length, 1);
  // ML5 automatically activates Lucas's zero-energy +2 grid parent.
  // Use real ML4 builds to isolate the innate +4 parent without removing passives.
  const baseBuilds: typeof realBuilds = [
    { ...realBuilds[0], moveLevel: 4 }, { ...realBuilds[1], moveLevel: 4 }, realBuilds[2],
  ];
  const { state } = entry(baseBuilds);
  assert.equal(state.syncCountdown, 8); // Drayton's Paldea Rush contributes one.
  for (const [id, pair] of Object.entries(state.pairStates)) {
    assert.equal(pair.defenseRank, 4);
    assert.equal(pair.specialDefenseRank, 4);
    assert.equal(pair.criticalRateRank, id === '10360000000' ? 3 : 0);
  }
  assert.equal(state.fields.filter(f => f.id === 'Dragon Zone' && f.variant === 'ex').length, 1);
  assert.equal(state.fields.filter(f => f.id === 'Sinnoh Circle (Defensive)').length, 1);
  assert.equal(state.fields.find(f => f.id === 'Sinnoh Circle (Defensive)')!.extensionSeconds, 50);
  // Dawn and Lucas set Sinnoh Circles; Drayton's entry Sync Tera sets Paldea Circle.
  assert.equal(state.history.filter(item => item.startsWith('circle-applied:')).length, 3);
  // Three Circles and two Zones grant team boosts, plus Drayton's one SMUN.
  // Dawn receives three additional +2 self reactions, capped at ten.
  assert.equal(state.pairStates[realBuilds[0].pair.id]!.specialMovesUpNext, 10);
  assert.equal(state.pairStates[realBuilds[1].pair.id]!.specialMovesUpNext, 6);
});

test('real Lucas grid parent retains Head Start 3 and two defensive ranks, each exactly once', () => {
  const lucas = realBuilds[1];
  const node = lucas.pair.grid.find(node => {
    const m = lookup.gridAbilities.get(node.abilityId);
    return m?.kind === 'passive-reference' && m.passiveSkillId === 99052401;
  });
  assert.ok(node, 'Our World\u2019s Flowing Time grid node exists on the real Lucas build');
  assert.equal(node.energyCost, 0);
  assert.equal(node.requiredMoveLevel, 5);
  const locked = mechanicsForBuild({ ...lucas, moveLevel: 4, selectedGridCellIds: [node.cellId] }, lookup);
  assert.equal(locked.filter(m => m.kind === 'entry-team-stat' && m.ranks === 2).length, 0);
  const automatic = mechanicsForBuild({ ...lucas, selectedGridCellIds: [] }, lookup);
  const gridBuild = { ...lucas, selectedGridCellIds: [node.cellId] };
  const builds: typeof realBuilds = [{ ...realBuilds[0], moveLevel: 4 }, gridBuild, realBuilds[2]];
  const mechanics = mechanicsForBuild(gridBuild, lookup);
  assert.deepEqual(mechanics, automatic); // Explicit selection cannot duplicate a free tile.
  assert.equal(mechanics.filter(m => m.kind === 'countdown-reduction' && m.ranks === 3 && m.trigger === 'entry').length, 1);
  for (const stat of ['defense', 'specialDefense'] as const) {
    assert.equal(mechanics.filter(m => m.kind === 'entry-team-stat' && m.stat === stat && m.ranks === 2).length, 1);
    assert.equal(mechanics.filter(m => m.kind === 'entry-team-stat' && m.stat === stat && m.ranks === 4).length, 1);
  }
  const { state } = entry(builds);
  assert.equal(state.syncCountdown, 5); // Nine minus Lucas's three and Paldea Rush's one.
  for (const pair of Object.values(state.pairStates)) { assert.equal(pair.defenseRank, 6); assert.equal(pair.specialDefenseRank, 6); }
  assert.equal(state.pairStates[builds[0].pair.id]!.specialMovesUpNext, 10);
  assert.equal(state.pairStates[builds[1].pair.id]!.specialMovesUpNext, 6);

  // Isolate this real Lucas build's contributions without other owners' entry skills.
  // Starting below zero prevents the six-rank cap from hiding duplicate stat boosts.
  const initial = initialBattleState(builds.map(b => b.pair.id));
  for (const pair of Object.values(initial.pairStates)) { pair.defenseRank = -2; pair.specialDefenseRank = -2; }
  const lucasEntry = [{ pairId: lucas.pair.id, themes: lucas.pair.teamSkills.map(t => t.theme), mechanics }];
  const first = applyTeamEntryMechanics(initial, lucasEntry);
  assert.equal(first.syncCountdown, 6);
  for (const pair of Object.values(first.pairStates)) { assert.equal(pair.defenseRank, 4); assert.equal(pair.specialDefenseRank, 4); }
  const again = applyTeamEntryMechanics(first, lucasEntry);
  assert.equal(again.syncCountdown, 6);
  for (const pair of Object.values(again.pairStates)) { assert.equal(pair.defenseRank, 4); assert.equal(pair.specialDefenseRank, 4); }
  assert.equal(again.history.filter(item => item.startsWith('circle-applied:')).length, 1);
});

test('Dauntless protects only owner Sp. Atk, preserves increases and does not mutate prior state', () => {
  const byPair = new Map<string, TypedMechanic[]>([['owner', decoded(18020301)], ['other', []]]);
  const before = initialBattleState(['owner', 'other']);
  before.pairStates.owner!.specialAttackRank = 3;
  const after = applyActionWithTeamTriggers(before, action('other', [
    { kind: 'raise-stat', stat: 'specialAttack', ranks: -2, target: 'all-allies' },
    { kind: 'raise-stat', stat: 'attack', ranks: -2, target: 'all-allies' },
  ]), byPair, []);
  assert.equal(after.pairStates.owner!.specialAttackRank, 3);
  assert.equal(after.pairStates.other!.specialAttackRank, -2);
  assert.equal(after.pairStates.owner!.attackRank, -2);
  assert.equal(before.pairStates.other!.specialAttackRank, 0);
  const raised = applyActionWithTeamTriggers(after, action('owner', [{ kind: 'raise-stat', stat: 'specialAttack', ranks: 2, target: 'self' }]), byPair, []);
  assert.equal(raised.pairStates.owner!.specialAttackRank, 5);
  const unprotected = applyActionWithTeamTriggers(initialBattleState(['owner']), action('owner', [{ kind: 'raise-stat', stat: 'specialAttack', ranks: -1, target: 'self' }]), new Map(), []);
  assert.equal(unprotected.pairStates.owner!.specialAttackRank, -1);
});

test('real Dauntless grid selections expose the immunity on Dawn and Drayton', () => {
  for (const b of [realBuilds[0], realBuilds[2]]) {
    const node = b.pair.grid.find(node => { const m = lookup.gridAbilities.get(node.abilityId); return m?.kind === 'passive-reference' && m.passiveSkillId === 18020301; });
    assert.ok(node, b.pair.displayName + ': Dauntless grid node');
    const mechanics = mechanicsForBuild({ ...b, selectedGridCellIds: [node.cellId] }, lookup);
    assert.equal(mechanics.filter(m => m.kind === 'stat-lowering-immunity').length, 1);
  }
});

const legacyTera: TypedMechanic[] = [{ kind: 'entry-type-move-multiplier', typeId: 15, multiplier: 1.5 }];
test('Dragon S-Tera multiplies Dragon ordinary moves independently, excludes sync/max/other types, and persists', () => {
  const tera = legacyTera;
  assert.equal(resolveMovePowerMultiplier(tera, false, 15), 1.5);
  assert.equal(resolveMovePowerMultiplier(tera, true, 15), 1);
  assert.equal(resolveMovePowerMultiplier(tera, false, 15, true), 1);
  assert.equal(resolveMovePowerMultiplier(tera, false, 17), 1);
  assert.equal(resolveMovePowerMultiplier([], false, 15), 1);
  assert.ok(Math.abs(resolveMovePowerMultiplier([...tera, { kind: 'move-power-multiplier', multiplier: 1.9 }], false, 15) - 2.85) < 1e-12);
  // Real Drayton: Debut: Dragon S-Tera now Sync Terastallizes him into his Tera form on entry (state-driven ×1.5).
  const { state, byPair } = entry();
  const owner = realBuilds[2].pair.id;
  assert.equal(state.pairStates[owner]!.syncTeraTypeId, 15);
  assert.equal(state.pairStates[owner]!.form, 'Archaludon Tera Type: Dragon');
  const after = applyActionWithTeamTriggers(state, action(owner), byPair, []);
  assert.equal(after.pairStates[owner]!.syncTeraTypeId, 15);
  assert.equal(after.pairStates[owner]!.transformed, state.pairStates[owner]!.transformed);
});

test('Sinnoh incoming reductions cover all allies and move/sync only at one, two, and three pairs', () => {
  for (const [count, reduction, damage] of [[1, 0.25, 750], [2, 0.28, 720], [3, 0.31, 690]] as const) {
    const ids = ['owner', 'ally', 'other'];
    const state = applyTeamEntryMechanics(initialBattleState(ids), ids.map((id, i) => ({ pairId: id, themes: i < count ? ['Sinnoh', 'Sinnoh'] : [], mechanics: id === 'owner' ? decoded(28030401) : [] })));
    const byPair = new Map<string, TypedMechanic[]>(ids.map(id => [id, id === 'owner' ? decoded(28030401) : []]));
    for (const kind of ['move', 'sync'] as const) for (const targetPairId of ids) {
      const result = applyOpponentAction(state, { actorTargetId: 'enemy', kind, damageCategory: 'special', targetPairId, baseDamage: 1000 }, byPair);
      assert.ok(Math.abs(result.additiveReduction - reduction) < 1e-12);
      assert.equal(result.damage, damage);
    }
    assert.equal(applyOpponentAction(state, { actorTargetId: 'enemy', kind: 'max', damageCategory: 'special', targetPairId: 'ally', baseDamage: 1000 }, byPair).damage, 1000);
    assert.equal(applyOpponentAction(state, { actorTargetId: 'enemy', kind: 'move', successful: false, damageCategory: 'special', targetPairId: 'ally', baseDamage: 1000 }, byPair).additiveReduction, 0);
  }
});

test('allied circle applications grant the Dawn owner two ranks once and preserve extension parameters', () => {
  const byPair = new Map<string, TypedMechanic[]>([['owner', decoded(28041401)], ['ally', decoded(28041501)]]);
  const before = initialBattleState(['owner', 'ally']);
  const circle: PlannerAction['effects'][number] = { kind: 'apply-field', field: { kind: 'circle', id: 'Sinnoh Circle (Defensive)', side: 'allies', remainingActions: null, baseDurationSeconds: 60 } };
  const after = applyActionWithTeamTriggers(before, action('ally', [circle]), byPair, []);
  assert.equal(after.pairStates.owner!.specialMovesUpNext, 2);
  assert.equal(after.pairStates.ally!.specialMovesUpNext, 0);
  assert.equal(after.fields[0]!.remainingDurationSeconds, 110); // Explicit 60-second input + user-confirmed 50-second extension.
  const again = applyActionWithTeamTriggers(after, action('ally', [circle]), byPair, []);
  assert.equal(again.pairStates.owner!.specialMovesUpNext, 4);
  const noApplication = applyActionWithTeamTriggers(again, action('ally'), byPair, []);
  assert.equal(noApplication.pairStates.owner!.specialMovesUpNext, 4);
  const hostile = applyActionWithTeamTriggers(before, action('ally', [{ ...circle, field: { ...circle.field, side: 'opponents' } }]), byPair, []);
  assert.equal(hostile.pairStates.owner!.specialMovesUpNext, 0);
  assert.equal(hostile.fields[0]!.remainingDurationSeconds, 60);
  assert.equal(advanceBattleTime(after, 109).fields[0]!.remainingDurationSeconds, 1);
  assert.equal(advanceBattleTime(after, 110).fields.length, 0);
  const standalone = applyActionWithTriggers(before, action('owner', [circle]), decoded(28041401));
  assert.equal(standalone.pairStates.owner!.specialMovesUpNext, 2);
  const firstUse = applyActionWithTeamTriggers(before, { ...action('ally'), maximumUses: 2, firstUseEffects: [circle] }, byPair, []);
  assert.equal(firstUse.pairStates.owner!.specialMovesUpNext, 2);
  const secondUse = applyActionWithTeamTriggers(firstUse, { ...action('ally'), maximumUses: 2, firstUseEffects: [circle] }, byPair, []);
  assert.equal(secondUse.pairStates.owner!.specialMovesUpNext, 2);
});

test('Sinnoh outgoing power and Tera reach action damage with exact independent numerical expectations', () => {
  for (const [count, expected] of [[1, 120], [2, 135], [3, 150]] as const) for (const kind of ['move', 'sync', 'max'] as const) {
    const builds = realBuilds.map((b, i) => ({ ...b, moveLevel: 1 as const, pair: { ...b.pair,
      passiveSkillIds: i === 0 ? [28041401] : [],
      teamSkills: i < count ? [{ id: 1, themeId: 1, theme: 'Sinnoh', group: 'category' as const }] : [],
      moves: [{ ...b.pair.moves.find(m => m.category === 'Special' || m.category === 'Physical')!, id: 900001, name: 'Numerical move', description: '', basePower: 100, typeId: 15, group: kind === 'max' ? 'Max' : 'Move' }],
      syncMove: { ...b.pair.syncMove!, id: 900002, name: 'Numerical sync', description: '', basePower: 100, typeId: 15 },
    } })) as typeof realBuilds;
    const context: ActionDamageContext = { builds, mechanics: lookup, weaknessTypeId: 1, opponentCount: 1,
      enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, statReductionMitigation: 0 } };
    const state = initialBattleState(builds.map(b => b.pair.id));
    const attack: PlannerAction = { id: String(kind === 'sync' ? 900002 : 900001), label: 'Numerical attack', actorPairId: builds[2].pair.id, kind, damageCategory: 'special', gaugeCost: 0, effects: [] };
    assert.equal(evaluateActionDamage(state, attack, context)!.damage.movePower, kind === 'max' ? 100 : expected);
    // Same Dragon move with owner Tera (battle state from Debut: Dragon S-Tera): additive Sinnoh power is multiplied afterward.
    const tera = structuredClone(state);
    tera.pairStates[builds[2].pair.id]!.syncTeraTypeId = 15;
    assert.equal(evaluateActionDamage(tera, attack, context)!.damage.movePower, kind === 'move' ? Math.floor(expected * 1.5) : kind === 'max' ? 100 : expected);
  }
});

test('new mechanic validation rejects invalid coefficients, scopes, targeting and ranks', () => {
  for (const m of [
    { ...legacyTera[0], multiplier: 0 },
    { ...legacyTera[0], typeId: 19 },
    { ...decoded(28030401)[1], maximum: 1.1 },
    { ...decoded(28030401)[1], scope: 'max' },
    { ...decoded(18020301)[0], target: 'all-allies' },
    { ...decoded(18126702)[0], ranks: 7 },
    { ...decoded(17097809)[0], target: 'opponents' }, // Team recipients are now supported; opponents remain invalid.
  ]) assert.throws(() => parseMechanicList(JSON.stringify([m])));
});


test('defensive entry ranks reach replay damage conditions independently of Sp. Atk', () => {
  for (const stat of ['defense', 'specialDefense'] as const) {
    const builds = realBuilds.map((b, i) => ({ ...b, moveLevel: 1 as const, pair: { ...b.pair,
      passiveSkillIds: i === 0 ? [18126704, 900099] : [],
      moves: [{ ...b.pair.moves.find(m => m.category === 'Special' || m.category === 'Physical')!, id: 900003, name: 'Rank test', description: '', basePower: 100 }],
    } })) as typeof realBuilds;
    const rankLookup = { ...lookup, passives: new Map(lookup.passives) };
    rankLookup.passives.set(900099, [{ kind: 'damage-boost', scope: 'move', additive: 0.4, condition: { kind: 'stat-rank', subject: 'user', stat, direction: 'raised' } }]);
    const context: ActionDamageContext = { builds, mechanics: rankLookup, weaknessTypeId: 1, opponentCount: 1,
      enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, statReductionMitigation: 0 } };
    const before = initialBattleState(builds.map(b => b.pair.id));
    before.pairStates[builds[0].pair.id]!.specialAttackRank = 5;
    const attack: PlannerAction = { id: '900003', label: 'Rank test', actorPairId: builds[0].pair.id, kind: 'move', damageCategory: 'special', gaugeCost: 0, effects: [] };
    assert.equal(evaluateActionDamage(before, attack, context)!.damage.movePower, 100);
    const byPair = mechanicsByTeam(builds, rankLookup);
    const after = applyTeamEntryMechanics(before, builds.map(b => ({ pairId: b.pair.id, themes: [], mechanics: [...byPair.get(b.pair.id)!] })));
    assert.equal(evaluateActionDamage(after, attack, context)!.damage.movePower, 140);
  }
});
