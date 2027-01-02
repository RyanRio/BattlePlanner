// A recorded battle as pure data and functions (no DOM): start, preview, commit, explicit events, undo, ticket
// changes, battle references. The BattlePlanner simulator UI and GVGPlanner's simulator both drive this module.
import type { OpponentAction, PairBattleState, PlannerAction, PlannerBattleState, TimedField } from '../domain/battle-state.js';
import { upgradeBattleReference, type BattleReference, type BattleReferenceV1 } from '../domain/battle-reference.js';
import type { RankStat, TypedMechanic } from '../domain/mechanics.js';
import type { EnemyState, PairBuildSelection } from '../domain/scenario.js';
import { POKEMON_TYPES, STELLAR_TYPE_ID } from '../domain/pokemon-types.js';
import type { StructuredMove, StructuredPair } from '../domain/structured-pair.js';
import { actionTargetIds, actionsForBuilds, enemyImmunities, enemyStatRanks, enemyWithBattleRanks, evaluateActionDamageAcross,
  type ActionDamageContext, type EnemyTarget } from './action-damage.js';
import { advanceBattleTime, applyActionWithTeamTriggers, applyFlinchEvent, applyFormChange, applyHpChange, applyInterferenceEvent,
  applyOpponentAction, MOVE_BREAK, applyStatusInfliction, applyTeamEntryMechanics, initialBattleState, moveGaugeRefreshOutcomes,
  mpRefreshOutcomes, recordMoveMaximums, withCondition } from './battle-state.js';
import { actionMoveId, mechanicsForMove } from './bound-mechanics.js';
import { activeMechanics, formBeforeAction } from './forms.js';
import { withMinimumHits } from './multistrike.js';
import { effectiveProcChance, moveStatDropMultiplier, upgradesPoison } from './proc-chance.js';
import { readMoveText, textInForm } from './move-text.js';
import { withLearnedMoves } from './learned-moves.js';
import { findPairMove } from './pair-moves.js';
import { mechanicsByTeam } from './pair-mechanics.js';
import { clockAfter, enemiesActBefore, startClock, type EnemyMoves, type EnemyPace } from './turn-order.js';
import { recalculateStartingSyncBuffs } from './recalculate-sync-buffs.js';
import type { MechanicsLookup } from './scenario.js';

export type Builds = [PairBuildSelection, PairBuildSelection, PairBuildSelection];

/** One opponent: shares Def / Sp. Def / weakness with the others, has its own id, HP and battle state. */
export interface SessionEnemy extends EnemyTarget {
  label: string;
  maxHp?: number;
  /** Fainted or off the field: not a target and not counted among the opponents on the field. */
  fainted?: boolean;
  conditions: string[];
  attackRank: number;
  specialAttackRank: number;
}

export type PerEnemyDamage = Array<{ targetId: string; range: [number, number]; rolls: Array<{ roll: number; damage: number }> }>;

export interface SessionTurn {
  action: PlannerAction;
  before: PlannerBattleState;
  enemiesBefore: SessionEnemy[];
  after: PlannerBattleState;
  enemiesAfter: SessionEnemy[];
  /** Selected target of an action that reaches opponents (null otherwise). */
  targetId: string | null;
  perEnemy: PerEnemyDamage;
  calculatedDamage: number;
  observedDamage: number | null;
  durationSeconds: number;
  note: string;
  selectedOutcomeIds: string[];
  range: [number, number] | null;
  rolls: Array<{ roll: number; damage: number }>;
  /** Labels of what happened (applied procs, engine history entries of explicit events). */
  outcomes: string[];
}

export interface BattleSession {
  builds: Builds;
  actions: PlannerAction[];
  mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>;
  battle: PlannerBattleState;
  enemies: SessionEnemy[];
  /** Selected target enemy id. */
  target: string;
  initialBattle: PlannerBattleState;
  initialEnemies: SessionEnemy[];
  context: ActionDamageContext;
  history: SessionTurn[];
}

export interface SessionSetup {
  builds: Builds;
  lookup: MechanicsLookup;
  /** Starting pair states (ranks, Next effects, HP, statuses …), applied over the engine's initial state, per build. */
  pairStarts?: Array<Partial<PairBattleState>>;
  enemy: EnemyState;
  /** What differs per enemy from `enemy`: its own protections, immunities and ranks (e.g. a side with other passives than the center). */
  enemyOverrides?: Array<Partial<Omit<EnemyState, 'defense' | 'specialDefense'>> | undefined>;
  /** Optional max HP per enemy (0 or missing = unknown). */
  enemyHp?: number[];
  opponentCount: 1 | 2 | 3;
  weaknessTypeId: number;
  syncCountdown: number;
  syncBuffRanks: number;
  enforceGauge: boolean;
  moveGauge?: number;
  /** Fields active at the start (applied after entry passives; one per kind). */
  initialFields?: TimedField[];
  /** Whatever weather there is, is meant to wear off: no damage counts it (PlannerBattleState.weatherWearsOff). */
  weatherWearsOff?: boolean;
  /** The enemies move too, so Move Breaks run out (turn-order.ts). Left out: a Break stays until the end. */
  enemyPace?: EnemyPace;
  /** What an attack before this one left on the same enemies: Move Breaks by enemy id, with the moves they still last, and who is down already. */
  opponentBreaks?: PlannerBattleState['opponentBreaks'];
  faintedEnemies?: readonly string[];
  /** With `enemyPace`: enemies (`enemy`, `enemy-2`, `enemy-3`) whose Breaks stay until `endBreak`. */
  breaksByHand?: readonly string[];
  /** With `enemyPace`: what the enemies did, where that was seen in the battle; the turns left out are calculated. */
  enemyMoves?: EnemyMoves;
}

