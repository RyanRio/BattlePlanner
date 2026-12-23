import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { PlannerAction } from '../src/domain/battle-state.js';
import type { MechanicSpec } from '../src/domain/mechanic-spec.js';
import { specTypedMechanics } from '../src/domain/mechanic-spec.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { applyActionWithTeamTriggers, applyTeamEntryMechanics, initialBattleState } from '../src/engine/battle-state.js';
import { pairInForm } from '../src/engine/forms.js';
import { mechanicsByTeam } from '../src/engine/pair-mechanics.js';
import { buildStats, formStatBonus } from '../src/engine/stats.js';

const rule = (id: number, rule: unknown): TypedMechanic[] => specTypedMechanics({ schema: 'battleplanner.mechanic-spec.v1', family: `f${id}`,
  passives: [{ id, name: 'x', text: 'x.' }], clauses: [{ quote: 'x.', rule: rule as never }], questions: [],
  provenance: { author: 'user', createdAt: '2026-12-14' } } as MechanicSpec).get(id)!;
const next = (n: string) => ({ kind: 'trigger', on: { kind: 'move-used', by: 'self', requiresSuccess: false }, when: [],
  effects: [{ kind: 'grant-next', next: n, ranks: { source: 'text', value: 1 }, target: 'self' }] });

