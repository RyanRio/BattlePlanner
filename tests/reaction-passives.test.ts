// Passives read on 2026-12-25: reactions, choices, scaling and type changes. Each check uses the catalog's own reading of a real passive.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { PlannerAction, PlannerBattleState } from '../src/domain/battle-state.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';
import type { PairBuildSelection } from '../src/domain/scenario.js';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { applyActionWithTeamTriggers, applyHpChange, applyOpponentAction, initialBattleState, recordMoveMaximums } from '../src/engine/battle-state.js';
import { commitAction, defaultSelection, previewAction, recordForm, startSession, type BattleSession, type Builds } from '../src/engine/battle-session.js';
import { loadMechanicsCatalog } from '../src/engine/load-mechanics.js';
import { moveOutcomes } from '../src/engine/battle-session.js';

const { pairs } = JSON.parse(await readFile(new URL('../data/normalized/structured-pairs.json', import.meta.url), 'utf8')) as { pairs: StructuredPair[] };
const lookup = await loadMechanicsCatalog(fileURLToPath(new URL('../data/normalized/mechanics-catalog.json', import.meta.url)));
const passive = (...ids: number[]): readonly TypedMechanic[] => ids.flatMap((id) => {
  const mechanics = lookup.passives.get(id) ?? [];
  assert.ok(mechanics.length && mechanics.every((m) => m.kind !== 'unsupported'), `passive ${id} is read`);
  return mechanics;
});
const team = (...ids: number[]) => new Map<string, readonly TypedMechanic[]>([['owner', passive(...ids)], ['ally', []]]);
const attack = (extra: Partial<PlannerAction> = {}): PlannerAction => ({ id: '10', label: 'attack', actorPairId: 'owner', kind: 'move', gaugeCost: 0, effects: [],
  damageCategory: 'special', targetsOpponents: true, moveTarget: 'OpponentSingle', typeId: 1, ...extra });
const sync = (extra: Partial<PlannerAction> = {}) => attack({ id: 's', kind: 'sync', ...extra });
const enemy = (extra: object = {}) => [{ targetId: 'enemy', typeRebuffRanks: {}, statRanks: {}, conditions: [] as string[], weaknessTypeId: 3, ...extra }];
const start = (setup: (s: PlannerBattleState) => void = () => {}) => {
  const state = { ...initialBattleState(['owner', 'ally']), enforceGauge: false, syncCountdown: 0, opponentsOnField: 3 };
  setup(state);
  return state;
};
const act = (ids: number[], action = attack(), setup?: (s: PlannerBattleState) => void, opponents: ReturnType<typeof enemy> = enemy()) =>
  applyActionWithTeamTriggers(start(setup), action, team(...ids), [], opponents);
/** The same action again with everything picked that the first try offered and `pick` accepts. */
const actPicking = (ids: number[], pick: (label: string) => boolean, action = attack()) => {
  const offered = act(ids, action).specChoices ?? [];
  return act(ids, { ...action, selectedOutcomeIds: offered.filter((choice) => pick(choice.label)).map((choice) => choice.id) });
};
const hit = (ids: number[], extra: object = {}, setup?: (s: PlannerBattleState) => void) => applyOpponentAction(start(setup),
  { actorTargetId: 'enemy', targetPairId: 'owner', kind: 'move', damageCategory: 'physical', ...extra }, team(...ids), enemy()).state;

test('a critical hit fires its passives when it is certain, and is a choice otherwise', () => {
  assert.equal(act([18040301]).pairStates.owner!.speedRank, 0, 'Amped Up: not assumed');
  assert.equal(act([18040301], attack({ guaranteedCritical: true })).pairStates.owner!.speedRank, 1);
  assert.equal(act([18040301], attack(), (s) => { s.pairStates.owner!.criticalRateRank = 3; }).pairStates.owner!.speedRank, 1);
  assert.equal(actPicking([18040301], (label) => /critical/.test(label)).pairStates.owner!.speedRank, 1);
});

test('Critical Hit Next lasts until the next damaging attack', () => {
  const given = act([17042509], attack({ damageCategory: undefined, pokemonStatusMove: true } as never)); // Follow-Through 9
  assert.equal(given.pairStates.owner!.criticalNext, true);
  const mechanics = team(18040301);
  const after = applyActionWithTeamTriggers({ ...given, enforceGauge: false }, attack(), mechanics, [], enemy());
  assert.equal(after.pairStates.owner!.speedRank, 1, 'the attack is a critical hit');
  assert.equal(after.pairStates.owner!.criticalNext, undefined);
});