/** A move effect or passive choice the user can tick (or that is guaranteed) when committing an action. */
export interface OutcomeOption {
  id: string;
  label: string;
  optional: boolean;
  /** Options of one random pick: at most one can be ticked. */
  group?: string;
  /** The enemy a move effect lands on. */
  enemyId?: string;
  effect?: 'stat-drop' | 'rebuff-drop' | 'move-break' | 'status-condition' | 'interference';
  /** What it does to that enemy; none for engine-applied choices (passive procs, gauge/MP procs). */
  apply?: { kind: 'enemy-stat'; key: `${RankStat}Rank`; ranks: number }
    | { kind: 'enemy-rebuff'; typeId: number; ranks: number }
    | { kind: 'enemy-break'; category: 'physical' | 'special' }
    | { kind: 'enemy-condition'; condition: string };
  /** The move's text gives it only for the move's first use each battle. */
  firstUseOnly?: boolean;
  /** The move's text says "all opposing sync pairs", whoever its damage hits. */
  allOpponents?: boolean;
}

export interface ActionPreview {
  action: PlannerAction;
  /** The selected target's evaluation (assumptions, calculation audit). */
  damage: ReturnType<typeof evaluateActionDamageAcross> extends infer R ? R extends { perEnemy: Array<infer P> } ? P extends { evaluation: infer E } ? E | null : null : null : null;
  across: ReturnType<typeof evaluateActionDamageAcross>;
  hitIds: string[];
  outcomes: OutcomeOption[];
}

const clone = <T>(value: T): T => structuredClone(value);
const STAT_NAMES: Record<RankStat, string> = { attack: 'Attack', defense: 'Defense', specialAttack: 'Sp. Atk', specialDefense: 'Sp. Def', speed: 'Speed',
  accuracy: 'accuracy', evasiveness: 'evasiveness', criticalRate: 'critical-hit rate' };
const INTERFERENCE = ['Flinching', 'Confused', 'Trapped', 'Restrained'];

/* ---------- enemies ---------- */

export const aliveEnemies = (s: BattleSession) => s.enemies.filter((enemy) => !enemy.fainted);
export function selectedEnemy(s: BattleSession): SessionEnemy {
  const alive = aliveEnemies(s);
  const enemy = alive.find((e) => e.id === s.target) ?? alive[0];
  if (!enemy) throw new Error('No enemy is left on the field.');
  return enemy;
}
export const enemyLabel = (s: BattleSession, id: string) => s.enemies.find((e) => e.id === id)?.label ?? id;

/** Every enemy on the field as an attack target; enemies outside `hitIds` were not hit by this action. `outcomes` = what the action's move does to them. */
export function enemyContexts(s: BattleSession, hitIds?: readonly string[], outcomes: readonly OutcomeOption[] = []) {
  const upgrades = outcomes.length > 0 && upgradesPoison(s.mechanicsByPair);
  const inflictedOn = (id: string) => outcomes.flatMap((o) => o.apply?.kind !== 'enemy-condition' || (o.enemyId ?? selectedEnemy(s).id) !== id ? []
    : [upgrades && o.apply.condition === 'Poisoned' ? 'Badly Poisoned' : o.apply.condition]);
  return aliveEnemies(s).map((enemy) => ({ targetId: enemy.id, weaknessTypeId: s.context.weaknessTypeId, typeRebuffRanks: enemy.typeRebuffRanks,
    statRanks: enemyStatRanks(enemy), conditions: enemy.conditions, inflicted: inflictedOn(enemy.id), ...enemyImmunities(enemy), ...(hitIds && !hitIds.includes(enemy.id) ? { successful: false } : {}) }));
}
/** Pull each enemy's ranks, rebuffs and conditions from battle state (spec effects write there). Mutates s. */
function syncEnemies(s: BattleSession): void {
  s.enemies = s.enemies.map((enemy) => {
    const next = enemyWithBattleRanks(enemy, s.battle, enemy.id);
    const rebuffs = s.battle.opponentRebuffRanks?.[enemy.id];
    return rebuffs ? { ...next, typeRebuffRanks: { ...rebuffs } } : next;
  });
  if (aliveEnemies(s).length) s.context = { ...s.context, enemy: selectedEnemy(s) };
}
/** Write each enemy's ranks, rebuffs and conditions back to battle state (after move effects). Mutates s. */
function writeEnemies(s: BattleSession): void {
  s.battle.opponentRebuffRanks = { ...s.battle.opponentRebuffRanks };
  s.battle.opponentStatRanks = { ...s.battle.opponentStatRanks };
  s.battle.opponentConditions = { ...s.battle.opponentConditions };
  for (const enemy of s.enemies) {
    s.battle.opponentRebuffRanks[enemy.id] = { ...enemy.typeRebuffRanks };
    s.battle.opponentStatRanks[enemy.id] = enemyStatRanks(enemy);
    s.battle.opponentConditions[enemy.id] = [...enemy.conditions];
  }
  s.battle.opponentsOnField = aliveEnemies(s).length;
}

