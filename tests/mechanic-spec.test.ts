import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import type { PlannerAction } from '../src/domain/battle-state.js';
import { compileMechanicSpec, normalizeText, specTypedMechanics, validateMechanicSpec, type MechanicSpec } from '../src/domain/mechanic-spec.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { AttackScenario, PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { advanceBattleTime, applyActionWithTeamTriggers, applyHpChange, applyOpponentAction, recordMoveMaximums, applyTeamEntryMechanics, initialBattleState } from '../src/engine/battle-state.js';
import { decodeMoveBattleEffects } from '../src/engine/decode-move-effects.js';
import { enemyWithBattleRanks } from '../src/engine/action-damage.js';
import { effectiveProcChance, moveStatDropMultiplier } from '../src/engine/proc-chance.js';
import { multistrikeOf } from '../src/engine/multistrike.js';
import { evaluateAttack, type MechanicsLookup } from '../src/engine/scenario.js';

const specDir = new URL('../data/mechanics/specs/', import.meta.url);
const loadSpec = async (family: string) => JSON.parse(await readFile(new URL(`${family}.json`, specDir), 'utf8')) as MechanicSpec;
const compiled = (spec: MechanicSpec, passiveId: number): TypedMechanic[] => specTypedMechanics(spec).get(passiveId)!;

const base = (): MechanicSpec => ({
  schema: 'battleplanner.mechanic-spec.v1', family: 'fixture',
  passives: [
    { id: 1, name: 'Debut: Crit 1', text: 'Raises the user’s critical-hit rate by one rank the first time it enters a battle each battle.' },
    { id: 2, name: 'Debut: Crit 2', text: 'Raises the user’s critical-hit rate by two ranks the first time it enters a battle each battle.' },
  ],
  clauses: [{
    quote: "Raises the user's critical-hit rate by # rank",
    rule: { kind: 'trigger', on: { kind: 'entry' }, when: [], limit: { perBattle: 1 },
      effects: [{ kind: 'raise-stat', stat: 'criticalRate', ranks: { source: 'text', fromText: 0 }, target: 'self' }] },
  }, { quote: 'the first time it enters a battle each battle.', ignored: { category: 'status', reason: 'covered by limit' } }],
  questions: [], provenance: { author: 'claude', createdAt: '2026-12-03' },
});

test('every committed spec validates, is supported and compiles', async () => {
  const files = (await readdir(specDir)).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 3);
  for (const file of files) {
    const spec = JSON.parse(await readFile(new URL(file, specDir), 'utf8'));
    const result = validateMechanicSpec(spec);
    assert.deepEqual(result.errors, [], file);
    assert.equal(result.supported, true, file);
    assert.equal(spec.family, file.replace(/\.json$/, ''), 'file is named after its family');
    compileMechanicSpec(spec);
  }
});

test('a family shares one spec; numbers resolve per passive', () => {
  const rules = compileMechanicSpec(base());
  const ranks = (id: number) => { const item = rules.get(id)![0]!; assert.ok('rule' in item && item.rule.kind === 'trigger');
    const effect = item.rule.effects[0]!; assert.ok(effect.kind === 'raise-stat'); return effect.ranks; };
  assert.equal(ranks(1), 1);
  assert.equal(ranks(2), 2);
  const perRank = base();
  perRank.clauses[0]!.rule = { kind: 'modifier', holder: 'self', while: [],
    modifier: { kind: 'damage-boost', scope: 'move', amount: { source: 'rank-rule', perRank: 0.1 } } };
  const boost = compileMechanicSpec(perRank).get(2)![0]!;
  assert.ok('rule' in boost && boost.rule.kind === 'modifier' && boost.rule.modifier.kind === 'damage-boost');
  assert.equal(boost.rule.modifier.amount, 0.2);
});

test('the validator rejects anything it does not recognize or that leaves text uncovered', () => {
  const broken = (mutate: (spec: MechanicSpec & Record<string, any>) => void, pattern: RegExp) => {
    const spec = base() as MechanicSpec & Record<string, any>; mutate(spec);
    const result = validateMechanicSpec(spec);
    assert.equal(result.ok, false); assert.match(result.errors.join('\n'), pattern);
  };
  broken((s) => { (s.clauses[0]!.rule as any).effects[0].kind = 'raise-everything'; }, /unknown effect kind/);
  broken((s) => { (s.clauses[0]!.rule as any).effects[0].bonus = 1; }, /unknown field "bonus"/);
  broken((s) => { s.clauses.pop(); }, /not covered.*first time it enters/);
  broken((s) => { s.clauses[0]!.quote = 'Raises the target’s Attack'; }, /quote not found/);
  broken((s) => { (s.clauses[0]!.rule as any).effects[0].ranks = { source: 'pomatools', value: 1 }; }, /need a ref/);
  broken((s) => { (s.clauses[0]!.rule as any).effects[0].ranks = { source: 'text', value: 9 }; }, /out of range/);
  broken((s) => { (s.clauses[0]!.rule as any).effects[0] = { kind: 'lower-opponent-stat', stat: 'defense', ranks: { source: 'text', value: 1 }, target: 'attack-targets' }; },
    /opponent effects on entry or HP events need target all-opponents/);
  // Valid but not supported: open questions or a missing building block.
  const asked = base(); asked.questions = [{ question: 'Does it stack?' }];
  assert.deepEqual(validateMechanicSpec(asked), { ok: true, supported: false, errors: [] });
  assert.throws(() => compileMechanicSpec(asked), /not supported/);
  const needs = base(); needs.clauses[1] = { quote: needs.clauses[1]!.quote, needs: { block: 'x', why: 'y' } };
  assert.equal(validateMechanicSpec(needs).supported, false);
});

test('spec modifiers change damage only while their conditions hold', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const original = data.pairs.find((p) => p.syncMove && p.moves.some((m) => m.basePower > 0 && m.category !== 'Status'))!;
  const move = { ...original.moves.find((m) => m.basePower > 0 && m.category !== 'Status')!, basePower: 100, description: null };
  const solar = compiled(await loadSpec('4a70f0f2056d9dbd'), 16010409);
  const chase = compiled(await loadSpec('442ab98104279a73'), 13017403);
  const pair: StructuredPair = { ...original, passiveSkillIds: [16010409, 13017403], teamSkills: [], grid: [],
    moves: [move], syncMove: { ...original.syncMove!, basePower: 100, description: null } };
  delete pair.superawakening; delete pair.forms;
  const build: PairBuildSelection = { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  const partner = (id: string): PairBuildSelection => ({ ...build, pair: { ...pair, id, passiveSkillIds: [] } });
  const lookup: MechanicsLookup = { gridAbilities: new Map(), passives: new Map([[16010409, solar], [13017403, chase]]) };
  const power = (moveId: number, weather: AttackScenario['state']['weather'], speedRank: number) => {
    const result = evaluateAttack({ focal: build, partners: [partner('p1'), partner('p2')], moveId,
      enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, speedRank, typeRebuffRanks: {} },
      state: { attackRank: 0, specialAttackRank: 0, critical: false, syncBuffRanks: 0, weather, terrainTypeId: null, zoneTypeId: null,
        superEffective: false, superEffectiveUpNext: false, physicalMovesUpNext: 0, specialMovesUpNext: 0, syncMoveUpNext: 0,
        targetCount: 1, ignoreAoeDecay: false } }, lookup);
    assert.equal(result.exact, true);
    return result.damage.movePower;
  };
  assert.equal(power(pair.syncMove!.id, 'none', 0), 100);
  assert.equal(power(pair.syncMove!.id, 'sun', 0), 190, 'Solar Flare 9: +90% sync in sun (PoMaTools)');
  assert.equal(power(pair.syncMove!.id, 'rain', -1), 100, 'Chase Down boosts moves, not syncs');
  assert.equal(power(move.id, 'sun', 0), 100, 'Solar Flare does not boost moves');
  assert.equal(power(move.id, 'none', -1), 130, 'Chase Down 3: +30% moves when target Speed is lowered');
});

test('spec triggers fire on their event, respect the per-battle limit and reach all opponents', async () => {
  const ghost = compiled(await loadSpec('260a93b10d017880'), 17086801);
  const mechanics = new Map<string, readonly TypedMechanic[]>([['owner', ghost], ['ally', []]]);
  const sync = (actor: string): PlannerAction => ({ id: `sync-${actor}`, label: 'Sync', actorPairId: actor, kind: 'sync', gaugeCost: 0, effects: [] });
  const opponents = ['center', 'left', 'right'].map((targetId) => ({ targetId, weaknessTypeId: 14, typeRebuffRanks: {}, statRanks: {},
    successful: targetId === 'center' }));
  let state = { ...initialBattleState(['owner', 'ally']), syncCountdown: 0, enforceGauge: false };
  const ready = (s: typeof state) => ({ ...s, syncCountdown: 0 });
  state = applyActionWithTeamTriggers(state, sync('ally'), mechanics, [], opponents);
  assert.deepEqual(state.opponentRebuffRanks?.center, {}, "an ally's sync does not trigger the user's passive");
  state = applyActionWithTeamTriggers(ready(state), sync('owner'), mechanics, [], opponents);
  for (const id of ['center', 'left', 'right']) assert.equal(state.opponentRebuffRanks?.[id]?.[14], -1, `${id}: Ghost rebuff −1`);
  assert.ok(state.history.includes('spec:260a93b10d017880:owner'));
  state = applyActionWithTeamTriggers(ready(state), sync('owner'), mechanics, [], opponents);
  assert.equal(state.opponentRebuffRanks?.center?.[14], -1, 'first time each battle only');
  assert.throws(() => applyActionWithTeamTriggers({ ...initialBattleState(['owner', 'ally']), syncCountdown: 0, enforceGauge: false },
    sync('owner'), mechanics, []), /explicit opponent/);
});

test('entry triggers reach every supplied opponent once per battle', async () => {
  const ghost = compiled(await loadSpec('125c93d708848086'), 17086301);
  const team = [{ pairId: 'owner', themes: [], mechanics: ghost }];
  const opponents = ['center', 'left'].map((targetId) => ({ targetId, typeRebuffRanks: {}, statRanks: {} }));
  let state = applyTeamEntryMechanics(initialBattleState(['owner']), team, opponents);
  for (const id of ['center', 'left']) assert.equal(state.opponentRebuffRanks?.[id]?.[14], -1, `${id}: Ghost rebuff −1`);
  state = applyTeamEntryMechanics(state, team, opponents);
  assert.equal(state.opponentRebuffRanks?.center?.[14], -1, 'first time each battle only');
  assert.throws(() => applyTeamEntryMechanics(initialBattleState(['owner']), team), /explicit opponent/);
});

test('trainer-move triggers fire on the owner’s trainer move only', async () => {
  const dark = compiled(await loadSpec('1322c5b0ab85731c'), 19070601);
  const mechanics = new Map<string, readonly TypedMechanic[]>([['owner', dark], ['ally', []]]);
  const act = (actor: string, kind: PlannerAction['kind']): PlannerAction => ({ id: `${kind}-${actor}`, label: kind, actorPairId: actor, kind, gaugeCost: 0, effects: [] });
  let state = { ...initialBattleState(['owner', 'ally']), enforceGauge: false };
  state = applyActionWithTeamTriggers(state, act('owner', 'move'), mechanics, []);
  state = applyActionWithTeamTriggers(state, act('ally', 'trainer-move'), mechanics, []);
  assert.equal(state.fields.length, 0, 'a Pokémon move or an ally’s trainer move does not trigger it');
  state = applyActionWithTeamTriggers(state, act('owner', 'trainer-move'), mechanics, []);
  assert.deepEqual(state.fields.map((f) => [f.kind, f.id]), [['zone', 'Dark Zone']]);
  state = applyActionWithTeamTriggers(state, act('owner', 'trainer-move'), mechanics, []);
  assert.equal(state.history.filter((h) => h === 'spec:1322c5b0ab85731c:owner').length, 1, 'first time each battle only');
});

