import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import type { ResolvedPassiveText, TypedMechanic } from '../src/domain/mechanics.js';
import type { PlannerAction, PlannerBattleState } from '../src/domain/battle-state.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { resolvePassiveMechanics } from '../src/engine/resolve-passives.js';
import { mechanicsForBuild } from '../src/engine/pair-mechanics.js';
import { advanceBattleTime, applyActionWithTeamTriggers, applyOpponentAction, initialBattleState } from '../src/engine/battle-state.js';
import { actionsForBuilds, evaluateActionDamage, type ActionDamageContext } from '../src/engine/action-damage.js';

// Descriptions are game-rule evidence. PoMaTools models 18117209, 19071809,
// 21011201 are absent, not numeric coefficient evidence:
// https://pomatools.site/data/generated_passive_models.json
// SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
const records: ResolvedPassiveText[] = [
  { id: 18117209, name: 'Move: MG \u21912 9', description: 'Charges the user\u2019s move gauge by two when its move is successful.', childIds: [] },
  { id: 19071809, name: 'Move: Sinnoh C (Spec) on Field 9', description: 'Applies Sinnoh Circle (Special) to the allied field of play when the user\u2019s move is successful.', childIds: [] },
  { id: 21011201, name: 'Circle: Team Crit Immunity', description: 'Protects all allied sync pairs against critical hits when a circle applies to the allied field of play.', childIds: [] },
];
const gauge: TypedMechanic = { kind: 'move-gauge-refresh', trigger: 'move-success', target: 'self', chance: 1, amount: 2 };
const circle: TypedMechanic = { kind: 'move-success-field', field: { kind: 'circle', id: 'Sinnoh Circle (Special)' } };
const immunity: TypedMechanic = { kind: 'critical-immunity', target: 'all-allies', condition: { kind: 'allied-circle-active' } };
const action: PlannerAction = { id: '29', label: 'Move', actorPairId: 'owner', kind: 'move', gaugeCost: 3, effects: [] };
const run = (mechanics: TypedMechanic[], change: Partial<PlannerAction> = {}, state = initialBattleState(['owner', 'ally'])) => {
  const move = { ...action, ...change };
  return applyActionWithTeamTriggers(state, move, new Map([['owner', mechanics]]), [move]);
};

test('all three full descriptions decode and validate without relying on names', () => {
  for (const [index, mechanic] of [gauge, circle, immunity].entries()) {
    const record = records[index]!;
    assert.deepEqual(decodeKnownDamagePassive(record), [mechanic]);
    assert.deepEqual(decodeKnownDamagePassive({ ...record, name: 'Renamed', description: record.description.replaceAll('\u2019', "'") }), [mechanic]);
    assert.deepEqual(parseMechanicList(JSON.stringify([mechanic])), [mechanic]);
    for (const change of [
      { description: record.description + ' Raises the user\u2019s Speed by one stat rank.' },
      { childIds: [123] },
      { description: record.description.replace('successful', 'used').replace('a circle applies', 'a zone applies') },
    ]) assert.ok(decodeKnownDamagePassive({ ...record, ...change }).some(m => m.kind === 'unsupported'));
  }
  for (const [word, amount] of [['one', 1], ['three', 3], ['six', 6], ['4', 4]] as const)
    assert.deepEqual(decodeKnownDamagePassive({ ...records[0]!, description: records[0]!.description.replace('two', word) }), [{ ...gauge, amount }]);
  for (const text of [records[0]!.description.replace('two', 'seven'), records[0]!.description.replace('its move', 'its sync move'),
    records[1]!.description.replace('allied', 'opposing'), records[1]!.description.replace('Special', 'Unknown'),
    records[2]!.description.replace('all allied sync pairs', 'the user')])
    assert.equal(decodeKnownDamagePassive({ ...records[0]!, description: text })[0]?.kind, 'unsupported');
  for (const invalid of [{ ...circle, field: { kind: 'circle', id: 'Unknown' } },
    { ...circle, moveId: 0 }, { ...immunity, target: 'self' }, { ...immunity, condition: { kind: 'always' } },
    { ...immunity, extra: true }]) assert.throws(() => parseMechanicList(JSON.stringify([invalid])));
});