/* ---------- start ---------- */

export function startSession(setup: SessionSetup): BattleSession {
  const builds = setup.builds.map(withLearnedMoves) as Builds;
  if (new Set(builds.map((build) => build.pair.id)).size !== 3) throw new Error('Choose three different sync pairs.');
  const mechanicsByPair = mechanicsByTeam(builds, setup.lookup);
  let battle: PlannerBattleState = { ...initialBattleState(builds.map((build) => build.pair.id)), enforceGauge: setup.enforceGauge,
    opponentsOnField: setup.opponentCount, syncCountdown: setup.syncCountdown, syncBuffRanks: setup.syncBuffRanks, moveGauge: setup.moveGauge ?? 6,
    ...(setup.weatherWearsOff ? { weatherWearsOff: true as const } : {}),
    ...(setup.enemyPace === undefined ? {} : { enemyClock: startClock(setup.enemyPace, setup.breaksByHand, setup.enemyMoves) }) };
  builds.forEach((build, index) => Object.assign(battle.pairStates[build.pair.id]!, clone(setup.pairStarts?.[index] ?? {})));
  // Enemies share Def / Sp. Def / weakness; each has its own id, HP and state, and its own passives through enemyOverrides.
  let enemies: SessionEnemy[] = Array.from({ length: setup.opponentCount }, (_, index) => {
    const enemy: EnemyState = { ...clone(setup.enemy), ...clone(setup.enemyOverrides?.[index] ?? {}) };
    return { ...enemy, id: index ? `enemy-${index + 1}` : 'enemy', label: `Enemy ${index + 1}`,
      ...((setup.enemyHp?.[index] ?? 0) > 0 ? { maxHp: setup.enemyHp![index]! } : {}),
      conditions: enemy.conditions ?? [], attackRank: enemy.attackRank ?? 0, specialAttackRank: enemy.specialAttackRank ?? 0 };
  });
  battle = applyTeamEntryMechanics(battle, builds.map((build) => ({ pairId: build.pair.id,
    themes: build.pair.teamSkills.map((skill) => skill.theme), mechanics: [...(mechanicsByPair.get(build.pair.id) ?? [])] })),
    enemies.map((enemy) => ({ targetId: enemy.id, weaknessTypeId: setup.weaknessTypeId, typeRebuffRanks: enemy.typeRebuffRanks,
      statRanks: enemyStatRanks(enemy), conditions: enemy.conditions, ...enemyImmunities(enemy) })));
  // Entry passives may have lowered the opponents' ranks.
  enemies = enemies.map((enemy) => {
    const next = enemyWithBattleRanks(enemy, battle, enemy.id);
    return battle.opponentRebuffRanks?.[enemy.id] ? { ...next, typeRebuffRanks: { ...battle.opponentRebuffRanks[enemy.id] } } : next;
  });
  for (const field of setup.initialFields ?? []) {
    battle.fields = battle.fields.filter((existing) => existing.kind !== field.kind);
    battle.fields.push(clone(field));
  }
  if (setup.opponentBreaks) battle.opponentBreaks = { ...clone(setup.opponentBreaks), ...battle.opponentBreaks };
  if (setup.faintedEnemies?.length) {
    enemies = enemies.map((enemy) => (setup.faintedEnemies!.includes(enemy.id) ? { ...enemy, fainted: true } : enemy));
    battle.opponentsOnField = enemies.filter((enemy) => !enemy.fainted).length;
  }
  const first = enemies.find((enemy) => !enemy.fainted);
  if (!first) throw new Error('At least one enemy must stay on the field.');
  const actions = actionsForBuilds(builds).map((action) => withMinimumHits(action,
    mechanicsForMove(mechanicsByPair.get(action.actorPairId) ?? [], actionMoveId(action))));
  // Passives read the MP of moves not used yet (auto-Potion passives).
  recordMoveMaximums(battle, actions);
  return { builds, actions, mechanicsByPair, battle, enemies, target: first.id, initialBattle: clone(battle), initialEnemies: clone(enemies),
    context: { builds, mechanics: setup.lookup, enemy: first, weaknessTypeId: setup.weaknessTypeId, opponentCount: setup.opponentCount }, history: [] };
}

/* ---------- actions ---------- */

export function moveForAction(action: PlannerAction, build: PairBuildSelection): StructuredMove | null {
  const id = Number(action.id.split('@')[0]);
  return findPairMove(build.pair, id);
}