test('Critical Hit Next covers every opponent and every hit of one attack, then it is gone', () => {
  const usable = pairs.filter((p) => p.syncMove && !p.forms);
  const twice = pairs.find((p) => p.moves.some((m) => m.name === 'Twineedle'))!;
  const wide = usable.find((p) => p !== twice && p.moves.some((m) => m.basePower > 0 && m.target === 'OpponentAll'))!;
  const other = usable.find((p) => p !== twice && p !== wide)!;
  const builds = [twice, wide, other].map((pair): PairBuildSelection => ({ pair: { ...pair, passiveSkillIds: [], teamSkills: [] }, moveLevel: 1, selectedGridCellIds: [],
    gear: { attack: 0, specialAttack: 0 } })) as Builds;
  const session = (criticalNext: boolean, criticalRateRank = 0) => startSession({ builds, lookup: { gridAbilities: new Map(), passives: new Map() }, opponentCount: 3, weaknessTypeId: 1,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, conditions: [] }, enemyHp: [], syncCountdown: 9, syncBuffRanks: 0,
    enforceGauge: false, pairStarts: [0, 1, 2].map(() => ({ ...(criticalNext ? { criticalNext } : {}), criticalRateRank })) });
  for (const [pair, name] of [[twice, 'Twineedle'], [wide, wide.moves.find((m) => m.basePower > 0 && m.target === 'OpponentAll')!.name]] as const) {
    const use = (s: BattleSession) => previewAction(s, s.actions.find((a) => a.actorPairId === pair.id && a.id === String(pair.moves.find((m) => m.name === name)!.id))!);
    const perEnemy = (s: BattleSession) => use(s).across!.perEnemy.map((hit) => hit.rolls.at(-1)!.damage);
    const next = session(true);
    assert.deepEqual(perEnemy(next), perEnemy(session(false, 3)), `${name}: as with certain critical hits`);
    assert.ok(perEnemy(next).every((damage, i) => damage > perEnemy(session(false))[i]!), `${name}: more than without`);
    // The second use is compared with a second use, because a move can also raise the user's stats.
    const plain = session(false), after = commitAction(next, use(next), { selected: [] });
    assert.equal(after.battle.pairStates[pair.id]!.criticalNext, undefined);
    assert.deepEqual(perEnemy(after), perEnemy(commitAction(plain, use(plain), { selected: [] })), `${name}: the next attack has none`);
  }
});

test('Hilbert’s Aim lowers the rebuff once per opponent, not once per battle', () => {
  const mechanics = team(99011701), fire = 2, normal = 1;
  const opponent = (targetId: string, weaknessTypeId = fire) => ({ targetId, typeRebuffRanks: {}, statRanks: {}, conditions: [] as string[], weaknessTypeId });
  const all = [opponent('center'), opponent('left'), opponent('right', normal)];
  const rebuffs = (state: PlannerBattleState) => all.map(({ targetId }) => state.opponentRebuffRanks?.[targetId]?.[fire] ?? 0);
  const use = (state: PlannerBattleState, hit: string[]) => applyActionWithTeamTriggers(state, attack({ moveTarget: hit.length > 1 ? 'OpponentAll' : 'OpponentSingle' }), mechanics, [],
    all.map((o) => ({ ...o, successful: hit.includes(o.targetId) })));
  let state = use(start(), ['center']);
  assert.deepEqual(rebuffs(state), [-1, 0, 0]);
  state = use(state, ['center']);
  assert.deepEqual(rebuffs(state), [-1, 0, 0], 'the center had its first time');
  state = use(state, ['center', 'left', 'right']);
  assert.deepEqual(rebuffs(state), [-1, -1, 0], 'the left side had not; the right side has another weakness');
  state = use(state, ['center', 'left', 'right']);
  assert.deepEqual(rebuffs(state), [-1, -1, 0]);
  assert.deepEqual(rebuffs(use(start(), ['center', 'left', 'right'])), [-1, -1, 0], 'an attack on all lowers each at once');
});

test('Supereffective ↑ Next waits for a supereffective attack', () => {
  const up = (s: PlannerBattleState) => { s.pairStates.owner!.superEffectiveUpNext = true; };
  assert.equal(act([], attack(), up).pairStates.owner!.superEffectiveUpNext, true);
  assert.equal(act([], attack({ typeId: 3 }), up).pairStates.owner!.superEffectiveUpNext, false);
});