test('guaranteed gauge runs automatically once, caps, repeats and preserves chance selection and binding', () => {
  assert.equal(run([gauge]).moveGauge, 5);
  assert.equal(run([gauge], { selectedOutcomeIds: ['29:gauge-refresh:0'] }).moveGauge, 5);
  assert.equal(run([gauge], { successful: false }).moveGauge, 3);
  assert.equal(run([gauge], { actorPairId: 'ally' }).moveGauge, 3);
  assert.equal(run([gauge], { kind: 'trainer-move', gaugeCost: 0 }).moveGauge, 6);
  assert.equal(run([gauge], { kind: 'sync', gaugeCost: 0 }, { ...initialBattleState(['owner', 'ally']), syncCountdown: 0 }).moveGauge, 6);
  assert.equal(run([gauge], {}, run([gauge])).moveGauge, 4);
  assert.equal(run([{ ...gauge, chance: 0.4 }]).moveGauge, 3);
  assert.equal(run([{ ...gauge, chance: 0.4 }], { selectedOutcomeIds: ['29:gauge-refresh:0'] }).moveGauge, 5);
  assert.equal(run([{ ...gauge, moveId: 30 }]).moveGauge, 3);
  assert.equal(run([{ ...gauge, moveId: 29 }], { id: '29@ally' }).moveGauge, 5);
});

test('successful circle applies to allies once and invokes the existing application reaction once', () => {
  const reaction: TypedMechanic = { kind: 'ally-circle-next', next: 'special', ranks: 1, target: 'self' };
  const move = { ...action, kind: 'trainer-move' as const, gaugeCost: 0 };
  const map = new Map<string, TypedMechanic[]>([['owner', [circle]], ['ally', [reaction]]]);
  const first = applyActionWithTeamTriggers(initialBattleState(['owner', 'ally']), move, map, [move]);
  assert.equal(first.fields.length, 1);
  assert.equal(first.fields[0]?.id, 'Sinnoh Circle (Special)');
  assert.equal(first.fields[0]?.side, 'allies');
  assert.equal(first.pairStates.ally?.specialMovesUpNext, 1);
  const again = applyActionWithTeamTriggers(first, move, map, [move]);
  assert.equal(again.fields.length, 1);
  assert.equal(again.pairStates.ally?.specialMovesUpNext, 2);
  assert.equal(run([circle], { successful: false }).fields.length, 0);
  assert.equal(run([circle], { actorPairId: 'ally' }).fields.length, 0);
  assert.equal(run([{ ...circle, moveId: 30 }]).fields.length, 0);
  assert.equal(run([{ ...circle, moveId: 29 }], { id: '29@ally' }).fields.length, 1);
});

test('team immunity selects explicit noncritical damage for every ally only while an allied circle is active', () => {
  const map = new Map<string, TypedMechanic[]>([['owner', [immunity, immunity]]]);
  const active = initialBattleState(['owner', 'ally']);
  active.fields.push({ kind: 'circle', id: 'Sinnoh Circle (Special)', side: 'allies', remainingActions: null,
    remainingDurationSeconds: 10 });
  const hit = (state: PlannerBattleState, targetPairId = 'ally', kind: 'move' | 'sync' | 'max' = 'move') =>
    applyOpponentAction(state, { actorTargetId: 'enemy', kind, damageCategory: 'special', targetPairId,
      baseDamage: 100, critical: true, criticalDamage: 170, otherAdditiveReduction: 0.2 }, map);
  for (const target of ['owner', 'ally']) for (const kind of ['move', 'sync', 'max'] as const) {
    assert.equal(hit(active, target, kind).damage, 80);
    assert.equal(hit(active, target, kind).critical, false);
  }
  assert.equal(hit(initialBattleState(['owner', 'ally'])).damage, 136);
  assert.equal(hit(advanceBattleTime(active, 11)).damage, 136);
  assert.equal(hit({ ...active, fields: active.fields.map(f => ({ ...f, side: 'opponents' })) }).damage, 136);
  assert.equal(hit({ ...active, fields: active.fields.map(f => ({ ...f, remainingActions: 0 })) }).critical, true);
  assert.equal(hit({ ...active, fields: active.fields.map(f => ({ ...f, id: 'Other Circle (Physical)' })) }).critical, false);
  const noncritical = applyOpponentAction(active, { actorTargetId: 'enemy', kind: 'move', damageCategory: 'physical', targetPairId: 'ally', baseDamage: 100 }, map);
  assert.equal(noncritical.damage, 100);
  assert.equal(noncritical.critical, false);
  assert.throws(() => applyOpponentAction(active, { actorTargetId: 'enemy', kind: 'move', targetPairId: 'ally', baseDamage: 100, critical: true }, map));
  assert.throws(() => applyOpponentAction(active, { actorTargetId: 'enemy', kind: 'move', critical: true, criticalDamage: 150 }, map));
});