/** A move's own effects from its description (stat drops, conditions, gauge/MP procs), before targets are known. */
export function moveOutcomes(action: PlannerAction, builds: readonly PairBuildSelection[],
  mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>, form?: string): OutcomeOption[] {
  const build = builds.find((entry) => entry.pair.id === action.actorPairId);
  const move = build ? moveForAction(action, build) : null;
  const outcomes: OutcomeOption[] = [];
  const actorMechanics = mechanicsForMove(mechanicsByPair.get(action.actorPairId) ?? [], actionMoveId(action));
  // The Bridge Between Pokémon and Humans (×6) / "Lunge" Stat ↓×3 multiply drops from the user's own move effects.
  const dropMultiplier = move && action.kind !== 'trainer-move' ? moveStatDropMultiplier(move.id, actorMechanics, action.pokemonStatusMove === true) : 1;
  for (const effect of textInForm(readMoveText(move?.description ?? null), form).enemy) {
    const interference = effect.kind === 'condition' && INTERFERENCE.includes(effect.condition);
    // The base chance, raised by the user's On a Roll / Aggravation passives.
    const chance = effect.chance === 100 || effect.pick ? effect.chance : effectiveProcChance(effect.chance, effect.kind === 'stat' ? 'stat-lowering' : interference ? 'interference' : effect.kind === 'condition' ? 'status' : null, actorMechanics);
    const optional = chance < 100;
    const proc = effect.pick ? 'Random pick: ' : optional ? `Proc (${Math.round(chance * 100) / 100}%): ` : '';
    const common = { optional, ...(effect.firstUseOnly ? { firstUseOnly: true } : {}), ...(effect.allOpponents ? { allOpponents: true } : {}),
      ...(effect.pick ? { group: `${action.id}:${effect.pick}` } : {}) };
    if (effect.kind === 'stat') {
      const key = `${effect.stat}Rank` as const, ranks = effect.ranks * dropMultiplier;
      outcomes.push({ ...common, id: `${action.id}:${key}:${outcomes.length}`, effect: 'stat-drop',
        label: `${proc}enemy ${STAT_NAMES[effect.stat]} −${ranks}`, apply: { kind: 'enemy-stat', key, ranks } });
    } else if (effect.kind === 'rebuff') {
      const type = effect.typeId === STELLAR_TYPE_ID ? 'Stellar' : POKEMON_TYPES.find(([id]) => id === effect.typeId)?.[1];
      outcomes.push({ ...common, id: `${action.id}:rebuff:${effect.typeId}`, effect: 'rebuff-drop', label: `${proc}enemy ${type} Type Rebuff −${effect.ranks}`,
        apply: { kind: 'enemy-rebuff', typeId: effect.typeId, ranks: effect.ranks } });
    } else if (effect.kind === 'break') outcomes.push({ ...common, id: `${action.id}:break:${effect.category}`, effect: 'move-break',
      label: `${proc}${effect.category} Move Break`, apply: { kind: 'enemy-break', category: effect.category } });
    else outcomes.push({ ...common, id: `${action.id}:condition:${effect.condition}`, effect: interference ? 'interference' : 'status-condition',
      label: `${proc}${effect.condition}`, apply: { kind: 'enemy-condition', condition: effect.condition } });
  }
  for (const outcome of moveGaugeRefreshOutcomes(action, actorMechanics)) {
    if (outcome.chance === 1) continue; // Guaranteed restoration executes automatically.
    outcomes.push({ id: outcome.id, optional: true, label: `Proc (${Math.round(outcome.chance * 100)}%): gauge +${outcome.amount}` });
  }
  for (const outcome of mpRefreshOutcomes(action, actorMechanics))
    outcomes.push({ id: outcome.id, optional: true, label: `Proc (${Math.round(outcome.chance * 100)}%): MP +${outcome.amount}` });
  return outcomes;
}

/** Damage per enemy hit and the enemies an action reaches, from `battle` (normally the session's current state). */
export function damagePreview(s: BattleSession, battle: PlannerBattleState, action: PlannerAction) {
  const alive = aliveEnemies(s);
  const target = selectedEnemy(s).id;
  const across = action.damageCategory ? evaluateActionDamageAcross(battle, action, { ...s.context, enemy: selectedEnemy(s) }, alive, target) : null;
  const damage = across?.perEnemy.find((hit) => hit.targetId === target)?.evaluation ?? null;
  const hitIds = across?.hitIds ?? actionTargetIds(action, alive, target);
  return { across, damage, hitIds };
}

/** Each pair's passives for this action: those of its current form, or of the form the user takes just before the move. */
export function mechanicsForAction({ battle, mechanicsByPair }: BattleSession, action: PlannerAction): ReadonlyMap<string, readonly TypedMechanic[]> {
  const form = formBeforeAction(battle, action, mechanicsByPair);
  return activeMechanics(form ? { ...battle, pairStates: { ...battle.pairStates, [action.actorPairId]: { ...battle.pairStates[action.actorPairId]!, form } } } : battle, mechanicsByPair);
}

