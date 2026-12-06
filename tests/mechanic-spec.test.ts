import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import type { PlannerAction } from '../src/domain/battle-state.js';
import { compileMechanicSpec, normalizeText, specTypedMechanics, validateMechanicSpec, type MechanicSpec } from '../src/domain/mechanic-spec.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { AttackScenario, PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { advanceBattleTime, applyActionWithTeamTriggers, applyTeamEntryMechanics, initialBattleState } from '../src/engine/battle-state.js';
import { decodeMoveBattleEffects } from '../src/engine/decode-move-effects.js';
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
    /opponent effects on entry need target all-opponents/);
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
  delete pair.superawakening;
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
  team = await teamOf('10a05e120c77735b');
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
  team = await teamOf('055fe0725356345f');
  state = applyActionWithTeamTriggers(start(team), move('owner', 30, { targetPairId: 'ally' }), team, []);
  assert.deepEqual([state.pairStates.owner!.specialAttackRank, state.pairStates.ally!.specialAttackRank], [0, 2]);

  // Slippery: evasiveness. Blades of the Future: Booster Energy (trainer move 19170) or any ally's Electric Terrain.
  team = await teamOf('6cee461f95bcc35d');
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
