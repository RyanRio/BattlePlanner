import type { BattleEffect, EffectTarget, PairBattleState, PlannerAction, PlannerBattleState, SpecChoiceOffer, TimedField } from '../domain/battle-state.js';
import type { RankStat, TypedMechanic } from '../domain/mechanics.js';
import { breaksAfterMove } from './turn-order.js';
import { describeSpecEffect, type MoveGroup, type Observation, type ResolvedSpecRule, type SpecEffect, type SpecTarget, type TriggerCondition } from '../domain/mechanic-spec.js';
import { POKEMON_TYPES, STELLAR_TYPE_ID } from '../domain/pokemon-types.js';
import { effectiveProcChance, moveStatDropMultiplier, procEffectKind, shiftedTypeId, upgradesPoison } from './proc-chance.js';
import { actionMoveId, mechanicsDuringAction, mechanicsForMove } from './bound-mechanics.js';
import { pickedHits } from './multistrike.js';
import { SET_AGAIN_SECONDS } from './terrain.js';
import { activeMechanics, formBeforeAction, formKindOf, megaFormOf, teraFormOf } from './forms.js';

const STATUS_CONDITIONS = ['poisoned', 'badly poisoned', 'burned', 'paralyzed', 'asleep', 'frozen'];
/** An opponent's conditions after it gets another one. One status at a time: a target that already has a status keeps it. */
export function withCondition(current: readonly string[], condition: string): string[] {
  const has = current.map((c) => c.trim().toLowerCase()), added = condition.trim().toLowerCase();
  const blocked = has.includes(added) || STATUS_CONDITIONS.includes(added) && has.some((c) => STATUS_CONDITIONS.includes(c));
  return blocked ? [...current] : [...current, condition];
}

export interface CombatantMechanics {
  pairId: string;
  themes: string[];
  mechanics: TypedMechanic[];
}

/** Move Break on an opponent, from any source (docs/USER_CONFIRMED_RANK_RULES.md). */
export const MOVE_BREAK = { multiplier: 1.5, opponentMoves: 2 } as const;

const blankPairState = (): PairBattleState => ({
  confused: false, trapped: false, interferenceCleanseUsed: false,
  flinching: false,
  statusConditions: [], statusCleanseUsed: false,
  attackRank: 0, specialAttackRank: 0, speedRank: 0, evasivenessRank: 0, criticalRateRank: 0,
  physicalMovesUpNext: 0, specialMovesUpNext: 0, syncMoveUpNext: 0, superEffectiveUpNext: false,
  remainingUses: {}, actionUses: {}, actionsTaken: 0, transformed: false, typeRebuffRanks: {}, syncsUsed: 0,
});

export const initialBattleState = (pairIds: string[] = []): PlannerBattleState => ({
  actionIndex: 0,
  elapsedSeconds: 0,
  moveGauge: 6,
  enforceGauge: true,
  syncCountdown: 9,
  syncBuffRanks: 0,
  pairStates: Object.fromEntries(pairIds.map((id) => [id, blankPairState()])),
  fields: [],
  history: [],
});

/** Record an explicitly confirmed successful status infliction, not an attempt.
 * Conditions are caller-supplied status conditions, never interference or stat drops.
 * Duplicate conditions are not a new infliction. Duplicate cleanse sources share
 * the first-infliction event and cannot provide extra activations later. */
export function applyStatusInfliction(
  current: PlannerBattleState, pairId: string, condition: string,
  mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>,
): PlannerBattleState {
  mechanicsByPair = activeMechanics(current, mechanicsByPair); // current forms' passives
  const previous = current.pairStates[pairId];
  if (!previous) throw new Error(`Unknown status target ${pairId}.`);
  const status = condition.trim();
  if (!status) throw new Error('A status condition is required.');
  // Prevention happens before infliction and never spends a first-infliction cleanse.
  if (['poisoned', 'badly poisoned'].includes(status.toLowerCase())
    && (mechanicsByPair.get(pairId) ?? []).some(m => m.kind === 'status-immunity' && m.scope === 'poison-and-bad-poison')) {
    return { ...current, history: [...current.history, `status-blocked:${pairId}:${status}`] };
  }
  if ((previous.statusConditions ?? []).includes(status)) return current;
  const cleanse = !previous.statusCleanseUsed && (mechanicsByPair.get(pairId) ?? []).some(m => m.kind === 'status-cleanse');
  return { ...current,
    pairStates: { ...current.pairStates, [pairId]: { ...previous,
      statusConditions: cleanse ? [] : [...(previous.statusConditions ?? []), status],
      statusCleanseUsed: previous.statusCleanseUsed || cleanse,
    } },
    history: [...current.history, `status-inflicted:${pairId}:${status}`, ...(cleanse ? [`status-cleanse:${pairId}`] : [])],
  };
}

/** Explicit confirmed flinch attempt (after any chance roll), or observed end.
 * Interference is separate from status conditions. No duration or action restrictions
 * are inferred; the caller records the observed end explicitly. */
export function applyFlinchEvent(
  current: PlannerBattleState, pairId: string, event: 'attempt' | 'end',
  mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>,
): PlannerBattleState {
  mechanicsByPair = activeMechanics(current, mechanicsByPair); // current forms' passives
  const previous = current.pairStates[pairId];
  if (!previous) throw new Error(`Unknown flinch target ${pairId}.`);
  if (event !== 'attempt' && event !== 'end') throw new Error('Invalid flinch event.');
  const blocked = event === 'attempt' && (mechanicsByPair.get(pairId) ?? []).some(m => m.kind === 'flinch-immunity');
  const result = { ...current,
    pairStates: { ...current.pairStates, [pairId]: { ...previous,
      flinching: event === 'end' ? false : blocked ? (previous.flinching ?? false) : true,
    } },
    history: [...current.history, `flinch-${blocked ? 'blocked' : event}:${pairId}`],
  };
  return event === 'attempt' && !blocked && !previous.flinching
    ? cleanseInterference(result, pairId, mechanicsByPair) : result;
}

function cleanseInterference(
  current: PlannerBattleState, pairId: string,
  mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>,
): PlannerBattleState {
  const previous = current.pairStates[pairId]!;
  if (previous.interferenceCleanseUsed || !(mechanicsByPair.get(pairId) ?? []).some(m => m.kind === 'interference-cleanse')) return current;
  return { ...current,
    pairStates: { ...current.pairStates, [pairId]: { ...previous,
      confused: false, flinching: false, trapped: false, interferenceCleanseUsed: true,
    } },
    history: [...current.history, `interference-cleanse:${pairId}`],
  };
}

/**
 * Explicit HP change for one pair (HP is never inferred from damage). Fires hp-at-or-below spec triggers when HP
 * crosses down to their threshold. `opponents` reach opponent effects, as for actions.
 */
export function applyHpChange(current: PlannerBattleState, pairId: string, percent: number,
  mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>, opponents: readonly AttackTargetRebuffContext[] = [],
  selectedOutcomeIds: readonly string[] = []): PlannerBattleState {
  const unionAtStart = mechanicsByPair;
  mechanicsByPair = activeMechanics(current, mechanicsByPair); // current forms' passives
  if (!current.pairStates[pairId]) throw new Error(`Unknown pair ${pairId}.`);
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) throw new Error('HP must be between 0 and 100%.');
  const state: PlannerBattleState = { ...structuredClone(current), history: [...current.history, `hp:${pairId}:${percent}`] };
  const pair = state.pairStates[pairId]!;
  const from = pair.currentHPPercent ?? 100;
  pair.currentHPPercent = percent;
  const extend = <T extends TimedField>(field: T) => withFieldExtension(field, mechanicsByPair);
  const choices = specChoices(selectedOutcomeIds);
  const applicationsBefore = state.fieldApplications?.length ?? 0;
  runSpecTriggers(state, { kind: 'hp-change', pairId, from, to: percent }, mechanicsByPair, { hit: [], all: opponents }, extend, choices);
  if (percent === 0 && from > 0) runSpecTriggers(state, { kind: 'fainted', pairId }, mechanicsByPair, { hit: [], all: opponents }, extend, choices);
  runStatChangeTriggers(state, current.pairStates, mechanicsByPair, { hit: [], all: opponents }, extend, choices);
  runFieldAppliedTriggers(state, applicationsBefore, mechanicsByPair, { hit: [], all: opponents }, extend, choices);
  runNextRankTriggers(state, mechanicsByPair, { hit: [], all: opponents }, extend, choices);
  runFormChangedTriggers(state, formsOf(current), unionAtStart, { hit: [], all: opponents }, extend, choices);
  state.specChoices = choices.offered;
  return state;
}

/** Explicit form change (a switch the passives do not cover); the new form's form-changed passives react. */
export function applyFormChange(current: PlannerBattleState, pairId: string, form: string,
  mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>, opponents: readonly AttackTargetRebuffContext[] = []): PlannerBattleState {
  if (!current.pairStates[pairId]) throw new Error(`Unknown pair ${pairId}.`);
  const state: PlannerBattleState = { ...structuredClone(current), history: [...current.history, `form:${pairId}:${form}`] };
  const before = formsOf(state);
  state.pairStates[pairId]!.form = form;
  activeMechanics(state, mechanicsByPair); // throws for a form the pair does not have
  runFormChangedTriggers(state, before, mechanicsByPair, { hit: [], all: opponents }, (field) => withFieldExtension(field, mechanicsByPair));
  return state;
}

/** Explicit successful infliction or observed ending, with no inferred duration,
 * probability, damage, or action restriction. Only one condition is recorded per event. */
export function applyInterferenceEvent(
  current: PlannerBattleState, pairId: string, condition: 'confused' | 'flinching' | 'trapped',
  event: 'inflicted' | 'end', mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>,
): PlannerBattleState {
  mechanicsByPair = activeMechanics(current, mechanicsByPair); // current forms' passives
  if (!['confused', 'flinching', 'trapped'].includes(condition) || !['inflicted', 'end'].includes(event)) {
    throw new Error('Invalid interference event.');
  }
  if (condition === 'flinching') return applyFlinchEvent(current, pairId, event === 'end' ? 'end' : 'attempt', mechanicsByPair);
  const previous = current.pairStates[pairId];
  if (!previous) throw new Error(`Unknown interference target ${pairId}.`);
  if (condition === 'confused' && event === 'inflicted'
    && (mechanicsByPair.get(pairId) ?? []).some(m => m.kind === 'confusion-immunity')) {
    return { ...current, history: [...current.history, `confused-blocked:${pairId}`] };
  }
  if (event === 'inflicted' && previous[condition]) return current;
  const result = { ...current,
    pairStates: { ...current.pairStates, [pairId]: { ...previous, [condition]: event === 'inflicted' } },
    history: [...current.history, `${condition}-${event}:${pairId}`],
  };
  return event === 'inflicted' ? cleanseInterference(result, pairId, mechanicsByPair) : result;
}

/** Advances real battle time without inventing an action. WTZ fields use seconds;
 * action-count fields continue to expire through applyAction. */
export function advanceBattleTime(current: PlannerBattleState, seconds: number): PlannerBattleState {
  if (!Number.isFinite(seconds) || seconds < 0) throw new Error(`Invalid elapsed time ${seconds}.`);
  if (seconds === 0) return current;
  return {
    ...current,
    elapsedSeconds: current.elapsedSeconds + seconds,
    fields: current.fields.flatMap((field) => {
      if (field.remainingDurationSeconds === undefined) return [{ ...field }];
      const remainingDurationSeconds = Math.max(0, field.remainingDurationSeconds - seconds);
      return remainingDurationSeconds > 0 ? [{ ...field, remainingDurationSeconds }] : [];
    }),
  };
}

function targets(state: PlannerBattleState, actorPairId: string, target: EffectTarget): string[] {
  if (target === 'self') return [actorPairId];
  if (target === 'all-allies') return Object.keys(state.pairStates);
  return [target.pairId];
}

function pairState(state: PlannerBattleState, id: string): PairBattleState {
  return state.pairStates[id] ??= blankPairState();
}

const NEXT_KEYS = { physical: 'physicalMovesUpNext', special: 'specialMovesUpNext', sync: 'syncMoveUpNext' } as const;
const RANK_KEYS = { attack: 'attackRank', specialAttack: 'specialAttackRank', defense: 'defenseRank', specialDefense: 'specialDefenseRank',
  speed: 'speedRank', evasiveness: 'evasivenessRank', accuracy: 'accuracyRank', criticalRate: 'criticalRateRank' } as const;

/**
 * "The more the user's Defense is raised, the more it reduces its sync move countdown (… up to three maximum)": the text gives only the
 * maximum. One for every two ranks (three at rank 6) is an assumption; it makes Ryan's Rock rotation (2026-12-25) come out, where Almighty
 * Stone Edge at Defense +2 has to take one off the countdown for the last sync to be ready.
 */
export const scaledTimes = (ranks: number, max: number): number => Math.max(0, Math.min(max, Math.floor(ranks * max / 6)));

/**
 * What "the more the user's sync buff is raised, the more its sync move countdown is reduced" takes off when `action` is used in `state`.
 * The text gives only the maximum (nine); one per sync buff is confirmed by Ryan (docs/USER_CONFIRMED_RANK_RULES.md).
 */
export function syncBuffCountdownCut(state: PlannerBattleState, action: PlannerAction): number {
  const firstUse = !state.pairStates[action.actorPairId]?.actionUses[action.id.split('@')[0]!];
  return [...action.effects, ...(firstUse ? action.firstUseEffects ?? [] : [])]
    .reduce((sum, effect) => effect.kind === 'reduce-sync-countdown-per-sync-buff' ? sum + Math.min(effect.max, state.syncBuffRanks) : sum, 0);
}

/**
 * "The more the user's Sync Move ↑ Next effect is increased, the more it reduces its sync move countdown (… up to four maximum)", Arc Suit
 * Ethan's Shining Soul!: one from rank 0, two from 4, three from 8, four at 10 (Ryan, docs/USER_CONFIRMED_RANK_RULES.md).
 */
export const nextCountdownCut = (ranks: number, max: number): number => Math.min(max, ranks >= 10 ? 4 : ranks >= 8 ? 3 : ranks >= 4 ? 2 : 1);

/** The effects of a spend-mp: the MP it costs and what that buys, or nothing when the move has too few left. */
function spendMp(state: PlannerBattleState, action: PlannerAction, effect: Extract<BattleEffect, { kind: 'spend-mp' }>, actions: readonly PlannerAction[]): BattleEffect[] {
  const paid = actions.find((own) => own.actorPairId === action.actorPairId && own.moveName === effect.moveName);
  if (!paid?.maximumUses) return [];
  const moveId = paid.id.split('@')[0]!, left = (state.pairStates[action.actorPairId]?.remainingUses[moveId] ?? paid.maximumUses) - effect.amount;
  return left < 0 ? [] : [{ kind: 'set-uses', moveId, left }, ...effect.effects];
}