/** Preview an action: damage, the enemies it reaches, and every outcome to confirm (move effects, passive choices). */
export function previewAction(current: BattleSession, action: PlannerAction): ActionPreview {
  const s = enemiesActBefore(current, action);
  const { across, damage, hitIds } = damagePreview(s, s.battle, action);
  // The passives the engine reads for this action: those of the user's form, after a swap just before the move.
  const mechanicsByPair = mechanicsForAction(s, action);
  // Move effects land on each hit enemy separately (each target has its own roll), unless a passive spreads them to
  // every enemy (Ripple Effect: stat drops of any move; Go Viral: status conditions of status moves).
  const spreads = mechanicsForMove(mechanicsByPair.get(action.actorPairId) ?? [], actionMoveId(action)).flatMap((m) => m.kind === 'spec-rule' && m.rule.kind === 'modifier'
    && m.rule.modifier.kind === 'spread-move-effects' ? [m.rule.modifier] : []);
  const spread = (outcome: OutcomeOption) => spreads.some((m) => (m.effects === 'stat-drops' ? outcome.effect === 'stat-drop' : outcome.effect === 'status-condition')
    && (m.moves === 'all' || action.pokemonStatusMove === true));
  const allIds = aliveEnemies(s).map((enemy) => enemy.id);
  const actor = s.battle.pairStates[action.actorPairId];
  const own = moveOutcomes(action, s.builds, mechanicsByPair, actor?.form)
    .filter((outcome) => !outcome.firstUseOnly || !actor?.actionUses[action.id.split('@')[0]!]);
  const everyone = (outcome: OutcomeOption) => outcome.allOpponents === true && hitIds.length < allIds.length;
  const on = (outcome: OutcomeOption, id: string) => ({ ...outcome, id: `${outcome.id}@${id}`, enemyId: id, ...(outcome.group ? { group: `${outcome.group}@${id}` } : {}) });
  const procs = own.flatMap((outcome): OutcomeOption[] => spread(outcome) || everyone(outcome)
    ? allIds.map((id) => ({ ...on(outcome, id), label: `${enemyLabel(s, id)}: ${outcome.label}${everyone(outcome) ? '' : ' (spread)'}` }))
    : [outcome]);
  const placed = hitIds.length > 1
    ? [...hitIds.flatMap((id) => procs.filter((o) => !o.enemyId && o.apply).map((o): OutcomeOption => ({ ...on(o, id), label: `${enemyLabel(s, id)}: ${o.label}` }))),
      ...procs.filter((o) => o.enemyId || !o.apply)]
    : procs.map((o): OutcomeOption => o.enemyId || !o.apply ? o : { ...o, enemyId: hitIds[0] ?? selectedEnemy(s).id });
  // Drops multiplied only on some targets ("When a poisoned or badly poisoned opponent's stat is lowered by a status move …").
  const multiplied = placed.map((o): OutcomeOption => {
    if (o.apply?.kind !== 'enemy-stat' || action.kind === 'trainer-move') return o;
    const mechanics = mechanicsForMove(mechanicsByPair.get(action.actorPairId) ?? [], actionMoveId(action));
    const drop = (conditions: readonly string[]) => moveStatDropMultiplier(actionMoveId(action), mechanics, action.pokemonStatusMove === true, conditions);
    const more = drop(s.enemies.find((enemy) => enemy.id === o.enemyId)?.conditions ?? []) / drop([]);
    return more === 1 ? o : { ...o, label: o.label.replace(/−\d+$/, `−${o.apply.ranks * more}`), apply: { ...o.apply, ranks: o.apply.ranks * more } };
  });
  // Effects an enemy is immune to never land, so they are not offered (or applied as guaranteed).
  const lands = (outcome: OutcomeOption): boolean => {
    const enemy = s.enemies.find((e) => e.id === outcome.enemyId);
    if (!enemy || !outcome.apply) return true;
    if (outcome.apply.kind === 'enemy-condition') return !enemy.conditionImmunities?.includes(outcome.apply.condition.toLowerCase());
    if (outcome.apply.kind !== 'enemy-stat') return true;
    return !enemy.statDropImmunities?.includes(outcome.apply.key.replace(/Rank$/, '') as RankStat);
  };
  const landing = multiplied.filter(lands);
  // Passive chance procs and random picks: applied by the engine only when ticked. Those that need a condition this move may leave are offered too.
  const dry = applyActionWithTeamTriggers(s.battle, action, s.mechanicsByPair, s.actions, enemyContexts(s, hitIds, landing));
  const choices = (dry.specChoices ?? []).map((choice): OutcomeOption => ({ id: choice.id, optional: true,
    label: `${choice.id.startsWith('spec:') && !choice.id.includes(':move ') ? 'Passive ' : ''}${s.enemies.reduce((label, enemy) => label.replace(`(${enemy.id})`, `(${enemy.label})`), choice.label)}`,
    ...(choice.group ? { group: choice.group } : {}) }));
  return { action, damage, across, hitIds, outcomes: [...landing, ...choices] };
}

/** The outcomes ticked by default: every guaranteed one. */
export const defaultSelection = (preview: ActionPreview) => preview.outcomes.filter((o) => !o.optional).map((o) => o.id);