test('any-of conditions validate recursively', () => {
  const spec = base();
  spec.clauses[0]!.rule = { kind: 'modifier', holder: 'all-allies', while: [{ kind: 'any-of', conditions: [
    { kind: 'weather', weather: 'any' }, { kind: 'terrain', terrain: 'any' }, { kind: 'zone', zone: 'any' }] }],
    modifier: { kind: 'damage-boost', scope: 'sync', amount: { source: 'text', value: 0.3 } } };
  assert.deepEqual(validateMechanicSpec(spec).errors, []);
  (spec.clauses[0]!.rule as any).while[0].conditions[1] = { kind: 'terrain', terrain: 'Lava' };
  assert.match(validateMechanicSpec(spec).errors.join(), /unknown type/);
  (spec.clauses[0]!.rule as any).while[0].conditions = [{ kind: 'always' }];
  assert.match(validateMechanicSpec(spec).errors.join(), /at least two/);
});

test('rank-scaled boosts, attacker conditions, damage fields and specific circles change damage', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const original = data.pairs.find((p) => p.syncMove && p.moves.some((m) => m.basePower > 0 && m.category !== 'Status'))!;
  const move = { ...original.moves.find((m) => m.basePower > 0 && m.category !== 'Status')!, basePower: 120, description: null };
  const specs = { towering: [16013801, '9257aa54132ff8dc'], pecking: [16011501, '38d5fd2cab284391'], allySpeed: [13086701, '7d9e68b9f5b5c765'],
    speedUp: [13081102, '349f8b4de7dde608'], rock: [13084502, '87bf13e01e8a931d'], johto: [13084902, 'a68bffdd44dacd22'] } as const;
  const passives = new Map<number, TypedMechanic[]>();
  for (const [id, family] of Object.values(specs)) passives.set(id, compiled(await loadSpec(family), id));
  const lookup: MechanicsLookup = { gridAbilities: new Map(), passives };
  const base: StructuredPair = { ...original, passiveSkillIds: [], teamSkills: [], grid: [], moves: [move],
    syncMove: { ...original.syncMove!, basePower: 120, description: null } };
  delete base.superawakening;
  const build = (id: string, passiveSkillIds: number[]): PairBuildSelection =>
    ({ pair: { ...base, id, passiveSkillIds }, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } });
  const power = (focal: number[], partner: number[], moveId: number, state: Partial<AttackScenario['state']> = {}, enemyAttackRank = 0) =>
    evaluateAttack({ focal: build('focal', focal), partners: [build('p1', partner), build('p2', [])], moveId,
      enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, attackRank: enemyAttackRank, typeRebuffRanks: {} },
      state: { attackRank: 0, specialAttackRank: 0, critical: false, syncBuffRanks: 0, weather: 'none', terrainTypeId: null, zoneTypeId: null,
        superEffective: false, superEffectiveUpNext: false, physicalMovesUpNext: 0, specialMovesUpNext: 0, syncMoveUpNext: 0,
        targetCount: 1, ignoreAoeDecay: false, ...state } }, lookup).damage.movePower;
  const sync = base.syncMove!.id;
  assert.equal(power([16013801], [], sync, { defenseRank: 3 }), 180, 'Towering Force: +1/6 per raised Defense rank (+50% at 3)');
  assert.equal(power([16013801], [], move.id, { defenseRank: 3 }), 120, 'Towering Force boosts the sync move only');
  assert.equal(power([16011501], [], sync, {}, -6), 240, 'Pecking Order: +100% at Attack −6');
  assert.equal(power([], [13086701], move.id, { speedRank: 6 }), 156, 'an ally’s passive: +30% from the attacker’s own +6 Speed');
  assert.equal(power([], [13086701], move.id), 120, 'no bonus without the attacker’s own Speed raised');
  assert.equal(power([], [13081102], move.id, { speedRank: 1 }), 144, 'Ally Speed ↑: Moves ↑ 2 checks the attacker');
  assert.equal(power([], [13084502], move.id, { opponentDamageFields: ['Rock Damage Field'] }), 144, 'Rock Damage Field on the opponent');
  assert.equal(power([], [13084502], move.id, { opponentDamageFields: ['Dark Damage Field'] }), 120);
  assert.equal(power([], [13084902], move.id, { alliedCircleActive: true, alliedCircleIds: ['Johto Circle (Defensive)'] }), 144);
  assert.equal(power([], [13084902], move.id, { alliedCircleActive: true, alliedCircleIds: ['Johto Circle (Special)'] }), 120, 'a different circle');
});

test('field-applied triggers: damage fields from moves, circle cascades and weather extensions', async () => {
  const act = (actor: string, effects: PlannerAction['effects'], kind: PlannerAction['kind'] = 'move'): PlannerAction =>
    ({ id: `a-${actor}-${kind}`, label: 'a', actorPairId: actor, kind, gaugeCost: 0, effects });
  const run = (mechanics: Map<string, readonly TypedMechanic[]>, actions: PlannerAction[]) => actions.reduce((s, a) =>
    applyActionWithTeamTriggers(s, a, mechanics, []), { ...initialBattleState([...mechanics.keys()]), enforceGauge: false, syncCountdown: 5 });

  const stealthRock = decodeMoveBattleEffects({ id: 446, name: 'Stealth Rock', group: 'Move', category: 'Status', typeId: 13, gauge: 2, uses: 0,
    target: 'OpponentAll', basePower: 0, accuracy: 0, parameters: [], tags: 0,
    description: 'Applies Rock Damage Field to the opponents’ field of play. (Rock Damage Field: The sync pairs will take Rock-type damage whenever they take an action.)' } as never, 'owner');
  const crit = new Map<string, readonly TypedMechanic[]>([['owner', compiled(await loadSpec('1613bb53b3cf8f4b'), (await loadSpec('1613bb53b3cf8f4b')).passives[0]!.id)], ['ally', []]]);
  let state = run(crit, [stealthRock, stealthRock]);
  assert.deepEqual(state.fields.map((f) => [f.kind, f.id, f.side]), [['damage-field', 'Rock Damage Field', 'opponents']]);
  assert.equal(state.pairStates.owner!.criticalRateRank, 3, 'crit +3 the first time only');
  state = run(crit, [{ ...stealthRock, actorPairId: 'ally' }]);
  assert.equal(state.pairStates.owner!.criticalRateRank, 0, 'an ally’s damage field does not trigger it');

  const shadow = new Map<string, readonly TypedMechanic[]>([['owner', compiled(await loadSpec('81c9071b2a1eb298'), 99045201)]]);
  state = run(shadow, [act('owner', [{ kind: 'apply-field', field: { kind: 'circle', id: 'Paldea Circle (Special)', side: 'allies', remainingActions: null } }])]);
  assert.ok(state.fields.some((f) => f.kind === 'zone' && f.id === 'Ice Zone'));
  assert.equal(state.syncCountdown, 2, '5 − 1 for the action − 2 from the passive');
  assert.equal(state.pairStates.owner!.syncMoveUpNext, 2);
  state = run(shadow, [act('owner', [{ kind: 'apply-field', field: { kind: 'circle', id: 'Paldea Circle (Physical)', side: 'allies', remainingActions: null } }])]);
  assert.ok(!state.fields.some((f) => f.kind === 'zone'), 'another circle does not trigger it');

  const myth = new Map<string, readonly TypedMechanic[]>([['owner', compiled(await loadSpec('8ecef0cca4b72539'), 99018701)], ['ally', []]]);
  state = run(myth, [act('ally', [{ kind: 'apply-field', field: { kind: 'weather', id: 'Sandstorm', side: 'allies', remainingActions: null } }])]);
  assert.equal(state.fields.find((f) => f.kind === 'weather')?.totalDurationSeconds, 80, 'any ally’s sandstorm is extended while the user is on the field');
  assert.ok(!state.fields.some((f) => f.kind === 'zone'), 'only the user causing a sandstorm sets the Ground Zone');
  state = run(myth, [act('owner', [{ kind: 'apply-field', field: { kind: 'weather', id: 'Sandstorm', side: 'allies', remainingActions: null } }])]);
  assert.equal(state.fields.find((f) => f.kind === 'zone')?.id, 'Ground Zone');
  assert.equal(state.fields.find((f) => f.kind === 'zone')?.totalDurationSeconds, 80, 'Ground Zone 50 s + 30 s extension');
});

test('team modifiers cannot use user conditions; attacker conditions are explicit', () => {
  const spec = base();
  spec.clauses[0]!.rule = { kind: 'modifier', holder: 'all-allies', while: [{ kind: 'stat-rank', subject: 'user', stat: 'speed', direction: 'raised' }],
    modifier: { kind: 'damage-boost', scope: 'move', amount: { source: 'text', value: 0.2 } } };
  assert.match(validateMechanicSpec(spec).errors.join(), /attacker-stat-rank/);
  (spec.clauses[0]!.rule as any).while = [{ kind: 'attacker-stat-rank', stat: 'speed', direction: 'raised' }];
  assert.deepEqual(validateMechanicSpec(spec).errors, []);
});

test('quote matching folds the plural after a number, and nothing else', () => {
  assert.equal(normalizeText('by one stat rank when its move'), normalizeText('by two stat ranks when its move'));
  assert.equal(normalizeText('by one rank when its Trainer'), normalizeText('by two ranks when its Trainer'));
  assert.notEqual(normalizeText('when its Trainer'), normalizeText('when it Trainer'));
});

test('damage fields last 50 seconds and a new one replaces the old', () => {
  const field = (type: string) => decodeMoveBattleEffects({ id: 1, name: 'x', group: 'Move', category: 'Status', typeId: 13, gauge: 2, uses: 0,
    target: 'OpponentAll', basePower: 0, accuracy: 0, parameters: [], tags: 0,
    description: `Applies ${type} Damage Field to the opponents’ field of play.` } as never, 'owner');
  const mechanics = new Map<string, readonly TypedMechanic[]>([['owner', []]]);
  let state = applyActionWithTeamTriggers({ ...initialBattleState(['owner']), enforceGauge: false }, field('Rock'), mechanics, []);
  state = applyActionWithTeamTriggers(state, field('Fire'), mechanics, []);
  assert.deepEqual(state.fields.map((f) => [f.id, f.remainingDurationSeconds]), [['Fire Damage Field', 50]]);
  assert.equal(advanceBattleTime(state, 50).fields.length, 0);
});

