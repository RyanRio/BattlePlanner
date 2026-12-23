// Battle rules, enemy immunities, field damage reduction, and passives whose specs were added or completed with them.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { PlannerAction } from '../src/domain/battle-state.js';
import { specTypedMechanics, type MechanicSpec } from '../src/domain/mechanic-spec.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { AttackScenario, EnemyState, PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { commitAction, defaultSelection, previewAction, setTarget, startSession, type Builds } from '../src/engine/battle-session.js';
import { applyActionWithTeamTriggers, applyOpponentAction, applyTeamEntryMechanics, initialBattleState } from '../src/engine/battle-state.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { evaluateAttack } from '../src/engine/scenario.js';

const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const original = pairs.find((p) => p.syncMove && p.moves.some((m) => m.basePower > 0 && m.category === 'Physical'))!;
const move = { ...original.moves.find((m) => m.basePower > 0 && m.category === 'Physical')!, basePower: 100, typeId: 2, description: null, group: 'Move', tags: 'none' };
const pair: StructuredPair = { ...original, passiveSkillIds: [7], teamSkills: [], grid: [], moves: [move] };
delete pair.superawakening; delete pair.forms;

const catalog = (await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)))).passives;
const spec = async (family: string, passiveId: number): Promise<TypedMechanic[]> => {
  const file = JSON.parse(await readFile(new URL(`../data/mechanics/specs/${family}.json`, import.meta.url), 'utf8')) as MechanicSpec;
  return specTypedMechanics(file).get(passiveId)!;
};

interface Setup { mechanics?: TypedMechanic[]; enemy?: Partial<EnemyState>; state?: Partial<AttackScenario['state']>; hp?: number; typeId?: number; sync?: boolean }
const evaluate = ({ mechanics = [], enemy = {}, state = {}, hp, typeId = 2, sync = false }: Setup) => {
  const owner = { ...pair, moves: [{ ...move, typeId }] };
  const build: PairBuildSelection = { pair: owner, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } };
  const partner = (id: string) => ({ ...build, pair: { ...owner, id, passiveSkillIds: [] } });
  return evaluateAttack({ focal: build, partners: [partner('a'), partner('b')], moveId: sync ? owner.syncMove!.id : move.id,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, ...enemy },
    state: { attackRank: 0, specialAttackRank: 0, critical: false, syncBuffRanks: 0, weather: 'none', terrainTypeId: null, zoneTypeId: null,
      superEffective: false, superEffectiveUpNext: false, physicalMovesUpNext: 0, specialMovesUpNext: 0, syncMoveUpNext: 0, targetCount: 1, ignoreAoeDecay: false,
      ...(hp === undefined ? {} : { currentHPPercent: hp }), ...state } },
  { gridAbilities: new Map(), passives: new Map([[7, mechanics]]) });
};
const environment = (setup: Setup) => evaluate(setup).damage.environmentMultiplier;
const maximum = (setup: Setup) => evaluate(setup).scoreRolls.at(-1)!.damage;

test('battle rules: zero damage by category, and it shows in the assumptions', () => {
  const physical = evaluate({ enemy: { damageRules: [{ kind: 'no-damage-from-category', category: 'physical' }] } });
  assert.deepEqual([...new Set(physical.scoreRolls.map((roll) => roll.damage))], [0], 'every roll is 0');
  assert.ok(physical.assumptions.some((line) => line.includes('Battle rule: no damage from physical attacks')));
  assert.equal(environment({ enemy: { damageRules: [{ kind: 'no-damage-from-category', category: 'special' }] } }), 1);
});

test('battle rules: only super-effective attacks, with an exempt type', () => {
  const only = { damageRules: [{ kind: 'super-effective-only' as const, exceptTypeIds: [1] }] };
  assert.equal(environment({ enemy: only }), 0);
  assert.ok(environment({ enemy: only, state: { superEffective: true } }) > 0);
  assert.equal(environment({ enemy: only, typeId: 1 }), 1, 'Normal-type attacks are exempt');
  assert.equal(environment({ enemy: { damageRules: [{ kind: 'super-effective-only' }] }, typeId: 1 }), 0, 'without the exemption they are not');
});