/** Commit a previewed action with the user's picks. Returns a new session. `record: false` leaves the turn out of its history (for searches). */
export function commitAction(current: BattleSession, preview: ActionPreview,
  pick: { selected: readonly string[]; observedDamage?: number | null; durationSeconds?: number; note?: string; record?: boolean }): BattleSession {
  const met = enemiesActBefore(current, preview.action);
  const s = cloneSession(met);
  const { battle: before, enemies: enemiesBefore } = pick.record === false ? s : clone({ battle: s.battle, enemies: s.enemies });
  const rolls = preview.across ? preview.across.total.map((option) => ({ ...option })) : [];
  const range: [number, number] | null = rolls.length ? [rolls[0]!.damage, rolls.at(-1)!.damage] : null;
  const perEnemy: PerEnemyDamage = (preview.across?.perEnemy ?? []).map((hit) => ({ targetId: hit.targetId, rolls: hit.rolls.map((roll) => ({ ...roll })),
    range: [hit.rolls[0]!.damage, hit.rolls.at(-1)!.damage] }));
  const selected = new Set(pick.selected);
  const action = { ...preview.action, selectedOutcomeIds: [...selected] };
  const applied = preview.outcomes.filter((outcome) => !outcome.optional || selected.has(outcome.id));
  s.battle = applyActionWithTeamTriggers(s.battle, action, s.mechanicsByPair, s.actions, enemyContexts(s, preview.hitIds, applied));
  syncEnemies(s);
  for (const outcome of applied) {
    if (!outcome.apply) continue;
    const enemy = s.enemies.find((e) => e.id === outcome.enemyId) ?? selectedEnemy(s);
    if (outcome.apply.kind === 'enemy-stat') enemy[outcome.apply.key] = Math.max(-6, (enemy[outcome.apply.key] ?? 0) - outcome.apply.ranks);
    else if (outcome.apply.kind === 'enemy-rebuff') enemy.typeRebuffRanks = { ...enemy.typeRebuffRanks,
      [outcome.apply.typeId]: Math.max(-3, (enemy.typeRebuffRanks[outcome.apply.typeId] ?? 0) - outcome.apply.ranks) };
    else if (outcome.apply.kind === 'enemy-break') s.battle.opponentBreaks = { ...s.battle.opponentBreaks, [enemy.id]: {
      ...s.battle.opponentBreaks?.[enemy.id], [outcome.apply.category]: { multiplier: MOVE_BREAK.multiplier, remainingMoves: MOVE_BREAK.opponentMoves } } };
    else {
      const condition = outcome.apply.condition === 'Poisoned' && upgradesPoison(s.mechanicsByPair) ? 'Badly Poisoned' : outcome.apply.condition;
      enemy.conditions = withCondition(enemy.conditions, condition);
    }
  }
  writeEnemies(s);
  if (s.battle.enemyClock) s.battle.enemyClock = clockAfter(s.battle.enemyClock, met, { action: preview.action, outcomes: applied }, s);
  const durationSeconds = pick.durationSeconds ?? 0;
  s.battle = advanceBattleTime(s.battle, durationSeconds);
  if (pick.record === false) return s;
  s.history.push({ action, before, enemiesBefore, after: clone(s.battle), enemiesAfter: clone(s.enemies),
    targetId: preview.hitIds.length ? selectedEnemy(s).id : null, perEnemy, calculatedDamage: range?.[1] ?? 0,
    observedDamage: pick.observedDamage ?? null, durationSeconds, note: pick.note ?? '', selectedOutcomeIds: [...selected], range, rolls,
    outcomes: applied.map((outcome) => outcome.label) });
  return s;
}

/* ---------- explicit events (no action or countdown consumed) ---------- */

function recordEvent(current: BattleSession, label: string, actorId: string, note: string,
  change: (s: BattleSession) => void, extra: Partial<PlannerAction> = {}): BattleSession {
  const s = cloneSession(current);
  const before = clone(s.battle); const enemiesBefore = clone(s.enemies);
  change(s);
  s.history.push({ action: { id: label.toLowerCase().replace(/[^a-z0-9]+/g, '-'), label, actorPairId: actorId, kind: 'trainer-move', gaugeCost: 0, effects: [], ...extra },
    before, enemiesBefore, after: clone(s.battle), enemiesAfter: clone(s.enemies), targetId: null, perEnemy: [], calculatedDamage: 0,
    observedDamage: null, durationSeconds: 0, note, selectedOutcomeIds: [], range: null, rolls: [], outcomes: s.battle.history.slice(before.history.length) });
  return s;
}

export const setTarget = (current: BattleSession, enemyId: string): BattleSession => {
  const s = cloneSession(current); s.target = enemyId; s.context = { ...s.context, enemy: selectedEnemy(s) }; return s;
};

export const recordHp = (s: BattleSession, pairId: string, percent: number) => recordEvent(s, `HP ${percent}%`, pairId,
  'Explicit HP observation; no action or countdown consumed.', (n) => { n.battle = applyHpChange(n.battle, pairId, percent, n.mechanicsByPair, enemyContexts(n)); syncEnemies(n); });

export const recordForm = (s: BattleSession, pairId: string, form: string) => recordEvent(s, `Form: ${form}`, pairId,
  'Explicit form change; no action or countdown consumed.', (n) => { n.battle = applyFormChange(n.battle, pairId, form, n.mechanicsByPair, enemyContexts(n)); syncEnemies(n); });

export const recordInterference = (s: BattleSession, pairId: string, condition: 'confused' | 'trapped', event: 'inflicted' | 'end') =>
  recordEvent(s, `${condition} ${event}`, pairId, 'Explicit interference event; no action or countdown consumed.',
    (n) => { n.battle = applyInterferenceEvent(n.battle, pairId, condition, event, n.mechanicsByPair); });

export const recordFlinch = (s: BattleSession, pairId: string, event: 'attempt' | 'end') => recordEvent(s, `Flinch ${event}`, pairId,
  'Explicit interference event; no action or countdown consumed.', (n) => { n.battle = applyFlinchEvent(n.battle, pairId, event, n.mechanicsByPair); });