test('new trigger blocks: damage-field and target conditions, buddy moves, MP restores, ally targets, trainer moves', async () => {
  const move = (actor: string, id: number, extra: Partial<PlannerAction> = {}): PlannerAction =>
    ({ id: String(id), label: `m${id}`, actorPairId: actor, kind: 'move', gaugeCost: 0, effects: [], ...extra });
  const enemy = (conditions: string[] = []) => [{ targetId: 'enemy', typeRebuffRanks: {}, statRanks: {}, conditions }];
  const teamOf = async (family: string, passiveId?: number) => {
    const spec = await loadSpec(family);
    return new Map<string, readonly TypedMechanic[]>([['owner', compiled(spec, passiveId ?? spec.passives.at(-1)!.id)], ['ally', []]]);
  };
  const start = (team: Map<string, readonly TypedMechanic[]>) => ({ ...initialBattleState([...team.keys()]), enforceGauge: false, syncCountdown: 0 });
  const ready = <T extends { syncCountdown: number }>(s: T): T => ({ ...s, syncCountdown: 0 });
  const attack = move('owner', 10, { damageCategory: 'physical', targetsOpponents: true });

  // Fire DF on Opp & Hit: Special Boost ↑1 — only while a Fire Damage Field is up.
  let team = await teamOf('028d9882ba28e775');
  let state = applyActionWithTeamTriggers(start(team), attack, team, [], enemy());
  assert.equal(state.pairStates.owner!.specialMovesUpNext, 0);
  state = { ...start(team), fields: [{ kind: 'damage-field', id: 'Fire Damage Field', side: 'opponents', remainingActions: null, remainingDurationSeconds: 50 }] };
  assert.equal(applyActionWithTeamTriggers(state, attack, team, [], enemy()).pairStates.owner!.specialMovesUpNext, 1);

  // Hit Trapped Opp: Speed ↓ — only trapped targets.
  team = await teamOf('10a05e120c77735b', 18109709);
  assert.equal(applyActionWithTeamTriggers(start(team), attack, team, [], enemy()).opponentStatRanks?.enemy?.speed, undefined);
  assert.equal(applyActionWithTeamTriggers(start(team), attack, team, [], enemy(['Trapped'])).opponentStatRanks?.enemy?.speed, -1);

  // 1st S-Move: Restore B-Move MP — restores the used buddy move once, never above its maximum.
  team = await teamOf('f78066575d4b766d');
  const buddy = move('owner', 20, { buddyMove: true, maximumUses: 2, damageCategory: 'special', targetsOpponents: true });
  const sync: PlannerAction = { id: 'sync', label: 's', actorPairId: 'owner', kind: 'sync', gaugeCost: 0, effects: [] };
  state = applyActionWithTeamTriggers(start(team), buddy, team, [], enemy());
  assert.equal(state.pairStates.owner!.remainingUses['20'], 1);
  state = applyActionWithTeamTriggers(ready(state), sync, team, [], enemy());
  assert.equal(state.pairStates.owner!.remainingUses['20'], 2);
  state = applyActionWithTeamTriggers(ready(applyActionWithTeamTriggers(state, buddy, team, [], enemy())), sync, team, [], enemy());
  assert.equal(state.pairStates.owner!.remainingUses['20'], 1, 'first sync only');

  // Quell the Frenzy Once More — restores the named move the first time it is used.
  team = await teamOf('1c1bdd80c8f63f1c');
  state = applyActionWithTeamTriggers(start(team), move('owner', 6145, { maximumUses: 1 }), team, [], enemy());
  assert.equal(state.pairStates.owner!.remainingUses['6145'], 1);

  // 1st B-Move Hit: EX Fighting Zone — the buddy move only.
  team = await teamOf('e39e4d257061afc4');
  assert.ok(!applyActionWithTeamTriggers(start(team), attack, team, [], enemy()).fields.some((f) => f.kind === 'zone'));
  assert.equal(applyActionWithTeamTriggers(start(team), buddy, team, [], enemy()).fields.find((f) => f.kind === 'zone')?.variant, 'ex');

  // Move on Ally: Sp. Atk ↑ 2 — the targeted ally, not the user.
  team = await teamOf('055fe0725356345f', 18118602);
  state = applyActionWithTeamTriggers(start(team), move('owner', 30, { targetPairId: 'ally' }), team, []);
  assert.deepEqual([state.pairStates.owner!.specialAttackRank, state.pairStates.ally!.specialAttackRank], [0, 2]);

  // Slippery: evasiveness. Blades of the Future: Booster Energy (trainer move 19170) or any ally's Electric Terrain.
  team = await teamOf('6cee461f95bcc35d', 18046804);
  assert.equal(applyActionWithTeamTriggers(start(team), attack, team, [], enemy()).pairStates.owner!.evasivenessRank, 4);
  team = await teamOf('197bd4e84b62106d');
  const trainer = (id: number): PlannerAction => ({ id: String(id), label: 't', actorPairId: 'owner', kind: 'trainer-move', gaugeCost: 0, effects: [] });
  assert.equal(applyActionWithTeamTriggers(start(team), trainer(19170), team, []).pairStates.owner!.physicalMovesUpNext, 3);
  assert.equal(applyActionWithTeamTriggers(start(team), trainer(1), team, []).pairStates.owner!.physicalMovesUpNext, 0);
  const terrain = move('owner', 40, { effects: [{ kind: 'apply-field', field: { kind: 'terrain', id: 'Electric Terrain', side: 'allies', remainingActions: null } }] });
  assert.equal(applyActionWithTeamTriggers(start(team), terrain, team, []).pairStates.owner!.specialMovesUpNext, 3, 'the user counts as an ally');
});

test('Roaring White Lightning: one rebuff drop from the attack move and one from the sync move', async () => {
  const spec = await loadSpec('c2761c7f29fa812f');
  const team = new Map<string, readonly TypedMechanic[]>([['owner', compiled(spec, 99012901)]]);
  const enemy = [{ targetId: 'enemy', typeRebuffRanks: {}, statRanks: {}, conditions: [] }];
  const attack: PlannerAction = { id: '1', label: 'a', actorPairId: 'owner', kind: 'move', gaugeCost: 0, effects: [], damageCategory: 'special', targetsOpponents: true };
  const sync: PlannerAction = { id: 's', label: 's', actorPairId: 'owner', kind: 'sync', gaugeCost: 0, effects: [] };
  const state = [attack, attack, sync, sync].reduce((s, a) => applyActionWithTeamTriggers({ ...s, syncCountdown: 0 }, a, team, [], enemy),
    { ...initialBattleState(['owner']), enforceGauge: false, syncCountdown: 0 });
  assert.equal(state.opponentRebuffRanks?.enemy?.[4], -2);
});

test('Sync Burst restores every used Pokémon move; Trainer Sync Redemption every used trainer move', async () => {
  const run = async (family: string) => {
    const spec = await loadSpec(family);
    const team = new Map<string, readonly TypedMechanic[]>([['owner', compiled(spec, spec.passives[0]!.id)]]);
    const act = (id: string, kind: PlannerAction['kind'], maximumUses?: number): PlannerAction =>
      ({ id, label: id, actorPairId: 'owner', kind, gaugeCost: 0, effects: [], ...(maximumUses ? { maximumUses } : {}) });
    return [act('1', 'move', 2), act('2', 'move', 3), act('3', 'trainer-move', 1), act('s', 'sync')].reduce((s, a) =>
      applyActionWithTeamTriggers({ ...s, syncCountdown: 0 }, a, team, []), { ...initialBattleState(['owner']), enforceGauge: false })
      .pairStates.owner!.remainingUses;
  };
  assert.deepEqual(await run('ab423257d44abbbc'), { 1: 2, 2: 3, 3: 0 });
  assert.deepEqual(await run('5a95a8a8468d46ce'), { 1: 1, 2: 2, 3: 1 });
});

test('1st S-Move: Team Physical Break breaks every opponent once', async () => {
  const spec = await loadSpec('515b2ed16062a082');
  const team = new Map<string, readonly TypedMechanic[]>([['owner', compiled(spec, spec.passives[0]!.id)]]);
  const enemies = ['a', 'b'].map((targetId) => ({ targetId, typeRebuffRanks: {}, statRanks: {}, conditions: [] }));
  const sync: PlannerAction = { id: 's', label: 's', actorPairId: 'owner', kind: 'sync', gaugeCost: 0, effects: [] };
  const state = applyActionWithTeamTriggers({ ...initialBattleState(['owner']), enforceGauge: false, syncCountdown: 0 }, sync, team, [], enemies);
  assert.deepEqual(state.opponentBreaks?.b, { physical: { multiplier: 1.5, remainingMoves: 2 } });
});

const oneClause = (text: string, rule: unknown): MechanicSpec => ({ ...base(), family: 'fixture-one',
  passives: [{ id: 7, name: 'Fixture', text }], clauses: [{ quote: text, rule: rule as never }] });

test('inflicted opponent conditions stay until cleared and gate later passives', () => {
  const inflict = oneClause('Makes the target flinch when the user uses a physical move.', { kind: 'trigger',
    on: { kind: 'move-used', by: 'self', category: 'physical', requiresSuccess: true }, when: [],
    effects: [{ kind: 'inflict-opponent-condition', condition: 'flinching', target: 'attack-targets' }] });
  const restrained = oneClause('Raises the user’s Attack by one rank when it hits a restrained target.', { kind: 'trigger',
    on: { kind: 'move-used', by: 'self', category: 'attack', requiresSuccess: true },
    when: [{ kind: 'target-condition', conditions: ['restrained'] }],
    effects: [{ kind: 'raise-stat', stat: 'attack', ranks: { source: 'text', value: 1 }, target: 'self' }] });
  for (const spec of [inflict, restrained]) assert.ok(validateMechanicSpec(spec).supported, JSON.stringify(validateMechanicSpec(spec)));
  // "Restrained" is not trapped.
  const trappedOnly = oneClause('x.', { ...(restrained.clauses[0]!.rule as object), when: [{ kind: 'target-condition', conditions: ['trapped'] }] });
  assert.ok(validateMechanicSpec({ ...trappedOnly, passives: [{ id: 7, name: 'x', text: 'x.' }] }).ok);

  const team = new Map<string, readonly TypedMechanic[]>([['owner', compiled(inflict, 7)]]);
  const attack: PlannerAction = { id: '10', label: 'm', actorPairId: 'owner', kind: 'move', gaugeCost: 0, effects: [], damageCategory: 'physical', targetsOpponents: true };
  const enemy = [{ targetId: 'enemy', typeRebuffRanks: {}, statRanks: {}, conditions: ['Burned'] }];
  let state = applyActionWithTeamTriggers({ ...initialBattleState(['owner']), enforceGauge: false }, attack, team, [], enemy);
  assert.deepEqual(state.opponentConditions?.enemy, ['Burned', 'Flinching']);
  // No expiry: time passing and further actions keep it; it is not added twice.
  state = applyActionWithTeamTriggers(advanceBattleTime(state, 120), attack, team, [], enemy);
  assert.deepEqual(state.opponentConditions?.enemy, ['Burned', 'Flinching']);
  // Damage sees it through the enemy snapshot.
  assert.deepEqual(enemyWithBattleRanks({ defense: 1, specialDefense: 1, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, conditions: [] as string[] }, state).conditions, ['Burned', 'Flinching']);

  // A later trigger reads conditions inflicted earlier, even from a stale caller snapshot.
  const gate = new Map<string, readonly TypedMechanic[]>([['owner', compiled(restrained, 7)]]);
  const noRestraint = applyActionWithTeamTriggers({ ...state }, { ...attack, damageCategory: 'physical' }, gate, [], enemy);
  assert.equal(noRestraint.pairStates.owner!.attackRank, 0);
  const restrainedState = { ...state, opponentConditions: { enemy: ['Restrained'] } };
  assert.equal(applyActionWithTeamTriggers(restrainedState, attack, gate, [], enemy).pairStates.owner!.attackRank, 1);
});

test('hit-by-opponent-attack lowers the attacker’s stats (Touch at Your Own Peril)', () => {
  const text = 'Lowers the Attack and Sp. Atk of an opponent that attacked the user by two stat ranks when the user is hit by an attack move.';
  const spec = oneClause(text, { kind: 'trigger', on: { kind: 'hit-by-opponent-attack', by: 'self' }, when: [], effects: [
    { kind: 'lower-opponent-stat', stat: 'attack', ranks: { source: 'text', fromText: 0 }, target: 'attack-targets' },
    { kind: 'lower-opponent-stat', stat: 'specialAttack', ranks: { source: 'text', fromText: 0 }, target: 'attack-targets' }] });
  assert.ok(validateMechanicSpec(spec).supported, JSON.stringify(validateMechanicSpec(spec)));
  const allOpponents = oneClause(text, { ...(spec.clauses[0]!.rule as object), effects: [
    { kind: 'lower-opponent-stat', stat: 'attack', ranks: { source: 'text', value: 2 }, target: 'all-opponents' }] });
  assert.match(JSON.stringify(validateMechanicSpec(allOpponents)), /attack-targets/);

  const team = new Map<string, readonly TypedMechanic[]>([['owner', compiled(spec, 7)], ['ally', []]]);
  const start = { ...initialBattleState(['owner', 'ally']), opponentStatRanks: { enemy: { attack: 1 } } };
  const hit = (targetPairId: string, extra = {}) => applyOpponentAction(start, { actorTargetId: 'enemy', kind: 'move', damageCategory: 'physical', targetPairId, ...extra }, team).state;
  assert.deepEqual(hit('owner').opponentStatRanks?.enemy, { attack: -1, specialAttack: -2 });
  assert.deepEqual(start.opponentStatRanks.enemy, { attack: 1 }, 'input state untouched');
  assert.equal(start.pairStates.owner!.specTriggerUses, undefined, 'input pair states untouched');
  // Not when an ally is hit, the attack misses, or the move does no damage.
  assert.deepEqual(hit('ally').opponentStatRanks?.enemy, { attack: 1 });
  assert.deepEqual(hit('owner', { successful: false }).opponentStatRanks?.enemy, { attack: 1 });
  assert.deepEqual(applyOpponentAction(start, { actorTargetId: 'enemy', kind: 'move', targetPairId: 'owner' }, team).state.opponentStatRanks?.enemy, { attack: 1 });
});