test('reactions to the enemy: a hit, a sync hit, a miss, a knockout of our own', () => {
  assert.equal(hit([17083509]).pairStates.ally!.physicalMovesUpNext, 0, 'Larry & Flamigo react to sync moves only');
  assert.equal(hit([17083509], { kind: 'sync' }).pairStates.ally!.physicalMovesUpNext, 1);
  assert.equal(hit([18100609]).opponentStatRanks?.enemy?.defense, -1, 'Disarmoring Retaliation lowers the attacker');
  const fainted = applyHpChange(start(), 'owner', 0, team(17092701), enemy());
  assert.equal(fainted.pairStates.ally!.syncMoveUpNext, 10, 'Ball Guy: just before fainting');
  const ally = applyHpChange(start(), 'ally', 0, team(17097601), enemy());
  assert.equal(ally.pairStates.owner!.syncMoveUpNext, 10);
});

test('an ally’s raised stats give Sync Move ↑ Next once per action', () => {
  const raised = act([17083409], attack({ effects: [{ kind: 'raise-stat', stat: 'attack', ranks: 2, target: 'all-allies' }, { kind: 'raise-stat', stat: 'speed', ranks: 2, target: 'all-allies' }] }));
  assert.equal(raised.pairStates.ally!.syncMoveUpNext, 1);
  assert.equal(raised.pairStates.owner!.syncMoveUpNext, 1);
});

test('stat raises doubled, shared or flipped', () => {
  const up = { kind: 'raise-stat', stat: 'attack', ranks: 1, target: 'self' } as const;
  const status = attack({ damageCategory: undefined, pokemonStatusMove: true, effects: [up] } as never);
  assert.equal(act([18094301], status).pairStates.owner!.attackRank, 2, 'Double Buffer');
  assert.equal(act([18094301], attack({ effects: [up] })).pairStates.owner!.attackRank, 1, 'only status moves');
  assert.equal(act([23011209], status).pairStates.ally!.attackRank, 1, 'Stat Share');
  assert.equal(act([18095201], attack({ effects: [{ ...up, ranks: -2 }] })).pairStates.owner!.attackRank, 2, 'Downside Up');
});

test('Berry moves: MP used up by a passive, and nothing without MP', () => {
  const berry = { id: '55', label: 'berry', actorPairId: 'owner', kind: 'move', gaugeCost: 0, effects: [], maximumUses: 1, effectTags: ['Berry'] } as unknown as PlannerAction;
  const mechanics = team(17073109); // Special Boost ↑3 for one Berry MP
  const state = start((s) => recordMoveMaximums(s, [berry]));
  const once = applyActionWithTeamTriggers(state, attack(), mechanics, [berry], enemy());
  assert.deepEqual([once.pairStates.owner!.specialMovesUpNext, once.pairStates.owner!.remainingUses['55']], [3, 0]);
  const twice = applyActionWithTeamTriggers(once, attack(), mechanics, [berry], enemy());
  assert.equal(twice.pairStates.owner!.specialMovesUpNext, 0, 'used by the second attack and not granted again');
});

test('random picks: two different stats; twice in a Fairy Zone; doubled drops on the first sync', () => {
  const sunny = (s: PlannerBattleState) => { s.fields.push({ kind: 'weather', id: 'sun', side: 'allies', remainingActions: null }); };
  assert.equal(act([18117609], attack(), sunny).specChoices!.length, 21, 'each pair of the seven stats once');
  assert.equal(act([18120709], attack(), (s) => { s.fields.push({ kind: 'zone', id: 'Fairy Zone', side: 'allies', remainingActions: null }); }).specChoices!.length, 14);
  const doubled = act([18114601], sync(), undefined, enemy({ statRanks: { specialDefense: -2, attack: -4, speed: 1 } }));
  assert.deepEqual(doubled.opponentStatRanks!.enemy, { specialDefense: -4, attack: -6, speed: 1 });
});

test('a max move lowers the rebuff of its own type and sets the zone of that type', () => {
  const max = attack({ id: 'm', kind: 'max', typeId: 10 });
  assert.equal(act([17068901], max).opponentRebuffRanks!.enemy![10], -1);
  assert.deepEqual(act([19050401, 19050301], max).fields.map((f) => f.id), ['Flying Zone']);
});