function applyEffect(state: PlannerBattleState, effect: BattleEffect, actorPairId: string): void {
  if (effect.kind === 'set-uses') { const pair = pairState(state, actorPairId); pair.remainingUses = { ...pair.remainingUses, [effect.moveId]: effect.left }; }
  if (effect.kind === 'reduce-sync-countdown') state.syncCountdown = Math.max(0, state.syncCountdown - effect.ranks);
  if (effect.kind === 'reduce-sync-countdown-per-sync-buff')
    state.syncCountdown = Math.max(0, state.syncCountdown - Math.min(effect.max, state.syncBuffRanks));
  if (effect.kind === 'reduce-sync-countdown-per-next')
    state.syncCountdown = Math.max(0, state.syncCountdown - nextCountdownCut(pairState(state, actorPairId)[NEXT_KEYS[effect.next]], effect.max));
  if (effect.kind === 'grant-next') {
    const key = NEXT_KEYS[effect.next];
    for (const id of targets(state, actorPairId, effect.target)) {
      const pair = pairState(state, id);
      // Ten ranks at most, the Sync Move ↑ Next effect included (Bulbapedia and PoMaTools, 2026-12-26).
      pair[key] = Math.max(0, Math.min(10, pair[key] + effect.ranks));
    }
  }
  if (effect.kind === 'per-stat-rank') {
    const rank = pairState(state, actorPairId)[RANK_KEYS[effect.stat]] ?? 0;
    const ranks = scaledTimes(effect.direction === 'raised' ? rank : -rank, effect.max);
    if (ranks > 0) applyEffect(state, { ...effect.effect, ranks }, actorPairId);
  }
  if (effect.kind === 'remove-stat-raises') {
    const pair = pairState(state, actorPairId);
    for (const stat of effect.stats) pair[RANK_KEYS[stat]] = Math.min(0, pair[RANK_KEYS[stat]] ?? 0);
  }
  if (effect.kind === 'remove-next') pairState(state, actorPairId)[NEXT_KEYS[effect.next]] = 0;
  if (effect.kind === 'grant-critical-next') for (const id of targets(state, actorPairId, effect.target)) pairState(state, id).criticalNext = true;
  if (effect.kind === 'grant-super-effective-up-next') {
    for (const id of targets(state, actorPairId, effect.target)) pairState(state, id).superEffectiveUpNext = true;
  }
  if (effect.kind === 'raise-stat') {
    const cap = effect.stat === 'criticalRate' ? 3 : 6;
    for (const id of targets(state, actorPairId, effect.target)) {
      const pair = pairState(state, id);
      const key = RANK_KEYS[effect.stat];
      if (effect.ranks < 0 && pair.statLoweringImmunities?.includes(effect.stat)) continue;
      const change = effect.ranks < 0 && pair.flippedStatDrops?.includes(effect.stat) ? -effect.ranks : effect.ranks;
      pair[key] = Math.max(-cap, Math.min(cap, (pair[key] ?? 0) + change * (change > 0 ? pair.statRaiseMultiplier ?? 1 : 1)));
    }
  }
  if (effect.kind === 'raise-type-rebuff') {
    for (const id of targets(state, actorPairId, effect.target)) {
      const pair = pairState(state, id);
      pair.typeRebuffRanks[effect.typeId] = Math.max(-3, Math.min(3, (pair.typeRebuffRanks[effect.typeId] ?? 0) + effect.ranks));
    }
  }
  if (effect.kind === 'apply-field') {
    const incoming = effect.field;
    state.fieldApplications = [...(state.fieldApplications ?? []), { pairId: actorPairId, kind: incoming.kind, id: incoming.id }];
    if (incoming.kind === 'circle' && incoming.side === 'allies') {
      state.history.push('circle-applied:' + actorPairId);
      state.history.push('circle-source:' + JSON.stringify({ pairId: actorPairId, fieldId: incoming.id }));
    }
    if (incoming.kind === 'circle') {
      const duration = (incoming.baseDurationSeconds ?? CIRCLE_SECONDS) + (incoming.extensionSeconds ?? 0);
      state.fields = state.fields.filter(field => field.kind !== 'circle' || field.side !== incoming.side || field.id !== incoming.id);
      state.fields.push({ ...incoming, baseDurationSeconds: incoming.baseDurationSeconds ?? CIRCLE_SECONDS, totalDurationSeconds: duration, remainingDurationSeconds: duration,
        appliedAtElapsedSeconds: state.elapsedSeconds, appliedAtActionIndex: state.actionIndex });
      return;
    }
    const isWtz = incoming.kind === 'weather' || incoming.kind === 'terrain' || incoming.kind === 'zone';
    // Weather, terrain and zone cover the whole field, whoever set them: a pair's Sunny Day also ends a boss's endless sun (seen in game, No. 5 Blaine).
    const existing = isWtz ? state.fields.find((field) => field.kind === incoming.kind) : undefined;
    if (isWtz && existing) {
      const upgrades = incoming.variant === 'ex' && existing.variant !== 'ex';
      // An endless one (a boss's) has no time to add to, so a normal one takes its place.
      const endless = existing.remainingDurationSeconds === undefined && existing.variant !== 'ex';
      if (sameFieldId(existing.id, incoming.id) && !upgrades && !endless) {
        // Extension passives count only when it is first set (user-confirmed).
        const more = incoming.setAgainSeconds ?? SET_AGAIN_SECONDS;
        state.history.push('wtz-activated:' + actorPairId);
        existing.remainingDurationSeconds = (existing.remainingDurationSeconds ?? existing.totalDurationSeconds ?? 50) + more;
        existing.totalDurationSeconds = (existing.totalDurationSeconds ?? 50) + more;
        existing.applications = (existing.applications ?? 1) + 1;
        existing.lastAppliedActionIndex = state.actionIndex;
        existing.actionsSinceApplication = 0;
        return;
      }
      if (existing.variant === 'ex' && (incoming.variant ?? 'normal') === 'normal') return;
    }
    // One damage field at a time (user-confirmed): a new one replaces the old, like weather/terrain/zone.
    const exclusive = incoming.kind !== 'effect';
    state.fields = state.fields.filter((field) => !(field.kind === incoming.kind && (isWtz || field.side === incoming.side)
      && (exclusive || field.id === incoming.id)));
    if (isWtz) {
      state.history.push('wtz-activated:' + actorPairId);
      const duration = (incoming.baseDurationSeconds ?? 50) + (incoming.extensionSeconds ?? 0);
      state.fields.push({ ...incoming, variant: incoming.variant ?? 'normal', baseDurationSeconds: incoming.baseDurationSeconds ?? 50,
        totalDurationSeconds: duration, remainingDurationSeconds: duration, appliedAtActionIndex: state.actionIndex,
        appliedAtElapsedSeconds: state.elapsedSeconds, lastAppliedActionIndex: state.actionIndex, applications: 1, actionsSinceApplication: 0 });
    } else if (incoming.kind === 'damage-field') {
      // Damage fields last 50 seconds (user-confirmed); re-applying restarts the clock.
      const duration = (incoming.baseDurationSeconds ?? 50) + (incoming.extensionSeconds ?? 0);
      state.fields.push({ ...incoming, baseDurationSeconds: incoming.baseDurationSeconds ?? 50, totalDurationSeconds: duration,
        remainingDurationSeconds: duration, appliedAtActionIndex: state.actionIndex, appliedAtElapsedSeconds: state.elapsedSeconds });
    } else state.fields.push({ ...incoming });
  }
}

/** How long a circle lasts, before extensions. */
const CIRCLE_SECONDS = 50;

/** The battle a sync move hits in: a Field EX pair's first one puts its field up just before (the game's notice on the Field role). */
export function withSyncField(state: PlannerBattleState, action: PlannerAction): PlannerBattleState {
  if (!action.syncField || !action.syncRoles?.includes('field') || (state.pairStates[action.actorPairId]?.syncsUsed ?? 0) > 0) return state;
  const next = { ...state, fields: state.fields.map((field) => ({ ...field })), history: [...state.history] };
  applyEffect(next, { kind: 'apply-field', field: action.syncField }, action.actorPairId);
  return next;
}

/** The action with the effects its text gives in the user's current form ("If the user is in Stellar Form, also …"). */
function withFormEffects(state: PlannerBattleState, action: PlannerAction): PlannerAction {
  const { formEffects, ...rest } = action;
  if (!formEffects || !state.pairStates[action.actorPairId]?.form?.endsWith(formEffects.form)) return rest;
  const { textRules: _own, ...plain } = rest;
  return { ...plain, effects: formEffects.effects, firstUseEffects: formEffects.firstUseEffects, ...(formEffects.textRules ? { textRules: formEffects.textRules } : {}) };
}

/** Whether the pair has this move now: its form's moves, and moves that turn into another one. MP and activation are separate. */
export function hasMove(state: PlannerBattleState, action: PlannerAction): boolean {
  const pair = state.pairStates[action.actorPairId];
  if (action.onlyInForms && !action.onlyInForms.includes(pair?.form ?? '')) return false;
  if (action.notInForms?.includes(pair?.form ?? '')) return false;
  if (action.makesWayOnceUsed && (pair?.actionUses[action.id.split('@')[0]!] ?? 0) > 0) return false;
  return action.replacesMoveId === undefined || (pair?.actionUses[action.replacesMoveId] ?? 0) > 0;
}

/** Whether the move can be used without costing MP, also at 0, as it was queued behind the sync move that took its last (MP trick). */
export const isMpTrick = (state: Pick<PlannerBattleState, 'mpTrick'>, action: Pick<PlannerAction, 'id' | 'actorPairId'>): boolean =>
  state.mpTrick?.moves[action.actorPairId]?.includes(action.id.split('@')[0]!) === true;

/** Moves that had MP before a sync move and have none after it, by pair: a passive of their pair took it. */
function spentBySync(before: PlannerBattleState, after: PlannerBattleState, actions: readonly PlannerAction[]): Map<string, PlannerAction[]> {
  const spent = new Map<string, PlannerAction[]>();
  for (const action of actions) {
    const { actorPairId, maximumUses } = action, key = action.id.split('@')[0]!;
    if (!maximumUses || after.pairStates[actorPairId]?.remainingUses[key] !== 0
      || before.pairStates[actorPairId]!.remainingUses[key] === 0 || spent.get(actorPairId)?.some((own) => own.id.split('@')[0] === key)) continue;
    spent.set(actorPairId, [...(spent.get(actorPairId) ?? []), action]);
  }
  return spent;
}

/** The MP tricks that are still possible after this action of a pair (see `mpTrick`). */
function tricksAfter({ mpTrick }: PlannerBattleState, { actorPairId, kind }: PlannerAction): PlannerBattleState['mpTrick'] {
  if (!mpTrick || kind === 'sync' || mpTrick.acted.includes(actorPairId)) return undefined;
  const { [actorPairId]: _own, ...moves } = mpTrick.moves;
  return Object.keys(moves).length ? { moves, acted: [...mpTrick.acted, actorPairId] } : undefined;
}

/** An MP Refresh in an MP trick on top of the first-time restore at 0 MP: from here on the pair's passive no longer takes this move's MP after a sync move (Ryan). */
function stopSyncMp(pair: PairBattleState, moveId: string): void {
  if (!pair.syncMpStopped?.includes(moveId)) pair.syncMpStopped = [...(pair.syncMpStopped ?? []), moveId];
}

/** How many max moves the team has used. */
export const maxMovesUsed = (state: PlannerBattleState): number => Object.values(state.pairStates).filter((pair) => pair.maxMoveUsed).length;

export function applyAction(current: PlannerBattleState, action: PlannerAction): PlannerBattleState {
  action = withFormEffects(current, action);
  const freeMove = action.kind === 'move' && current.pairStates[action.actorPairId]?.freeMoveNext === true;
  const gaugeCost = effectiveAttackGaugeCost(action, [], current);
  if (current.enforceGauge && gaugeCost > current.moveGauge) throw new Error(`${action.label} needs ${gaugeCost} gauge; only ${current.moveGauge} is available.`);
  if (action.kind === 'sync' && current.syncCountdown > 0) throw new Error(`${action.label} cannot sync with ${current.syncCountdown} countdown remaining.`);
  const state: PlannerBattleState = {
    ...current,
    fields: current.fields.map((field) => ({ ...field })),
    pairStates: Object.fromEntries(Object.entries(current.pairStates).map(([id, value]) => [id, {
      ...value,
      ...(value.statusMoveStatsUsed ? { statusMoveStatsUsed: [...value.statusMoveStatsUsed] } : {}),
      ...(value.statusMoveCountdownUsed ? { statusMoveCountdownUsed: [...value.statusMoveCountdownUsed] } : {}),
      ...(value.mpExhaustionUsed ? { mpExhaustionUsed: [...value.mpExhaustionUsed] } : {}),
      ...(value.firstMoveMpRestoreUsed ? { firstMoveMpRestoreUsed: [...value.firstMoveMpRestoreUsed] } : {}),
      remainingUses: { ...value.remainingUses }, actionUses: { ...value.actionUses }, typeRebuffRanks: { ...value.typeRebuffRanks },
    }])),
    history: [...current.history, `${action.actorPairId}:${action.id}`],
    actionIndex: current.actionIndex + 1,
    moveGauge: current.enforceGauge ? current.moveGauge - gaugeCost : current.moveGauge,
  };
  const tricks = tricksAfter(current, action);
  if (tricks) state.mpTrick = tricks; else delete state.mpTrick;
  const actor = pairState(state, action.actorPairId);
  if (freeMove) actor.freeMoveNext = false;
  const usageKey = action.id.split('@')[0]!;
  if ((action.requiresPriorActions ?? 0) > actor.actionsTaken) throw new Error(`${action.label} requires the user to act first.`);
  if (!hasMove(current, action)) throw new Error(`${action.label} is not available in the user's current form or at this point of the battle.`);
  const requiredFieldPrefix = action.requiresFieldPrefix;
  if (requiredFieldPrefix && !current.fields.some((field) => field.id.startsWith(requiredFieldPrefix))) {
    throw new Error(`${action.label} requires ${requiredFieldPrefix}.`);
  }
  if (action.maximumUses && !(usageKey in actor.remainingUses)) actor.remainingUses[usageKey] = action.maximumUses;
  const trick = isMpTrick(current, action);
  if (action.maximumUses && actor.remainingUses[usageKey]! <= 0 && !trick) throw new Error(`${action.label} has no uses remaining.`);
  if (action.maximumUses) {
    if (!trick) actor.remainingUses[usageKey]!--;
    actor.moveMaximumUses = { ...actor.moveMaximumUses, [usageKey]: action.maximumUses };
    if (action.buddyMove && !actor.buddyMoveIds?.includes(usageKey)) actor.buddyMoveIds = [...(actor.buddyMoveIds ?? []), usageKey];
    if (action.effectTags?.includes('QuickMove') && !actor.quickMoveIds?.includes(usageKey)) actor.quickMoveIds = [...(actor.quickMoveIds ?? []), usageKey];
    if (action.kind === 'trainer-move' && !actor.trainerMoveIds?.includes(usageKey)) actor.trainerMoveIds = [...(actor.trainerMoveIds ?? []), usageKey];
  }
  if (action.kind === 'max') {
    if (actor.maxMoveUsed) throw new Error(`${action.label} has no uses remaining.`);
    actor.maxMoveUsed = true;
  }
  const priorUses = actor.actionUses[usageKey] ?? 0;
  if (action.kind === 'sync') {
    actor.syncMoveUpNext = 0;
    actor.superEffectiveUpNext = false;
  } else if (action.damageCategory) {
    // A max move neither gets nor uses up Physical / Special Moves ↑ Next, like a sync move.
    if (action.kind === 'max') { /* nothing */ } else if (action.damageCategory === 'physical') actor.physicalMovesUpNext = 0;
    else actor.specialMovesUpNext = 0;
    actor.superEffectiveUpNext = false;
  }
  if (action.kind === 'sync') {
    state.syncCountdown = 9;
    state.syncBuffRanks += 1;
    if (actor.syncsUsed === 0 && action.syncRoles?.includes('support')) state.syncBuffRanks += 1;
    if (actor.syncsUsed === 0 && action.syncRoles?.includes('sprint')) state.syncCountdown = Math.max(0, state.syncCountdown - 3);
    if (actor.syncsUsed === 0 && action.syncRoles?.includes('field') && action.syncField) {
      applyEffect(state, { kind: 'apply-field', field: action.syncField }, action.actorPairId);
    }
    actor.syncsUsed++;
    if (action.transformsActor) actor.transformed = true;
  } else if (action.kind !== 'max') {
    state.syncCountdown = Math.max(0, state.syncCountdown - 1);
  }
  if (action.damageCategory && actor.criticalNext) delete actor.criticalNext;
  for (const effect of action.effects) applyEffect(state, effect, action.actorPairId);
  if (priorUses === 0) for (const effect of action.firstUseEffects ?? []) applyEffect(state, effect, action.actorPairId);
  actor.actionUses[usageKey] = priorUses + 1;
  actor.actionsTaken++;
  if (action.buddyMove) {
    const team = Object.values(state.pairStates), sum = (key: 'syncsUsed' | 'actionsTaken') => team.reduce((total, pair) => total + pair[key], 0);
    actor.countsAtLastUse = { ...actor.countsAtLastUse, [usageKey]: { syncs: actor.syncsUsed, teamSyncs: sum('syncsUsed'), teamMax: maxMovesUsed(state),
      actions: actor.actionsTaken, teamActions: sum('actionsTaken'), uses: { ...actor.actionUses } } };
  }
  state.fields = state.fields.flatMap((field) => {
    if ((field.kind === 'weather' || field.kind === 'terrain' || field.kind === 'zone') && field.lastAppliedActionIndex !== state.actionIndex) {
      field = { ...field, actionsSinceApplication: (field.actionsSinceApplication ?? 0) + 1 };
    }
    if (field.remainingActions === null) return [field];
    const remainingActions = field.remainingActions - 1;
    return remainingActions > 0 ? [{ ...field, remainingActions }] : [];
  });
  return state;
}

export function resolveVariableGaugeAction(action: PlannerAction, gaugeUsed: number): PlannerAction {
  if (!action.variableGauge) return action;
  if (!Number.isInteger(gaugeUsed) || gaugeUsed < action.variableGauge.minimum || gaugeUsed > action.variableGauge.maximum) {
    throw new Error(`${action.label} must use ${action.variableGauge.minimum}–${action.variableGauge.maximum} gauge slots.`);
  }
  return { ...action, gaugeCost: gaugeUsed, effects: [...action.effects, ...action.variableGauge.scaledEffects.map((effect) => ({
    kind: effect.kind, stat: effect.stat, ranks: Math.floor(gaugeUsed * effect.ranksPerGauge), target: effect.target,
  }))] };
}


function withStatProtections(current: PlannerBattleState,
  mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>): PlannerBattleState {
  const rules = (id: string) => (mechanicsByPair.get(id) ?? []).flatMap((m) => m.kind === 'spec-rule' && m.rule.kind === 'modifier' ? [m.rule.modifier] : []);
  const own = new Map(Object.keys(current.pairStates).map((id) => [id, {
    ...rules(id).reduce((all, m) => m.kind === 'stat-raise-multiplier' && m.source === 'any'
      ? { statRaiseMultiplier: (all.statRaiseMultiplier ?? 1) * m.multiplier } : all, {} as { statRaiseMultiplier?: number }),
    ...rules(id).reduce((all, m) => m.kind === 'stat-drop-flip'
      ? { flippedStatDrops: m.stats ?? Object.keys(RANK_KEYS) as RankStat[] } : all, {} as { flippedStatDrops?: RankStat[] }) }]));
  const changes = Object.keys(current.pairStates).some((id) => Object.keys(own.get(id)!).length
    || current.pairStates[id]!.statRaiseMultiplier !== undefined || current.pairStates[id]!.flippedStatDrops !== undefined);
  if (changes) current = { ...current, pairStates: Object.fromEntries(Object.entries(current.pairStates).map(([id, pair]) => {
    const { statRaiseMultiplier: _raise, flippedStatDrops: _flip, ...rest } = pair;
    return [id, { ...rest, ...own.get(id) }];
  })) };
  if (![...mechanicsByPair.values()].some(mechanics => mechanics.some(m => m.kind === 'stat-lowering-immunity'))) return current;
  return { ...current, pairStates: Object.fromEntries(
    Object.entries(current.pairStates).map(([id, pair]) => [id, { ...pair,
      statLoweringImmunities: [...new Set([...(pair.statLoweringImmunities ?? []),
        ...(mechanicsByPair.get(id) ?? []).flatMap(m => m.kind === 'stat-lowering-immunity' ? [m.stat] : [])])],
    }])) };
}