test('battle rules: no damage until the target has a status condition or interference', () => {
  const rule = [{ kind: 'no-damage-unless-affected' as const }];
  assert.equal(environment({ enemy: { damageRules: rule } }), 0);
  for (const condition of ['Burned', 'Badly Poisoned', 'Flinching', 'Trapped'])
    assert.equal(environment({ enemy: { damageRules: rule, conditions: [condition] } }), 1, condition);
  assert.equal(environment({ enemy: { damageRules: rule, conditions: ['Restrained'] } }), 0, 'restrained is not interference');
});

test('battle rules: the super-effective bonus adds to the other power boosts', async () => {
  const damageRules = [{ kind: 'super-effective-power-bonus' as const, additive: 0.5 }];
  const state = { superEffective: true };
  const power = (setup: Setup) => evaluate(setup).damage.movePower;
  assert.equal(power({ enemy: { damageRules }, state }), 150);
  assert.equal(environment({ enemy: { damageRules }, state }), environment({ state }), 'not a damage multiplier');
  assert.equal(power({ enemy: { damageRules } }), 100, 'only super-effective attacks');
  const mechanics = await spec('8f4c2e8d392eefe9', 13010105); // Power Reserves 5: +50% in a pinch
  assert.equal(power({ enemy: { damageRules }, state, mechanics, hp: 25 }), 200, '+50% and +50% make +100%, not x2.25');
  assert.ok(evaluate({ enemy: { damageRules }, state }).assumptions.some((line) => line.includes('Battle rule: super-effective power +50%')));
  assert.throws(() => power({ enemy: { damageRules: [{ kind: 'super-effective-power-bonus', additive: 0 }] }, state }), /positive fraction/);
});

test('damage reduction can need a weather (Sunscreen) and leave sync moves alone', () => {
  const sunscreen: Partial<EnemyState> = { damageReductions: [{ category: 'all', fraction: 0.5, scope: 'move', weather: 'sun' }] };
  assert.equal(environment({ enemy: sunscreen, state: { weather: 'rain' } }), environment({ state: { weather: 'rain' } }));
  assert.equal(environment({ enemy: sunscreen, state: { weather: 'sun' } }), environment({ state: { weather: 'sun' } }) / 2);
  assert.equal(environment({ enemy: sunscreen, state: { weather: 'sun' }, sync: true }), environment({ state: { weather: 'sun' }, sync: true }));
});

test('stat-drop mitigation can apply to one defensive stat', () => {
  const defense = (statReductionMitigations: EnemyState['statReductionMitigations']) =>
    evaluate({ enemy: { defenseRank: -6, specialDefenseRank: -6, ...(statReductionMitigations ? { statReductionMitigations } : {}) } }).damage.defense;
  assert.equal(defense({ specialDefense: 0.3 }), defense(undefined), 'a physical attack ignores Sp. Def mitigation');
  assert.equal(defense({ defense: 0.3 }), Math.floor(100 * (1 - 0.45 * 0.7)), '-6 is x0.55; 30% of the drop is undone');
});

test('field damage reduction is passed only by Unhindered, passive damage reduction only by Piercing Blows', async () => {
  const unhindered = await spec('35069f2829e52b7e', 19010101);
  const piercing: TypedMechanic[] = [{ kind: 'spec-rule', rule: { kind: 'modifier', holder: 'self', while: [],
    modifier: { kind: 'bypass-target-protection', ignores: ['damage-reduction-passives'] } } }] as unknown as TypedMechanic[];
  const field: Partial<EnemyState> = { damageReductions: [{ category: 'physical', fraction: 0.5, source: 'field' }] };
  const passive: Partial<EnemyState> = { damageReductions: [{ category: 'physical', fraction: 0.5 }] };
  assert.equal(environment({ enemy: field }), 0.5);
  assert.equal(environment({ enemy: field, mechanics: piercing }), 0.5);
  assert.equal(environment({ enemy: field, mechanics: unhindered }), 1);
  assert.equal(environment({ enemy: passive, mechanics: piercing }), 1);
  assert.equal(environment({ enemy: passive, mechanics: unhindered }), 0.5);
});