/* ---------- whole battles with the real pairs ---------- */
const find = (name: RegExp) => pairs.find((pair) => name.test(pair.displayName))!;
const plain = pairs.filter((p) => p.syncMove && !p.forms && !p.passiveSkillIds.some((id) => /all allied|opposing/.test(JSON.stringify(lookup.passives.get(id))))
  && p.moves.some((m) => m.basePower > 0 && m.category !== 'Status')).slice(0, 2);
const battle = (pair: StructuredPair, weaknessTypeId: number, conditions: string[] = []): BattleSession => startSession({ lookup,
  builds: [pair, ...plain].map((p): PairBuildSelection => ({ pair: p, moveLevel: 5, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 } })) as Builds,
  enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, conditions }, enemyHp: [1e6, 0, 0], opponentCount: 1, weaknessTypeId,
  syncCountdown: 0, syncBuffRanks: 0, enforceGauge: false });
const action = (s: BattleSession, pair: StructuredPair, label: RegExp) => s.actions.find((a) => a.actorPairId === pair.id && label.test(a.label))!;
const damage = (s: BattleSession, a: PlannerAction) => previewAction(s, a).across!.total.at(-1)!.damage;
const commit = (s: BattleSession, a: PlannerAction) => { const preview = previewAction(s, a); return commitAction(s, preview, { selected: defaultSelection(preview) }); };

test('Hilbert & Genesect: Techno Blast takes the enemy’s weakness type when it is Fire, Water, Electric or Ice', () => {
  const genesect = find(/^Sygna Suit Hilbert & Genesect/);
  const on = (type: number) => { const s = battle(genesect, type); return { damage: damage(s, action(s, genesect, /Techno Blast/)), after: commit(s, action(s, genesect, /Techno Blast/)) }; };
  // Its Normal moves are Bug moves otherwise, with the Bug theme's attack bonus, so the gain is a little under double.
  assert.equal(on(3).damage, on(4).damage);
  assert.ok(on(3).damage > on(8).damage * 1.7, 'supereffective against Water, not against Poison');
  assert.equal(on(12).damage > on(3).damage, true, 'a Bug weakness is hit with the Bug type');
  assert.equal(on(3).after.enemies[0]!.typeRebuffRanks[3], -1, 'and lowers that rebuff');
  assert.equal(on(8).after.enemies[0]!.typeRebuffRanks[8] ?? 0, 0);
});

test('Rosa & Meloetta: Relic Song switches the form and the type of moves and sync move', () => {
  const rosa = find(/^Rosa +\(Champion\) & Meloetta/);
  const s = battle(rosa, 7); // Fighting weakness
  const song = action(s, rosa, /Relic Song of Wonder/);
  const syncMove = s.actions.find((a) => a.actorPairId === rosa.id && a.kind === 'sync')!;
  const pirouette = recordForm(s, rosa.id, 'Meloetta Pirouette Forme');
  assert.ok(Math.abs(damage(pirouette, syncMove) / damage(s, syncMove) - 2) < 0.01, 'the sync move is Fighting in Pirouette Forme');
  const after = commit(s, song);
  assert.equal(after.battle.pairStates[rosa.id]!.form, 'Meloetta Pirouette Forme');
  assert.equal(after.enemies[0]!.typeRebuffRanks[11], -1, 'Aria Forme: Psychic rebuff');
  assert.equal(commit(after, song).battle.pairStates[rosa.id]!.form, 'Meloetta Aria Forme');
  assert.equal(commit(after, song).enemies[0]!.typeRebuffRanks[7], -1, 'Pirouette Forme: Fighting rebuff');
});
test('Oleana & Garbodor: poison becomes bad poison, and status moves lower a poisoned enemy’s stats threefold', () => {
  const oleana = find(/^Oleana & Garbodor/);
  const mechanics = new Map([[oleana.id, passive(18108102, 17064601)]]);
  const session = battle(oleana, 11, ['Poisoned']);
  const withPassives: BattleSession = { ...session, mechanicsByPair: new Map([...session.mechanicsByPair, ...mechanics]) };
  const drench = action(session, oleana, /Venom Drench/);
  const drops = (s: BattleSession) => commit(s, drench).enemies[0]!.attackRank;
  assert.equal(drops({ ...session, mechanicsByPair: new Map([...session.mechanicsByPair, [oleana.id, []]]) }), -1);
  assert.equal(drops(withPassives), -3);
  assert.equal(commit(battle(oleana, 11), drench).enemies[0]!.attackRank ?? 0, 0, 'fails on an enemy that is not poisoned');
});