test('chance procs and random picks apply only what the user picked', () => {
  const statOptions = (target: string) => ['attack', 'defense', 'specialAttack', 'specialDefense', 'speed', 'accuracy', 'evasiveness']
    .map((stat) => ({ kind: target === 'self' ? 'raise-stat' : 'lower-opponent-stat', stat, ranks: { source: 'text', fromText: 1 }, target }));
  const text = 'Has a chance (50%) of lowering one of the target’s following stats by one stat rank at random when the user’s attack move against it is successful.';
  const spec = oneClause(text, { kind: 'trigger', on: { kind: 'move-used', by: 'self', category: 'attack', requiresSuccess: true }, when: [],
    chance: { source: 'text', fromText: 0 }, effects: [{ kind: 'choose-one', options: statOptions('attack-targets'), sameForAllTargets: false }] });
  assert.ok(validateMechanicSpec(spec).supported, JSON.stringify(validateMechanicSpec(spec)));
  const team = new Map<string, readonly TypedMechanic[]>([['owner', compiled(spec, 7)]]);
  const attack: PlannerAction = { id: '10', label: 'm', actorPairId: 'owner', kind: 'move', gaugeCost: 0, effects: [], damageCategory: 'physical', targetsOpponents: true };
  const enemy = (id = 'enemy') => ({ targetId: id, typeRebuffRanks: {}, statRanks: {}, conditions: [] });
  const start = () => ({ ...initialBattleState(['owner']), enforceGauge: false });

  // Nothing picked: nothing applies, but every choice is offered with a stable id.
  const preview = applyActionWithTeamTriggers(start(), attack, team, [], [enemy()]);
  assert.equal(preview.opponentStatRanks?.enemy?.defense, undefined);
  const offered = preview.specChoices!;
  assert.equal(offered.length, 8);
  assert.match(offered[0]!.label, /Proc \(50%\)/);
  assert.ok(offered.slice(1).every((o) => o.group === offered[1]!.group));
  const defense = offered.find((o) => o.group && /Defense −1/.test(o.label))!;
  // Proc without a pick, a pick without the proc: still nothing.
  for (const ids of [[offered[0]!.id], [defense.id]])
    assert.equal(applyActionWithTeamTriggers(start(), { ...attack, selectedOutcomeIds: ids }, team, [], [enemy()]).opponentStatRanks?.enemy?.defense, undefined);
  const both = applyActionWithTeamTriggers(start(), { ...attack, selectedOutcomeIds: [offered[0]!.id, defense.id] }, team, [], [enemy()]);
  assert.equal(both.opponentStatRanks?.enemy?.defense, -1);
  assert.deepEqual(both.specChoices!.map((o) => o.id), offered.map((o) => o.id));
  // Every target has a random stat of its own unless the text says "the same stat".
  const two = applyActionWithTeamTriggers(start(), attack, team, [], [enemy('a'), enemy('b')]).specChoices!;
  assert.equal(new Set(two.flatMap((o) => o.group ?? [])).size, 2);
  const onB = two.filter((o) => !o.group || o.id.endsWith('@b') && /Defense/.test(o.label)).map((o) => o.id);
  const picked = applyActionWithTeamTriggers(start(), { ...attack, selectedOutcomeIds: onB }, team, [], [enemy('a'), enemy('b')]).opponentStatRanks!;
  assert.equal(picked.b!.defense, -1);
  assert.equal(picked.a!.defense ?? 0, 0);

  // times: one pick per repetition; same stat for every ally when the text says so.
  const twice = oneClause('Raises one of the following stats of all allied sync pairs by two stat ranks at random two times.', { kind: 'trigger',
    on: { kind: 'move-used', by: 'self', category: 'attack', requiresSuccess: true }, when: [],
    effects: [{ kind: 'choose-one', times: { source: 'text', value: 2 }, sameForAllTargets: true,
      options: statOptions('self').map((o) => ({ ...o, kind: 'raise-stat', target: 'all-allies', ranks: { source: 'text', value: 2 } })) }] });
  assert.ok(validateMechanicSpec(twice).supported, JSON.stringify(validateMechanicSpec(twice)));
  const team2 = new Map<string, readonly TypedMechanic[]>([['owner', compiled(twice, 7)], ['ally', []]]);
  const offers = applyActionWithTeamTriggers({ ...initialBattleState(['owner', 'ally']), enforceGauge: false }, attack, team2, [], [enemy()]).specChoices!;
  assert.equal(new Set(offers.map((o) => o.group)).size, 2);
  const pick = (r: number, stat: RegExp) => offers.find((o) => o.group!.endsWith(`e0r${r}`) && stat.test(o.label))!.id;
  const after = applyActionWithTeamTriggers({ ...initialBattleState(['owner', 'ally']), enforceGauge: false },
    { ...attack, selectedOutcomeIds: [pick(0, /Speed/), pick(1, /accuracy/)] }, team2, [], [enemy()]);
  for (const id of ['owner', 'ally']) assert.deepEqual([after.pairStates[id]!.speedRank, after.pairStates[id]!.accuracyRank], [2, 2]);

  // The validator: no chance with a per-battle limit, no per-ally random picks, no nesting.
  const rule = spec.clauses[0]!.rule as Record<string, unknown>;
  assert.match(JSON.stringify(validateMechanicSpec(oneClause(text, { ...rule, limit: { perBattle: 1 } }))), /per-battle limit/);
  const perAlly = (twice.clauses[0]!.rule as { effects: Array<Record<string, unknown>> });
  assert.match(JSON.stringify(validateMechanicSpec(oneClause(text, { ...perAlly, effects: [{ ...perAlly.effects[0], sameForAllTargets: false }] }))), /sameForAllTargets/);
  assert.match(JSON.stringify(validateMechanicSpec(oneClause(text, { ...rule, effects: [{ kind: 'choose-one', sameForAllTargets: true,
    options: [(rule.effects as unknown[])[0], (rule.effects as unknown[])[0]] }] }))), /nested/);
});

test('random picks on an enemy hit (Take Hit: Team Same Stat ↑2)', () => {
  const spec = oneClause('Raises one of the following stats of all allied sync pairs by two stat ranks at random when the user is hit by an attack move.', {
    kind: 'trigger', on: { kind: 'hit-by-opponent-attack', by: 'self' }, when: [], effects: [{ kind: 'choose-one', sameForAllTargets: true,
      options: ['attack', 'defense'].map((stat) => ({ kind: 'raise-stat', stat, ranks: { source: 'text', value: 2 }, target: 'all-allies' })) }] });
  const team = new Map<string, readonly TypedMechanic[]>([['owner', compiled(spec, 7)], ['ally', []]]);
  const hit = (ids: string[] = []) => applyOpponentAction(initialBattleState(['owner', 'ally']),
    { actorTargetId: 'enemy', kind: 'move', damageCategory: 'special', targetPairId: 'owner', selectedOutcomeIds: ids }, team).state;
  const offers = hit().specChoices!;
  assert.equal(offers.length, 2);
  assert.equal(hit().pairStates.ally!.attackRank, 0);
  assert.equal(hit([offers[0]!.id]).pairStates.ally!.attackRank, 2);
});

test('small blocks: damage fields from passives, multi-kind field events, user status, buddy MP, sync buff, Next thresholds, all-of options', () => {
  const run = (spec: MechanicSpec, action: PlannerAction, setup: (s: ReturnType<typeof initialBattleState>) => void = () => {}, ids: string[] = []) => {
    assert.ok(validateMechanicSpec(spec).supported, JSON.stringify(validateMechanicSpec(spec)));
    const team = new Map<string, readonly TypedMechanic[]>([['owner', compiled(spec, 7)], ['ally', []]]);
    const state = { ...initialBattleState(['owner', 'ally']), enforceGauge: false, syncCountdown: 0 };
    setup(state);
    return applyActionWithTeamTriggers(state, { ...action, selectedOutcomeIds: ids }, team, [], [{ targetId: 'enemy', typeRebuffRanks: {}, statRanks: {}, conditions: [] }]);
  };
  const attack: PlannerAction = { id: '10', label: 'm', actorPairId: 'owner', kind: 'move', gaugeCost: 0, effects: [], damageCategory: 'physical', targetsOpponents: true };
  const sync: PlannerAction = { id: 's', label: 's', actorPairId: 'owner', kind: 'sync', gaugeCost: 0, effects: [] };
  const grant = (next: string, ranks: number, target = 'self') => ({ kind: 'grant-next', next, ranks: { source: 'text', value: ranks }, target });
  const trigger = (on: unknown, effects: unknown[], extra: Record<string, unknown> = {}) => ({ kind: 'trigger', on, when: [], effects, ...extra });

  // S-Move: Fire DF.
  const df = run(oneClause('x.', trigger({ kind: 'sync-used', by: 'self' }, [{ kind: 'apply-field', field: 'damage-field', id: 'Fire Damage Field' }])), sync);
  const field = df.fields.find((f) => f.kind === 'damage-field')!;
  assert.deepEqual([field.id, field.side, field.remainingDurationSeconds], ['Fire Damage Field', 'opponents', 50]);
  assert.match(JSON.stringify(validateMechanicSpec(oneClause('x.', trigger({ kind: 'sync-used', by: 'self' }, [{ kind: 'apply-field', field: 'damage-field', id: 'Fire' }])))), /Damage Field/);

  // Ally Sets WTZ: weather, terrain or zone.
  const wtz = oneClause('x.', trigger({ kind: 'field-applied', by: 'any-ally', field: ['weather', 'terrain', 'zone'], id: 'any' }, [grant('physical', 1, 'all-allies')]));
  const zoneMove = { ...attack, effects: [{ kind: 'apply-field' as const, field: { kind: 'zone' as const, id: 'Fire Zone', side: 'allies' as const, remainingActions: null } }] };
  assert.equal(run(wtz, zoneMove).pairStates.ally!.physicalMovesUpNext, 1);
  const circleMove = { ...attack, effects: [{ kind: 'apply-field' as const, field: { kind: 'circle' as const, id: 'Kanto Circle', side: 'allies' as const, remainingActions: null } }] };
  assert.equal(run(wtz, circleMove).pairStates.ally!.physicalMovesUpNext, 0);

  // Asleep & Hit.
  const asleep = oneClause('x.', { ...trigger({ kind: 'move-used', by: 'self', category: 'attack', requiresSuccess: true }, [grant('special', 1)]), when: [{ kind: 'user-status', statuses: ['asleep'] }] });
  assert.equal(run(asleep, attack).pairStates.owner!.specialMovesUpNext, 0);
  assert.equal(run(asleep, attack, (s) => { s.pairStates.owner!.statusConditions = ['Asleep']; }).pairStates.owner!.specialMovesUpNext, 1);

  // B-Move MP 0 & Non-B-Move Hit.
  const buddy = oneClause('x.', { ...trigger({ kind: 'move-used', by: 'self', category: 'attack', excludeBuddyMove: true, requiresSuccess: true }, [grant('physical', 1, 'all-allies')]),
    when: [{ kind: 'buddy-move-mp-zero' }] });
  const spent = (s: ReturnType<typeof initialBattleState>) => { s.pairStates.owner!.buddyMoveIds = ['20']; s.pairStates.owner!.remainingUses = { 20: 0 }; };
  assert.equal(run(buddy, attack).pairStates.ally!.physicalMovesUpNext, 0, 'buddy move never used: MP left');
  assert.equal(run(buddy, attack, spent).pairStates.ally!.physicalMovesUpNext, 1);
  assert.equal(run(buddy, { ...attack, id: '21', buddyMove: true }, spent).pairStates.ally!.physicalMovesUpNext, 0, 'the buddy move itself does not count');

  // Sync Buff 0 & Move; 1st S-Move: Sync Buff ↑ 1.
  const noBuff = oneClause('x.', { ...trigger({ kind: 'move-used', by: 'self', requiresSuccess: true }, [grant('special', 2)]), when: [{ kind: 'team-sync-buff', max: 0 }] });
  assert.equal(run(noBuff, attack).pairStates.owner!.specialMovesUpNext, 2);
  assert.equal(run(noBuff, attack, (s) => { s.syncBuffRanks = 2; }).pairStates.owner!.specialMovesUpNext, 0);
  const buff = run(oneClause('x.', trigger({ kind: 'sync-used', by: 'self' }, [{ kind: 'raise-sync-buff', ranks: { source: 'text', value: 1 } }], { limit: { perBattle: 1 } })), sync);
  assert.equal(buff.syncBuffRanks, 2, 'one from the sync, one from the passive');

  // Do Your Thing, Technology!: everyone's own ranks, up to 10.
  const doubled = run(oneClause('x.', trigger({ kind: 'sync-used', by: 'self' }, [{ kind: 'double-next', next: 'special', target: 'all-allies' }], { limit: { perBattle: 1 } })), sync,
    (s) => { s.pairStates.owner!.specialMovesUpNext = 7; s.pairStates.ally!.specialMovesUpNext = 3; });
  assert.deepEqual([doubled.pairStates.owner!.specialMovesUpNext, doubled.pairStates.ally!.specialMovesUpNext], [10, 6]);

  // 1st Special Boost ≥ 6: Special Boost 3, once per battle and checked after the action.
  const threshold = oneClause('x.', trigger({ kind: 'next-rank-reached', next: 'special', ranks: 6 }, [grant('special', 3)], { limit: { perBattle: 1 } }));
  const raise: PlannerAction = { id: '11', label: 'r', actorPairId: 'owner', kind: 'move', gaugeCost: 0, pokemonStatusMove: true, effects: [{ kind: 'grant-next' as const, next: 'special' as const, ranks: 6, target: 'self' as const }] };
  const reached = run(threshold, raise);
  assert.equal(reached.pairStates.owner!.specialMovesUpNext, 9);
  assert.match(JSON.stringify(validateMechanicSpec(oneClause('x.', trigger({ kind: 'next-rank-reached', next: 'special', ranks: 6 }, [grant('special', 3)])))), /per-battle limit/);

  // Sundering: Defense or Sp. Def — or both.
  const lower = (stat: string) => ({ kind: 'lower-opponent-stat', stat, ranks: { source: 'text', value: 1 }, target: 'attack-targets' });
  const sunder = oneClause('x.', trigger({ kind: 'move-used', by: 'self', targets: 'opponent', requiresSuccess: true }, [{ kind: 'choose-one', sameForAllTargets: false,
    options: [lower('defense'), lower('specialDefense'), { kind: 'all-of', effects: [lower('defense'), lower('specialDefense')] }] }]));
  const offers = run(sunder, attack).specChoices!;
  const both = run(sunder, attack, () => {}, [offers.find((o) => /\+/.test(o.label))!.id]);
  assert.deepEqual([both.opponentStatRanks?.enemy?.defense, both.opponentStatRanks?.enemy?.specialDefense], [-1, -1]);
  assert.match(JSON.stringify(validateMechanicSpec(oneClause('x.', trigger({ kind: 'sync-used', by: 'self' }, [{ kind: 'all-of', effects: [lower('defense'), lower('speed')] }])))), /only a choose-one option/);
});