function applyAlliedFieldNext(state: PlannerBattleState, historyStart: number,
  mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>): void {
  const events = state.history.slice(historyStart);
  const applications = events.filter(entry => entry.startsWith('circle-applied:') && state.pairStates[entry.slice('circle-applied:'.length)]).length;
  const wtzApplications = events.filter(entry => entry.startsWith('wtz-activated:') && state.pairStates[entry.slice('wtz-activated:'.length)]).length;
  const circleSources = events.filter(entry => entry.startsWith('circle-source:'))
    .map(entry => JSON.parse(entry.slice('circle-source:'.length)) as { pairId: string; fieldId: string });
  for (const [ownerId, mechanics] of mechanicsByPair) for (const mechanic of mechanics) {
    if (mechanic.kind === 'ally-circle-next' && applications) applyEffect(state, { kind: 'grant-next', next: mechanic.next,
      ranks: mechanic.ranks * applications, target: mechanic.target === 'all-allies' ? 'all-allies' : { pairId: ownerId } }, ownerId);
    if (mechanic.kind === 'field-triggered-next' && mechanic.trigger === 'ally-wtz' && wtzApplications)
      applyEffect(state, { kind: 'grant-next', next: mechanic.next, ranks: mechanic.ranks * wtzApplications, target: 'all-allies' }, ownerId);
    if (mechanic.kind === 'field-triggered-next' && !mechanic.trigger) {
      const ownApplications = circleSources.filter(source => source.pairId === ownerId
        && (mechanic.field === 'a circle' || source.fieldId === mechanic.field)).length;
      if (ownApplications) applyEffect(state, { kind: 'grant-next', next: mechanic.next,
        ranks: mechanic.ranks * ownApplications, target: mechanic.target }, ownerId);
    }
  }
}

/** `opponents` are the battle's opponents, required only when an entry spec trigger affects them. */
export function applyTeamEntryMechanics(current: PlannerBattleState, team: CombatantMechanics[],
  opponents: readonly AttackTargetRebuffContext[] = []): PlannerBattleState {
  const entryHistoryStart = current.history.length;
  const entryForms = formsOf(current);
  const entryApplicationsStart = current.fieldApplications?.length ?? 0;
  const themeCounts = new Map<string, number>();
  for (const member of team) for (const theme of new Set(member.themes)) themeCounts.set(theme, (themeCounts.get(theme) ?? 0) + 1);
  current.teamThemeCounts = Object.fromEntries(themeCounts);
  // Install protections before any entry stat changes, independent of team order.
  for (const member of team) for (const mechanic of member.mechanics) {
    const owner = pairState(current, member.pairId);
    if (mechanic.kind === 'stat-lowering-immunity')
      owner.statLoweringImmunities = [...new Set([...(owner.statLoweringImmunities ?? []), mechanic.stat])];
    if (mechanic.kind === 'entry-type-move-multiplier')
      owner.typeMoveMultipliers = { ...owner.typeMoveMultipliers, [mechanic.typeId]: mechanic.multiplier };
  }
  const reductions = new Map<string, number>();
  for (const member of team) for (const [mechanicIndex, mechanic] of member.mechanics.entries()) {
    if (mechanic.kind === 'entry-enduring') {
      const owner = pairState(current, member.pairId);
      if (owner.entryEnduringUsed) continue;
      owner.entryEnduringUsed = true;
      for (const ally of team) pairState(current, ally.pairId).enduring = true;
      current.history.push(`entry:enduring:${member.pairId}`);
      continue;
    }
    if (mechanic.kind === 'entry-super-effective-next') {
      const owner = pairState(current, member.pairId);
      const key = 'super-effective-next:' + mechanicIndex;
      if (owner.entryStatsUsed?.includes(key)) continue;
      owner.entryStatsUsed = [...(owner.entryStatsUsed ?? []), key];
      applyEffect(current, { kind: 'grant-super-effective-up-next', target: { pairId: member.pairId } }, member.pairId);
      continue;
    }
    if (mechanic.kind === 'entry-next') {
      const owner = pairState(current, member.pairId);
      const key = 'next:' + mechanicIndex + ':' + JSON.stringify(mechanic);
      if (owner.entryStatsUsed?.includes(key)) continue;
      owner.entryStatsUsed = [...(owner.entryStatsUsed ?? []), key];
      applyEffect(current, { kind: 'grant-next', next: mechanic.next, ranks: mechanic.ranks, target: { pairId: member.pairId } }, member.pairId);
      continue;
    }
    if (mechanic.kind === 'entry-type-rebuff') {
      applyEffect(current, { kind: 'raise-type-rebuff', typeId: mechanic.typeId, ranks: mechanic.ranks, target: { pairId: member.pairId } }, member.pairId);
      continue;
    }
    if (mechanic.kind === 'type-rebuff-change') {
      const typeId = typeIdByName(mechanic.type);
      const owner = pairState(current, member.pairId);
      const key = 'rebuff:' + mechanicIndex + ':' + JSON.stringify(mechanic);
      // Without opponents there is nobody to lower; damage then adds the attacker's own drop itself.
      if (mechanic.target === 'opponents' && !opponents.length || owner.entryStatsUsed?.includes(key)) continue;
      owner.entryStatsUsed = [...(owner.entryStatsUsed ?? []), key];
      if (mechanic.target === 'allies') {
        applyEffect(current, { kind: 'raise-type-rebuff', typeId, ranks: mechanic.ranks, target: 'all-allies' }, member.pairId);
        continue;
      }
      current.opponentRebuffRanks = { ...current.opponentRebuffRanks };
      for (const target of opponents) {
        const ranks = current.opponentRebuffRanks[target.targetId] = { ...(current.opponentRebuffRanks[target.targetId] ?? target.typeRebuffRanks) };
        ranks[typeId] = Math.max(-3, Math.min(3, (ranks[typeId] ?? 0) + mechanic.ranks));
      }
      continue;
    }
    if (mechanic.kind === 'entry-self-stat') {
      const owner = pairState(current, member.pairId);
      const key = 'self:' + mechanicIndex + ':' + JSON.stringify(mechanic);
      if (owner.entryStatsUsed?.includes(key)) continue;
      owner.entryStatsUsed = [...(owner.entryStatsUsed ?? []), key];
      applyEffect(current, { kind: 'raise-stat', stat: mechanic.stat, ranks: mechanic.ranks, target: { pairId: member.pairId } }, member.pairId);
      continue;
    }
    if (mechanic.kind === 'entry-team-stat') {
      const owner = pairState(current, member.pairId);
      const key = mechanicIndex + ':' + JSON.stringify(mechanic);
      if (owner.entryStatsUsed?.includes(key)) continue;
      owner.entryStatsUsed = [...(owner.entryStatsUsed ?? []), key];
      applyEffect(current, { kind: 'raise-stat', stat: mechanic.stat, ranks: mechanic.ranks, target: 'all-allies' }, member.pairId);
      continue;
    }
    if (mechanic.kind === 'entry-field') {
      const owner = pairState(current, member.pairId);
      const key = JSON.stringify(mechanic);
      if (owner.entryFieldsUsed?.includes(key)) continue;
      owner.entryFieldsUsed = [...(owner.entryFieldsUsed ?? []), key];
      applyEffect(current, { kind: 'apply-field', field: { ...mechanic.field, side: 'allies', remainingActions: null,
        extensionSeconds: mechanic.extensionSeconds + team.flatMap(member => member.mechanics)
          .reduce((sum, m) => sum + (m.kind === 'field-duration-extension' && sameFieldId(m.field, mechanic.field.id) ? m.seconds : 0), 0) } }, member.pairId);
      current.history.push(`entry:field:${mechanic.field.id}`);
      continue;
    }
    if (mechanic.kind === 'countdown-reduction' && mechanic.trigger === 'entry') {
      const owner = pairState(current, member.pairId);
      const usedKey = 'countdown:' + mechanicIndex + ':' + mechanic.sourceName;
      if (owner.entryStatsUsed?.includes(usedKey)) continue;
      owner.entryStatsUsed = [...(owner.entryStatsUsed ?? []), usedKey];
      const key = `${member.pairId}:${mechanic.sourceName}`;
      reductions.set(key, (reductions.get(key) ?? 0) + mechanic.ranks);
      continue;
    }
    if (mechanic.kind !== 'team-scaled-countdown-reduction') continue;
    const count = themeCounts.get(mechanic.theme) ?? 0;
    const reduction = Math.min(mechanic.maximum, mechanic.base + Math.max(0, count - 1) * mechanic.perAdditionalPair);
    reductions.set(mechanic.stackingKey, Math.max(reductions.get(mechanic.stackingKey) ?? 0, reduction));
  }
  if (opponents.length) current.opponentEntryRebuffsApplied = true;
  const teamMechanics = new Map(team.map(member => [member.pairId, member.mechanics as readonly TypedMechanic[]]));
  const entryExtend = <T extends TimedField>(field: T) => withFieldExtension(field, teamMechanics);
  runSpecTriggers(current, { kind: 'entry' }, teamMechanics, { hit: [], all: opponents }, entryExtend);
  runFieldAppliedTriggers(current, entryApplicationsStart, teamMechanics, { hit: [], all: opponents }, entryExtend);
  runNextRankTriggers(current, teamMechanics, { hit: [], all: opponents }, entryExtend);
  // Entry passives can change form (Prepare for Battle, Red Power Awakening): the new form's passives react.
  runFormChangedTriggers(current, entryForms, teamMechanics, { hit: [], all: opponents }, entryExtend);
  applyAlliedFieldNext(current, entryHistoryStart, new Map(team.map(member => [member.pairId, member.mechanics])));
  const total = [...reductions.values()].reduce((sum, value) => sum + value, 0);
  const trace = [...reductions.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([key, reduction]) => `entry:countdown:${key.includes(':') ? key.slice(key.indexOf(':') + 1) : key}:${reduction}`);
  return { ...current, syncCountdown: Math.max(0, current.syncCountdown - total),
    history: [...current.history, ...trace, `entry:countdown-total:${total}`] };
}

/** Stable per-instance IDs allow independent outcomes for duplicate grid tiles. */
export function moveGaugeRefreshOutcomes(action: PlannerAction, mechanics: readonly TypedMechanic[]) {
  if (action.kind === 'sync' || action.successful === false) return [];
  return mechanics.flatMap((mechanic, index) => {
    if (mechanic.kind !== 'move-gauge-refresh'
      || (mechanic.moveId !== undefined && mechanic.moveId !== Number(action.id.split('@')[0]))) return [];
    return [{ id: `${action.id}:gauge-refresh:${index}`, chance: mechanic.chance, amount: mechanic.amount }];
  });
}

/** Each tile has an independent, explicitly selected proc on its bound move. */
export function mpRefreshOutcomes(action: PlannerAction, mechanics: readonly TypedMechanic[]) {
  if (action.kind === 'sync' || action.successful === false || !action.maximumUses) return [];
  return mechanics.flatMap((mechanic, index) => {
    if (mechanic.kind !== 'mp-refresh'
      || (mechanic.moveId !== undefined && mechanic.moveId !== Number(action.id.split('@')[0]))) return [];
    return [{ id: `${action.id}:mp-refresh:${index}`, chance: mechanic.chance, amount: mechanic.amount }];
  });
}

export function effectiveAttackGaugeCost(
  action: PlannerAction,
  actorMechanics: readonly TypedMechanic[],
  current?: PlannerBattleState,
): number {
  const cut = action.gaugeCut;
  const cutApplies = cut !== undefined && current !== undefined && (cut.while === 'mega'
    ? current.pairStates[action.actorPairId]?.form?.startsWith('Mega ') === true
    : current.fields.some((field) => field.id === cut.while
      && (field.remainingActions === null || field.remainingActions > 0) && (field.remainingDurationSeconds === undefined || field.remainingDurationSeconds > 0)));
  let gaugeCost = Math.max(0, action.gaugeCost - (cutApplies ? cut.slots : 0));
  const costModifiers = actorMechanics.filter((mechanic): mechanic is Extract<TypedMechanic, { kind: 'attack-move-gauge-cost-add' }> => mechanic.kind === 'attack-move-gauge-cost-add'
    && (!mechanic.moveIds || mechanic.moveIds.includes(Number(action.id.split('@')[0]))));
  for (const mechanic of costModifiers) {
    if (!Number.isInteger(mechanic.amount) || mechanic.amount <= 0) {
      throw new Error('Attack move gauge cost increase must be a positive integer.');
    }
  }
  if (action.kind === 'move' && action.damageCategory) {
    if (costModifiers.length > 1 || (costModifiers.length && action.variableGauge)) {
      throw new Error('Multiple or variable gauge cost modifier interactions require research.');
    }
    gaugeCost += costModifiers.reduce((sum, mechanic) => sum + mechanic.amount, 0);
  }
  return action.kind === 'move' && current?.pairStates[action.actorPairId]?.freeMoveNext ? 0 : gaugeCost;
}

export function applyActionWithTriggers(
  current: PlannerBattleState,
  action: PlannerAction,
  actorMechanics: readonly TypedMechanic[],
  availableActions: readonly PlannerAction[] = [action],
  reactToCircles = true,
): PlannerBattleState {
  const triggered: BattleEffect[] = [];
  const gaugeCost = effectiveAttackGaugeCost(action, actorMechanics, current);
  for (const mechanic of actorMechanics) {
    if (mechanic.kind === 'ally-targeted-super-effective-next' && action.targetPairId && mechanic.chance === 1) {
      triggered.push({ kind: 'grant-super-effective-up-next', target: { pairId: action.targetPairId } });
    }
  }
  const actorMap = new Map([[action.actorPairId, actorMechanics]]);
  const state = applyAction(withStatProtections(current, actorMap), { ...action, gaugeCost, gaugeCut: undefined, effects: [...action.effects, ...triggered] });
  const actor = pairState(state, action.actorPairId);
  const moveKey = action.id.split('@')[0]!;
  const bound = (m: { moveId?: number }) => m.moveId === undefined || m.moveId === Number(moveKey);
  if (action.kind === 'move' && action.pokemonStatusMove) {
    for (const mechanic of actorMechanics) if (mechanic.kind === 'first-status-self-stat' && bound(mechanic)) {
      const key = JSON.stringify(mechanic);
      if (actor.statusMoveStatsUsed?.includes(key)) continue;
      actor.statusMoveStatsUsed = [...(actor.statusMoveStatsUsed ?? []), key];
      applyEffect(state, { kind: 'raise-stat', stat: mechanic.stat, ranks: mechanic.ranks, target: { pairId: action.actorPairId } }, action.actorPairId);
    }
    for (const mechanic of actorMechanics) if (mechanic.kind === 'first-status-move-countdown' && bound(mechanic)) {
      const key = JSON.stringify(mechanic);
      if (actor.statusMoveCountdownUsed?.includes(key)) continue;
      state.syncCountdown = Math.max(0, state.syncCountdown - mechanic.ranks);
      actor.statusMoveCountdownUsed = [...(actor.statusMoveCountdownUsed ?? []), key];
    }
  }
  // Snapshot exhaustion before any refresh. User-confirmed: both can proc on
  // the same last-MP use, even if a selected refresh also restores MP.
  const exhausted = action.maximumUses && actor.remainingUses[moveKey] === 0;
  const restorations: MpRestore[] = [];
  if ((action.kind === 'move' || action.kind === 'trainer-move') && action.successful !== false && action.maximumUses) {
    for (const mechanic of actorMechanics) {
      if (mechanic.kind !== 'first-move-mp-restore' || !bound(mechanic)) continue;
      const key = JSON.stringify([mechanic, moveKey]);
      if (actor.firstMoveMpRestoreUsed?.includes(key)) continue;
      actor.firstMoveMpRestoreUsed = [...(actor.firstMoveMpRestoreUsed ?? []), key];
      restorations.push({ action, amount: mechanic.amount });
    }
  }
  if (exhausted && !isMpTrick(current, action) && action.kind !== 'sync') restorations.push(...exhaustionRestores(actor, action, actorMechanics, availableActions));
  for (const outcome of moveGaugeRefreshOutcomes(action, actorMechanics)) {
    if (outcome.chance === 1 || action.selectedOutcomeIds?.includes(outcome.id)) state.moveGauge = Math.min(6, state.moveGauge + outcome.amount);
  }
  for (const outcome of mpRefreshOutcomes(action, actorMechanics)) {
    if (!action.selectedOutcomeIds?.includes(outcome.id)) continue;
    const actor = pairState(state, action.actorPairId);
    const key = action.id.split('@')[0]!;
    // MP in an MP trick comes from the first-time restore when the sync move took the last one.
    if (isMpTrick(current, action) && actor.remainingUses[key]! > 0) stopSyncMp(actor, key);
    actor.remainingUses[key] = Math.min(action.maximumUses!, actor.remainingUses[key]! + outcome.amount);
  }
  restoreMp(actor, restorations);
  if (reactToCircles) applyAlliedFieldNext(state, current.history.length, actorMap);
  return state;
}