export const recordStatus = (s: BattleSession, pairId: string, condition: string) => recordEvent(s, `Status infliction: ${condition}`, pairId,
  'Confirmed status event; no action or countdown consumed.', (n) => { n.battle = applyStatusInfliction(n.battle, pairId, condition, n.mechanicsByPair); });

export function clearEnemyCondition(s: BattleSession, enemyId: string, condition: string): BattleSession {
  return recordEvent(s, `${enemyLabel(s, enemyId)} ${condition} ended`, s.builds[0].pair.id, 'Explicit condition ending; no action or countdown consumed.', (n) => {
    const enemy = n.enemies.find((e) => e.id === enemyId)!;
    enemy.conditions = enemy.conditions.filter((value) => value !== condition);
    writeEnemies(n); syncEnemies(n);
  });
}

/** A Move Break of one enemy is over, seen in the battle. */
export function endBreak(s: BattleSession, enemyId: string, category: 'physical' | 'special'): BattleSession {
  return recordEvent(s, `${enemyLabel(s, enemyId)} ${category === 'special' ? 'Special' : 'Physical'} Break ended`, s.builds[0].pair.id, 'Explicit end of a Move Break; no action or countdown consumed.', (n) => {
    const { [category]: _, ...rest } = n.battle.opponentBreaks?.[enemyId] ?? {};
    n.battle = { ...n.battle, opponentBreaks: { ...n.battle.opponentBreaks, [enemyId]: rest } };
  });
}

/** Fainted / left the field (or back): no longer a target and not counted among the opponents on the field. */
export function toggleFainted(s: BattleSession, enemyId: string): BattleSession {
  const enemy = s.enemies.find((e) => e.id === enemyId)!;
  if (!enemy.fainted && aliveEnemies(s).length === 1) throw new Error('At least one enemy must stay on the field.');
  return recordEvent(s, `${enemy.label} ${enemy.fainted ? 'back on the field' : 'fainted'}`, enemyId, 'Explicit field change; no action or countdown consumed.', (n) => {
    const e = n.enemies.find((x) => x.id === enemyId)!;
    if (e.fainted) delete e.fainted; else e.fainted = true;
    writeEnemies(n); n.context = { ...n.context, enemy: selectedEnemy(n) };
  });
}

/** A confirmed enemy action; returns the computed incoming damage (when given) with the new session. */
export function recordOpponentAction(s: BattleSession, action: OpponentAction): { session: BattleSession; damage: number | null; additiveReduction: number } {
  let result: ReturnType<typeof applyOpponentAction> | undefined;
  const session = recordEvent(s, `${enemyLabel(s, action.actorTargetId)} ${action.kind}`, action.actorTargetId, '', (n) => {
    result = applyOpponentAction(n.battle, action, n.mechanicsByPair, enemyContexts(n));
    n.battle = result.state;
    syncEnemies(n); // passives triggered by the hit may have lowered the attacker's stats
  }, action.targetPairId ? { targetPairId: action.targetPairId } : {});
  const turn = session.history.at(-1)!;
  turn.note = result!.damage === null ? 'Confirmed enemy action.'
    : `Incoming damage: ${result!.damage} (${Math.round(result!.additiveReduction * 100)}% total reduction). HP remains the recorded value.`;
  return { session, damage: result!.damage, additiveReduction: result!.additiveReduction };
}

export function undo(current: BattleSession): BattleSession {
  const s = cloneSession(current);
  const turn = s.history.pop();
  const since = turn?.before.enemyClock?.since;
  if (turn) { s.battle = since ? { ...turn.before, enemyClock: since.clock, ...(since.breaks ? { opponentBreaks: since.breaks } : {}) } : turn.before; s.enemies = turn.enemiesBefore; if (aliveEnemies(s).length) s.context = { ...s.context, enemy: selectedEnemy(s) }; }
  return s;
}

/** GVG tickets: change the starting sync buffs and recalculate every recorded turn's damage (choices stay as recorded). */
export function changeStartingSyncBuffs(current: BattleSession, startingBuffs: number): BattleSession {
  const s = cloneSession(current);
  const revised = recalculateStartingSyncBuffs(s.initialBattle, s.battle, s.history, startingBuffs, s.context);
  s.initialBattle = revised.initial; s.battle = revised.current; s.history = revised.history;
  return s;
}

/* ---------- battle references ---------- */