test('Sync Tera from a spec boosts ordinary moves of its type ×1.5; type shifts recolor Normal moves', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const original = data.pairs.find((p) => p.syncMove && p.moves.some((m) => m.basePower > 0 && m.category !== 'Status'))!;
  const normal = { ...original.moves.find((m) => m.basePower > 0 && m.category !== 'Status')!, basePower: 100, description: null, typeId: 1, group: 'Move' };
  const syncMove = { ...original.syncMove!, basePower: 100, description: null, typeId: 1 };
  const shift = oneClause('Normal-type moves become Psychic-type moves.', { kind: 'modifier', holder: 'self', while: [],
    modifier: { kind: 'move-type-change', from: 'Normal', to: 'Psychic' } });
  assert.ok(validateMechanicSpec(shift).supported, JSON.stringify(validateMechanicSpec(shift)));
  const pair: StructuredPair = { ...original, passiveSkillIds: [7], teamSkills: [], grid: [], moves: [normal], syncMove };
  delete pair.superawakening; delete pair.forms;
  const build: PairBuildSelection = { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  const partner = (id: string): PairBuildSelection => ({ ...build, pair: { ...pair, id, passiveSkillIds: [] } });
  const evaluate = (passives: Array<[number, TypedMechanic[]]>, moveId: number, extra: Partial<AttackScenario['state']> = {}, focal = build) =>
    evaluateAttack({ focal, partners: [partner('p1'), partner('p2')], moveId,
      enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} },
      state: { attackRank: 0, specialAttackRank: 0, critical: false, syncBuffRanks: 0, weather: 'none', terrainTypeId: null, zoneTypeId: null,
        superEffective: false, superEffectiveUpNext: false, physicalMovesUpNext: 0, specialMovesUpNext: 0, syncMoveUpNext: 0,
        targetCount: 1, ignoreAoeDecay: false, ...extra } }, { gridAbilities: new Map(), passives: new Map(passives) });
  const env = (r: ReturnType<typeof evaluate>) => r.damage.environmentMultiplier;

  // Sync Tera (Normal): ordinary Normal moves ×1.5, the sync move not.
  assert.equal(evaluate([[7, []]], normal.id, { syncTeraTypeId: 1 }).damage.movePower, 150);
  assert.equal(evaluate([[7, []]], syncMove.id, { syncTeraTypeId: 1 }).damage.movePower, 100);
  assert.equal(evaluate([[7, []]], normal.id, { syncTeraTypeId: 10 }).damage.movePower, 100);
  // Nor the Tera move the pair gets by it, whether it Terastallizes with its sync move or when it enters.
  const teraMove = { ...normal, id: 999999 };
  const withTera: PairBuildSelection = { ...build, pair: { ...pair, forms: [{ name: 'Tera', kind: 'tera', passiveSkillIds: [7] }], inBattleMoves: [{ move: teraMove, replaces: null, forms: ['Tera'] }] } };
  assert.equal(evaluate([[7, []]], teraMove.id, { syncTeraTypeId: 1 }, withTera).damage.movePower, 100);
  assert.equal(evaluate([[7, []]], normal.id, { syncTeraTypeId: 1 }, withTera).damage.movePower, 150);
  const entry: TypedMechanic = { kind: 'entry-type-move-multiplier', typeId: 1, multiplier: 1.5 };
  assert.equal(evaluate([[7, [entry]]], teraMove.id, {}, withTera).damage.movePower, 100);
  assert.equal(evaluate([[7, [entry]]], normal.id, {}, withTera).damage.movePower, 150);

  // Psychic Shift: weakness and zones follow the new type; no power change; it needs the weakness to know.
  const shifted = compiled(shift, 7);
  assert.equal(evaluate([[7, shifted]], normal.id, { weaknessTypeId: 11 }).damage.movePower, 100);
  assert.equal(env(evaluate([[7, shifted]], normal.id, { weaknessTypeId: 11, superEffective: false })), 2, 'Psychic hits a Psychic weakness');
  assert.equal(env(evaluate([[7, shifted]], normal.id, { weaknessTypeId: 1, superEffective: true })), 1, 'no longer Normal');
  assert.equal(env(evaluate([[7, shifted]], normal.id, { weaknessTypeId: 6, zoneTypeId: 11 })), 1.5, 'Psychic Zone');
  assert.throws(() => evaluate([[7, shifted]], normal.id), /weakness/);
  // Tera follows the shifted type.
  assert.equal(evaluate([[7, shifted]], normal.id, { weaknessTypeId: 6, syncTeraTypeId: 11 }).damage.movePower, 150);

  // The effect sets battle state.
  const tera = oneClause('x.', { kind: 'trigger', on: { kind: 'sync-used', by: 'self' }, when: [], limit: { perBattle: 1 },
    effects: [{ kind: 'sync-terastallize', type: 'Grass' }] });
  const team = new Map<string, readonly TypedMechanic[]>([['owner', compiled(tera, 7)]]);
  const state = applyActionWithTeamTriggers({ ...initialBattleState(['owner']), enforceGauge: false, syncCountdown: 0 },
    { id: 's', label: 's', actorPairId: 'owner', kind: 'sync', gaugeCost: 0, effects: [] }, team, [], []);
  assert.equal(state.pairStates.owner!.syncTeraTypeId, 5);
});

test('targeting changes: attacks hit every opponent without decay; self/ally moves reach every ally', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const original = data.pairs.find((p) => p.syncMove && p.moves.some((m) => m.basePower > 0 && m.category !== 'Status'))!;
  const single = { ...original.moves.find((m) => m.basePower > 0 && m.category !== 'Status')!, basePower: 100, description: null, target: 'OpponentSingle', group: 'Move' };
  const syncMove = { ...original.syncMove!, basePower: 100, description: null, target: 'OpponentSingle' };
  const expansion = (moves: string, syncMoveToo: boolean) => compiled(oneClause('x.', { kind: 'modifier', holder: 'self', while: [],
    modifier: { kind: 'target-expansion', moves, syncMove: syncMoveToo, maxMove: false } }), 7);
  const pair: StructuredPair = { ...original, passiveSkillIds: [7], teamSkills: [], grid: [], moves: [single], syncMove, roleId: 5 };
  delete pair.superawakening; delete pair.forms;
  const build: PairBuildSelection = { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  const partner = (id: string): PairBuildSelection => ({ ...build, pair: { ...pair, id, passiveSkillIds: [] } });
  const hits = (mechanics: TypedMechanic[], moveId: number) => {
    const r = evaluateAttack({ focal: build, partners: [partner('p1'), partner('p2')], moveId,
      enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} },
      state: { attackRank: 0, specialAttackRank: 0, critical: false, syncBuffRanks: 0, weather: 'none', terrainTypeId: null, zoneTypeId: null,
        superEffective: false, superEffectiveUpNext: false, physicalMovesUpNext: 0, specialMovesUpNext: 0, syncMoveUpNext: 0,
        targetCount: 3, ignoreAoeDecay: false } }, { gridAbilities: new Map(), passives: new Map([[7, mechanics]]) });
    return [r.targetsHit, r.damage.environmentMultiplier];
  };
  assert.deepEqual(hits([], single.id), [1, 1]);
  assert.deepEqual(hits(expansion('all', false), single.id), [3, 1], 'every opponent, no decay');
  assert.deepEqual(hits(expansion('all', false), syncMove.id), [1, 1], 'Extend Range leaves the sync move alone');
  assert.deepEqual(hits(expansion('none', true), syncMove.id), [3, 1], 'Expanded Sync');
  assert.deepEqual(hits(expansion('none', true), single.id), [1, 1]);

  const team = new Map<string, readonly TypedMechanic[]>([['owner', expansion('all', false)], ['ally', []]]);
  const xAttack: PlannerAction = { id: '30', label: 'Swords', actorPairId: 'owner', kind: 'move', gaugeCost: 0, moveTarget: 'Self', pokemonStatusMove: true,
    effects: [{ kind: 'raise-stat', stat: 'attack', ranks: 2, target: 'self' }] };
  const start = () => ({ ...initialBattleState(['owner', 'ally']), enforceGauge: false });
  assert.equal(applyActionWithTeamTriggers(start(), xAttack, team, [], []).pairStates.ally!.attackRank, 2);
  assert.equal(applyActionWithTeamTriggers(start(), xAttack, new Map([['owner', expansion('attack', false)], ['ally', []]]), [], []).pairStates.ally!.attackRank, 0,
    'attack-moves-only expansion leaves status moves alone');
  assert.equal(applyActionWithTeamTriggers(start(), { ...xAttack, successful: false }, team, [], []).pairStates.ally!.attackRank, 0);
});

test('guaranteed-critical sync-and-max validates', () => {
  const spec = oneClause('x.', { kind: 'modifier', holder: 'self', while: [], modifier: { kind: 'guaranteed-critical', scope: 'sync-and-max' } });
  assert.ok(validateMechanicSpec(spec).supported, JSON.stringify(validateMechanicSpec(spec)));
});