function changeMoveUses(
  state: PlannerBattleState,
  pairId: string,
  moveName: string,
  actions: PlannerAction[],
  delta: number,
): boolean {
  const move = actions.find((candidate) => candidate.actorPairId === pairId && (candidate.moveName ?? candidate.label) === moveName && candidate.maximumUses);
  if (!move?.maximumUses) return false;
  const owner = pairState(state, pairId);
  const key = move.id.split('@')[0]!;
  const current = owner.remainingUses[key] ?? move.maximumUses;
  if (delta < 0 && (current < -delta || owner.syncMpStopped?.includes(key))) return false;
  owner.remainingUses[key] = Math.max(0, Math.min(move.maximumUses, current + delta));
  return true;
}

type MpRestore = { action: PlannerAction; amount: number };
/** What "restores MP the first time the remaining MP is zero" gives back once `action` has no MP left; it counts as used from then on. Mutates `pair`. */
function exhaustionRestores(pair: PairBattleState, action: PlannerAction, mechanics: readonly TypedMechanic[], actions: readonly PlannerAction[]): MpRestore[] {
  const restores: MpRestore[] = [];
  for (const mechanic of mechanics) {
    if (mechanic.kind !== 'first-mp-exhaustion' || mechanic.moveId !== undefined && mechanic.moveId !== actionMoveId(action)) continue;
    const matches = (candidate: PlannerAction) => candidate.actorPairId === action.actorPairId
      && !!candidate.maximumUses && candidate.kind !== 'sync'
      && (mechanic.moveId === undefined || Number(candidate.id.split('@')[0]) === mechanic.moveId)
      && (mechanic.selector.kind === 'tag' ? candidate.effectTags?.includes(mechanic.selector.tag)
        : (candidate.moveName ?? candidate.label) === mechanic.selector.name);
    const key = JSON.stringify(mechanic);
    if (!matches(action) || pair.mpExhaustionUsed?.includes(key)) continue;
    pair.mpExhaustionUsed = [...(pair.mpExhaustionUsed ?? []), key];
    const seen = new Set<string>();
    for (const candidate of [action, ...actions]) {
      const id = candidate.id.split('@')[0]!;
      if (matches(candidate) && !seen.has(id)) {
        seen.add(id);
        restores.push({ action: candidate, amount: mechanic.amount });
      }
    }
  }
  return restores;
}
function restoreMp(pair: PairBattleState, restores: readonly MpRestore[]): void {
  for (const { action, amount } of restores) {
    const id = action.id.split('@')[0]!, maximum = action.maximumUses!;
    pair.remainingUses[id] = Math.min(maximum, (pair.remainingUses[id] ?? maximum) + amount);
  }
}

/** Explicit attack target, separate from ally-targeted move variants. Ranks are
 * the caller's current enemy ranks; a successful hit returns an updated snapshot. */
export interface AttackTargetRebuffContext {
  targetId: string;
  weaknessTypeId?: number;
  typeRebuffRanks: Readonly<Partial<Record<number, number>>>;
  successful?: boolean;
  statRanks?: Readonly<Partial<Record<import('../domain/mechanics.js').RankStat, number>>>;
  conditions?: readonly string[];
  /** What this very move leaves on it. The game applies that before it checks passives such as "when its attack move is successful against a confused opponent". */
  inflicted?: readonly string[];
  /** Stats that cannot be lowered and conditions this opponent cannot get (EnemyState). */
  statDropImmunities?: readonly import('../domain/mechanics.js').RankStat[];
  conditionImmunities?: readonly string[];
}

export type AttackTargetResolver = (state: PlannerBattleState, action: PlannerAction) =>
  readonly AttackTargetRebuffContext[];

/** Personal reductions add once per skill, independently of circle count.
 * Other verified reductions (including the circle's own bonus) are explicit inputs.
 * HP remains an explicit input, matching allied action execution.
 */
export function applyOpponentAction(
  current: PlannerBattleState,
  action: import('../domain/battle-state.js').OpponentAction,
  mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>,
  /** The opponents on the field; the attacker's own entry supplies its ranks and immunities to effects that reach it. */
  opponents: readonly AttackTargetRebuffContext[] = [],
): { state: PlannerBattleState; damage: number | null; additiveReduction: number; critical: boolean } {
  const unionAtStart = mechanicsByPair;
  mechanicsByPair = activeMechanics(current, mechanicsByPair); // current forms' passives
  if (!action.actorTargetId.trim()) throw new Error('Opponent action requires an explicit opponent ID.');
  const other = action.otherAdditiveReduction ?? 0;
  if (!Number.isFinite(other) || other < 0 || other > 1) throw new Error('Invalid other additive reduction.');
  if (action.baseDamage !== undefined && (!Number.isFinite(action.baseDamage) || action.baseDamage < 0)) throw new Error('Invalid incoming damage.');
  if (action.baseDamage !== undefined && (!action.targetPairId || !current.pairStates[action.targetPairId])) throw new Error('Incoming damage requires an allied target.');
  const circleActive = current.fields.some(field => field.kind === 'circle' && field.side === 'allies'
    && (field.remainingActions === null || field.remainingActions > 0)
    && (field.remainingDurationSeconds === undefined || field.remainingDurationSeconds > 0));
  if (action.critical !== undefined && typeof action.critical !== 'boolean') throw new Error('Invalid critical outcome.');
  if (action.criticalDamage !== undefined && (!Number.isFinite(action.criticalDamage) || action.criticalDamage < 0)) throw new Error('Invalid critical damage.');
  if (action.criticalDamage !== undefined && action.baseDamage === undefined)
    throw new Error('Critical damage requires corresponding noncritical damage.');
  if (action.critical && action.baseDamage !== undefined && action.criticalDamage === undefined)
    throw new Error('Critical incoming damage requires explicit critical and noncritical damage.');
  const immune = !!action.targetPairId && !!current.pairStates[action.targetPairId] && circleActive
    && [...mechanicsByPair].some(([owner, mechanics]) => !!current.pairStates[owner]
      && mechanics.some(mechanic => mechanic.kind === 'critical-immunity'));
  const critical = action.critical === true && !immune && action.successful !== false && !!action.damageCategory;
  const incomingDamage = critical ? action.criticalDamage : action.baseDamage;
  let additiveReduction = other;
  if (action.kind === 'move' && action.damageCategory && circleActive && action.successful !== false) {
    for (const mechanic of mechanicsByPair.get(action.targetPairId ?? '') ?? [])
      if (mechanic.kind === 'incoming-damage-reduction') additiveReduction += mechanic.additive;
  }
  if (action.kind !== 'max' && action.damageCategory && action.successful !== false) {
    for (const mechanics of mechanicsByPair.values()) for (const mechanic of mechanics) {
      if (mechanic.kind !== 'team-scaled-incoming-damage-reduction') continue;
      if (mechanic.scope !== 'move-and-sync' || !mechanic.theme.trim()
        || [mechanic.base, mechanic.perAdditionalPair, mechanic.maximum].some(v => !Number.isFinite(v) || v < 0 || v > 1)
        || mechanic.maximum < mechanic.base) throw new Error('Invalid team incoming reduction.');
      const count = current.teamThemeCounts?.[mechanic.theme] ?? 0;
      additiveReduction += Math.min(mechanic.maximum, mechanic.base + Math.max(0, count - 1) * mechanic.perAdditionalPair);
    }
  }
  additiveReduction = Math.min(1, additiveReduction);
  const state: PlannerBattleState = { ...current, opponentBreaks: { ...current.opponentBreaks },
    actionIndex: current.actionIndex + 1, history: [...current.history, `opponent:${action.actorTargetId}:${action.kind}`] };
  const effects = { ...current.opponentBreaks?.[action.actorTargetId] };
  state.opponentBreaks![action.actorTargetId] = action.kind === 'sync' ? effects : breaksAfterMove(effects);
  if (action.targetPairId && action.damageCategory
    && [...mechanicsByPair.values()].some((ms) => ms.some((m) => m.kind === 'spec-rule' && m.rule.kind === 'trigger'
      && ['hit-by-opponent-attack', 'opponent-attack-avoided', 'stats-changed'].includes(m.rule.on.kind)))) {
    // Spec triggers mutate pair states; copy them so `current` is untouched.
    Object.assign(state, structuredClone({ pairStates: state.pairStates, fields: state.fields, fieldApplications: state.fieldApplications ?? [] }));
    const id = action.actorTargetId;
    const known = opponents.find((opponent) => opponent.targetId === id);
    const attacker: AttackTargetRebuffContext = { typeRebuffRanks: {}, ...known, targetId: id,
      ...(state.opponentRebuffRanks?.[id] ? { typeRebuffRanks: state.opponentRebuffRanks[id] } : {}),
      ...(state.opponentStatRanks?.[id] ? { statRanks: state.opponentStatRanks[id] } : {}),
      ...(state.opponentConditions?.[id] ? { conditions: state.opponentConditions[id] } : {}) };
    const choices = specChoices(action.selectedOutcomeIds);
    const landed = action.successful !== false && !action.nullified;
    runSpecTriggers(state, landed ? { kind: 'opponent-hit', pairId: action.targetPairId, attack: action.kind, category: action.damageCategory }
      : { kind: 'opponent-avoided', pairId: action.targetPairId, how: action.nullified ? 'nullified' : 'missed' }, mechanicsByPair,
      { hit: [attacker], all: opponents.length ? opponents.map((o) => o.targetId === id ? attacker : o) : [attacker] },
      (field) => withFieldExtension(field, mechanicsByPair), choices);
    runStatChangeTriggers(state, current.pairStates, mechanicsByPair, { hit: [attacker], all: [attacker] },
      (field) => withFieldExtension(field, mechanicsByPair), choices);
    runNextRankTriggers(state, mechanicsByPair, { hit: [attacker], all: [attacker] }, (field) => withFieldExtension(field, mechanicsByPair), choices);
    runFormChangedTriggers(state, formsOf(current), unionAtStart, { hit: [attacker], all: [attacker] }, (field) => withFieldExtension(field, mechanicsByPair), choices);
    state.specChoices = choices.offered;
  }
  return { state, additiveReduction, critical, damage: incomingDamage === undefined ? null
    : action.successful === false || action.nullified || !action.damageCategory ? 0 : Math.floor(incomingDamage * (1 - additiveReduction)) };
}

export type ScoreTransition = ((before: PlannerBattleState, action: PlannerAction, after: PlannerBattleState, accumulated: number) => number)
  & { attackTargets?: AttackTargetResolver };

/** Stat Share ("a status move … raises its stats only, raises the same stats … for all allied sync pairs instead") and Double Buffer (×2). */
function withMoveStatRaisePassives(action: PlannerAction, mechanics: readonly TypedMechanic[]): PlannerAction {
  const modifiers = mechanics.flatMap((m) => m.kind === 'spec-rule' && m.rule.kind === 'modifier' ? [m.rule.modifier] : []);
  const multiplier = modifiers.reduce((product, m) => m.kind === 'stat-raise-multiplier'
    && (m.source === 'user-moves' || m.source === 'user-status-moves' && action.pokemonStatusMove) ? product * m.multiplier : product, 1);
  const all = [...action.effects, ...(action.firstUseEffects ?? [])];
  const share = action.pokemonStatusMove === true && !action.unreadText && !action.textRules && modifiers.some((m) => m.kind === 'share-own-stat-raises')
    && all.length > 0 && all.every((effect) => effect.kind === 'raise-stat' && effect.ranks > 0 && effect.target === 'self');
  if (multiplier === 1 && !share) return action;
  const change = (effect: BattleEffect): BattleEffect => effect.kind === 'raise-stat' && effect.ranks > 0
    ? { ...effect, ranks: effect.ranks * multiplier, ...(share ? { target: 'all-allies' as const } : {}) } : effect;
  return withTextEffects({ ...action, effects: action.effects.map(change), ...(action.firstUseEffects ? { firstUseEffects: action.firstUseEffects.map(change) } : {}) },
    (effect) => effect.kind === 'raise-stat' && effect.ranks > 0 ? { ...effect, ranks: effect.ranks * multiplier } : effect);
}

/** The action with every effect of its text's rules changed, also those inside random picks. */
function withTextEffects(action: PlannerAction, change: (effect: SpecEffect<number>) => SpecEffect<number>): PlannerAction {
  if (!action.textRules) return action;
  const deep = (effect: SpecEffect<number>): SpecEffect<number> => effect.kind === 'choose-one' ? { ...effect, options: effect.options.map(deep) }
    : effect.kind === 'all-of' ? { ...effect, effects: effect.effects.map(deep) } : change(effect);
  return { ...action, textRules: action.textRules.map((m) => m.kind === 'spec-rule' && m.rule.kind === 'trigger'
    ? { ...m, rule: { ...m.rule, effects: m.rule.effects.map(deep) } } : m) };
}

/**
 * Targeting changes (spec target-expansion): a successful self/ally-targeted move of the owner's Pokémon reaches every
 * ally, so its own effects on the user or the targeted ally go to all allies.
 */
function expandAllyTargets(action: PlannerAction, mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>): PlannerAction {
  if (action.kind === 'move' && action.successful !== false) action = withMoveStatRaisePassives(action, mechanicsByPair.get(action.actorPairId) ?? []);
  if (action.kind !== 'move' || action.successful === false || !['Self', 'AllySingle'].includes(action.moveTarget ?? '')) return action;
  const expands = (mechanicsByPair.get(action.actorPairId) ?? []).some((m) => m.kind === 'spec-rule' && m.rule.kind === 'modifier'
    && m.rule.modifier.kind === 'target-expansion'
    && (m.rule.modifier.moves === 'all' || (m.rule.modifier.moves === 'attack' && !!action.damageCategory)));
  if (!expands) return action;
  const widen = (effect: BattleEffect): BattleEffect => 'target' in effect && effect.target !== 'all-allies' ? { ...effect, target: 'all-allies' } : effect;
  return withTextEffects({ ...action, effects: action.effects.map(widen), ...(action.firstUseEffects ? { firstUseEffects: action.firstUseEffects.map(widen) } : {}) },
    (effect) => 'target' in effect && (effect.target === 'self' || effect.target === 'targeted-ally') ? { ...effect, target: 'all-allies' } as SpecEffect<number> : effect);
}