async function fixture(forms: NonNullable<StructuredPair['forms']>, baseForm: string, passives: Map<number, TypedMechanic[]>) {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const original = data.pairs.find((p) => p.syncMove && p.moves.length)!;
  const pair: StructuredPair = { ...original, id: 'owner', passiveSkillIds: [1], grid: [], forms, baseForm };
  delete pair.superawakening;
  const build: PairBuildSelection = { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  const ally: PairBuildSelection = { ...build, pair: { ...pair, id: 'ally', passiveSkillIds: [], forms: [] } };
  const team = mechanicsByTeam([build, ally], { gridAbilities: new Map(), passives });
  return { pair, team };
}
const move: PlannerAction = { id: '10', label: 'm', actorPairId: 'owner', kind: 'move', gaugeCost: 0, effects: [], damageCategory: 'physical', typeId: 3 };
const start = () => ({ ...initialBattleState(['owner', 'ally']), enforceGauge: false, syncCountdown: 0 });

test('Mega Evolution on the first sync switches to the Mega form’s passives', async () => {
  const { team } = await fixture([{ name: 'Base', kind: 'other', passiveSkillIds: [1] }, { name: 'Mega X', kind: 'mega', passiveSkillIds: [2] }], 'Base',
    new Map([[1, rule(1, next('physical'))], [2, rule(2, next('special'))]]));
  let state = applyActionWithTeamTriggers(start(), move, team, [], []);
  assert.deepEqual([state.pairStates.owner!.physicalMovesUpNext, state.pairStates.owner!.specialMovesUpNext], [1, 0]);
  state = applyActionWithTeamTriggers(state, { id: 's', label: 's', actorPairId: 'owner', kind: 'sync', gaugeCost: 0, effects: [], transformsActor: true }, team, [], []);
  assert.equal(state.pairStates.owner!.form, 'Mega X');
  state = applyActionWithTeamTriggers(state, move, team, [], []);
  assert.equal(state.pairStates.owner!.specialMovesUpNext, 1, 'the Mega form’s passive reacts now');
  assert.equal(state.pairStates.owner!.physicalMovesUpNext, 0, 'the base passive is gone (the move used the old Next)');
});

test('change-form on entry, then the new form’s form-changed passives react (Prepare for Battle)', async () => {
  const toTerastal = rule(1, { kind: 'trigger', on: { kind: 'entry' }, when: [], limit: { perBattle: 1 }, effects: [{ kind: 'change-form', form: 'Terastal' }] });
  const onChange = rule(2, { kind: 'trigger', on: { kind: 'form-changed', to: 'tera' }, when: [], effects: [{ kind: 'reduce-sync-countdown', ranks: { source: 'text', value: 2 } }] });
  const { team } = await fixture([{ name: 'Normal', kind: 'other', passiveSkillIds: [1] }, { name: 'Terastal', kind: 'tera', passiveSkillIds: [2] }], 'Normal',
    new Map([[1, toTerastal], [2, onChange]]));
  const state = applyTeamEntryMechanics({ ...initialBattleState(['owner', 'ally']), syncCountdown: 9 },
    [...team].map(([pairId, mechanics]) => ({ pairId, themes: [], mechanics: [...mechanics] })), []);
  assert.equal(state.pairStates.owner!.form, 'Terastal');
  assert.equal(state.syncCountdown, 7);
});

test('Greninja swaps form just before a move of the other type, back and forth', async () => {
  const toWater = rule(1, { kind: 'modifier', holder: 'self', while: [], modifier: { kind: 'swap-form-before-move-type', type: 'Water' } });
  const toDark = rule(2, { kind: 'modifier', holder: 'self', while: [], modifier: { kind: 'swap-form-before-move-type', type: 'Dark' } });
  const { team } = await fixture([{ name: 'G Sync Move: Dark', kind: 'sync-variant', passiveSkillIds: [1] },
    { name: 'G Sync Move: Water', kind: 'sync-variant', passiveSkillIds: [2] }], 'G Sync Move: Dark', new Map([[1, toWater], [2, toDark]]));
  let state = applyActionWithTeamTriggers(start(), move, team, [], []);
  assert.equal(state.pairStates.owner!.form, 'G Sync Move: Water');
  state = applyActionWithTeamTriggers(state, { ...move, typeId: 3 }, team, [], []);
  assert.equal(state.pairStates.owner!.form, 'G Sync Move: Water', 'already Water');
  state = applyActionWithTeamTriggers(state, { ...move, typeId: 16 }, team, [], []);
  assert.equal(state.pairStates.owner!.form, 'G Sync Move: Dark');
});

test('Sync Terastallizing moves into the listed Tera form; form stats scale at every level', async () => {
  const tera = rule(1, { kind: 'trigger', on: { kind: 'sync-used', by: 'self' }, when: [], limit: { perBattle: 1 }, effects: [{ kind: 'sync-terastallize', type: 'Dragon' }] });
  const formBase = (await fixture([], '(base)', new Map([[1, []]]))).pair.stats.maxLevel;
  const { pair, team } = await fixture([{ name: '(base)', kind: 'other', passiveSkillIds: [1] },
    { name: 'X Tera Type: Dragon', kind: 'tera', passiveSkillIds: [2], stats: { maxLevel: { ...formBase, attack: Math.floor(formBase.attack * 1.2) } } }],
    '(base)', new Map([[1, tera], [2, []]]));
  const state = applyActionWithTeamTriggers(start(), { id: 's', label: 's', actorPairId: 'owner', kind: 'sync', gaugeCost: 0, effects: [] }, team, [], []);
  assert.deepEqual([state.pairStates.owner!.form, state.pairStates.owner!.syncTeraTypeId], ['X Tera Type: Dragon', 15]);
  const inTera = pairInForm(pair, 'X Tera Type: Dragon');
  assert.equal(inTera.stats.formScale?.attack, 120);
  assert.equal(inTera.stats.formScale?.speed, 100);
  for (const level of [150, 200]) {
    const withGear = buildStats(inTera, level, 20, true).attack + 40;
    assert.equal(withGear, buildStats(pair, level, 20, true).attack + 40, 'the bonuses are added to the base form’s stat');
    assert.equal(formStatBonus(inTera, 'attack', withGear), Math.floor(withGear * 1.2) - withGear, 'then the form scales the total, gear included');
  }
  const uneven = { ...pair, forms: [{ name: 'Y', kind: 'mega' as const, passiveSkillIds: [], stats: { maxLevel: { ...formBase, attack: 1 } } }] } as StructuredPair;
  assert.throws(() => pairInForm({ ...uneven, stats: { ...uneven.stats, maxLevel: { ...formBase, attack: 1000 } } }, 'Y'), /not a whole percentage/);
});

test('"When the user Sync Terastallizes" fires with or without a listed Tera form, once per passive', async () => {
  const tera = rule(1, { kind: 'trigger', on: { kind: 'sync-used', by: 'self' }, when: [], limit: { perBattle: 1 }, effects: [{ kind: 'sync-terastallize', type: 'Dragon' }] });
  const onTera = rule(3, { kind: 'trigger', on: { kind: 'form-changed', to: 'tera' }, when: [], effects: [{ kind: 'raise-stat', stat: 'specialAttack', ranks: { source: 'text', value: 4 }, target: 'self' }] });
  const sync: PlannerAction = { id: 's', label: 's', actorPairId: 'owner', kind: 'sync', gaugeCost: 0, effects: [] };
  // No Tera form: the base passive reacts.
  const plain = await fixture([], '(base)', new Map([[1, [...tera, ...onTera]]]));
  assert.equal(applyActionWithTeamTriggers(start(), sync, plain.team, [], []).pairStates.owner!.specialAttackRank, 4);
  // A Tera form holding the passive (Drayton's Life Strolling): it reacts once after the switch.
  const withForm = await fixture([{ name: '(base)', kind: 'other', passiveSkillIds: [1] }, { name: 'X Tera Type: Dragon', kind: 'tera', passiveSkillIds: [3] }],
    '(base)', new Map([[1, tera], [3, onTera]]));
  assert.equal(applyActionWithTeamTriggers(start(), sync, withForm.team, [], []).pairStates.owner!.specialAttackRank, 4);
});

test('real data: Brendan & Groudon becomes Primal Groudon on entry and Desolate Land of Myths fires', async () => {
  const { loadMechanicsCatalog } = await import('../src/engine/load-mechanics.js');
  const lookup = await loadMechanicsCatalog(new URL('../data/normalized/mechanics-catalog.json', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const groudon = data.pairs.find((p) => p.displayName === 'Brendan  (Champion) & Groudon')!;
  const others = data.pairs.filter((p) => !p.forms && p.syncMove).slice(0, 2);
  const builds = [groudon, ...others].map((pair): PairBuildSelection => ({ pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } }));
  const team = mechanicsByTeam(builds, lookup);
  const state = applyTeamEntryMechanics({ ...initialBattleState(builds.map((b) => b.pair.id)), syncCountdown: 9 },
    builds.map((b) => ({ pairId: b.pair.id, themes: [], mechanics: [...team.get(b.pair.id)!] })), [{ targetId: 'enemy', typeRebuffRanks: {} }]);
  const g = state.pairStates[groudon.id]!;
  assert.equal(g.form, 'Primal Groudon');
  assert.ok(g.attackRank >= 6, `Attack +6 (got ${g.attackRank})`);
  assert.ok(state.fields.some((f) => f.kind === 'weather' && f.id === 'sun' && f.variant === 'ex'), 'EX sun');
});

test('Stellar Tera: ordinary moves keep their type, get ×1.5, and both rebuffs multiply', async () => {
  const { evaluateAttack } = await import('../src/engine/scenario.js');
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const original = data.pairs.find((p) => p.syncMove && p.moves.some((m) => m.basePower > 0 && m.category !== 'Status'))!;
  const normal = { ...original.moves.find((m) => m.basePower > 0 && m.category !== 'Status')!, basePower: 100, description: null, typeId: 1, group: 'Move', tags: 'none' };
  const pair: StructuredPair = { ...original, passiveSkillIds: [], teamSkills: [], grid: [], moves: [normal], syncMove: { ...original.syncMove!, typeId: 1, basePower: 100, description: null } };
  delete pair.superawakening; delete pair.forms;
  const build: PairBuildSelection = { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  const run = (moveId: number, rebuffs: Record<number, number>, extra: Record<string, unknown> = {}) => evaluateAttack({ focal: build,
    partners: [{ ...build, pair: { ...pair, id: 'a' } }, { ...build, pair: { ...pair, id: 'b' } }], moveId,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: rebuffs },
    state: { attackRank: 0, specialAttackRank: 0, critical: false, syncBuffRanks: 0, weather: 'none', terrainTypeId: null, zoneTypeId: null,
      superEffective: true, superEffectiveUpNext: false, physicalMovesUpNext: 0, specialMovesUpNext: 0, syncMoveUpNext: 0, targetCount: 1, ignoreAoeDecay: false,
      syncTeraTypeId: 19, ...extra } }, { gridAbilities: new Map(), passives: new Map() }).damage;
  const d = run(normal.id, { 1: -2, 19: -1 });
  assert.equal(d.movePower, 150, 'Tera ×1.5');
  assert.ok(Math.abs(d.environmentMultiplier - 2 * 1.5 * 1.3) < 1e-9, 'super effective as Normal × Normal rebuff −2 × Stellar rebuff −1');
  assert.ok(Math.abs(run(normal.id, { 19: -1 }, { syncTeraTypeId: 5 }).environmentMultiplier - 2) < 1e-9, 'no Stellar rebuff without Stellar Tera');
  assert.equal(run(pair.syncMove!.id, { 19: -1 }).movePower, 100, 'the sync move is not a Tera move');
});