test('On a Roll / Aggravation raise proc chances ×(1 + rank); certain sources make procs happen', () => {
  const boost = (effects: string, extra: Record<string, unknown>) => compiled(oneClause('x.', { kind: 'modifier', holder: 'self', while: [],
    modifier: { kind: 'proc-chance-boost', effects, ...extra } }), 7);
  const onARoll1 = boost('stat-lowering', { multiplier: { source: 'text', value: 2 } });
  const onARoll2 = boost('stat-lowering', { multiplier: { source: 'text', value: 3 } });
  assert.equal(effectiveProcChance(30, 'stat-lowering', onARoll1), 60);
  assert.equal(effectiveProcChance(15, 'stat-lowering', [...onARoll1, ...onARoll2]), 60, 'ranks add: 1 + 1 + 2');
  assert.equal(effectiveProcChance(30, 'stat-lowering', onARoll2), 90);
  assert.equal(effectiveProcChance(50, 'stat-lowering', onARoll2), 100, 'capped');
  assert.equal(effectiveProcChance(30, 'interference', onARoll2), 30, 'other kinds untouched');
  assert.equal(effectiveProcChance(10, 'stat-lowering', boost('stat-lowering', { certain: true })), 100);
  assert.match(JSON.stringify(validateMechanicSpec(oneClause('x.', { kind: 'modifier', holder: 'self', while: [],
    modifier: { kind: 'proc-chance-boost', effects: 'stat-lowering', certain: true, multiplier: { source: 'text', value: 2 } } }))), /exactly one/);

  // A passive proc (Discombobulate-like) with the owner's boosts: the label shows it; at 100% it simply happens.
  const proc = compiled(oneClause('x.', { kind: 'trigger', on: { kind: 'move-used', by: 'self', category: 'attack', requiresSuccess: true }, when: [],
    chance: { source: 'text', value: 50 }, effects: [{ kind: 'lower-opponent-stat', stat: 'accuracy', ranks: { source: 'text', value: 1 }, target: 'attack-targets' }] }), 7);
  const attack: PlannerAction = { id: '10', label: 'm', actorPairId: 'owner', kind: 'move', gaugeCost: 0, effects: [], damageCategory: 'physical', targetsOpponents: true };
  const run = (mechanics: TypedMechanic[]) => applyActionWithTeamTriggers({ ...initialBattleState(['owner']), enforceGauge: false }, attack,
    new Map([['owner', mechanics]]), [], [{ targetId: 'enemy', typeRebuffRanks: {}, statRanks: {}, conditions: [] }]);
  assert.equal(run([...proc]).opponentStatRanks?.enemy?.accuracy, undefined);
  const certain = run([...proc, ...onARoll1]);
  assert.equal(certain.opponentStatRanks?.enemy?.accuracy, -1, '50% × 2 = 100%: applies without a pick');
  assert.equal(certain.specChoices!.length, 0);
  const partial = run([...proc, ...boost('stat-lowering', { multiplier: { source: 'text', value: 1.5 } })]);
  assert.match(partial.specChoices![0]!.label, /50% → 75%/);
});

test('Lunge power (+200% to one move) and move stat-drop multipliers', async () => {
  const mod = (modifier: Record<string, unknown>) => compiled(oneClause('x.', { kind: 'modifier', holder: 'self', while: [], modifier }), 7);
  const lungeDrop = mod({ kind: 'move-stat-drop-multiplier', moveId: 641, multiplier: { source: 'text', value: 3 } });
  const bridge = mod({ kind: 'move-stat-drop-multiplier', multiplier: { source: 'text', value: 6 } });
  assert.equal(moveStatDropMultiplier(641, lungeDrop), 3);
  assert.equal(moveStatDropMultiplier(539, lungeDrop), 1);
  assert.equal(moveStatDropMultiplier(539, bridge), 6);

  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const original = data.pairs.find((p) => p.syncMove && p.moves.some((m) => m.basePower > 0 && m.category !== 'Status'))!;
  const lunge = { ...original.moves.find((m) => m.basePower > 0 && m.category !== 'Status')!, id: 641, basePower: 100, description: null, group: 'Move' };
  const other = { ...lunge, id: 642 };
  const pair: StructuredPair = { ...original, passiveSkillIds: [7], teamSkills: [], grid: [], moves: [lunge, other] };
  delete pair.superawakening; delete pair.forms;
  const build: PairBuildSelection = { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  const power = (moveId: number) => evaluateAttack({ focal: build, partners: [{ ...build, pair: { ...pair, id: 'a', passiveSkillIds: [] } }, { ...build, pair: { ...pair, id: 'b', passiveSkillIds: [] } }], moveId,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} },
    state: { attackRank: 0, specialAttackRank: 0, critical: false, syncBuffRanks: 0, weather: 'none', terrainTypeId: null, zoneTypeId: null,
      superEffective: false, superEffectiveUpNext: false, physicalMovesUpNext: 0, specialMovesUpNext: 0, syncMoveUpNext: 0, targetCount: 1, ignoreAoeDecay: false } },
    { gridAbilities: new Map(), passives: new Map([[7, mod({ kind: 'damage-boost', scope: 'move', moveIds: [641], amount: { source: 'text', value: 2 } })]]) }).damage.movePower;
  assert.equal(power(641), 300);
  assert.equal(power(642), 100);
});

test('HP threshold triggers fire when HP crosses down; Multistrike per-hit triggers fire per hit', () => {
  const hp = compiled(oneClause('x.', { kind: 'trigger', on: { kind: 'hp-at-or-below', percent: 50 }, when: [], limit: { perBattle: 1 },
    effects: [{ kind: 'grant-next', next: 'physical', ranks: { source: 'text', value: 2 }, target: 'self' }] }), 7);
  const team = new Map<string, readonly TypedMechanic[]>([['owner', hp], ['ally', []]]);
  let state = applyHpChange(initialBattleState(['owner', 'ally']), 'owner', 70, team);
  assert.equal(state.pairStates.owner!.physicalMovesUpNext, 0);
  state = applyHpChange(state, 'owner', 50, team);
  assert.equal(state.pairStates.owner!.physicalMovesUpNext, 2);
  state = applyHpChange(applyHpChange(state, 'owner', 90, team), 'owner', 20, team);
  assert.equal(state.pairStates.owner!.physicalMovesUpNext, 2, 'once per battle');
  assert.equal(applyHpChange(initialBattleState(['owner', 'ally']), 'ally', 10, team).pairStates.owner!.physicalMovesUpNext, 0, 'own HP only');

  const perHit = compiled(oneClause('x.', { kind: 'trigger', on: { kind: 'move-used', by: 'self', category: 'attack', requiresSuccess: true, perHit: true }, when: [],
    effects: [{ kind: 'grant-next', next: 'sync', ranks: { source: 'text', value: 1 }, target: 'self' }] }), 7);
  const t2 = new Map<string, readonly TypedMechanic[]>([['owner', perHit]]);
  const attack = (extra: Partial<PlannerAction>): PlannerAction => ({ id: '10', label: 'm', actorPairId: 'owner', kind: 'move', gaugeCost: 0, effects: [], damageCategory: 'physical', targetsOpponents: true, ...extra });
  const run = (action: PlannerAction) => applyActionWithTeamTriggers({ ...initialBattleState(['owner']), enforceGauge: false }, action, t2, [], [{ targetId: 'enemy', typeRebuffRanks: {}, statRanks: {}, conditions: [] }]);
  assert.equal(run(attack({})).pairStates.owner!.syncMoveUpNext, 1);
  assert.equal(run(attack({ multistrike: { min: 3, max: 3 } })).pairStates.owner!.syncMoveUpNext, 3);
  const ranged = run(attack({ multistrike: { min: 2, max: 5 } }));
  assert.equal(ranged.pairStates.owner!.syncMoveUpNext, 2, 'unpicked: the certain minimum');
  assert.deepEqual(ranged.specChoices!.map((o) => o.label), ['Hits: 2', 'Hits: 3', 'Hits: 4', 'Hits: 5']);
  assert.equal(run(attack({ multistrike: { min: 2, max: 5 }, selectedOutcomeIds: ['hits:10:4'] })).pairStates.owner!.syncMoveUpNext, 4);
});

test('per-hit triggers count every opponent hit; "is successful" triggers and effects on the target count once', () => {
  const on = (perHit: boolean) => ({ kind: 'move-used' as const, by: 'self' as const, category: 'attack' as const, requiresSuccess: true, ...(perHit ? { perHit: true as const } : {}) });
  const sync = { kind: 'grant-next' as const, next: 'sync' as const, ranks: { source: 'text' as const, value: 1 }, target: 'self' as const };
  const drop = { kind: 'lower-opponent-stat' as const, stat: 'defense' as const, ranks: { source: 'text' as const, value: 1 }, target: 'attack-targets' as const };
  const enemies = (hit: number) => ['a', 'b', 'c'].map((targetId, i) => ({ targetId, typeRebuffRanks: {}, statRanks: {}, conditions: [], ...(i < hit ? {} : { successful: false }) }));
  const run = (mechanics: readonly TypedMechanic[], hit: number, extra: Partial<PlannerAction> = {}) => applyActionWithTeamTriggers({ ...initialBattleState(['owner']), enforceGauge: false },
    { id: '10', label: 'm', actorPairId: 'owner', kind: 'move', gaugeCost: 0, effects: [], damageCategory: 'special', targetsOpponents: true, ...extra }, new Map([['owner', mechanics]]), [], enemies(hit));
  const strike = compiled(oneClause('x.', { kind: 'trigger', on: on(true), when: [], effects: [sync] }), 7);
  assert.deepEqual([1, 2, 3].map((hit) => run(strike, hit).pairStates.owner!.syncMoveUpNext), [1, 2, 3]);
  assert.equal(run(strike, 3, { multistrike: { min: 2, max: 2 } }).pairStates.owner!.syncMoveUpNext, 6);
  assert.equal(run(compiled(oneClause('x.', { kind: 'trigger', on: on(false), when: [], effects: [sync] }), 7), 3).pairStates.owner!.syncMoveUpNext, 1);
  const lowered = run(compiled(oneClause('x.', { kind: 'trigger', on: on(true), when: [], effects: [drop] }), 7), 3).opponentStatRanks!;
  assert.deepEqual(['a', 'b', 'c'].map((id) => lowered[id]?.defense), [-1, -1, -1]);
  // A chance is rolled for each opponent, and the first one keeps its old id.
  const lucky = compiled(oneClause('x.', { kind: 'trigger', on: on(true), when: [], chance: { source: 'text', value: 50 }, effects: [sync] }), 7);
  const ids = run(lucky, 3).specChoices!.map((o) => o.id);
  assert.equal(ids.length, 3);
  assert.equal(ids[0], run(lucky, 1).specChoices![0]!.id);
  assert.equal(run(lucky, 3, { selectedOutcomeIds: ids.slice(0, 2) }).pairStates.owner!.syncMoveUpNext, 2);
});

test('Multistrike hit ranges decode from every tagged move', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const seen = new Map<string, string>();
  for (const pair of data.pairs) for (const move of pair.moves) {
    const tags = String(move.tags);
    if (tags !== 'Continues' && !(Number(tags) & 1024)) continue;
    const action = decodeMoveBattleEffects(move, pair.id);
    assert.ok(action.multistrike, move.name);
    seen.set(move.name, `${action.multistrike!.min}-${action.multistrike!.max}`);
  }
  assert.equal(seen.get('Twineedle'), '2-2');
  assert.equal(seen.get('Bullet Seed'), '2-5');
  assert.equal(seen.get('Surging Strikes'), '3-3');
});

test('opponents-on-field gates triggers and needs the count', () => {
  const spec = oneClause('x.', { kind: 'trigger', on: { kind: 'move-used', by: 'self', category: 'attack', requiresSuccess: true },
    when: [{ kind: 'opponents-on-field', count: 1 }], effects: [{ kind: 'grant-next', next: 'special', ranks: { source: 'text', value: 1 }, target: 'self' }] });
  assert.ok(validateMechanicSpec(spec).supported);
  const team = new Map<string, readonly TypedMechanic[]>([['owner', compiled(spec, 7)]]);
  const attack: PlannerAction = { id: '10', label: 'm', actorPairId: 'owner', kind: 'move', gaugeCost: 0, effects: [], damageCategory: 'physical', targetsOpponents: true };
  const run = (count?: number) => applyActionWithTeamTriggers({ ...initialBattleState(['owner']), enforceGauge: false, ...(count ? { opponentsOnField: count } : {}) },
    attack, team, [], [{ targetId: 'enemy', typeRebuffRanks: {}, statRanks: {}, conditions: [] }]).pairStates.owner!.specialMovesUpNext;
  assert.equal(run(1), 1);
  assert.equal(run(3), 0);
  assert.throws(() => run(), /number of opponents/);
});