export function applyActionWithTeamTriggers(
  current: PlannerBattleState,
  action: PlannerAction,
  mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>,
  availableActions: PlannerAction[],
  attackTarget?: AttackTargetRebuffContext | readonly AttackTargetRebuffContext[],
): PlannerBattleState {
  // Forms: Greninja-style swaps happen just before the move; the engine then reads the current form's passives.
  const union = mechanicsByPair;
  const formsAtStart = formsOf(current);
  const swapTo = formBeforeAction(current, action, union);
  if (swapTo) current = { ...current, pairStates: { ...current.pairStates, [action.actorPairId]: { ...current.pairStates[action.actorPairId]!, form: swapTo } },
    history: [...current.history, `form:${action.actorPairId}:${swapTo}`] };
  mechanicsByPair = mechanicsDuringAction(activeMechanics(current, union), action);
  // Resolved here because the steps below add to and widen the action's effects.
  action = expandAllyTargets(withFormEffects(current, action), mechanicsByPair);
  const rebuffMechanics = (mechanicsByPair.get(action.actorPairId) ?? [])
    .filter((m): m is Extract<TypedMechanic, { kind: 'first-attack-target-rebuff' }> => m.kind === 'first-attack-target-rebuff');
  const rebuffOwner = rebuffMechanics.length > 0;
  for (const mechanics of mechanicsByPair.values()) for (const mechanic of mechanics) {
    if (mechanic.kind === 'max-move-field'
      && (mechanic.field.kind !== 'zone' || mechanic.field.id !== 'Dark Zone')) {
      throw new Error('Invalid max-move field: expected Dark Zone.');
    }
  }
  const activatesRebuff = rebuffOwner && !current.pairStates[action.actorPairId]?.firstAttackTargetRebuffUsed
    && action.kind === 'move' && !!action.damageCategory && action.successful !== false && !action.targetPairId;
  const targets: readonly AttackTargetRebuffContext[] = attackTarget
    ? (Array.isArray(attackTarget) ? attackTarget : [attackTarget as AttackTargetRebuffContext]) : [];
  const hitTargets = targets.filter(target => target.successful !== false);
  const statusEffects = (mechanicsByPair.get(action.actorPairId) ?? []).filter(
    (m): m is Extract<TypedMechanic, { kind: 'first-status-opponent-effects' }> => m.kind === 'first-status-opponent-effects'
      && (m.moveId === undefined || m.moveId === Number(action.id.split('@')[0])));
  const statusOnOpponent = action.kind === 'move' && action.pokemonStatusMove === true && action.targetsOpponents === true && !action.targetPairId;
  if (statusOnOpponent && statusEffects.some(m => !current.pairStates[action.actorPairId]?.firstStatusOpponentEffectsUsed?.includes(JSON.stringify(m))) && !targets.length)
    throw new Error('First opponent status effects require an explicit opponent target.');
  if (activatesRebuff && !targets.length) {
    throw new Error('First attack target rebuff requires an explicit opponent and known weakness type.');
  }
  const targetIds = new Set<string>();
  for (const target of targets) {
    if (!target.targetId || targetIds.has(target.targetId)) throw new Error('Opponent target IDs must be nonempty and unique.');
    targetIds.add(target.targetId);
    if (activatesRebuff && target.successful !== false) {
      for (const mechanic of rebuffMechanics) {
        const typeId = mechanic.type === 'fixed' ? mechanic.typeId : target.weaknessTypeId;
        if (typeId === undefined || !Number.isInteger(typeId) || typeId < 1 || typeId > 18) {
          throw new Error('First attack target rebuff requires an explicit opponent and known weakness type.');
        }
        const rank = (current.opponentRebuffRanks?.[target.targetId] ?? target.typeRebuffRanks)[typeId] ?? 0;
        if (!Number.isInteger(rank) || rank < -3 || rank > 3) throw new Error('Invalid target type rebuff rank.');
      }
    }
  }
  const isFirstSync = action.kind === 'sync' && (current.pairStates[action.actorPairId]?.syncsUsed ?? 0) === 0;
  const extensionSeconds = (fieldId: string): number => [...mechanicsByPair.values()].flat()
    .filter((mechanic): mechanic is Extract<TypedMechanic, { kind: 'field-duration-extension' }> =>
      mechanic.kind === 'field-duration-extension' && sameFieldId(mechanic.field, fieldId))
    .reduce((sum, mechanic) => sum + mechanic.seconds, 0);
  const extend = <T extends TimedField>(field: T): T => ({ ...field,
    extensionSeconds: (field.extensionSeconds ?? 0) + (field.kind === 'circle' && field.side !== 'allies' ? 0 : extensionSeconds(field.id)) });
  const protectedState = withStatProtections(current, mechanicsByPair);
  const extendedAction: PlannerAction = {
    ...action,
    effects: action.effects.flatMap((effect) => effect.kind === 'spend-mp' ? spendMp(current, action, effect, availableActions) : [effect]).map((effect) => effect.kind === 'apply-field' ? { ...effect, field: extend(effect.field) } : effect),
    ...(action.firstUseEffects ? { firstUseEffects: action.firstUseEffects.map((effect) =>
      effect.kind === 'apply-field' ? { ...effect, field: extend(effect.field) } : effect) } : {}),
    ...(action.syncField ? { syncField: extend(action.syncField) } : {}),
  };
  const state = applyActionWithTriggers(protectedState, extendedAction, mechanicsByPair.get(action.actorPairId) ?? [], availableActions, false);
  // Supereffective ↑ Next waits for a supereffective attack (Bulbapedia's status list, read 2026-12-25; not checked in game).
  if (current.pairStates[action.actorPairId]?.superEffectiveUpNext && action.damageCategory && targets.length
    && targets.every((target) => target.weaknessTypeId !== undefined && target.weaknessTypeId !== attackTypeId(action, mechanicsByPair.get(action.actorPairId) ?? [], target.weaknessTypeId)))
    pairState(state, action.actorPairId).superEffectiveUpNext = true;
  // Mega Evolution happens on the pair's first sync move (user-confirmed): its Mega form's passives apply from here on.
  const mega = action.kind === 'sync' && action.transformsActor ? megaFormOf(union, action.actorPairId) : undefined;
  if (mega && state.pairStates[action.actorPairId]?.form !== mega) {
    pairState(state, action.actorPairId).form = mega;
    state.history.push(`form:${action.actorPairId}:${mega}`);
    mechanicsByPair = mechanicsDuringAction(activeMechanics(state, union), action);
  }
  if (statusOnOpponent) for (const mechanic of statusEffects) {
    const owner = pairState(state, action.actorPairId);
    const key = JSON.stringify(mechanic);
    if (owner.firstStatusOpponentEffectsUsed?.includes(key)) continue;
    owner.firstStatusOpponentEffectsUsed = [...(owner.firstStatusOpponentEffectsUsed ?? []), key];
    state.opponentBreaks = { ...state.opponentBreaks };
    // Use, not success: both clauses apply even when the status move misses. The Break is for the move's target only; a session lists the
    // other opponents on the field too, marked as not hit.
    for (const target of targets.length > 1 ? hitTargets : targets) state.opponentBreaks[target.targetId] = {
      ...state.opponentBreaks[target.targetId],
      [mechanic.break.category]: { multiplier: mechanic.break.multiplier, remainingMoves: mechanic.break.opponentMoves },
    };
    applyEffect(state, { kind: 'apply-field', field: extend({ ...mechanic.field, side: 'allies', remainingActions: null }) }, action.actorPairId);
  }
  const debuffs = (mechanicsByPair.get(action.actorPairId) ?? []).filter(
    (m): m is Extract<TypedMechanic, { kind: 'attack-success-target-stat' }> => m.kind === 'attack-success-target-stat'
      && (m.moveId === undefined || m.moveId === Number(action.id.split('@')[0])));
  const attackHit = action.kind === 'move' && !!action.damageCategory && action.successful !== false && !action.targetPairId;
  const freebies = (mechanicsByPair.get(action.actorPairId) ?? []).filter(
    (m): m is Extract<TypedMechanic, { kind: 'attack-success-free-move-next' }> => m.kind === 'attack-success-free-move-next'
      && (m.moveId === undefined || m.moveId === Number(action.id.split('@')[0])));
  if (attackHit && freebies.length && !targets.length) throw new Error('Free Move Next requires an explicit opponent.');
  if (attackHit && freebies.length && hitTargets.some(target =>
    target.conditions?.some(status => status.trim().toLowerCase() === 'paralyzed'))) {
    // One pending effect, even when multiple targets or sources qualify. Applied after consumption.
    pairState(state, action.actorPairId).freeMoveNext = true;
  }
  if (attackHit && debuffs.length && !targets.length) throw new Error('Attack target stat changes require an explicit opponent.');
  if (targets.length) {
    state.opponentStatRanks = { ...current.opponentStatRanks };
    for (const target of targets) {
      const ranks = { ...(current.opponentStatRanks?.[target.targetId] ?? target.statRanks) };
      state.opponentStatRanks[target.targetId] = ranks;
      if (!attackHit || target.successful === false) continue;
      for (const mechanic of debuffs) {
        const condition = mechanic.condition;
        if (condition.kind === 'target-status'
          && !target.conditions?.some(status => status.trim().toLowerCase() === condition.status)) continue;
        if (target.statDropImmunities?.includes(mechanic.stat)) continue;
        const rank = ranks[mechanic.stat] ?? 0;
        if (!Number.isInteger(rank) || rank < -6 || rank > 6) throw new Error('Invalid opponent stat rank.');
        ranks[mechanic.stat] = Math.max(-6, rank + mechanic.ranks);
      }
    }
  }
  if (targets.length) {
    state.opponentRebuffRanks = { ...current.opponentRebuffRanks };
    for (const target of targets) state.opponentRebuffRanks[target.targetId] = {
      ...(current.opponentRebuffRanks?.[target.targetId] ?? target.typeRebuffRanks),
    };
  }
  // Multi EX (Arc Suits): the first sync move lowers its type's rebuff on the opponents it hits, after its own damage.
  if (isFirstSync && action.syncRoles?.includes('multi') && action.typeId) for (const target of hitTargets) {
    const ranks = state.opponentRebuffRanks![target.targetId]!;
    ranks[action.typeId] = Math.max(-3, (ranks[action.typeId] ?? 0) - 1);
  }
  const firstSyncFieldsApplied = new Set<string>();
  const maxMoveFieldsApplied = new Set<string>();
  for (const [ownerPairId, mechanics] of mechanicsByPair) for (const mechanic of mechanics) {
    if (mechanic.kind === 'first-move-next' && ownerPairId === action.actorPairId
      && (action.kind === 'move' || action.kind === 'trainer-move')) {
      const owner = pairState(state, ownerPairId);
      if (!owner.firstMoveNextUsed) {
        owner.firstMoveNextUsed = true;
        applyEffect(state, { kind: 'grant-next', next: mechanic.next, ranks: mechanic.ranks, target: mechanic.target }, ownerPairId);
      }
    }
    if (mechanic.kind === 'max-move-field' && action.kind === 'max' && ownerPairId === action.actorPairId) {
      const key = `${ownerPairId}:${mechanic.field.kind}:${mechanic.field.id}`;
      if (!maxMoveFieldsApplied.has(key)) {
        maxMoveFieldsApplied.add(key);
        applyEffect(state, { kind: 'apply-field', field: extend({ ...mechanic.field,
          side: 'allies', remainingActions: null }) }, ownerPairId);
        state.history.push(`max-move:field:${ownerPairId}:${mechanic.field.id}`);
      }
    }
    if (mechanic.kind === 'first-sync-field' && isFirstSync && ownerPairId === action.actorPairId) {
      const key = `${ownerPairId}:${mechanic.field.kind}:${mechanic.field.id}`;
      if (!firstSyncFieldsApplied.has(key)) {
        firstSyncFieldsApplied.add(key);
        applyEffect(state, { kind: 'apply-field', field: extend({ ...mechanic.field,
          side: 'allies', remainingActions: null }) }, ownerPairId);
        state.history.push(`first-sync:field:${ownerPairId}:${mechanic.field.id}`);
      }
    }
    if (mechanic.kind === 'first-attack-target-rebuff' && ownerPairId === action.actorPairId && activatesRebuff && hitTargets.length) {
      const owner = pairState(state, ownerPairId);
      if (!owner.firstAttackTargetRebuffUsed) {
        for (const target of hitTargets) {
          const ranks = state.opponentRebuffRanks![target.targetId]!;
          const typeId = mechanic.type === 'fixed' ? mechanic.typeId : target.weaknessTypeId!;
          ranks[typeId] = Math.max(-3, (ranks[typeId] ?? 0) + mechanic.ranks);
          state.history.push(`first-attack:target-rebuff:${ownerPairId}:${target.targetId}:${typeId}`);
        }
        owner.firstAttackTargetRebuffUsed = true;
      }
    }
    if (mechanic.kind === 'first-attack-field' && action.actorPairId === ownerPairId
      && action.kind === 'move' && action.damageCategory && action.successful !== false) {
      const owner = pairState(state, ownerPairId);
      const key = `${mechanic.field.kind}:${mechanic.field.id}`;
      if (!(owner.firstAttackFieldsUsed ?? []).includes(key)) {
        owner.firstAttackFieldsUsed = [...(owner.firstAttackFieldsUsed ?? []), key];
        applyEffect(state, { kind: 'apply-field', field: extend({ ...mechanic.field,
          side: 'allies', remainingActions: null }) }, ownerPairId);
        state.history.push(`first-attack:field:${ownerPairId}:${mechanic.field.id}`);
      }
    }
    if (mechanic.kind === 'move-success-team-stat' && action.actorPairId === ownerPairId && action.kind !== 'sync') {
      applyEffect(state, { kind: 'raise-stat', stat: mechanic.stat, ranks: mechanic.ranks, target: 'all-allies' }, ownerPairId);
    }
    if (mechanic.kind === 'move-success-field' && action.actorPairId === ownerPairId
      && (action.kind === 'move' || action.kind === 'trainer-move') && action.successful !== false
      && (mechanic.moveId === undefined || mechanic.moveId === Number(action.id.split('@')[0]))) {
      applyEffect(state, { kind: 'apply-field', field: extend({ ...mechanic.field, side: 'allies', remainingActions: null }) }, ownerPairId);
    }
    if (mechanic.kind === 'sync-mp-power' && action.kind === 'sync' && action.actorPairId === ownerPairId) {
      changeMoveUses(state, ownerPairId, mechanic.moveName, availableActions, -mechanic.amount);
    }
    if (mechanic.kind === 'move-success-self-stat' && action.actorPairId === ownerPairId
      && action.kind !== 'sync' && action.successful !== false
      && (mechanic.moveId === undefined || mechanic.moveId === Number(action.id.split('@')[0]))) {
      applyEffect(state, { kind: 'raise-stat', stat: mechanic.stat, ranks: mechanic.ranks, target: 'self' }, ownerPairId);
    }
    if (mechanic.kind === 'countdown-reduction' && mechanic.trigger === 'first-sync'
      && isFirstSync && ownerPairId === action.actorPairId) {
      applyEffect(state, { kind: 'reduce-sync-countdown', ranks: mechanic.ranks }, ownerPairId);
      state.history.push(`first-sync:countdown:${mechanic.sourceName}:${mechanic.ranks}`);
    }
    if (mechanic.kind === 'ally-attack-next' && action.kind === 'move' && action.damageCategory && action.actorPairId !== ownerPairId) {
      if (mechanic.physical) applyEffect(state, { kind: 'grant-next', next: 'physical', ranks: mechanic.physical, target: { pairId: ownerPairId } }, ownerPairId);
      if (mechanic.special) applyEffect(state, { kind: 'grant-next', next: 'special', ranks: mechanic.special, target: { pairId: ownerPairId } }, ownerPairId);
      if (mechanic.sync) applyEffect(state, { kind: 'grant-next', next: 'sync', ranks: mechanic.sync, target: { pairId: ownerPairId } }, ownerPairId);
    }
    if (mechanic.kind === 'team-sync-follow-up' && action.kind === 'sync') {
      if (mechanic.consumeMoveName && !changeMoveUses(state, ownerPairId, mechanic.consumeMoveName, availableActions, -1)) continue;
      if (mechanic.restoreMoveName) changeMoveUses(state, ownerPairId, mechanic.restoreMoveName, availableActions, 1);
      if (mechanic.countdown) applyEffect(state, { kind: 'reduce-sync-countdown', ranks: mechanic.countdown }, ownerPairId);
      if (mechanic.field) {
        applyEffect(state, { kind: 'apply-field', field: extend({ ...mechanic.field, side: 'allies', remainingActions: null }) }, ownerPairId);
        if (mechanic.field.kind === 'circle') for (const reaction of mechanics) {
          if (reaction.kind !== 'circle-applies-damage-reduction' || reaction.circle !== mechanic.field.id) continue;
          if (reaction.physical) applyEffect(state, { kind: 'apply-field', field: { kind: 'effect', id: 'Physical Damage Reduction', side: 'allies', remainingActions: null } }, ownerPairId);
          if (reaction.special) applyEffect(state, { kind: 'apply-field', field: { kind: 'effect', id: 'Special Damage Reduction', side: 'allies', remainingActions: null } }, ownerPairId);
        }
      }
      for (const [next, selfRanks, teamRanks] of [
        ['physical', mechanic.selfPhysicalNext, mechanic.teamPhysicalNext],
        ['special', mechanic.selfSpecialNext, mechanic.teamSpecialNext],
        ['sync', mechanic.selfSyncNext, mechanic.teamSyncNext],
      ] as const) {
        if (selfRanks) applyEffect(state, { kind: 'grant-next', next, ranks: selfRanks, target: { pairId: ownerPairId } }, ownerPairId);
        if (teamRanks) applyEffect(state, { kind: 'grant-next', next, ranks: teamRanks, target: 'all-allies' }, ownerPairId);
      }
    }
    if (mechanic.kind === 'circle-applies-damage-reduction' && action.actorPairId === ownerPairId) {
      const applied = action.effects.some((effect) => effect.kind === 'apply-field' && effect.field.id === mechanic.circle);
      if (applied && mechanic.physical) applyEffect(state, { kind: 'apply-field', field: { kind: 'effect', id: 'Physical Damage Reduction', side: 'allies', remainingActions: null } }, ownerPairId);
      if (applied && mechanic.special) applyEffect(state, { kind: 'apply-field', field: { kind: 'effect', id: 'Special Damage Reduction', side: 'allies', remainingActions: null } }, ownerPairId);
    }
  }
  const choices = specChoices(action.selectedOutcomeIds);
  // A "two to five times" Multistrike move: the hit count is the user's pick (damage and per-hit passives use it).
  if (action.multistrike && action.multistrike.max > action.multistrike.min) {
    for (let n = action.multistrike.min; n <= action.multistrike.max; n += 1)
      choices.offered.push({ id: `hits:${action.id}:${n}`, label: `Hits: ${n}`, group: `hits:${action.id}` });
    if (!action.selectedOutcomeIds?.some((id) => id.startsWith(`hits:${action.id}:`))) state.history.push(`hits-minimum:${action.id}:${action.multistrike.min}`);
  }
  const critical = !!action.damageCategory && (action.guaranteedCritical === true || current.pairStates[action.actorPairId]?.criticalNext === true
    || action.kind !== 'sync' && (current.pairStates[action.actorPairId]?.criticalRateRank ?? 0) >= 3
    || (mechanicsByPair.get(action.actorPairId) ?? []).some((m) => m.kind === 'spec-rule' && m.rule.kind === 'modifier' && !m.rule.while.length
      && m.rule.modifier.kind === 'guaranteed-critical' && (m.rule.modifier.scope === (action.kind === 'sync' ? 'sync' : 'move')
        || m.rule.modifier.scope === (action.kind === 'max' ? 'sync-and-max' : 'move-and-sync'))));
  const before = current.pairStates[action.actorPairId]!;
  const event: SpecEvent = { kind: 'action', action, critical, before,
    usedLastMp: !isMpTrick(current, action) && !!action.maximumUses && (before.remainingUses[action.id.split('@')[0]!] ?? action.maximumUses) === 1 };
  // The move's own conditional effects come before the passives that react to the move.
  if (action.textRules?.length) runSpecTriggers(state, event, new Map([...mechanicsByPair].map(([id, mechanics]) => {
    const passive = mechanics.filter((m) => m.kind !== 'spec-rule' || m.rule.kind !== 'trigger');
    return [id, id === action.actorPairId ? [...action.textRules!, ...passive] : passive];
  })), { hit: hitTargets, all: targets }, extend, choices);
  runSpecTriggers(state, event, mechanicsByPair, { hit: hitTargets, all: targets }, extend, choices);
  if (action.kind === 'sync') {
    // A sync move that takes a move's last MP sets off "the first time the remaining MP is zero" too (Ryan).
    const spent = spentBySync(current, state, availableActions), moves: Record<string, string[]> = {};
    for (const [pairId, actions] of spent) {
      if (pairId !== action.actorPairId) moves[pairId] = actions.map((own) => own.id.split('@')[0]!);
      for (const own of actions) {
        // With the grid cells that are about this move.
        const ofMove = mechanicsDuringAction(activeMechanics(state, union), own);
        const restores = exhaustionRestores(pairState(state, pairId), own, ofMove.get(pairId) ?? [], availableActions);
        runSpecTriggers(state, { kind: 'mp-zero', pairId, moveId: Number(own.id.split('@')[0]) }, ofMove, { hit: hitTargets, all: targets }, extend, choices);
        restoreMp(pairState(state, pairId), restores);
      }
    }
    if (Object.keys(moves).length) state.mpTrick = { moves, acted: [action.actorPairId] };
  }
  runStatChangeTriggers(state, current.pairStates, mechanicsByPair, { hit: hitTargets, all: targets }, extend, choices);
  runFieldAppliedTriggers(state, current.fieldApplications?.length ?? 0, mechanicsByPair, { hit: hitTargets, all: targets }, extend, choices);
  runNextRankTriggers(state, mechanicsByPair, { hit: hitTargets, all: targets }, extend, choices);
  runFormChangedTriggers(state, formsAtStart, union, { hit: hitTargets, all: targets }, extend, choices);
  state.specChoices = choices.offered;
  applyAlliedFieldNext(state, current.history.length, mechanicsByPair);
  return state;
}