test('Power Reserves 5: moves only, at 25% HP or below', async () => {
  const mechanics = await spec('8f4c2e8d392eefe9', 13010105);
  const plain = maximum({ hp: 25 });
  assert.equal(maximum({ mechanics, hp: 26 }), plain);
  assert.ok(Math.abs(maximum({ mechanics, hp: 25 }) / plain - 1.5) < 0.01);
  assert.equal(maximum({ mechanics, hp: 25, sync: true }), maximum({ hp: 25, sync: true }), 'not the sync move');
});

test('Better Prepared 5: off as soon as any of the target\'s stats is raised', async () => {
  const mechanics = await spec('8b233a8af451ffba', 13017305);
  const boosted = (enemy: Partial<EnemyState>) => maximum({ mechanics, enemy }) / maximum({ enemy });
  assert.ok(Math.abs(boosted({}) - 1.5) < 0.01);
  assert.ok(Math.abs(boosted({ specialDefenseRank: -2 }) - 1.5) < 0.01, 'lowered is fine');
  assert.equal(boosted({ specialDefenseRank: 1 }), 1);
  assert.equal(boosted({ speedRank: 1 }), 1);
});

test('Double Down 5 needs a super-effective sync move; Hunter\'s Instinct grows 5% per Speed rank lost', async () => {
  const doubleDown = await spec('5cb31666aaec729b', 16010305);
  const syncRatio = (superEffective: boolean) => maximum({ mechanics: doubleDown, sync: true, state: { superEffective } }) / maximum({ sync: true, state: { superEffective } });
  assert.ok(Math.abs(syncRatio(true) - 1.5) < 0.01);
  assert.equal(syncRatio(false), 1);
  const hunter = await spec('2881caf06f26a4ce', 13013201);
  const ratio = (speedRank: number) => maximum({ mechanics: hunter, enemy: { speedRank } }) / maximum({ enemy: { speedRank } });
  assert.ok(Math.abs(ratio(-6) - 1.3) < 0.01);
  assert.ok(Math.abs(ratio(-2) - 1.1) < 0.01);
  assert.equal(ratio(2), 1);
});

test('regional Pride and Spirit boost the whole team\'s attack moves of one category, by theme count', () => {
  const pride = catalog.get(28011401)!;
  assert.deepEqual(pride, [{ kind: 'team-scaled-damage-boost', scope: 'move', category: 'physical', theme: 'Kalos', base: 0.2, perAdditionalPair: 0.15, maximum: 0.5 }]);
  const spirits = [...catalog.values()].flat().filter((m) => m.kind === 'team-scaled-damage-boost' && m.category === 'special');
  assert.equal(spirits.length, 9);
  const special = pride.map((m) => ({ ...m, category: 'special' })) as TypedMechanic[];
  const plain = maximum({});
  assert.ok(Math.abs(maximum({ mechanics: pride }) / plain - 1.2) < 0.01, 'one source, no themed partner: 20%');
  assert.equal(maximum({ mechanics: special }), plain, 'a physical move gets nothing from the special version');
  assert.equal(maximum({ mechanics: pride, sync: true }), maximum({ sync: true }), 'moves only');
});

const target = (extra: object = {}) => [{ targetId: 'enemy', typeRebuffRanks: {}, statRanks: {}, conditions: [], ...extra }];
const attack: PlannerAction = { id: '10', label: 'm', actorPairId: 'owner', kind: 'move', gaugeCost: 0, effects: [], damageCategory: 'physical', targetsOpponents: true };