test('enemy critical-hit protection blocks crits unless the attacker ignores it', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const original = data.pairs.find((p) => p.syncMove && p.moves.some((m) => m.basePower > 0 && m.category !== 'Status'))!;
  const move = { ...original.moves.find((m) => m.basePower > 0 && m.category !== 'Status')!, basePower: 100, description: null, group: 'Move' };
  const pair: StructuredPair = { ...original, passiveSkillIds: [7], teamSkills: [], grid: [], moves: [move] };
  delete pair.superawakening; delete pair.forms;
  const build: PairBuildSelection = { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  const piercing = compiled(oneClause('x.', { kind: 'modifier', holder: 'self', while: [],
    modifier: { kind: 'bypass-target-protection', ignores: ['damage-reduction-passives', 'critical-protection', 'enduring'] } }), 7);
  const crit = (mechanics: TypedMechanic[], criticalProtection: boolean) => evaluateAttack({ focal: build,
    partners: [{ ...build, pair: { ...pair, id: 'a', passiveSkillIds: [] } }, { ...build, pair: { ...pair, id: 'b', passiveSkillIds: [] } }], moveId: move.id,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, ...(criticalProtection ? { criticalProtection } : {}) },
    state: { attackRank: 0, specialAttackRank: 0, critical: true, syncBuffRanks: 0, weather: 'none', terrainTypeId: null, zoneTypeId: null,
      superEffective: false, superEffectiveUpNext: false, physicalMovesUpNext: 0, specialMovesUpNext: 0, syncMoveUpNext: 0, targetCount: 1, ignoreAoeDecay: false } },
    { gridAbilities: new Map(), passives: new Map([[7, mechanics]]) }).damage.environmentMultiplier;
  const normal = crit([], false);
  assert.ok(crit([], true) < normal, 'protected: no crit');
  assert.equal(crit(piercing, true), normal, 'Piercing Blows gets past it');
  assert.match(JSON.stringify(validateMechanicSpec(oneClause('x.', { kind: 'modifier', holder: 'self', while: [],
    modifier: { kind: 'bypass-target-protection', ignores: ['miss', 'miss'] } }))), /distinct/);
});

test('Quick Move tag: decoded from bit 2, filters triggers, and its moves get MP back', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const moves = data.pairs.flatMap((p) => p.moves.map((m) => ({ pair: p.id, m })));
  const tagged = (name: string) => decodeMoveBattleEffects(moves.find((x) => x.m.name === name)!.m, 'p').effectTags?.includes('QuickMove');
  for (const name of ['Quick Attack', 'Aqua Jet', 'Fly', 'Phantom Force', 'Almighty Flash Bullet Punch']) assert.ok(tagged(name), name);
  for (const name of ['Thunderbolt', 'Giga Impact']) assert.ok(!tagged(name), name);

  const spec = oneClause('x.', { kind: 'trigger', on: { kind: 'sync-used', by: 'self' }, when: [],
    effects: [{ kind: 'restore-mp', move: 'quick-moves', amount: { source: 'text', value: 1 } }] });
  const onQuick = oneClause('x.', { kind: 'trigger', on: { kind: 'move-used', by: 'self', effectTag: 'quick-move', requiresSuccess: false }, when: [],
    effects: [{ kind: 'grant-next', next: 'physical', ranks: { source: 'text', value: 1 }, target: 'self' }] });
  for (const s of [spec, onQuick]) assert.ok(validateMechanicSpec(s).supported, JSON.stringify(validateMechanicSpec(s)));
  const team = new Map<string, readonly TypedMechanic[]>([['owner', [...compiled(spec, 7), ...compiled(onQuick, 7)]]]);
  const quick: PlannerAction = { id: '98', label: 'Quick Attack', actorPairId: 'owner', kind: 'move', gaugeCost: 0, effects: [], damageCategory: 'physical', maximumUses: 3, effectTags: ['QuickMove'] };
  const slow: PlannerAction = { ...quick, id: '99', label: 'Slam', effectTags: [] };
  let state = applyActionWithTeamTriggers({ ...initialBattleState(['owner']), enforceGauge: false }, quick, team, [], []);
  assert.equal(state.pairStates.owner!.physicalMovesUpNext, 1);
  state = applyActionWithTeamTriggers(state, slow, team, [], []);
  assert.equal(state.pairStates.owner!.physicalMovesUpNext, 0, 'the untagged attack uses up the Next and does not re-grant it');
  state = applyActionWithTeamTriggers({ ...state, syncCountdown: 0 }, { id: 's', label: 's', actorPairId: 'owner', kind: 'sync', gaugeCost: 0, effects: [] }, team, [], []);
  assert.equal(state.pairStates.owner!.remainingUses['98'], 3, 'Quick Attack back to full');
  assert.equal(state.pairStates.owner!.remainingUses['99'], 2, 'the other move is not restored');
});

test('Multistrike damage: every hit is a full calculation, summed; Triple Axel escalates', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const original = data.pairs.find((p) => p.syncMove && p.moves.some((m) => m.basePower > 0 && m.category !== 'Status'))!;
  const base = { ...original.moves.find((m) => m.basePower > 0 && m.category !== 'Status')!, basePower: 100, group: 'Move', target: 'OpponentSingle' };
  const single = { ...base, id: 1, tags: 'none', description: null };
  const twice = { ...base, id: 2, tags: 'Continues', description: 'Attacks twice in a row.' };
  const ranged = { ...base, id: 3, tags: 'Continues', description: 'Attacks the target two to five times in a row.' };
  const axel = { ...base, id: 4, tags: 'Continues', description: 'Attacks up to three times in a row.\nThis attack’s power increases for each hit.\n(The second attack is twice as powerful as the first attack, and the third attack is three times as powerful as the first attack.)' };
  assert.deepEqual(multistrikeOf(axel), { min: 1, max: 3, escalating: true });
  const pair: StructuredPair = { ...original, passiveSkillIds: [], teamSkills: [], grid: [], moves: [single, twice, ranged, axel] };
  delete pair.superawakening; delete pair.forms;
  const build: PairBuildSelection = { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  const top = (moveId: number, hits?: number) => evaluateAttack({ focal: build,
    partners: [{ ...build, pair: { ...pair, id: 'a' } }, { ...build, pair: { ...pair, id: 'b' } }], moveId,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} },
    state: { attackRank: 0, specialAttackRank: 0, critical: false, syncBuffRanks: 0, weather: 'none', terrainTypeId: null, zoneTypeId: null,
      superEffective: false, superEffectiveUpNext: false, physicalMovesUpNext: 0, specialMovesUpNext: 0, syncMoveUpNext: 0, targetCount: 1, ignoreAoeDecay: false,
      ...(hits ? { hits } : {}) } }, { gridAbilities: new Map(), passives: new Map() }).scoreRolls.at(-1)!.damage;
  const one = top(1);
  assert.equal(top(2), 2 * one);
  assert.equal(top(3), 2 * one, 'unpicked: the minimum two hits');
  assert.equal(top(3, 5), 5 * one);
  assert.throws(() => top(3, 6), /2–5 times/);
  assert.equal(top(4), one, 'Triple Axel unpicked: one hit');
  const axel3 = top(4, 3);
  assert.ok(Math.abs(axel3 - 6 * one) <= 3, `×1 + ×2 + ×3 ≈ 6 hits' worth (${axel3} vs ${6 * one})`);
});

test('enemy damage-reduction passives multiply and are skipped by attackers that ignore them', async () => {
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const original = data.pairs.find((p) => p.syncMove && p.moves.some((m) => m.basePower > 0 && m.category === 'Physical'))!;
  const move = { ...original.moves.find((m) => m.basePower > 0 && m.category === 'Physical')!, basePower: 100, description: null, group: 'Move', tags: 'none' };
  const pair: StructuredPair = { ...original, passiveSkillIds: [7], teamSkills: [], grid: [], moves: [move] };
  delete pair.superawakening; delete pair.forms;
  const build: PairBuildSelection = { pair, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  const piercing = compiled(oneClause('x.', { kind: 'modifier', holder: 'self', while: [],
    modifier: { kind: 'bypass-target-protection', ignores: ['damage-reduction-passives'] } }), 7);
  const env = (mechanics: TypedMechanic[], damageReductions: Array<{ category: 'physical' | 'special' | 'all'; fraction: number }>) => evaluateAttack({ focal: build,
    partners: [{ ...build, pair: { ...pair, id: 'a', passiveSkillIds: [] } }, { ...build, pair: { ...pair, id: 'b', passiveSkillIds: [] } }], moveId: move.id,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, damageReductions },
    state: { attackRank: 0, specialAttackRank: 0, critical: false, syncBuffRanks: 0, weather: 'none', terrainTypeId: null, zoneTypeId: null,
      superEffective: false, superEffectiveUpNext: false, physicalMovesUpNext: 0, specialMovesUpNext: 0, syncMoveUpNext: 0, targetCount: 1, ignoreAoeDecay: false } },
    { gridAbilities: new Map(), passives: new Map([[7, mechanics]]) }).damage.environmentMultiplier;
  assert.equal(env([], [{ category: 'physical', fraction: 0.7 }]), 0.30000000000000004);
  assert.equal(env([], [{ category: 'special', fraction: 0.7 }]), 1, 'other category');
  assert.ok(Math.abs(env([], [{ category: 'physical', fraction: 0.5 }, { category: 'all', fraction: 0.2 }]) - 0.4) < 1e-9, 'multiply');
  assert.equal(env(piercing, [{ category: 'physical', fraction: 0.7 }]), 1, 'ignored');
});

test('auto-Potion passives fire each time HP drops to half while the Potion has MP', () => {
  const spec = oneClause('x.', { kind: 'trigger', on: { kind: 'hp-at-or-below', percent: 50 }, when: [{ kind: 'move-mp-left', moveId: 19001 }], effects: [
    { kind: 'reduce-mp', moveId: 19001, amount: { source: 'text', value: 1 } },
    { kind: 'grant-next', next: 'special', ranks: { source: 'text', value: 3 }, target: 'self' }] });
  assert.ok(validateMechanicSpec(spec).supported, JSON.stringify(validateMechanicSpec(spec)));
  const team = new Map<string, readonly TypedMechanic[]>([['owner', compiled(spec, 7)]]);
  let state = initialBattleState(['owner']);
  assert.throws(() => applyHpChange(state, 'owner', 40, team), /MP of move 19001 is unknown/);
  recordMoveMaximums(state, [{ id: '19001', label: 'Potion', actorPairId: 'owner', kind: 'trainer-move', gaugeCost: 0, effects: [], maximumUses: 2 }]);
  const cycle = (s: typeof state) => applyHpChange(applyHpChange(s, 'owner', 40, team), 'owner', 100, team);
  state = cycle(state);
  assert.deepEqual([state.pairStates.owner!.specialMovesUpNext, state.pairStates.owner!.remainingUses['19001']], [3, 1]);
  state = cycle(state);
  assert.deepEqual([state.pairStates.owner!.specialMovesUpNext, state.pairStates.owner!.remainingUses['19001']], [6, 0]);
  state = cycle(state);
  assert.equal(state.pairStates.owner!.specialMovesUpNext, 6, 'no MP left: nothing');
});