test('real Dawn parent build resolves both children exactly once and preserves Dragon Zone and circle damage', async () => {
  const pairs = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')).pairs as StructuredPair[];
  const catalog = JSON.parse(await readFile(new URL('../data/normalized/mechanics-catalog.json', import.meta.url), 'utf8'));
  const gridAbilities = new Map<string, TypedMechanic>(catalog.gridAbilities.map((e: { abilityId: string; mechanic: TypedMechanic }) => [e.abilityId, e.mechanic]));
  const parent = catalog.passives.find((p: ResolvedPassiveText) => p.id === 19072101) as ResolvedPassiveText;
  assert.ok(parent);
  assert.deepEqual(parent.childIds, [19071901, 19071809]);
  assert.equal(parent.description.replaceAll('\u2019', "'"), ('Turns the field of play\u2019s zone into a Dragon Zone when the user\u2019s move is successful. (A Dragon Zone powers up Dragon-type attacks.) ' + records[1]!.description).replaceAll('\u2019', "'"));
  const passives = resolvePassiveMechanics([parent, ...parent.childIds.map(id => catalog.passives.find((p: ResolvedPassiveText) => p.id === id))]
    .map(p => ({ ...p, mechanics: decodeKnownDamagePassive(p) })));
  assert.deepEqual(passives.get(parent.id), [{ kind: 'move-success-field', field: { kind: 'zone', id: 'Dragon Zone' } }, circle]);
  const pair = structuredClone(pairs.find(p => p.id === '10116900000')!);
  assert.ok(pair);
  const cell = pair.grid.find(c => { const m = gridAbilities.get(c.abilityId); return (m?.kind === 'passive-reference' || m?.kind === 'additional-move-effect') && m.passiveSkillId === parent.id; });
  assert.ok(cell);
  const build = { pair, moveLevel: 5 as const, selectedGridCellIds: [cell.cellId], gear: { attack: 0, specialAttack: 0 } };
  const lucasPair = pairs.find(p => p.id === '10162900000');
  const draytonPair = pairs.find(p => p.trainerName === 'Drayton' && p.pokemonName === 'Archaludon');
  assert.ok(lucasPair);
  assert.ok(draytonPair);
  const lucasBuild = { pair: lucasPair, moveLevel: 5 as const, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  const draytonBuild = { pair: draytonPair, moveLevel: 5 as const, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  const mechanics = mechanicsForBuild(build, { gridAbilities, passives });
  assert.equal(mechanics.filter(m => m.kind === 'move-success-field').length, 2);
  assert.equal(cell.energyCost, 0);
  // Free tiles activate automatically; explicitly selecting one must not duplicate it.
  assert.deepEqual(mechanicsForBuild({ ...build, selectedGridCellIds: [] }, { gridAbilities, passives }), mechanics);
  assert.equal(mechanicsForBuild(build, { gridAbilities, passives: new Map() }).filter(m => m.kind === 'move-success-field').length, 0);
  const source = gridAbilities.get(cell.abilityId)!;
  const move = { ...action, actorPairId: pair.id, id: String(source.kind === 'additional-move-effect' ? source.moveId : 29), gaugeCost: 0 };
  const before = initialBattleState([pair.id, lucasPair.id, draytonPair.id]);
  const after = applyActionWithTeamTriggers(before, move, new Map([[pair.id, mechanics]]), [move]);
  assert.equal(after.fields.length, 2);
  assert.equal(after.fields.find(f => f.kind === 'zone')?.applications, 1);
  assert.equal(after.history.filter(h => h.startsWith('circle-applied:')).length, 1);
  assert.equal(applyActionWithTeamTriggers(before, { ...move, successful: false }, new Map([[pair.id, mechanics]]), [move]).fields.length, 0);
  // Controlled Dragon special moves isolate the parent's two field bonuses.
  pair.moves = pair.moves.map(m => ({ ...m, typeId: 15 }));
  const context: ActionDamageContext = { builds: [build, lucasBuild, draytonBuild], mechanics: { gridAbilities: new Map(), passives: new Map() }, weaknessTypeId: 0, opponentCount: 1,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, statReductionMitigation: 0.5 } };
  const attack = actionsForBuilds([build]).find(a => a.kind === 'move' && a.damageCategory === 'special');
  assert.ok(attack);
  const normal = evaluateActionDamage(before, attack, context)!;
  const boosted = evaluateActionDamage(after, attack, context)!;
  const zoneOnly = evaluateActionDamage({ ...after, fields: after.fields.filter(f => f.kind === 'zone') }, attack, context)!;
  assert.equal(zoneOnly.damage.environmentMultiplier, normal.damage.environmentMultiplier * 1.5);
  assert.ok(pair.teamSkills.some(s => s.theme === 'Sinnoh'));
  assert.ok(lucasPair.teamSkills.some(s => s.theme === 'Sinnoh'));
  assert.equal(draytonPair.teamSkills.some(s => s.theme === 'Sinnoh'), false);
  // Two Sinnoh pairs: a 30% circle bonus alongside the 50% Dragon Zone bonus.
  assert.ok(Math.abs(boosted.damage.environmentMultiplier - normal.damage.environmentMultiplier * 1.95) < 1e-9);
});

test('real family grid selections preserve move binding and inactive controls for Dawn and Lucas', async () => {
  const pairs = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')).pairs as StructuredPair[];
  const catalog = JSON.parse(await readFile(new URL('../data/normalized/mechanics-catalog.json', import.meta.url), 'utf8'));
  const gridAbilities = new Map<string, TypedMechanic>(catalog.gridAbilities.map((e: { abilityId: string; mechanic: TypedMechanic }) => [e.abilityId, e.mechanic]));
  for (const record of records) {
    const pair = pairs.find(p => p.id === (record.id === 21011201 ? '10162900000' : '10116900000'))!;
    const rootId = record.id === 19071809 ? 19072101 : record.id;
    const cell = pair.grid.find(c => { const m = gridAbilities.get(c.abilityId); return (m?.kind === 'passive-reference' || m?.kind === 'additional-move-effect') && m.passiveSkillId === rootId; });
    assert.ok(cell, record.name);
    const relevantIds = record.id === 19071809 ? [19072101, 19071901, 19071809] : [record.id];
    const passives = resolvePassiveMechanics(relevantIds.map(id => {
      const source = catalog.passives.find((p: ResolvedPassiveText) => p.id === id);
      assert.ok(source);
      return { ...source, mechanics: decodeKnownDamagePassive(source) };
    }));
    const lookup = { gridAbilities, passives };
    const build = { pair, moveLevel: 5 as const, selectedGridCellIds: [cell.cellId], gear: { attack: 0, specialAttack: 0 } };
    const mechanics = mechanicsForBuild(build, lookup);
    const isTarget = (m: TypedMechanic) => record.id === 19071809
      ? m.kind === 'move-success-field' && m.field.kind === 'circle'
      : m.kind === decodeKnownDamagePassive(record)[0]!.kind;
    assert.equal(mechanics.filter(isTarget).length, 1);
    const unselected = mechanicsForBuild({ ...build, selectedGridCellIds: [] }, lookup);
    if (cell.energyCost === 0) assert.deepEqual(unselected, mechanics);
    else assert.equal(unselected.filter(isTarget).length, 0);
    assert.equal(mechanicsForBuild(build, { gridAbilities, passives: new Map() }).filter(isTarget).length, 0);
    const grid = gridAbilities.get(cell.abilityId)!;
    const move = { ...action, actorPairId: pair.id, id: String(grid.kind === 'additional-move-effect' ? grid.moveId : 29) };
    const state = initialBattleState([pair.id]);
    const map = new Map([[pair.id, mechanics]]);
    const result = applyActionWithTeamTriggers(state, move, map, [move]);
    if (record.id === 18117209) assert.equal(result.moveGauge, 5);
    if (record.id === 19071809) assert.equal(result.fields.filter(f => f.kind === 'circle').length, 1);
    if (record.id === 21011201) {
      state.fields.push({ kind: 'circle', id: 'Sinnoh Circle (Special)', side: 'allies', remainingActions: null });
      assert.equal(applyOpponentAction(state, { actorTargetId: 'enemy', targetPairId: pair.id, kind: 'move', damageCategory: 'special', baseDamage: 100, critical: true, criticalDamage: 170 }, map).damage, 100);
    }
    if (grid.kind === 'additional-move-effect') {
      const wrong = { ...move, id: String(grid.moveId + 1) };
      const missed = applyActionWithTeamTriggers(state, wrong, map, [wrong]);
      if (record.id === 18117209) assert.equal(missed.moveGauge, 3);
      if (record.id === 19071809) assert.equal(missed.fields.length, 0);
    }
  }
});