test('stats that cannot be lowered and blocked conditions stay unchanged when passives try', async () => {
  // Terrify 1 on entry.
  const terrify = [{ pairId: 'owner', themes: [], mechanics: await spec('6c0158f23fb5d8a6', 18040101) }];
  const enter = (extra: object) => applyTeamEntryMechanics(initialBattleState(['owner']), terrify, target(extra)).opponentStatRanks?.enemy?.attack ?? 0;
  assert.equal(enter({}), -1);
  assert.equal(enter({ statDropImmunities: ['attack'] }), 0);
  assert.equal(enter({ statDropImmunities: ['defense'] }), -1);

  const rule = (on: object, effect: object) => new Map<string, TypedMechanic[]>([['owner', [{ kind: 'spec-rule', rule: { kind: 'trigger', on, when: [], effects: [effect] } }] as unknown as TypedMechanic[]]]);
  const flinch = rule({ kind: 'move-used', by: 'self', requiresSuccess: true }, { kind: 'inflict-opponent-condition', condition: 'flinching', target: 'attack-targets' });
  const hit = (extra: object) => applyActionWithTeamTriggers({ ...initialBattleState(['owner']), enforceGauge: false }, attack, flinch, [], target(extra)).opponentConditions?.enemy ?? [];
  assert.deepEqual(hit({}), ['Flinching']);
  assert.deepEqual(hit({ conditionImmunities: ['flinching'] }), []);

  // Effects that reach the attacker when it hits one of ours.
  const counter = rule({ kind: 'hit-by-opponent-attack', by: 'self' }, { kind: 'lower-opponent-stat', stat: 'defense', ranks: 1, target: 'attack-targets' });
  const struck = (extra: object) => applyOpponentAction(initialBattleState(['owner']), { actorTargetId: 'enemy', kind: 'move', damageCategory: 'physical', targetPairId: 'owner' },
    counter, target(extra)).state.opponentStatRanks?.enemy?.defense ?? 0;
  assert.equal(struck({}), -1);
  assert.equal(struck({ statDropImmunities: ['defense'] }), 0);
});

test('a session never offers or applies a move effect the enemy is immune to', () => {
  const lowering = pairs.filter((p) => p.syncMove && !p.forms).flatMap((p) => p.moves.map((m) => ({ p, m })))
    .find(({ m }) => m.basePower > 0 && m.target === 'OpponentSingle' && /^Lowers the target’s Defense by \w+ stat ranks?\.$/.test(m.description ?? ''))!;
  const others = pairs.filter((p) => p.syncMove && !p.forms && p.id !== lowering.p.id).slice(0, 2);
  const builds = [lowering.p, ...others].map((p): PairBuildSelection => ({ pair: { ...p, passiveSkillIds: [], teamSkills: [] }, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } })) as Builds;
  const defenseAfter = (statDropImmunities: EnemyState['statDropImmunities']) => {
    const session = startSession({ builds, lookup: { gridAbilities: new Map(), passives: new Map() }, enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0,
      typeRebuffRanks: {}, conditions: [], ...(statDropImmunities ? { statDropImmunities } : {}) }, enemyHp: [100000], opponentCount: 1, weaknessTypeId: 1, syncCountdown: 9, syncBuffRanks: 0, enforceGauge: false });
    const preview = previewAction(session, session.actions.find((a) => a.actorPairId === lowering.p.id && a.id === String(lowering.m.id))!);
    const after = commitAction(session, preview, { selected: defaultSelection(preview) });
    return { offered: preview.outcomes.length, defense: after.enemies[0]!.defenseRank };
  };
  const open = defenseAfter(undefined);
  assert.ok(open.defense < 0 && open.offered > 0);
  assert.deepEqual(defenseAfter(['defense']), { offered: 0, defense: 0 });
});

test('enemyOverrides: each enemy keeps its own protections', () => {
  const chosen = pairs.filter((p) => p.syncMove && !p.forms && p.moves.some((m) => m.basePower > 0 && m.category === 'Physical' && m.target === 'OpponentSingle')).slice(0, 3);
  const builds = chosen.map((p): PairBuildSelection => ({ pair: { ...p, passiveSkillIds: [], teamSkills: [] }, moveLevel: 1, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } })) as Builds;
  const session = startSession({ builds, lookup: { gridAbilities: new Map(), passives: new Map() }, enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0,
    typeRebuffRanks: {} }, enemyOverrides: [undefined, { damageReductions: [{ category: 'physical', fraction: 0.5 }], statDropImmunities: ['defense'] }],
    enemyHp: [], opponentCount: 2, weaknessTypeId: 1, syncCountdown: 9, syncBuffRanks: 0, enforceGauge: false });
  const move = chosen[0]!.moves.find((m) => m.basePower > 0 && m.category === 'Physical' && m.target === 'OpponentSingle')!;
  const action = session.actions.find((a) => a.actorPairId === chosen[0]!.id && a.id === String(move.id))!;
  const top = (id: string) => previewAction(setTarget(session, id), action).across!.total.at(-1)!.damage;
  assert.ok(Math.abs(top('enemy-2') / top('enemy') - 0.5) < 0.05);
  assert.deepEqual(session.enemies.map((e) => e.statDropImmunities), [undefined, ['defense']]);
});