test('go-list blocks: MP 0 event, move/sync/max trigger, opponents hit, stat reset, opponent field effect, shared limit, No Evasion, first sync', () => {
  const trig = (on: unknown, effects: unknown[], extra: Record<string, unknown> = {}) => oneClause('x.', { kind: 'trigger', on, when: [], effects, ...extra });
  const next = (n: string, r = 1) => ({ kind: 'grant-next', next: n, ranks: { source: 'text', value: r }, target: 'self' });
  const enemy = (conditions: string[] = []) => [{ targetId: 'enemy', typeRebuffRanks: {}, statRanks: {}, conditions }];
  const run = (spec: MechanicSpec, action: PlannerAction, setup: (s: ReturnType<typeof initialBattleState>) => void = () => {}) => {
    assert.ok(validateMechanicSpec(spec).supported, JSON.stringify(validateMechanicSpec(spec)));
    const state = { ...initialBattleState(['owner']), enforceGauge: false, syncCountdown: 0, opponentsOnField: 3 };
    setup(state);
    return applyActionWithTeamTriggers(state, action, new Map([['owner', compiled(spec, 7)]]), [], enemy());
  };
  const move = (id: string, extra: Partial<PlannerAction> = {}): PlannerAction => ({ id, label: id, actorPairId: 'owner', kind: 'move', gaugeCost: 0, effects: [],
    damageCategory: 'special', targetsOpponents: true, moveTarget: 'OpponentSingle', ...extra });
  const sync = (extra: Partial<PlannerAction> = {}): PlannerAction => ({ id: 's', label: 's', actorPairId: 'owner', kind: 'sync', gaugeCost: 0, effects: [], damageCategory: 'special', moveTarget: 'OpponentSingle', ...extra });

  // 1st Almighty Aura Sphere MP 0: fires when its last MP is used.
  const mp0 = trig({ kind: 'move-mp-depleted', moveId: 6185 }, [{ kind: 'apply-field', field: 'circle', id: 'Kalos Circle (Special)' }], { limit: { perBattle: 1 } });
  const aura = move('6185', { maximumUses: 2 });
  assert.ok(!run(mp0, aura).fields.some((f) => f.kind === 'circle'));
  assert.ok(run(mp0, aura, (s) => { s.pairStates.owner!.remainingUses = { 6185: 1 }; }).fields.some((f) => f.id === 'Kalos Circle (Special)'));

  // Hard Knocks: moves, sync moves and max moves.
  const knocks = trig({ kind: 'move-used', by: 'self', targets: 'opponent', requiresSuccess: true, includeSyncAndMax: true }, [next('special')]);
  assert.equal(run(knocks, sync()).pairStates.owner!.specialMovesUpNext, 1);
  assert.equal(run(knocks, move('10')).pairStates.owner!.specialMovesUpNext, 1, 'ordinary moves count too');
  assert.equal(run(knocks, sync({ moveTarget: 'AllyAll' })).pairStates.owner!.specialMovesUpNext, 0, 'not when the sync targets allies');

  // Continuously Expel Energy: opponents the sync hit.
  const one = oneClause('x.', { kind: 'trigger', on: { kind: 'sync-used', by: 'self' }, when: [{ kind: 'opponents-hit', count: 1 }], effects: [next('special', 3)] });
  const three = oneClause('x.', { kind: 'trigger', on: { kind: 'sync-used', by: 'self' }, when: [{ kind: 'opponents-hit', count: 3 }], effects: [next('physical', 1)] });
  assert.equal(run(one, sync()).pairStates.owner!.specialMovesUpNext, 3);
  assert.equal(run(three, sync({ syncRoles: ['strike'] })).pairStates.owner!.physicalMovesUpNext, 1, 'EX strike sync hits all three');
  assert.equal(run(one, sync({ moveTarget: 'OpponentAll' })).pairStates.owner!.specialMovesUpNext, 0);

  // Sync Stat Reboot.
  const reboot = run(trig({ kind: 'sync-used', by: 'self' }, [{ kind: 'reset-lowered-stats' }]), sync(),
    (s) => Object.assign(s.pairStates.owner!, { attackRank: -2, defenseRank: 3, speedRank: -1 }));
  assert.deepEqual([reboot.pairStates.owner!.attackRank, reboot.pairStates.owner!.defenseRank, reboot.pairStates.owner!.speedRank], [0, 3, 0]);

  // No Stat Increases on the opponents' field.
  const nsi = run(trig({ kind: 'sync-used', by: 'self' }, [{ kind: 'apply-opponent-field-effect', id: 'No Stat Increases' }]), sync());
  assert.ok(nsi.fields.some((f) => f.kind === 'effect' && f.side === 'opponents' && f.id === 'No Stat Increases'));

  // Dance of Yellow Tones: one shared activation.
  const dance: MechanicSpec = { ...base(), family: 'dance', passives: [{ id: 7, name: 'Dance', text: 'A. B.' }], clauses: [
    { quote: 'A.', rule: { kind: 'trigger', on: { kind: 'move-used', by: 'self', category: 'physical', requiresSuccess: true }, when: [], limit: { perBattle: 1, group: 'break' },
      effects: [{ kind: 'apply-opponent-break', category: 'physical', target: 'attack-targets' }] } as never },
    { quote: 'B.', rule: { kind: 'trigger', on: { kind: 'move-used', by: 'self', category: 'special', requiresSuccess: true }, when: [], limit: { perBattle: 1, group: 'break' },
      effects: [{ kind: 'apply-opponent-break', category: 'special', target: 'attack-targets' }] } as never }] };
  assert.ok(validateMechanicSpec(dance).supported, JSON.stringify(validateMechanicSpec(dance)));
  const team = new Map([['owner', compiled(dance, 7)]]);
  let state = applyActionWithTeamTriggers({ ...initialBattleState(['owner']), enforceGauge: false }, move('10', { damageCategory: 'physical' }), team, [], enemy());
  state = applyActionWithTeamTriggers(state, move('11'), team, [], enemy());
  assert.deepEqual(Object.keys(state.opponentBreaks?.enemy ?? {}), ['physical'], 'only one of the two ever activates');

  // No Evasion target condition.
  const easy = oneClause('x.', { kind: 'trigger', on: { kind: 'move-used', by: 'self', category: 'attack', requiresSuccess: true },
    when: [{ kind: 'target-condition', conditions: ['no evasion'] }], effects: [{ kind: 'raise-stat', stat: 'speed', ranks: { source: 'text', value: 1 }, target: 'all-allies' }] });
  assert.ok(validateMechanicSpec(easy).supported);
  const t2 = new Map([['owner', compiled(easy, 7)]]);
  assert.equal(applyActionWithTeamTriggers({ ...initialBattleState(['owner']), enforceGauge: false }, move('10'), t2, [], enemy(['No Evasion'])).pairStates.owner!.speedRank, 1);
  assert.equal(applyActionWithTeamTriggers({ ...initialBattleState(['owner']), enforceGauge: false }, move('10'), t2, [], enemy()).pairStates.owner!.speedRank, 0);
});

test('move-type filter and removing weather/terrain', () => {
  const rock = oneClause('x.', { kind: 'trigger', on: { kind: 'move-used', by: 'self', category: 'attack', moveType: 'Rock', requiresSuccess: true }, when: [],
    limit: { perBattle: 1 }, effects: [{ kind: 'apply-field', field: 'zone', id: 'Rock Zone' }] });
  const clear = oneClause('x.', { kind: 'trigger', on: { kind: 'entry' }, when: [], limit: { perBattle: 1 }, effects: [{ kind: 'remove-fields', fields: ['weather', 'terrain'] }] });
  for (const s of [rock, clear]) assert.ok(validateMechanicSpec(s).supported, JSON.stringify(validateMechanicSpec(s)));
  const attack = (typeId: number): PlannerAction => ({ id: '10', label: 'm', actorPairId: 'owner', kind: 'move', gaugeCost: 0, effects: [], damageCategory: 'physical', typeId });
  const run = (typeId: number) => applyActionWithTeamTriggers({ ...initialBattleState(['owner']), enforceGauge: false }, attack(typeId), new Map([['owner', compiled(rock, 7)]]), [], []);
  assert.ok(run(13).fields.some((f) => f.id === 'Rock Zone'));
  assert.ok(!run(9).fields.some((f) => f.id === 'Rock Zone'));
  const state = { ...initialBattleState(['owner']), fields: [{ kind: 'weather' as const, id: 'sun', side: 'allies' as const, remainingActions: null },
    { kind: 'zone' as const, id: 'Fire Zone', side: 'allies' as const, remainingActions: null }] };
  const after = applyTeamEntryMechanics(state, [{ pairId: 'owner', themes: [], mechanics: compiled(clear, 7) }], []);
  assert.deepEqual(after.fields.map((f) => f.id), ['Fire Zone']);
});

test('Speed increases become Physical Next (Ancient Ogre Wingbeats); Shadow Force carries the shadow-presence tag', async () => {
  const spec = oneClause('x.', { kind: 'trigger', on: { kind: 'sync-used', by: 'self' }, when: [], effects: [{ kind: 'convert-stat-raises-to-next', stat: 'speed', next: 'physical' }] });
  assert.ok(validateMechanicSpec(spec).supported);
  const run = (speed: number) => applyActionWithTeamTriggers({ ...initialBattleState(['owner']), enforceGauge: false, syncCountdown: 0,
    pairStates: { owner: { ...initialBattleState(['owner']).pairStates.owner!, speedRank: speed, physicalMovesUpNext: 1 } } },
    { id: 's', label: 's', actorPairId: 'owner', kind: 'sync', gaugeCost: 0, effects: [] }, new Map([['owner', compiled(spec, 7)]]), [], []).pairStates.owner!;
  assert.deepEqual([run(4).speedRank, run(4).physicalMovesUpNext], [0, 5]);
  assert.deepEqual([run(-2).speedRank, run(-2).physicalMovesUpNext], [-2, 1], 'lowered Speed is not an increase');
  const data = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
  const shadowForce = data.pairs.flatMap((p) => p.moves).find((m) => m.name === 'Shadow Force')!;
  assert.ok(decodeMoveBattleEffects(shadowForce, 'p').effectTags?.includes('ShadowPresence'));
});

test('MP 0 on any move restores that move once per move; restore-mp of one named move', () => {
  const anyMove = oneClause('x.', { kind: 'trigger', on: { kind: 'move-mp-depleted' }, when: [], limit: { perBattle: 1, perMove: true },
    effects: [{ kind: 'restore-mp', move: 'used-move', amount: { source: 'text', value: 1 } }] });
  const named = oneClause('x.', { kind: 'trigger', on: { kind: 'max-used', by: 'self' }, when: [],
    effects: [{ kind: 'restore-mp', move: 'move-id', moveId: 8210, amount: { source: 'text', value: 1 } }] });
  for (const s of [anyMove, named]) assert.ok(validateMechanicSpec(s).supported, JSON.stringify(validateMechanicSpec(s)));
  const team = new Map([['owner', compiled(anyMove, 7)]]);
  const use = (id: string): PlannerAction => ({ id, label: id, actorPairId: 'owner', kind: 'move', gaugeCost: 0, effects: [], maximumUses: 1 });
  let state = applyActionWithTeamTriggers({ ...initialBattleState(['owner']), enforceGauge: false }, use('1'), team, [], []);
  assert.equal(state.pairStates.owner!.remainingUses['1'], 1, 'MP 0 → restored to 1');
  state = applyActionWithTeamTriggers(state, use('1'), team, [], []);
  assert.equal(state.pairStates.owner!.remainingUses['1'], 0, 'only the first time for that move');
  state = applyActionWithTeamTriggers(state, use('2'), team, [], []);
  assert.equal(state.pairStates.owner!.remainingUses['2'], 1, 'another move has its own first time');
  const t2 = new Map([['owner', compiled(named, 7)]]);
  let s2 = { ...initialBattleState(['owner']), enforceGauge: false };
  s2.pairStates.owner!.remainingUses = { 8210: 0 }; s2.pairStates.owner!.moveMaximumUses = { 8210: 2 };
  s2 = applyActionWithTeamTriggers(s2, { id: 'm', label: 'max', actorPairId: 'owner', kind: 'max', gaugeCost: 0, effects: [] }, t2, [], []);
  assert.equal(s2.pairStates.owner!.remainingUses['8210'], 1);
});

test('the stored catalog is what the specs say (run import:mechanics after editing one)', async () => {
  const catalog = JSON.parse(await readFile(new URL('../data/normalized/mechanics-catalog.json', import.meta.url), 'utf8')) as { passives: Array<{ id: number; name: string; mechanics: TypedMechanic[] }> };
  const stored = new Map(catalog.passives.map((passive) => [passive.id, passive]));
  for (const file of (await readdir(specDir)).filter((name) => name.endsWith('.json')))
    for (const [id, mechanics] of specTypedMechanics(await loadSpec(file.slice(0, -5))))
      if (stored.has(id)) assert.deepEqual(stored.get(id)!.mechanics, JSON.parse(JSON.stringify(mechanics)), `${stored.get(id)!.name} (${file})`);
});
