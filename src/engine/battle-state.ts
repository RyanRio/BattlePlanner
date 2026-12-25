import type { BattleEffect, EffectTarget, PairBattleState, PlannerAction, PlannerBattleState, SpecChoiceOffer, TimedField } from '../domain/battle-state.js';
import type { TypedMechanic } from '../domain/mechanics.js';
import { describeSpecEffect, type ResolvedSpecRule, type SpecEffect, type SpecTarget, type TriggerCondition } from '../domain/mechanic-spec.js';
import { POKEMON_TYPES, STELLAR_TYPE_ID } from '../domain/pokemon-types.js';
import { effectiveProcChance, procEffectKind } from './proc-chance.js';
import { actionMoveId, mechanicsDuringAction, mechanicsForMove } from './bound-mechanics.js';
import { pickedHits } from './multistrike.js';
import { activeMechanics, formBeforeAction, formKindOf, megaFormOf } from './forms.js';

export interface CombatantMechanics {
  pairId: string;
  themes: string[];
  mechanics: TypedMechanic[];
}

/** Move Break on an opponent, from any source (docs/dragon-resource-mechanics.md). */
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
  if (effect.kind === 'grant-next') {
    const key = NEXT_KEYS[effect.next];
    for (const id of targets(state, actorPairId, effect.target)) {
      const pair = pairState(state, id);
      const ranks = pair[key] + effect.ranks;
      pair[key] = effect.next === 'sync' ? ranks : Math.max(0, Math.min(10, ranks));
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
  if (effect.kind === 'grant-super-effective-up-next') {
    for (const id of targets(state, actorPairId, effect.target)) pairState(state, id).superEffectiveUpNext = true;
  }
  if (effect.kind === 'raise-stat') {
    const cap = effect.stat === 'criticalRate' ? 3 : 6;
    for (const id of targets(state, actorPairId, effect.target)) {
      const pair = pairState(state, id);
      const key = RANK_KEYS[effect.stat];
      if (effect.ranks < 0 && pair.statLoweringImmunities?.includes(effect.stat)) continue;
      pair[key] = Math.max(-cap, Math.min(cap, (pair[key] ?? 0) + effect.ranks));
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
    // Explicit timed circles reuse the clock; untimed circles retain caller control.
    if (incoming.kind === 'circle' && incoming.baseDurationSeconds !== undefined) {
      const duration = incoming.baseDurationSeconds + (incoming.extensionSeconds ?? 0);
      state.fields = state.fields.filter(field => field.kind !== 'circle' || field.side !== incoming.side || field.id !== incoming.id);
      state.fields.push({ ...incoming, totalDurationSeconds: duration, remainingDurationSeconds: duration,
        appliedAtElapsedSeconds: state.elapsedSeconds, appliedAtActionIndex: state.actionIndex });
      return;
    }
    const isWtz = incoming.kind === 'weather' || incoming.kind === 'terrain' || incoming.kind === 'zone';
    const existing = isWtz ? state.fields.find((field) => field.kind === incoming.kind && field.side === incoming.side) : undefined;
    if (isWtz && existing?.variant === 'ex') {
      if (existing.id === incoming.id) {
        state.history.push('wtz-activated:' + actorPairId);
        existing.remainingDurationSeconds = (existing.remainingDurationSeconds ?? existing.totalDurationSeconds ?? 50) + 30;
        existing.totalDurationSeconds = (existing.totalDurationSeconds ?? 50) + 30;
        existing.applications = (existing.applications ?? 1) + 1;
        existing.lastAppliedActionIndex = state.actionIndex;
        existing.actionsSinceApplication = 0;
        return;
      }
      if ((incoming.variant ?? 'normal') === 'normal') return;
    }
    // One damage field at a time (user-confirmed): a new one replaces the old, like weather/terrain/zone.
    const exclusive = incoming.kind !== 'effect' && incoming.kind !== 'circle';
    state.fields = state.fields.filter((field) => !(field.kind === incoming.kind && field.side === incoming.side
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

/** The action with the effects its text gives in the user's current form ("If the user is in Stellar Form, also …"). */
function withFormEffects(state: PlannerBattleState, action: PlannerAction): PlannerAction {
  const { formEffects, ...rest } = action;
  if (!formEffects || !state.pairStates[action.actorPairId]?.form?.endsWith(formEffects.form)) return rest;
  return { ...rest, effects: formEffects.effects, firstUseEffects: formEffects.firstUseEffects };
}

/** Whether the pair has this move now: its form's moves, and moves that turn into another one. MP and activation are separate. */
export function hasMove(state: PlannerBattleState, action: PlannerAction): boolean {
  const pair = state.pairStates[action.actorPairId];
  if (action.onlyInForms && !action.onlyInForms.includes(pair?.form ?? '')) return false;
  if (action.notInForms?.includes(pair?.form ?? '')) return false;
  return action.replacesMoveId === undefined || (pair?.actionUses[action.replacesMoveId] ?? 0) > 0;
}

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
  if (action.maximumUses && actor.remainingUses[usageKey]! <= 0) throw new Error(`${action.label} has no uses remaining.`);
  if (action.maximumUses) {
    actor.remainingUses[usageKey]!--;
    actor.moveMaximumUses = { ...actor.moveMaximumUses, [usageKey]: action.maximumUses };
    if (action.buddyMove && !actor.buddyMoveIds?.includes(usageKey)) actor.buddyMoveIds = [...(actor.buddyMoveIds ?? []), usageKey];
    if (action.effectTags?.includes('QuickMove') && !actor.quickMoveIds?.includes(usageKey)) actor.quickMoveIds = [...(actor.quickMoveIds ?? []), usageKey];
    if (action.kind === 'trainer-move' && !actor.trainerMoveIds?.includes(usageKey)) actor.trainerMoveIds = [...(actor.trainerMoveIds ?? []), usageKey];
  }
  const priorUses = actor.actionUses[usageKey] ?? 0;
  if (action.kind === 'sync') {
    actor.syncMoveUpNext = 0;
    actor.superEffectiveUpNext = false;
  } else if (action.damageCategory) {
    if (action.damageCategory === 'physical') actor.physicalMovesUpNext = 0;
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
  } else {
    state.syncCountdown = Math.max(0, state.syncCountdown - 1);
  }
  for (const effect of action.effects) applyEffect(state, effect, action.actorPairId);
  if (priorUses === 0) for (const effect of action.firstUseEffects ?? []) applyEffect(state, effect, action.actorPairId);
  actor.actionUses[usageKey] = priorUses + 1;
  actor.actionsTaken++;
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
  let gaugeCost = action.gaugeCost;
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
  const state = applyAction(withStatProtections(current, actorMap), { ...action, gaugeCost, effects: [...action.effects, ...triggered] });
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
  const restorations: Array<{ action: PlannerAction; amount: number }> = [];
  if ((action.kind === 'move' || action.kind === 'trainer-move') && action.successful !== false && action.maximumUses) {
    for (const mechanic of actorMechanics) {
      if (mechanic.kind !== 'first-move-mp-restore' || !bound(mechanic)) continue;
      const key = JSON.stringify([mechanic, moveKey]);
      if (actor.firstMoveMpRestoreUsed?.includes(key)) continue;
      actor.firstMoveMpRestoreUsed = [...(actor.firstMoveMpRestoreUsed ?? []), key];
      restorations.push({ action, amount: mechanic.amount });
    }
  }
  if (exhausted && action.kind !== 'sync') for (const mechanic of actorMechanics) {
    if (mechanic.kind !== 'first-mp-exhaustion' || !bound(mechanic)) continue;
    const matches = (candidate: PlannerAction) => candidate.actorPairId === action.actorPairId
      && !!candidate.maximumUses && candidate.kind !== 'sync'
      && (mechanic.moveId === undefined || Number(candidate.id.split('@')[0]) === mechanic.moveId)
      && (mechanic.selector.kind === 'tag' ? candidate.effectTags?.includes(mechanic.selector.tag)
        : (candidate.moveName ?? candidate.label) === mechanic.selector.name);
    const key = JSON.stringify(mechanic);
    if (!matches(action) || actor.mpExhaustionUsed?.includes(key)) continue;
    actor.mpExhaustionUsed = [...(actor.mpExhaustionUsed ?? []), key];
    const seen = new Set<string>();
    for (const candidate of [action, ...availableActions]) {
      const id = candidate.id.split('@')[0]!;
      if (matches(candidate) && !seen.has(id)) {
        seen.add(id);
        restorations.push({ action: candidate, amount: mechanic.amount });
      }
    }
  }
  for (const outcome of moveGaugeRefreshOutcomes(action, actorMechanics)) {
    if (outcome.chance === 1 || action.selectedOutcomeIds?.includes(outcome.id)) state.moveGauge = Math.min(6, state.moveGauge + outcome.amount);
  }
  for (const outcome of mpRefreshOutcomes(action, actorMechanics)) {
    if (!action.selectedOutcomeIds?.includes(outcome.id)) continue;
    const actor = pairState(state, action.actorPairId);
    const key = action.id.split('@')[0]!;
    actor.remainingUses[key] = Math.min(action.maximumUses!, actor.remainingUses[key]! + outcome.amount);
  }
  for (const restoration of restorations) {
    const id = restoration.action.id.split('@')[0]!;
    const maximum = restoration.action.maximumUses!;
    actor.remainingUses[id] = Math.min(maximum, (actor.remainingUses[id] ?? maximum) + restoration.amount);
  }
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
  if (delta < 0 && current < -delta) return false;
  owner.remainingUses[key] = Math.max(0, Math.min(move.maximumUses, current + delta));
  return true;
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
  if (action.kind !== 'sync') for (const category of ['physical', 'special'] as const) {
    const effect = effects[category];
    if (!effect) continue;
    if (effect.remainingMoves <= 1) delete effects[category];
    else effects[category] = { ...effect, remainingMoves: effect.remainingMoves - 1 };
  }
  state.opponentBreaks![action.actorTargetId] = effects;
  if (action.targetPairId && action.damageCategory && action.successful !== false
    && [...mechanicsByPair.values()].some((ms) => ms.some((m) => m.kind === 'spec-rule' && m.rule.kind === 'trigger'
      && m.rule.on.kind === 'hit-by-opponent-attack'))) {
    // Spec triggers mutate pair states; copy them so `current` is untouched.
    Object.assign(state, structuredClone({ pairStates: state.pairStates, fields: state.fields, fieldApplications: state.fieldApplications ?? [] }));
    const id = action.actorTargetId;
    const known = opponents.find((opponent) => opponent.targetId === id);
    const attacker: AttackTargetRebuffContext = { typeRebuffRanks: {}, ...known, targetId: id,
      ...(state.opponentRebuffRanks?.[id] ? { typeRebuffRanks: state.opponentRebuffRanks[id] } : {}),
      ...(state.opponentStatRanks?.[id] ? { statRanks: state.opponentStatRanks[id] } : {}),
      ...(state.opponentConditions?.[id] ? { conditions: state.opponentConditions[id] } : {}) };
    const choices = specChoices(action.selectedOutcomeIds);
    runSpecTriggers(state, { kind: 'opponent-hit', pairId: action.targetPairId }, mechanicsByPair,
      { hit: [attacker], all: [attacker] }, (field) => withFieldExtension(field, mechanicsByPair), choices);
    runNextRankTriggers(state, mechanicsByPair, { hit: [attacker], all: [attacker] }, (field) => withFieldExtension(field, mechanicsByPair), choices);
    runFormChangedTriggers(state, formsOf(current), unionAtStart, { hit: [attacker], all: [attacker] }, (field) => withFieldExtension(field, mechanicsByPair), choices);
    state.specChoices = choices.offered;
  }
  return { state, additiveReduction, critical, damage: incomingDamage === undefined ? null
    : action.successful === false || !action.damageCategory ? 0 : Math.floor(incomingDamage * (1 - additiveReduction)) };
}

export type ScoreTransition = ((before: PlannerBattleState, action: PlannerAction, after: PlannerBattleState, accumulated: number) => number)
  & { attackTargets?: AttackTargetResolver };

/**
 * Targeting changes (spec target-expansion): a successful self/ally-targeted move of the owner's Pokémon reaches every
 * ally, so its own effects on the user or the targeted ally go to all allies.
 */
function expandAllyTargets(action: PlannerAction, mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>): PlannerAction {
  if (action.kind !== 'move' || action.successful === false || !['Self', 'AllySingle'].includes(action.moveTarget ?? '')) return action;
  const expands = (mechanicsByPair.get(action.actorPairId) ?? []).some((m) => m.kind === 'spec-rule' && m.rule.kind === 'modifier'
    && m.rule.modifier.kind === 'target-expansion'
    && (m.rule.modifier.moves === 'all' || (m.rule.modifier.moves === 'attack' && !!action.damageCategory)));
  if (!expands) return action;
  const widen = (effect: BattleEffect): BattleEffect => 'target' in effect && effect.target !== 'all-allies' ? { ...effect, target: 'all-allies' } : effect;
  return { ...action, effects: action.effects.map(widen), ...(action.firstUseEffects ? { firstUseEffects: action.firstUseEffects.map(widen) } : {}) };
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
    // Use, not success: both clauses apply even when the status move misses.
    for (const target of targets) state.opponentBreaks[target.targetId] = {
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
  runSpecTriggers(state, { kind: 'action', action }, mechanicsByPair, { hit: hitTargets, all: targets }, extend, choices);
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
type SpecEvent = { kind: 'entry' } | { kind: 'action'; action: PlannerAction }
  | { kind: 'field-applied'; pairId: string; field: TimedField['kind']; id: string }
  /** An opponent's attack hit this ally. */
  | { kind: 'opponent-hit'; pairId: string }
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
    // Triggers run after the action is applied: its last MP was just used.
    const used = event.kind === 'action' ? event.action.id.split('@')[0]! : '';
    return event.kind === 'action' && event.action.actorPairId === ownerPairId && event.action.successful !== false
      && (on.moveId === undefined || Number(used) === on.moveId) && state.pairStates[ownerPairId]?.remainingUses[used] === 0;
  }
  const actorOk = (actorPairId: string) => on.by === 'any-ally' || (on.by === 'self') === (actorPairId === ownerPairId);
  if (on.kind === 'field-applied' || event.kind === 'field-applied') {
    return on.kind === 'field-applied' && event.kind === 'field-applied' && actorOk(event.pairId)
      && (Array.isArray(on.field) ? (on.field as string[]).includes(event.field) : on.field === event.field)
      && (on.id === 'any' || sameFieldId(on.id, event.id));
  }
  if (on.kind === 'hit-by-opponent-attack' || event.kind === 'opponent-hit')
    return on.kind === 'hit-by-opponent-attack' && event.kind === 'opponent-hit' && actorOk(event.pairId);
  const { action } = event;
  if (!actorOk(action.actorPairId)) return false;
  if (on.kind === 'sync-used') return action.kind === 'sync';
  if (on.kind === 'max-used') return action.kind === 'max';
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
  if (action.kind !== 'move' && !(boundToMove && action.kind === 'trainer-move')) return false;
  if (on.requiresSuccess && action.successful === false) return false;
  if (on.moveId !== undefined && moveId !== on.moveId) return false;
  if (on.buddyMove && !action.buddyMove) return false;
  if (on.excludeBuddyMove && action.buddyMove) return false;
  if (on.effectTag === 'quick-move' && !action.effectTags?.includes('QuickMove')) return false;
  if (on.effectTag === 'shadow-presence' && !action.effectTags?.includes('ShadowPresence')) return false;
  if (on.moveType !== undefined && (action.typeId === undefined || action.typeId !== typeIdByName(on.moveType))) return false;
  if (on.targets === 'ally' && !action.targetPairId) return false;
  if (on.targets === 'opponent' && !(action.targetsOpponents && !action.targetPairId)) return false;
  if (on.category === 'attack') return !!action.damageCategory;
  if (on.category === 'status') return action.pokemonStatusMove === true;
  if (on.category) return action.damageCategory === on.category;
  return true;
}

/**
 * Check a trigger's conditions. Returns the opponents its effects reach (target-condition narrows the hit
 * targets to those with a listed condition), or null when a condition fails.
 */
function specTriggerOpponents(state: PlannerBattleState, conditions: readonly TriggerCondition[], opponents: SpecOpponents,
  ownerPairId: string, event?: SpecEvent, mechanicsByPair?: ReadonlyMap<string, readonly TypedMechanic[]>): SpecOpponents | null {
  let result = opponents;
  const owner = state.pairStates[ownerPairId];
  for (const condition of conditions) {
    if (condition.kind === 'user-status') {
      if (!(owner?.statusConditions ?? []).some((c) => condition.statuses.includes(c.trim().toLowerCase()))) return null;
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
    const hit = result.hit.filter((target) => (state.opponentConditions?.[target.targetId] ?? target.conditions ?? [])
      .some((c) => condition.conditions.includes(c.trim().toLowerCase())));
    if (!hit.length) return null;
    result = { ...result, hit };
  }
  return result;
}

function specFieldActive(state: PlannerBattleState, condition: Extract<TriggerCondition, { kind: 'field-active' }>): boolean {
  return state.fields.some((field) => field.kind === condition.field
    && (condition.field !== 'circle' || field.side === 'allies')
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
    if (event.kind === 'field-applied') return { pairId: event.pairId };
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
    case 'sync-terastallize': {
      const owner = pairState(state, ownerPairId);
      owner.syncTeraTypeId = typeIdByName(effect.type);
      // Its listed "Tera Type: <type>" form replaces its passives (Drayton: Life Strolling on the Scenic Path).
      const entry = ownerMechanics.find((m): m is Extract<TypedMechanic, { kind: 'form-mechanics' }> => m.kind === 'form-mechanics');
      const tera = entry?.forms.find((form) => form.kind === 'tera'
        && (form.name.includes(`Tera Type: ${effect.type}`) || form.name.endsWith(` ${effect.type} Form`)));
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
          const typeId = effect.type === 'target-weakness' ? target.weaknessTypeId : typeIdByName(effect.type);
          if (typeId === undefined) throw new Error('Lowering the target-weakness rebuff requires a known weakness type.');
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
      const statuses = ['poisoned', 'badly poisoned', 'burned', 'paralyzed', 'asleep', 'frozen'];
      const isStatus = statuses.includes(effect.condition);
      state.opponentConditions = { ...state.opponentConditions };
      for (const target of effect.target === 'all-opponents' ? opponents.all : opponents.hit) {
        if (target.conditionImmunities?.includes(effect.condition)) continue;
        const current = state.opponentConditions[target.targetId] ?? [...(target.conditions ?? [])];
        const has = (c: string) => c.trim().toLowerCase() === effect.condition;
        // One status at a time: a target that already has a status keeps it.
        const blocked = isStatus && current.some((c) => statuses.includes(c.trim().toLowerCase()));
        state.opponentConditions[target.targetId] = current.some(has) || blocked ? current : [...current, label];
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
        : event.kind === 'action' && event.action.actorPairId === ownerPairId ? [event.action.id.split('@')[0]!] : [];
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

/** Record every move's maximum MP up front, so passives can read the MP of moves not used yet. Mutates state. */
export function recordMoveMaximums(state: PlannerBattleState, actions: readonly PlannerAction[]): void {
  for (const action of actions) {
    if (action.maximumUses === undefined || !state.pairStates[action.actorPairId]) continue;
    const owner = state.pairStates[action.actorPairId]!;
    const key = action.id.split('@')[0]!;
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
  for (const [ownerPairId, mechanics] of mechanicsByPair) for (const [index, mechanic] of mechanics.entries()) {
    if (mechanic.kind !== 'spec-rule' || mechanic.rule.kind !== 'trigger') continue;
    const rule = mechanic.rule;
    // A grid cell's "<move>: <passive>" acts only when its owner uses that move.
    const onlyMove = mechanic.onlyMove;
    if (onlyMove !== undefined && !(event.kind === 'action' && event.action.actorPairId === ownerPairId && actionMoveId(event.action) === onlyMove)) continue;
    if (!specEventMatches(state, rule, event, ownerPairId, onlyMove !== undefined)) continue;
    const reached = specTriggerOpponents(state, rule.when, opponents, ownerPairId, event, mechanicsByPair);
    if (!reached) continue;
    const owner = pairState(state, ownerPairId);
    const baseKey = rule.limit?.group ? `${mechanic.family}#${rule.limit.group}` : `${mechanic.family}#${index}`;
    const key = rule.limit?.perMove && event.kind === 'action' ? `${baseKey}@${event.action.id.split('@')[0]}` : baseKey;
    const used = owner.specTriggerUses?.[key] ?? 0;
    if (rule.limit && used >= rule.limit.perBattle) continue;
    // Stable ids: the same action replayed reaches the same triggers in the same order.
    const prefix = `spec:${ownerPairId}:${key}`;
    const occurrence = choices.offered.filter((o) => o.id.startsWith(`${prefix}@`)).map((o) => o.id.slice(prefix.length + 1).split(':')[0]).filter((v, i, a) => a.indexOf(v) === i).length;
    const base = `${prefix}@${occurrence}`;
    const offer = (id: string, label: string, group?: string) => choices.offered.push({ id: `${base}:${id}`, label, ...(group ? { group: `${base}:${group}` } : {}) });
    // "Raises the chance of …" passives of the owner; at 100% the proc is certain and not offered.
    const chance = rule.chance === undefined ? undefined : effectiveProcChance(rule.chance, procEffectKind(rule.effects),
      mechanicsForMove(mechanics, event.kind === 'action' && event.action.actorPairId === ownerPairId ? actionMoveId(event.action) : NaN));
    if (chance !== undefined && chance < 100)
      offer('chance', `Proc (${chance === rule.chance ? '' : `${rule.chance}% → `}${Math.round(chance * 100) / 100}%): ${rule.effects.map(describeSpecEffect).join(', ')}`);
    rule.effects.forEach((effect, e) => {
      if (effect.kind !== 'choose-one') return;
      for (let r = 0; r < (effect.times ?? 1); r += 1) effect.options.forEach((option, o) =>
        offer(`e${e}r${r}o${o}`, `Random${(effect.times ?? 1) > 1 ? ` ${r + 1}/${effect.times}` : ''}: ${describeSpecEffect(option)}`, `e${e}r${r}`));
    });
    if (chance !== undefined && chance < 100 && !choices.selected.has(`${base}:chance`)) {
      state.history.push(`spec:${mechanic.family}:${ownerPairId}:chance-not-picked`);
      continue;
    }
    owner.specTriggerUses = { ...owner.specTriggerUses, [key]: used + 1 };
    // Multistrike: once per hit. A hit range ("two to five times") is the user's pick; unpicked, only the certain minimum.
    const hits = rule.on.kind === 'move-used' && rule.on.perHit && event.kind === 'action'
      ? pickedHits({ ...event.action, selectedOutcomeIds: [...choices.selected] }) : 1;
    for (let hit = 0; hit < hits; hit += 1) rule.effects.forEach((effect, e) => {
      if (effect.kind !== 'choose-one') return applySpecEffect(state, effect, ownerPairId, event, reached, extendField, mechanics);
      for (let r = 0; r < (effect.times ?? 1); r += 1) {
        const picked = effect.options.findIndex((_, o) => choices.selected.has(`${base}:e${e}r${r}o${o}`));
        if (picked < 0) { state.history.push(`spec:${mechanic.family}:${ownerPairId}:random-not-picked`); continue; }
        const option = effect.options[picked]!;
        const reach = (o: SpecEffect<number>): number => o.kind === 'all-of' ? Math.max(...o.effects.map(reach))
          : !('target' in o) ? 0 : o.target === 'all-opponents' ? reached.all.length : o.target === 'attack-targets' ? reached.hit.length : 0;
        if (!effect.sameForAllTargets && reach(option) > 1)
          throw new Error(`${mechanic.family}: a random pick per target is not supported; this action reaches several opponents.`);
        applySpecEffect(state, option, ownerPairId, event, reached, extendField, mechanics);
        state.history.push(`spec:${mechanic.family}:${ownerPairId}:picked:${describeSpecEffect(option)}`);
      }
    });
    state.history.push(`spec:${mechanic.family}:${ownerPairId}`);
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
      runSpecTriggers(state, { kind: 'entry' }, new Map([[pairId, now.filter((m) => m.kind === 'spec-rule' && m.rule.kind === 'trigger'
        && m.rule.on.kind === 'entry' && !had.has(m.family))]]), opponents, extendField, choices);
      runSpecTriggers(state, { kind: 'form-changed', pairId,
        formKind: tera.has(pairId) ? 'tera' : formKindOf(union, pairId, state.pairStates[pairId]!.form ?? '') },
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