/* ---------- mechanic spec triggers (docs/MECHANIC-SPEC.md) ---------- */

type SpecTriggerRule = Extract<ResolvedSpecRule, { kind: 'trigger' }>;
/** Opponent contexts of the action: those hit, and every one supplied. */
type SpecOpponents = { hit: readonly AttackTargetRebuffContext[]; all: readonly AttackTargetRebuffContext[] };
type SpecEvent = { kind: 'entry' } | { kind: 'action'; action: PlannerAction; /** Known to be a critical hit. */ critical?: boolean;
      /** The user as it was when the move was selected. */ before?: PairBattleState;
      /** The move had no MP left right after this use, whatever gave some back since. */ usedLastMp?: boolean }
  /** A sync move made a passive of the pair take this move's last MP. */
  | { kind: 'mp-zero'; pairId: string; moveId: number }
  | { kind: 'field-applied'; pairId: string; field: TimedField['kind']; id: string }
  /** An opponent's attack hit this ally. */
  | { kind: 'opponent-hit'; pairId: string; attack: 'move' | 'sync' | 'max'; category: 'physical' | 'special' }
  /** An opponent's attack aimed at this ally missed or was nullified. */
  | { kind: 'opponent-avoided'; pairId: string; how: 'missed' | 'nullified' }
  | { kind: 'fainted'; pairId: string }
  | { kind: 'stats-changed'; pairId: string; direction: 'raised' | 'lowered' }
  /** Check this pair's Next ranks against next-rank-reached triggers. */
  | { kind: 'next-check'; pairId: string }
  /** The pair's recorded HP changed. */
  | { kind: 'hp-change'; pairId: string; from: number; to: number }
  /** The pair changed form. */
  | { kind: 'form-changed'; pairId: string; formKind: string | undefined };

const WEATHER_ALIASES: Record<string, string> = { sunny: 'sun', sunlight: 'sun', 'harsh sunlight': 'sun', rainy: 'rain', hailstorm: 'hail' };
/** Field ids compare case-insensitively, with weather aliases ("Sunny" = "sun"). */
export function sameFieldId(a: string, b: string): boolean {
  const key = (id: string) => { const lower = id.trim().toLowerCase(); return WEATHER_ALIASES[lower] ?? lower; };
  return key(a) === key(b);
}

function withFieldExtension<T extends TimedField>(field: T, mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>): T {
  const seconds = [...mechanicsByPair.values()].flat().reduce((sum, m) =>
    sum + (m.kind === 'field-duration-extension' && sameFieldId(m.field, field.id) ? m.seconds : 0), 0);
  return { ...field, extensionSeconds: (field.extensionSeconds ?? 0) + seconds };
}

function specEventMatches(state: PlannerBattleState, rule: SpecTriggerRule, event: SpecEvent, ownerPairId: string, boundToMove = false): boolean {
  const on = rule.on;
  if (on.kind === 'form-changed' || event.kind === 'form-changed') {
    return on.kind === 'form-changed' && event.kind === 'form-changed' && event.pairId === ownerPairId
      && (on.to === undefined || on.to === event.formKind);
  }
  if (on.kind === 'hp-at-or-below' || event.kind === 'hp-change') {
    return on.kind === 'hp-at-or-below' && event.kind === 'hp-change' && event.pairId === ownerPairId
      && event.from > on.percent && event.to <= on.percent;
  }
  if (on.kind === 'next-rank-reached' || event.kind === 'next-check') {
    if (on.kind !== 'next-rank-reached' || event.kind !== 'next-check' || event.pairId !== ownerPairId) return false;
    const owner = state.pairStates[ownerPairId];
    const rank = on.next === 'physical' ? owner?.physicalMovesUpNext : on.next === 'special' ? owner?.specialMovesUpNext : owner?.syncMoveUpNext;
    return (rank ?? 0) >= on.ranks;
  }
  if (on.kind === 'entry' || event.kind === 'entry') return on.kind === 'entry' && event.kind === 'entry';
  if (on.kind === 'move-mp-depleted') {
    // An MP Refresh of the same use doesn't stop it (user-confirmed: 1 to 0 to 2).
    const used = event.kind === 'action' ? event.action.id.split('@')[0]! : event.kind === 'mp-zero' ? String(event.moveId) : '';
    return (event.kind === 'mp-zero' ? event.pairId === ownerPairId
      : event.kind === 'action' && event.action.actorPairId === ownerPairId && event.action.successful !== false && event.usedLastMp === true)
      && (on.moveId === undefined || Number(used) === on.moveId)
      && (on.moves === undefined || moveGroup(state, ownerPairId, on.moves).includes(used)
        && moveGroup(state, ownerPairId, on.moves).every((id) => id === used || moveMpLeft(state, ownerPairId, Number(id)) === 0));
  }
  if (event.kind === 'mp-zero') return false;
  const actorOk = (actorPairId: string) => on.by === 'any-ally' || (on.by === 'self') === (actorPairId === ownerPairId);
  if (on.kind === 'field-applied' || event.kind === 'field-applied') {
    return on.kind === 'field-applied' && event.kind === 'field-applied' && actorOk(event.pairId)
      && (Array.isArray(on.field) ? (on.field as string[]).includes(event.field) : on.field === event.field)
      && (on.id === 'any' || sameFieldId(on.id, event.id));
  }
  if (on.kind === 'hit-by-opponent-attack' || event.kind === 'opponent-hit')
    return on.kind === 'hit-by-opponent-attack' && event.kind === 'opponent-hit' && actorOk(event.pairId)
      && (on.attack === undefined || on.attack === event.attack) && (on.category === undefined || on.category === event.category);
  if (on.kind === 'opponent-attack-avoided' || event.kind === 'opponent-avoided')
    return on.kind === 'opponent-attack-avoided' && event.kind === 'opponent-avoided' && actorOk(event.pairId) && on.how === event.how;
  if (on.kind === 'fainted' || event.kind === 'fainted') return on.kind === 'fainted' && event.kind === 'fainted' && actorOk(event.pairId);
  if (on.kind === 'stats-changed' || event.kind === 'stats-changed')
    return on.kind === 'stats-changed' && event.kind === 'stats-changed' && actorOk(event.pairId) && on.direction === event.direction;
  const { action } = event;
  if (!actorOk(action.actorPairId)) return false;
  if (on.kind === 'sync-used') return action.kind === 'sync';
  if (on.kind === 'max-used') return action.kind === 'max' && (on.moveType === undefined || action.typeId === typeIdByName(on.moveType));
  const moveId = Number(action.id.split('@')[0]);
  if (on.kind === 'trainer-move-used') return action.kind === 'trainer-move' && (on.moveId === undefined || moveId === on.moveId);
  if (on.includeSyncAndMax && (action.kind === 'sync' || action.kind === 'max')) {
    if (on.requiresSuccess && action.successful === false) return false;
    if (on.targets === 'ally') return false;
    if (on.targets === 'opponent' && !String(action.moveTarget ?? 'Opponent').startsWith('Opponent')) return false;
    if (on.category === 'status') return false;
    if (on.category && on.category !== 'attack') return action.damageCategory === on.category;
    return true;
  }
  // "When the user's move is successful" on a grid cell of a Trainer move ("Potion: …") is about that Trainer move.
  if (action.kind !== 'move' && !((boundToMove || on.includeTrainer) && action.kind === 'trainer-move')) return false;
  if (on.requiresSuccess && action.successful === false) return false;
  if (on.moveId !== undefined && moveId !== on.moveId) return false;
  if (on.buddyMove && !action.buddyMove) return false;
  if (on.excludeBuddyMove && action.buddyMove) return false;
  if (on.effectTag === 'quick-move' && !action.effectTags?.includes('QuickMove')) return false;
  if (on.effectTag === 'shadow-presence' && !action.effectTags?.includes('ShadowPresence')) return false;
  if (on.effectTag === 'berry' && !action.effectTags?.includes('Berry') || on.effectTag === 'heals' && !action.effectTags?.includes('Heals')
    || on.effectTag === 'absorbs' && !action.effectTags?.includes('Absorbs') || on.effectTag === 'recoil' && !action.effectTags?.includes('Recoil')) return false;
  if (on.limitedUses && !action.maximumUses) return false;
  if (on.targets === 'ally' && !action.targetPairId) return false;
  if (on.targets === 'opponent' && !(action.targetsOpponents && !action.targetPairId)) return false;
  if (on.category === 'attack') return !!action.damageCategory;
  if (on.category === 'status') return action.pokemonStatusMove === true || on.includeTrainer === true && action.kind === 'trainer-move' && !action.damageCategory;
  if (on.category) return action.damageCategory === on.category;
  return true;
}

/**
 * Check a trigger's conditions. Returns the opponents its effects reach (target-condition narrows the hit
 * targets to those with a listed condition), or null when a condition fails.
 */
function specTriggerOpponents(state: PlannerBattleState, conditions: readonly TriggerCondition[], opponents: SpecOpponents,
  ownerPairId: string, event?: SpecEvent, mechanicsByPair?: ReadonlyMap<string, readonly TypedMechanic[]>, ownerForm?: string, ownText = false): SpecOpponents | null {
  let result = opponents;
  const owner = state.pairStates[ownerPairId];
  for (const condition of conditions) {
    if (condition.kind === 'user-status') {
      if (!(owner?.statusConditions ?? []).some((c) => condition.statuses.includes(c.trim().toLowerCase()))) return null;
      continue;
    }
    // Settled in runSpecTriggers, which can offer them as a choice.
    if (condition.kind === 'critical-hit' || condition.kind === 'observed') continue;
    if (condition.kind === 'super-effective') {
      if (event?.kind !== 'action') return null;
      const { action } = event;
      const hit = result.hit.filter((target) => target.weaknessTypeId !== undefined
        && target.weaknessTypeId === attackTypeId(action, mechanicsByPair?.get(action.actorPairId) ?? [], target.weaknessTypeId));
      if (!hit.length) return null;
      result = { ...result, hit };
      continue;
    }
    if (condition.kind === 'moves-mp') { if (moveGroupMp(state, ownerPairId, condition.moves) !== condition.state) return null; continue; }
    if (condition.kind === 'target-weakness' || condition.kind === 'target-no-raised-stats') {
      const hit = result.hit.filter((target) => condition.kind === 'target-weakness'
        ? target.weaknessTypeId !== undefined && condition.types.some((type) => typeIdByName(type) === target.weaknessTypeId)
        : !Object.values(state.opponentStatRanks?.[target.targetId] ?? target.statRanks ?? {}).some((rank) => (rank ?? 0) > 0));
      if (!hit.length) return null;
      result = { ...result, hit };
      continue;
    }
    if (condition.kind === 'move-mp-is') { if (moveMpLeft(state, ownerPairId, condition.moveId) !== condition.count) return null; continue; }
    if (condition.kind === 'used-move-mp') {
      if (event?.kind !== 'action' || (event.before?.remainingUses[event.action.id.split('@')[0]!] ?? event.action.maximumUses) !== condition.count) return null;
      continue;
    }
    if (condition.kind === 'allied-field-effect') {
      if (!state.fields.some((f) => f.kind === 'effect' && f.side === 'allies' && f.id === condition.id)) return null;
      continue;
    }
    if (condition.kind === 'user-next-raised') { if (!((owner?.[NEXT_KEYS[condition.next]] ?? 0) > 0)) return null; continue; }
    if (condition.kind === 'hits-in-a-row') { if (event?.kind !== 'action' || pickedHits(event.action) < condition.min) return null; continue; }
    if (condition.kind === 'user-mega') {
      const mega = owner?.transformed === true || (ownerForm ?? owner?.form ?? '').startsWith('Mega ');
      if (mega === (condition.not === true)) return null;
      continue;
    }
    if (condition.kind === 'user-form') {
      if (!(ownerForm ?? formOf(state, ownerPairId, mechanicsByPair?.get(ownerPairId) ?? []))?.endsWith(condition.form)) return null;
      continue;
    }
    if (condition.kind === 'user-hp') {
      const hp = owner?.currentHPPercent ?? 100;
      if (hp < (condition.min ?? 0) || hp > (condition.max ?? 100)) return null;
      continue;
    }
    if (condition.kind === 'user-interference') {
      if (!condition.conditions.some((c) => owner?.[c as 'confused' | 'flinching' | 'trapped'])) return null;
      continue;
    }
    if (condition.kind === 'user-hp-full') {
      if ((owner?.currentHPPercent ?? 100) < 100) return null;
      continue;
    }
    if (condition.kind === 'buddy-move-mp-zero') {
      // A buddy move that was never used still has its MP.
      if (!(owner?.buddyMoveIds ?? []).some((id) => owner!.remainingUses[id] === 0)) return null;
      continue;
    }
    if (condition.kind === 'opponents-hit') {
      if (event?.kind !== 'action' || event.action.kind !== 'sync') return null;
      if (state.opponentsOnField === undefined) throw new Error('This passive needs the number of opponents on the field (set the battle\'s target count).');
      // A sync move hits every opponent when it targets all, is an EX strike sync, or a targeting change makes it so.
      const hitsAll = event.action.moveTarget === 'OpponentAll' || event.action.syncRoles?.includes('strike')
        || (mechanicsByPair?.get(event.action.actorPairId) ?? []).some((m) => m.kind === 'spec-rule' && m.rule.kind === 'modifier'
          && m.rule.modifier.kind === 'target-expansion' && m.rule.modifier.syncMove);
      if ((hitsAll ? state.opponentsOnField : 1) !== condition.count) return null;
      continue;
    }
    if (condition.kind === 'move-mp-left') {
      if (moveMpLeft(state, ownerPairId, condition.moveId) <= 0) return null;
      continue;
    }
    if (condition.kind === 'opponents-on-field') {
      if (state.opponentsOnField === undefined) throw new Error('This passive needs the number of opponents on the field (set the battle\'s target count).');
      if (state.opponentsOnField !== condition.count) return null;
      continue;
    }
    if (condition.kind === 'team-sync-buff') {
      if ((condition.min !== undefined && state.syncBuffRanks < condition.min) || (condition.max !== undefined && state.syncBuffRanks > condition.max)) return null;
      continue;
    }
    if (condition.kind === 'field-active') { if (!specFieldActive(state, condition)) return null; continue; }
    if (condition.kind === 'opponent-damage-field') {
      const id = `${condition.type} Damage Field`.toLowerCase();
      if (!state.fields.some((f) => f.kind === 'damage-field' && f.side === 'opponents' && f.id.toLowerCase() === id
        && (f.remainingDurationSeconds === undefined || f.remainingDurationSeconds > 0))) return null;
      continue;
    }
    // Conditions inflicted earlier in the battle (state) win over the caller's snapshot.
    // So do the conditions the move itself just left (user-confirmed), except for the move's own text, which looks at the battle before it.
    const hit = result.hit.filter((target) => [...(state.opponentConditions?.[target.targetId] ?? target.conditions ?? []), ...(ownText ? [] : target.inflicted ?? [])]
      .some((c) => condition.conditions.includes(c.trim().toLowerCase())));
    if (!hit.length) return null;
    result = { ...result, hit };
  }
  return result;
}

function specFieldActive(state: PlannerBattleState, condition: Extract<TriggerCondition, { kind: 'field-active' }>): boolean {
  return state.fields.some((field) => field.kind === condition.field
    && (condition.field !== 'circle' || field.side === 'allies')
    && (condition.variant !== 'ex' || field.variant === 'ex')
    && (condition.id === 'any' || field.id.toLowerCase() === condition.id.toLowerCase()));
}

const typeIdByName = (name: string): number => {
  if (name === 'Stellar') return STELLAR_TYPE_ID;
  const id = POKEMON_TYPES.find(([, typeName]) => typeName === name)?.[0];
  if (id === undefined) throw new Error(`Unknown type ${name} in mechanic spec.`);
  return id;
};

function specEffectTarget(target: SpecTarget, ownerPairId: string, event: SpecEvent): EffectTarget {
  if (target === 'all-allies') return 'all-allies';
  if (target === 'targeted-ally') {
    if (event.kind !== 'action' || !event.action.targetPairId) throw new Error('targeted-ally needs a move aimed at an ally.');
    return { pairId: event.action.targetPairId };
  }
  if (target === 'acting-ally') {
    if (event.kind === 'field-applied' || event.kind === 'stats-changed' || event.kind === 'opponent-hit') return { pairId: event.pairId };
    if (event.kind !== 'action') throw new Error('acting-ally needs an action event.');
    return { pairId: event.action.actorPairId };
  }
  return { pairId: ownerPairId };
}