export function toReference(s: BattleSession): BattleReference {
  const observed = s.history.filter((turn) => turn.observedDamage !== null);
  return {
    schemaVersion: 2, createdAt: new Date().toISOString(), app: 'BattlePlanner',
    stage: { weaknessTypeId: s.context.weaknessTypeId, opponentCount: s.context.opponentCount },
    builds: s.builds.map((build) => ({ pairId: build.pair.id, pairName: build.pair.displayName,
      level: build.level ?? 200, potential: build.potential ?? 0, moveLevel: build.moveLevel, superawakeningLevel: build.superawakeningLevel ?? 0,
      luckySkillId: build.luckySkillId ?? null, isEx: build.isEx === true, exRoleUnlocked: build.exRoleUnlocked === true,
      selectedGridCellIds: [...build.selectedGridCellIds],
      gear: { attack: build.gear.attack, specialAttack: build.gear.specialAttack, moveDamagePercent: build.gear.moveDamagePercent ?? 0,
        syncDamagePercent: build.gear.syncDamagePercent ?? 0 }, ...(build.resolvedGear ? { resolvedGear: clone(build.resolvedGear) } : {}), initialPairState: clone(s.initialBattle.pairStates[build.pair.id]!) })) as BattleReference['builds'],
    initial: { battle: clone(s.initialBattle), enemies: clone(s.initialEnemies) },
    turns: s.history.map((turn, index) => ({ turn: index + 1, actorPairId: turn.action.actorPairId, actionId: turn.action.id,
      actionLabel: turn.action.label, targetPairId: turn.action.targetPairId ?? null, targetEnemyId: turn.targetId,
      selectedOutcomeIds: [...turn.selectedOutcomeIds], outcomeLabels: [...turn.outcomes], predictedDamageRange: turn.range,
      predictedDamageRolls: turn.rolls.map((roll) => ({ ...roll })), perEnemyDamage: clone(turn.perEnemy), calculatedDamage: turn.calculatedDamage,
      observedDamage: turn.observedDamage, durationSeconds: turn.durationSeconds, note: turn.note,
      before: { battle: clone(turn.before), enemies: clone(turn.enemiesBefore) }, after: { battle: clone(turn.after), enemies: clone(turn.enemiesAfter) } })),
    totals: { calculatedDamage: s.history.reduce((sum, turn) => sum + turn.calculatedDamage, 0),
      observedDamage: observed.length ? observed.reduce((sum, turn) => sum + turn.observedDamage!, 0) : null, elapsedSeconds: s.battle.elapsedSeconds },
  };
}

/** Rebuild a session from a battle reference (version 1 or 2) against the current pair data and mechanics. */
export function fromReference(raw: BattleReference | BattleReferenceV1, catalog: readonly StructuredPair[], lookup: MechanicsLookup): BattleSession {
  const reference = upgradeBattleReference(raw);
  const builds = reference.builds.map((saved) => {
    const pair = catalog.find((candidate) => candidate.id === saved.pairId);
    if (!pair) throw new Error(`Saved pair ${saved.pairId} is not in the current catalog.`);
    return { pair, level: saved.level ?? 200, potential: saved.potential ?? 0, moveLevel: saved.moveLevel as 1 | 2 | 3 | 4 | 5,
      superawakeningLevel: (saved.superawakeningLevel ?? 0) as 0 | 1 | 2 | 3 | 4 | 5, selectedGridCellIds: saved.selectedGridCellIds,
      luckySkillId: saved.luckySkillId ?? null, gear: saved.gear, ...(saved.resolvedGear ? { resolvedGear: saved.resolvedGear } : {}),
      isEx: saved.isEx, exRoleUnlocked: saved.exRoleUnlocked };
  }).map(withLearnedMoves) as Builds;
  const mechanicsByPair = mechanicsByTeam(builds, lookup);
  const actions = actionsForBuilds(builds);
  const last = reference.turns.at(-1)?.after;
  const enemies = clone(last?.enemies ?? reference.initial.enemies) as SessionEnemy[];
  const target = enemies.find((enemy) => !enemy.fainted)?.id ?? enemies[0]!.id;
  return { builds, actions, mechanicsByPair, battle: clone(last?.battle ?? reference.initial.battle), enemies, target,
    initialBattle: clone(reference.initial.battle), initialEnemies: clone(reference.initial.enemies) as SessionEnemy[],
    context: { builds, mechanics: lookup, enemy: enemies.find((e) => e.id === target)!, weaknessTypeId: reference.stage.weaknessTypeId,
      opponentCount: reference.stage.opponentCount },
    history: reference.turns.map((turn) => {
      // Explicit events are not in the action list; keep them as recorded.
      const action = actions.find((candidate) => candidate.actorPairId === turn.actorPairId && candidate.id === turn.actionId)
        ?? { id: turn.actionId, label: turn.actionLabel, actorPairId: turn.actorPairId, kind: 'trainer-move' as const, gaugeCost: 0, effects: [],
          ...(turn.targetPairId ? { targetPairId: turn.targetPairId } : {}) };
      return { action, before: clone(turn.before.battle), enemiesBefore: clone(turn.before.enemies) as SessionEnemy[],
        after: clone(turn.after.battle), enemiesAfter: clone(turn.after.enemies) as SessionEnemy[], targetId: turn.targetEnemyId,
        perEnemy: clone(turn.perEnemyDamage), calculatedDamage: turn.calculatedDamage, observedDamage: turn.observedDamage,
        durationSeconds: turn.durationSeconds, note: turn.note, selectedOutcomeIds: [...turn.selectedOutcomeIds], range: turn.predictedDamageRange,
        rolls: (turn.predictedDamageRolls ?? []).map((roll) => ({ ...roll })), outcomes: [...turn.outcomeLabels] };
    }),
  };
}

/** Copy the mutable parts (battle state, enemies, history); builds, actions and mechanics are shared read-only. */
function cloneSession(s: BattleSession): BattleSession {
  return { ...s, battle: clone(s.battle), enemies: clone(s.enemies), history: [...s.history], context: { ...s.context } };
}