function applySpecEffect(state: PlannerBattleState, effect: SpecEffect<number>, ownerPairId: string, event: SpecEvent,
  opponents: SpecOpponents, extendField: <T extends TimedField>(field: T) => T, ownerMechanics: readonly TypedMechanic[] = []): void {
  switch (effect.kind) {
    case 'raise-stat':
      return applyEffect(state, { kind: 'raise-stat', stat: effect.stat, ranks: effect.ranks, target: specEffectTarget(effect.target, ownerPairId, event) }, ownerPairId);
    case 'grant-next':
      return applyEffect(state, { kind: 'grant-next', next: effect.next, ranks: effect.ranks, target: specEffectTarget(effect.target, ownerPairId, event) }, ownerPairId);
    case 'double-next':
      for (const pairId of targets(state, ownerPairId, specEffectTarget(effect.target, ownerPairId, event))) {
        const pair = pairState(state, pairId);
        const ranks = effect.next === 'physical' ? pair.physicalMovesUpNext : effect.next === 'special' ? pair.specialMovesUpNext : pair.syncMoveUpNext;
        applyEffect(state, { kind: 'grant-next', next: effect.next, ranks, target: { pairId } }, ownerPairId);
      }
      return;
    case 'grant-critical-next':
      return applyEffect(state, { kind: 'grant-critical-next', target: specEffectTarget(effect.target, ownerPairId, event) }, ownerPairId);
    case 'grant-super-effective-next':
      return applyEffect(state, { kind: 'grant-super-effective-up-next', target: specEffectTarget(effect.target, ownerPairId, event) }, ownerPairId);
    case 'reduce-sync-countdown':
      return applyEffect(state, { kind: 'reduce-sync-countdown', ranks: effect.ranks }, ownerPairId);
    case 'raise-type-rebuff':
      return applyEffect(state, { kind: 'raise-type-rebuff', typeId: typeIdByName(effect.type), ranks: effect.ranks, target: specEffectTarget(effect.target, ownerPairId, event) }, ownerPairId);
    case 'apply-field':
      if (effect.field === 'damage-field')
        return applyEffect(state, { kind: 'apply-field', field: extendField({ kind: 'damage-field', id: effect.id, side: 'opponents', remainingActions: null, baseDurationSeconds: 50 }) }, ownerPairId);
      return applyEffect(state, { kind: 'apply-field', field: extendField({ kind: effect.field, id: effect.id, side: 'allies', remainingActions: null,
        ...(effect.variant ? { variant: effect.variant } : {}) }) }, ownerPairId);
    case 'all-of':
      for (const inner of effect.effects) applySpecEffect(state, inner, ownerPairId, event, opponents, extendField, ownerMechanics);
      return;
    case 'double-lowered-stats':
      if (!opponents.all.length) throw new Error('Opponent effects from mechanic specs require an explicit opponent target.');
      state.opponentStatRanks = { ...state.opponentStatRanks };
      for (const target of effect.target === 'all-opponents' ? opponents.all : opponents.hit)
        state.opponentStatRanks[target.targetId] = Object.fromEntries(Object.entries(state.opponentStatRanks[target.targetId] ?? target.statRanks ?? {})
          .map(([stat, rank]) => [stat, (rank ?? 0) < 0 ? Math.max(-6, rank! * 2) : rank]));
      return;
    case 'toggle-form': {
      const entry = ownerMechanics.find((m): m is Extract<TypedMechanic, { kind: 'form-mechanics' }> => m.kind === 'form-mechanics');
      const current = formOf(state, ownerPairId, ownerMechanics);
      const names = entry ? [entry.baseForm, ...entry.forms.map((form) => form.name)] : [];
      const next = effect.forms.find((form) => !current?.endsWith(form));
      const form = current && effect.forms.some((f) => current.endsWith(f)) ? names.find((name) => name.endsWith(next!)) : undefined;
      if (!form) throw new Error(`Pair ${ownerPairId} cannot switch between ${effect.forms.join(' and ')}.`);
      pairState(state, ownerPairId).form = form;
      state.history.push(`form:${ownerPairId}:${form}`);
      return;
    }
    case 'change-form':
      pairState(state, ownerPairId).form = effect.form;
      state.history.push(`form:${ownerPairId}:${effect.form}`);
      return;
    case 'remove-fields':
      state.fields = state.fields.filter((field) => !(field.side === 'allies' && (effect.fields as string[]).includes(field.kind)));
      return;
    case 'convert-stat-raises-to-next': {
      const owner = pairState(state, ownerPairId);
      const key = ({ attack: 'attackRank', specialAttack: 'specialAttackRank', defense: 'defenseRank', specialDefense: 'specialDefenseRank',
        speed: 'speedRank', accuracy: 'accuracyRank', evasiveness: 'evasivenessRank', criticalRate: 'criticalRateRank' } as const)[effect.stat];
      const raised = Math.max(0, owner[key] ?? 0);
      if (!raised) return;
      owner[key] = 0;
      return applyEffect(state, { kind: 'grant-next', next: effect.next, ranks: raised, target: { pairId: ownerPairId } }, ownerPairId);
    }
    case 'regrant-consumed-next': {
      const used = event.kind === 'action' ? event.before?.[NEXT_KEYS[effect.next]] ?? 0 : 0;
      return used > 0 ? applyEffect(state, { kind: 'grant-next', next: effect.next, ranks: used * effect.multiplier, target: { pairId: ownerPairId } }, ownerPairId) : undefined;
    }
    case 'reset-lowered-stats': {
      const owner = pairState(state, ownerPairId);
      for (const key of ['attackRank', 'specialAttackRank', 'defenseRank', 'specialDefenseRank', 'speedRank', 'accuracyRank', 'evasivenessRank', 'criticalRateRank'] as const)
        if ((owner[key] ?? 0) < 0) owner[key] = 0;
      return;
    }
    case 'apply-opponent-field-effect':
      if (!state.fields.some((f) => f.kind === 'effect' && f.side === 'opponents' && f.id === effect.id))
        state.fields = [...state.fields, { kind: 'effect', id: effect.id, side: 'opponents', remainingActions: null }];
      return;
    case 'reduce-mp': {
      const owner = pairState(state, ownerPairId);
      const key = String(effect.moveId);
      owner.remainingUses = { ...owner.remainingUses, [key]: Math.max(0, moveMpLeft(state, ownerPairId, effect.moveId) - effect.amount) };
      return;
    }
    case 'reduce-moves-mp': {
      const owner = pairState(state, ownerPairId);
      for (const key of moveGroup(state, ownerPairId, effect.moves))
        owner.remainingUses = { ...owner.remainingUses, [key]: Math.max(0, moveMpLeft(state, ownerPairId, Number(key)) - effect.amount) };
      return;
    }
    case 'sync-terastallize': {
      const owner = pairState(state, ownerPairId);
      owner.syncTeraTypeId = typeIdByName(effect.type);
      // Its listed "Tera Type: <type>" form replaces its passives (Drayton: Life Strolling on the Scenic Path).
      const entry = ownerMechanics.find((m): m is Extract<TypedMechanic, { kind: 'form-mechanics' }> => m.kind === 'form-mechanics');
      const tera = teraFormOf(entry?.forms ?? [], effect.type);
      if (tera && owner.form !== tera.name) { owner.form = tera.name; state.history.push(`form:${ownerPairId}:${tera.name}`); }
      // "When the user Sync Terastallizes" fires even without a listed Tera form (runFormChangedTriggers).
      state.pendingTeraEvents = [...(state.pendingTeraEvents ?? []), ownerPairId];
      return;
    }
    case 'raise-sync-buff':
      state.syncBuffRanks += effect.ranks;
      return;
    case 'choose-one':
      throw new Error('choose-one is resolved by runSpecTriggers.');
    case 'lower-opponent-rebuff':
    case 'lower-opponent-stat': {
      if (!opponents.all.length) throw new Error('Opponent effects from mechanic specs require an explicit opponent target.');
      for (const target of effect.target === 'all-opponents' ? opponents.all : opponents.hit) {
        if (effect.kind === 'lower-opponent-rebuff') {
          const typeId = effect.type === 'target-weakness' ? target.weaknessTypeId
            : effect.type === 'move-type' ? event.kind === 'action' ? attackTypeId(event.action, ownerMechanics, target.weaknessTypeId) : undefined : typeIdByName(effect.type);
          if (typeId === undefined) throw new Error('Lowering this rebuff requires a known weakness or move type.');
          state.opponentRebuffRanks = { ...state.opponentRebuffRanks };
          const ranks = state.opponentRebuffRanks[target.targetId] = { ...(state.opponentRebuffRanks[target.targetId] ?? target.typeRebuffRanks) };
          ranks[typeId] = Math.max(-3, (ranks[typeId] ?? 0) - effect.ranks);
        } else {
          if (target.statDropImmunities?.includes(effect.stat)) continue;
          state.opponentStatRanks = { ...state.opponentStatRanks };
          const ranks = state.opponentStatRanks[target.targetId] = { ...(state.opponentStatRanks[target.targetId] ?? target.statRanks) };
          ranks[effect.stat] = Math.max(-6, (ranks[effect.stat] ?? 0) - effect.ranks);
        }
      }
      return;
    }
    case 'apply-opponent-break': {
      if (!opponents.all.length) throw new Error('Opponent effects from mechanic specs require an explicit opponent target.');
      state.opponentBreaks = { ...state.opponentBreaks };
      for (const target of effect.target === 'all-opponents' ? opponents.all : opponents.hit)
        state.opponentBreaks[target.targetId] = { ...state.opponentBreaks[target.targetId],
          [effect.category]: { multiplier: MOVE_BREAK.multiplier, remainingMoves: MOVE_BREAK.opponentMoves } };
      return;
    }
    case 'inflict-opponent-condition': {
      if (!opponents.all.length) throw new Error('Opponent effects from mechanic specs require an explicit opponent target.');
      // Same spelling as the simulator's condition checkboxes ("Flinching"); conditions compare case-insensitively.
      const label = effect.condition.split(' ').map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' ');
      state.opponentConditions = { ...state.opponentConditions };
      for (const target of effect.target === 'all-opponents' ? opponents.all : opponents.hit) {
        if (target.conditionImmunities?.includes(effect.condition)) continue;
        const current = state.opponentConditions[target.targetId] ?? [...(target.conditions ?? [])];
        state.opponentConditions[target.targetId] = withCondition(current, label);
      }
      return;
    }
    case 'restore-mp': {
      const owner = pairState(state, ownerPairId);
      const trainer = new Set(owner.trainerMoveIds ?? []);
      const keys = effect.move === 'buddy' ? owner.buddyMoveIds ?? [] : effect.move === 'quick-moves' ? owner.quickMoveIds ?? []
        : effect.move === 'move-id' ? [String(effect.moveId)]
        : effect.move === 'all-moves' ? Object.keys(owner.moveMaximumUses ?? {}).filter((key) => !trainer.has(key))
        : effect.move === 'trainer-moves' ? [...trainer]
        : effect.move === 'berry-moves' || effect.move === 'status-moves' || effect.move === 'heals-moves'
          ? moveGroup(state, ownerPairId, effect.move.replace('-moves', '') as MoveGroup)
        : event.kind === 'action' && event.action.actorPairId === ownerPairId ? [event.action.id.split('@')[0]!]
        : event.kind === 'mp-zero' && event.pairId === ownerPairId ? [String(event.moveId)] : [];
      // A move that was never used still has full MP, so only used moves can be restored.
      for (const key of keys) {
        const maximum = owner.moveMaximumUses?.[key];
        if (maximum === undefined || owner.remainingUses[key] === undefined) continue;
        owner.remainingUses = { ...owner.remainingUses, [key]: Math.min(maximum, owner.remainingUses[key]! + effect.amount) };
      }
      return;
    }
  }
}

/** The user's picks for chance procs and random choices, and every choice the triggers reached (for the UI). */
export interface SpecChoices { selected: ReadonlySet<string>; offered: SpecChoiceOffer[] }
export const specChoices = (selected: readonly string[] = []): SpecChoices => ({ selected: new Set(selected), offered: [] });

/** MP left on one of a pair's moves; a move never used is at its maximum (recordMoveMaximums). */
function moveMpLeft(state: PlannerBattleState, pairId: string, moveId: number): number {
  const owner = state.pairStates[pairId];
  const key = String(moveId);
  const left = owner?.remainingUses[key] ?? owner?.moveMaximumUses?.[key];
  if (left === undefined) throw new Error(`MP of move ${moveId} is unknown: record the team's move maximums (recordMoveMaximums) first.`);
  return left;
}

/** Ids of a pair's limited moves of one group. */
function moveGroup(state: PlannerBattleState, pairId: string, group: MoveGroup): readonly string[] {
  const groups = state.pairStates[pairId]?.moveGroupIds;
  if (!groups) throw new Error('The moves of this pair are unknown: record the team\'s move maximums (recordMoveMaximums) first.');
  return groups[group];
}
/** Whether every limited move of the group is out of MP; null when the pair has none. */
export function moveGroupMp(state: PlannerBattleState, pairId: string, group: MoveGroup): 'zero' | 'left' | null {
  const ids = moveGroup(state, pairId, group);
  return !ids.length ? null : ids.some((id) => moveMpLeft(state, pairId, Number(id)) > 0) ? 'left' : 'zero';
}
/** The type an attack has after the user's move-type-change passives ("Normal-type moves become Fairy-type moves"). */
function attackTypeId(action: PlannerAction, mechanics: readonly TypedMechanic[], weaknessTypeId?: number): number | undefined {
  return shiftedTypeId(mechanics, { id: actionMoveId(action), typeId: action.typeId, kind: action.kind === 'sync' ? 'sync' : action.kind === 'max' ? 'max' : 'move' }, weaknessTypeId)
    ?? action.typeId;
}
/** The pair's form by name; its base form until it changes. */
const formOf = (state: PlannerBattleState, pairId: string, mechanics: readonly TypedMechanic[]): string | undefined => state.pairStates[pairId]?.form
  ?? mechanics.find((m): m is Extract<TypedMechanic, { kind: 'form-mechanics' }> => m.kind === 'form-mechanics')?.baseForm;

/** Record every move's maximum MP up front, so passives can read the MP of moves not used yet. Mutates state. */
export function recordMoveMaximums(state: PlannerBattleState, actions: readonly PlannerAction[]): void {
  for (const pair of Object.values(state.pairStates)) pair.moveGroupIds ??= { berry: [], status: [], heals: [], trainer: [], buddy: [] };
  for (const action of actions) {
    if (action.maximumUses === undefined || !state.pairStates[action.actorPairId]) continue;
    const owner = state.pairStates[action.actorPairId]!;
    const key = action.id.split('@')[0]!;
    const groups = owner.moveGroupIds ??= { berry: [], status: [], heals: [], trainer: [], buddy: [] };
    const into = (group: MoveGroup, belongs: boolean | undefined) => { if (belongs && !groups[group].includes(key)) groups[group].push(key); };
    into('berry', action.effectTags?.includes('Berry')); into('heals', action.effectTags?.includes('Heals'));
    into('status', action.pokemonStatusMove); into('trainer', action.kind === 'trainer-move'); into('buddy', action.buddyMove);
    owner.moveMaximumUses = { ...owner.moveMaximumUses, [key]: owner.moveMaximumUses?.[key] ?? action.maximumUses };
  }
}

/**
 * Fire every spec trigger matching the event, in team then mechanic order. Mutates state. A chance trigger applies
 * only when its proc is picked; a choose-one effect applies the picked option per repetition, nothing if none.
 */
export function runSpecTriggers(state: PlannerBattleState, event: SpecEvent,
  mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>, opponents: SpecOpponents,
  extendField: <T extends TimedField>(field: T) => T, choices: SpecChoices = specChoices()): void {
  // "when the user is in Aria Forme" is the form the event found it in, also when another passive has switched it since.
  const forms = new Map([...mechanicsByPair].map(([id, mechanics]) => [id, formOf(state, id, mechanics)]));
  // The parts of one move's text all look at the battle before any of them applied: "If the remaining MP is two …, reduces those MP by two" does
  // not make "If the remaining MP is zero …" true.
  const beforeText = [...mechanicsByPair.values()].some((ms) => ms.filter((m) => m.kind === 'spec-rule' && m.moveText).length > 1)
    ? structuredClone({ ...state, history: [] }) : state;
  for (const [ownerPairId, mechanics] of mechanicsByPair) for (const [index, mechanic] of mechanics.entries()) {
    if (mechanic.kind !== 'spec-rule' || mechanic.rule.kind !== 'trigger') continue;
    const rule = mechanic.rule;
    // A grid cell's "<move>: <passive>" acts only when its owner uses that move.
    const onlyMove = mechanic.onlyMove;
    if (onlyMove !== undefined && !(event.kind === 'action' ? event.action.actorPairId === ownerPairId && actionMoveId(event.action) === onlyMove
      : event.kind === 'mp-zero' && event.pairId === ownerPairId && event.moveId === onlyMove)) continue;
    if (!specEventMatches(state, rule, event, ownerPairId, onlyMove !== undefined)) continue;
    let matched = specTriggerOpponents(mechanic.moveText ? beforeText : state, rule.when, opponents, ownerPairId, event, mechanicsByPair, forms.get(ownerPairId), Boolean(mechanic.moveText));
    if (!matched) continue;
    // The type the move has in this attack ("Normal-type moves become …", Techno Blast in the target's weakness type).
    if (rule.on.kind === 'move-used' && rule.on.moveType !== undefined && event.kind === 'action' && typeIdByName(rule.on.moveType)
      !== attackTypeId(event.action, mechanicsByPair.get(event.action.actorPairId) ?? [], opponents.hit[0]?.weaknessTypeId)) continue;
    const owner = pairState(state, ownerPairId);
    if (rule.on.kind === 'sync-used' && owner.syncMpStopped?.length && rule.effects.some((effect) => effect.kind === 'reduce-mp' ? owner.syncMpStopped!.includes(String(effect.moveId))
      : effect.kind === 'reduce-moves-mp' && moveGroup(state, ownerPairId, effect.moves).some((id) => owner.syncMpStopped!.includes(id)))) continue;
    const baseKey = rule.limit?.group ? `${mechanic.family}#${rule.limit.group}` : `${mechanic.family}#${index}`;
    const key = rule.limit?.perMove && (event.kind === 'action' || event.kind === 'mp-zero') ? `${baseKey}@${event.kind === 'action' ? event.action.id.split('@')[0] : event.moveId}` : baseKey;
    const usesOf = (useKey: string) => owner.specTriggerUses?.[useKey] ?? 0;
    // "The first time … against that target": opponents that have had it are left out, the others still get it.
    if (rule.limit?.perTarget) {
      const { perBattle } = rule.limit;
      matched = { ...matched, hit: matched.hit.filter((target) => usesOf(`${key}@${target.targetId}`) < perBattle) };
      if (!matched.hit.length) continue;
    } else if (rule.limit && usesOf(key) >= rule.limit.perBattle) continue;
    const reached = matched;
    const useKeys = rule.limit?.perTarget ? reached.hit.map((target) => `${key}@${target.targetId}`) : [key];
    // Stable ids: the same action replayed reaches the same triggers in the same order.
    const prefix = `spec:${ownerPairId}:${key}`;
    const occurrence = choices.offered.filter((o) => o.id.startsWith(`${prefix}@`)).map((o) => o.id.slice(prefix.length + 1).split(':')[0]).filter((v, i, a) => a.indexOf(v) === i).length;
    const base = `${prefix}@${occurrence}`;
    const offer = (id: string, label: string, group?: string) => choices.offered.push({ id: `${base}:${id}`, label, ...(group ? { group: `${base}:${group}` } : {}) });
    // "Raises the chance of …" passives of the owner; at 100% the proc is certain and not offered.
    const chance = rule.chance === undefined ? undefined : effectiveProcChance(rule.chance, procEffectKind(rule.effects),
      mechanicsForMove(mechanics, event.kind === 'action' && event.action.actorPairId === ownerPairId ? actionMoveId(event.action) : NaN));
    // A critical hit that isn't certain, or something only the player sees: a choice, and nothing happens until it is picked.
    const open = rule.when.flatMap((condition): Array<[string, string]> => condition.kind === 'critical-hit'
      ? event.kind === 'action' && event.critical ? [] : [['critical-hit', 'lands a critical hit']]
      : condition.kind !== 'observed' || condition.what === 'user-misses' && event.kind === 'action' && event.action.successful === false
        ? [] : [[condition.what, OBSERVED[condition.what]]]);
    for (const [id, label] of open) offer(`if-${id}`, `If it ${label}: ${rule.effects.map(describeSpecEffect).join(', ')}`);
    if (open.some(([id]) => !choices.selected.has(`${base}:if-${id}`))) {
      state.history.push(`spec:${mechanic.family}:${ownerPairId}:condition-not-picked`);
      continue;
    }
    // Multistrike: once per hit. A hit range ("two to five times") is the user's pick; unpicked, only the certain minimum.
    const multistrike = rule.on.kind === 'move-used' && rule.on.perHit && event.kind === 'action' ? event.action.multistrike : undefined;
    const hits = multistrike && event.kind === 'action' ? pickedHits({ ...event.action, selectedOutcomeIds: [...choices.selected] }) : 1;
    // An attack on several opponents hits each of them (user-confirmed), so what a hit gives the user's side comes once per opponent hit. What it
    // does to its target already reaches every opponent hit.
    const perHit = rule.on.kind === 'move-used' && rule.on.perHit === true;
    const hitOpponents = perHit && !rule.effects.some(reachesHitOpponents) ? Math.max(1, reached.hit.length) : 1;
    // Every hit has its own roll and random pick; those of the hits that may still come are offered as well.
    const rolls = multistrike && multistrike.max > 1 && (chance !== undefined && chance < 100 || rule.effects.some((effect) => effect.kind === 'choose-one'))
      ? multistrike.max : 1;
    // "When an ally leaves an opponent poisoned, leaves it badly poisoned instead."
    const upgrade = upgradesPoison(mechanicsByPair);
    const apply = (given: SpecEffect<number>, to: SpecOpponents = reached): void => {
      const effect = upgrade ? withBadPoison(given) : given;
      if (effect.kind === 'all-of') return effect.effects.forEach((part) => apply(part, to));
      if (!mechanic.moveText || event.kind !== 'action' || effect.kind !== 'lower-opponent-stat' && effect.kind !== 'inflict-opponent-condition')
        return applySpecEffect(state, effect, ownerPairId, event, to, extendField, mechanics);
      // A move's own drops and conditions: spread to every opponent or multiplied by the user's passives, like those without a condition.
      const { action } = event, status = action.pokemonStatusMove === true;
      const spread = mechanics.some((m) => m.kind === 'spec-rule' && m.rule.kind === 'modifier' && m.rule.modifier.kind === 'spread-move-effects'
        && m.rule.modifier.effects === (effect.kind === 'lower-opponent-stat' ? 'stat-drops' : 'status-conditions') && (m.rule.modifier.moves === 'all' || status));
      for (const target of spread ? to.all : to.hit) applySpecEffect(state, effect.kind !== 'lower-opponent-stat' || action.kind === 'trainer-move' ? effect
        : { ...effect, ranks: effect.ranks * moveStatDropMultiplier(actionMoveId(action), mechanics, status, state.opponentConditions?.[target.targetId] ?? target.conditions ?? []) },
      ownerPairId, event, { hit: [target], all: to.all }, extendField, mechanics);
    };
    // Without "the same … for all targets", every opponent it reaches has a pick of its own.
    const picksPerTarget = (effect: Extract<SpecEffect<number>, { kind: 'choose-one' }>): Array<{ suffix: string; label: string; to: SpecOpponents }> => {
      const reach = (o: SpecEffect<number>): readonly AttackTargetRebuffContext[] => o.kind === 'all-of' ? o.effects.map(reach).sort((a, b) => b.length - a.length)[0] ?? []
        : !('target' in o) ? [] : o.target === 'all-opponents' ? reached.all : o.target === 'attack-targets' ? reached.hit : [];
      const targets = effect.sameForAllTargets ? [] : effect.options.map(reach).sort((a, b) => b.length - a.length)[0] ?? [];
      return targets.length < 2 ? [{ suffix: '', label: '', to: reached }]
        : targets.map((target) => ({ suffix: `@${target.targetId}`, label: ` (${target.targetId})`, to: { hit: [target], all: [target] } }));
    };
    let activated = false;
    for (let opponent = 0; opponent < hitOpponents; opponent += 1) for (let roll = 0; roll < rolls; roll += 1) {
    // The first opponent's choices keep the ids they had when only one counted, so saved rotations still find them.
    const at = `${opponent ? `t${opponent + 1}:` : ''}${rolls > 1 ? `h${roll + 1}:` : ''}`;
    const ofHit = `${hitOpponents > 1 ? `Opponent ${opponent + 1}: ` : ''}${rolls > 1 ? `Hit ${roll + 1}: ` : ''}`;
    if (chance !== undefined && chance < 100)
      offer(`${at}chance`, `${ofHit}Proc (${chance === rule.chance ? '' : `${rule.chance}% → `}${Math.round(chance * 100) / 100}%): ${rule.effects.map(describeSpecEffect).join(', ')}`);
    rule.effects.forEach((effect, e) => {
      if (effect.kind !== 'choose-one') return;
      for (const { suffix, label } of picksPerTarget(effect)) for (let r = 0; r < (effect.times ?? 1); r += 1) effect.options.forEach((option, o) =>
        offer(`${at}e${e}r${r}o${o}${suffix}`, `${ofHit}Random${(effect.times ?? 1) > 1 ? ` ${r + 1}/${effect.times}` : ''}${label}: ${describeSpecEffect(option)}`, `${at}e${e}r${r}${suffix}`));
    });
    if (roll >= hits) continue;
    if (chance !== undefined && chance < 100 && !choices.selected.has(`${base}:${at}chance`)) {
      state.history.push(`spec:${mechanic.family}:${ownerPairId}:chance-not-picked`);
      continue;
    }
    if (!activated) owner.specTriggerUses = { ...owner.specTriggerUses, ...Object.fromEntries(useKeys.map((useKey) => [useKey, usesOf(useKey) + 1])) };
    activated = true;
    for (let hit = 0; hit < (rolls > 1 ? 1 : hits); hit += 1) rule.effects.forEach((effect, e) => {
      if (effect.kind !== 'choose-one') return apply(effect);
      for (const { suffix, to } of picksPerTarget(effect)) for (let r = 0; r < (effect.times ?? 1); r += 1) {
        const picked = effect.options.findIndex((_, o) => choices.selected.has(`${base}:${at}e${e}r${r}o${o}${suffix}`));
        if (picked < 0) { state.history.push(`spec:${mechanic.family}:${ownerPairId}:random-not-picked`); continue; }
        const option = effect.options[picked]!;
        apply(option, to);
        state.history.push(`spec:${mechanic.family}:${ownerPairId}:picked:${describeSpecEffect(option)}`);
      }
    });
    state.history.push(`spec:${mechanic.family}:${ownerPairId}`);
    }
  }
}
const reachesHitOpponents = (effect: SpecEffect<number>): boolean => effect.kind === 'all-of' ? effect.effects.some(reachesHitOpponents)
  : effect.kind === 'choose-one' ? effect.options.some(reachesHitOpponents) : 'target' in effect && effect.target === 'attack-targets';
const withBadPoison = (effect: SpecEffect<number>): SpecEffect<number> => effect.kind === 'all-of' ? { ...effect, effects: effect.effects.map(withBadPoison) }
  : effect.kind === 'inflict-opponent-condition' && effect.condition === 'poisoned' ? { ...effect, condition: 'badly poisoned' } : effect;
const OBSERVED: Record<Observation, string> = { 'knocks-out-opponent': 'knocks out an opponent', 'user-misses': 'misses',
  'after-posture-or-preparation': 'follows a counterattacking posture or getting ready to attack',
  'takes-posture-or-prepares': 'takes up a counterattacking posture or gets ready to attack' };

/**
 * Fire stats-changed triggers for the pairs whose own stat ranks differ from `before`: once per pair and direction, also for changes those
 * triggers make. Mutates state.
 */
function runStatChangeTriggers(state: PlannerBattleState, before: PlannerBattleState['pairStates'],
  mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>, opponents: SpecOpponents, extendField: <T extends TimedField>(field: T) => T, choices: SpecChoices): void {
  if (![...mechanicsByPair.values()].some((ms) => ms.some((m) => m.kind === 'spec-rule' && m.rule.kind === 'trigger' && m.rule.on.kind === 'stats-changed'))) return;
  const done = new Set<string>();
  for (let found = true; found;) {
    found = false;
    for (const pairId of Object.keys(state.pairStates)) for (const direction of ['raised', 'lowered'] as const) {
      const change = direction === 'raised' ? 1 : -1;
      if (done.has(`${pairId}:${direction}`) || !Object.values(RANK_KEYS).some((key) =>
        ((state.pairStates[pairId]![key] ?? 0) - (before[pairId]?.[key] ?? 0)) * change > 0)) continue;
      done.add(`${pairId}:${direction}`);
      found = true;
      runSpecTriggers(state, { kind: 'stats-changed', pairId, direction }, mechanicsByPair, opponents, extendField, choices);
    }
  }
}

/**
 * Fire field-applied spec triggers for every field application recorded since `from`, including ones those
 * triggers cause (e.g. a circle that sets a zone), in order. Mutates state.
 */
/**
 * After form changes (Mega, change-form, swaps), fire form-changed triggers with each pair's new form mechanics, until no
 * form changes any more. Mutates state.
 */
export function runFormChangedTriggers(state: PlannerBattleState, formsBefore: Readonly<Record<string, string | undefined>>,
  union: ReadonlyMap<string, readonly TypedMechanic[]>, opponents: SpecOpponents, extendField: <T extends TimedField>(field: T) => T,
  choices: SpecChoices = specChoices()): void {
  let before = { ...formsBefore };
  for (let round = 0; round < 5; round += 1) {
    const tera = new Set(state.pendingTeraEvents ?? []);
    delete state.pendingTeraEvents;
    const changed = Object.keys(state.pairStates).filter((id) => state.pairStates[id]!.form !== before[id] || tera.has(id));
    if (!changed.length) return;
    const previous = activeMechanics({ ...state, pairStates: Object.fromEntries(Object.entries(state.pairStates)
      .map(([id, p]) => [id, { ...p, form: before[id] }])) as PlannerBattleState['pairStates'] }, union);
    before = Object.fromEntries(Object.entries(state.pairStates).map(([id, p]) => [id, p.form]));
    const active = activeMechanics(state, union);
    for (const pairId of changed) {
      // The new form's passives react; for a Sync Terastallize, so do the old form's "when it Sync Terastallizes" ones
      // (each passive family once).
      const now = active.get(pairId) ?? [];
      const families = new Set(now.flatMap((m) => m.kind === 'spec-rule' ? [m.family] : []));
      const carried = tera.has(pairId) ? (previous.get(pairId) ?? []).filter((m) => m.kind === 'spec-rule' && !families.has(m.family)
        && m.rule.kind === 'trigger' && m.rule.on.kind === 'form-changed') : [];
      // "The first time the user enters a battle" on a passive only the new form has means entering as that form: the pair
      // is never in it at the start (Terapagos Stellar Form, some Megas).
      const had = new Set((previous.get(pairId) ?? []).flatMap((m) => m.kind === 'spec-rule' ? [m.family] : []));
      // Mega Evolution also counts as entering the battle again for passives that say "when it enters a battle" without "the first time":
      // Arc Suit Diantha's countdown drops from 9 to 6 and her Supreme Entry comes back (confirmed by Ryan 2026-12-26, seen in youtu.be/g_ydCBXa6zU).
      const kind = tera.has(pairId) ? 'tera' : formKindOf(union, pairId, state.pairStates[pairId]!.form ?? '');
      const again = kind === 'mega';
      if (again) for (const mechanic of now) if (mechanic.kind === 'entry-super-effective-next')
        applyEffect(state, { kind: 'grant-super-effective-up-next', target: { pairId } }, pairId);
      runSpecTriggers(state, { kind: 'entry' }, new Map([[pairId, now.filter((m) => m.kind === 'spec-rule' && m.rule.kind === 'trigger'
        && m.rule.on.kind === 'entry' && (!had.has(m.family) || again && !m.rule.limit))]]), opponents, extendField, choices);
      runSpecTriggers(state, { kind: 'form-changed', pairId, formKind: kind },
        new Map([...active].map(([id, list]) => [id, id === pairId ? [...list, ...carried] : list])), opponents, extendField, choices);
    }
  }
  throw new Error('Form changes did not settle.');
}
const formsOf = (state: PlannerBattleState): Record<string, string | undefined> =>
  Object.fromEntries(Object.entries(state.pairStates).map(([id, p]) => [id, p.form]));

/** Fire next-rank-reached triggers for every pair until nothing new fires. Mutates state. */
export function runNextRankTriggers(state: PlannerBattleState, mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>,
  opponents: SpecOpponents, extendField: <T extends TimedField>(field: T) => T, choices: SpecChoices = specChoices()): void {
  const owners = [...mechanicsByPair].filter(([, ms]) => ms.some((m) => m.kind === 'spec-rule' && m.rule.kind === 'trigger'
    && m.rule.on.kind === 'next-rank-reached')).map(([id]) => id);
  for (let round = 0; owners.length; round += 1) {
    if (round > 10) throw new Error('next-rank-reached triggers did not settle.');
    const before = state.history.length;
    for (const pairId of owners) runSpecTriggers(state, { kind: 'next-check', pairId }, mechanicsByPair, opponents, extendField, choices);
    if (state.history.length === before) break;
  }
}

export function runFieldAppliedTriggers(state: PlannerBattleState, from: number,
  mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>, opponents: SpecOpponents,
  extendField: <T extends TimedField>(field: T) => T, choices: SpecChoices = specChoices()): void {
  const hasRules = [...mechanicsByPair.values()].some((ms) => ms.some((m) => m.kind === 'spec-rule'
    && m.rule.kind === 'trigger' && m.rule.on.kind === 'field-applied'));
  if (!hasRules) return;
  for (let index = from; index < (state.fieldApplications?.length ?? 0); index += 1) {
    if (index - from > 50) throw new Error('Field-applied spec triggers did not settle (more than 50 applications).');
    const applied = state.fieldApplications![index]!;
    runSpecTriggers(state, { kind: 'field-applied', pairId: applied.pairId, field: applied.kind, id: applied.id },
      mechanicsByPair, opponents, extendField, choices);
  }
}
