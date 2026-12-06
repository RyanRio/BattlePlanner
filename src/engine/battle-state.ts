import type { BattleEffect, EffectTarget, PairBattleState, PlannerAction, PlannerBattleState, TimedField } from '../domain/battle-state.js';
import type { TypedMechanic } from '../domain/mechanics.js';
import type { ResolvedSpecRule, SpecEffect, SpecTarget, TriggerCondition } from '../domain/mechanic-spec.js';
import { POKEMON_TYPES } from '../domain/pokemon-types.js';

export interface CombatantMechanics {
  pairId: string;
  themes: string[];
  mechanics: TypedMechanic[];
}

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

/** Explicit successful infliction or observed ending, with no inferred duration,
 * probability, damage, or action restriction. Only one condition is recorded per event. */
export function applyInterferenceEvent(
  current: PlannerBattleState, pairId: string, condition: 'confused' | 'flinching' | 'trapped',
  event: 'inflicted' | 'end', mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>,
): PlannerBattleState {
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

function applyEffect(state: PlannerBattleState, effect: BattleEffect, actorPairId: string): void {
  if (effect.kind === 'reduce-sync-countdown') state.syncCountdown = Math.max(0, state.syncCountdown - effect.ranks);
  if (effect.kind === 'grant-next') {
    const key = effect.next === 'physical' ? 'physicalMovesUpNext'
      : effect.next === 'special' ? 'specialMovesUpNext' : 'syncMoveUpNext';
    for (const id of targets(state, actorPairId, effect.target)) {
      const pair = pairState(state, id);
      const ranks = pair[key] + effect.ranks;
      pair[key] = effect.next === 'sync' ? ranks : Math.max(0, Math.min(10, ranks));
    }
  }
  if (effect.kind === 'grant-super-effective-up-next') {
    for (const id of targets(state, actorPairId, effect.target)) pairState(state, id).superEffectiveUpNext = true;
  }
  if (effect.kind === 'raise-stat') {
    const cap = effect.stat === 'criticalRate' ? 3 : 6;
    for (const id of targets(state, actorPairId, effect.target)) {
      const pair = pairState(state, id);
      const key = effect.stat === 'attack' ? 'attackRank' : effect.stat === 'specialAttack' ? 'specialAttackRank'
        : effect.stat === 'defense' ? 'defenseRank' : effect.stat === 'specialDefense' ? 'specialDefenseRank'
        : effect.stat === 'speed' ? 'speedRank' : effect.stat === 'evasiveness' ? 'evasivenessRank' : 'criticalRateRank';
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

export function applyAction(current: PlannerBattleState, action: PlannerAction): PlannerBattleState {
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
  const teamMechanics = new Map(team.map(member => [member.pairId, member.mechanics as readonly TypedMechanic[]]));
  const entryExtend = <T extends TimedField>(field: T) => withFieldExtension(field, teamMechanics);
  runSpecTriggers(current, { kind: 'entry' }, teamMechanics, { hit: [], all: opponents }, entryExtend);
  runFieldAppliedTriggers(current, entryApplicationsStart, teamMechanics, { hit: [], all: opponents }, entryExtend);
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
  const costModifiers = actorMechanics.filter((mechanic) => mechanic.kind === 'attack-move-gauge-cost-add');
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
): { state: PlannerBattleState; damage: number | null; additiveReduction: number; critical: boolean } {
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
  return { state, additiveReduction, critical, damage: incomingDamage === undefined ? null
    : action.successful === false || !action.damageCategory ? 0 : Math.floor(incomingDamage * (1 - additiveReduction)) };
}

export type ScoreTransition = ((before: PlannerBattleState, action: PlannerAction, after: PlannerBattleState, accumulated: number) => number)
  & { attackTargets?: AttackTargetResolver };

export function applyActionWithTeamTriggers(
  current: PlannerBattleState,
  action: PlannerAction,
  mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>,
  availableActions: PlannerAction[],
  attackTarget?: AttackTargetRebuffContext | readonly AttackTargetRebuffContext[],
): PlannerBattleState {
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
    effects: action.effects.map((effect) => effect.kind === 'apply-field' ? { ...effect, field: extend(effect.field) } : effect),
    ...(action.firstUseEffects ? { firstUseEffects: action.firstUseEffects.map((effect) =>
      effect.kind === 'apply-field' ? { ...effect, field: extend(effect.field) } : effect) } : {}),
    ...(action.syncField ? { syncField: extend(action.syncField) } : {}),
  };
  const state = applyActionWithTriggers(protectedState, extendedAction, mechanicsByPair.get(action.actorPairId) ?? [], availableActions, false);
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
  runSpecTriggers(state, { kind: 'action', action }, mechanicsByPair, { hit: hitTargets, all: targets }, extend);
  runFieldAppliedTriggers(state, current.fieldApplications?.length ?? 0, mechanicsByPair, { hit: hitTargets, all: targets }, extend);
  applyAlliedFieldNext(state, current.history.length, mechanicsByPair);
  return state;
}

/* ---------- mechanic spec triggers (docs/MECHANIC-SPEC.md) ---------- */

type SpecTriggerRule = Extract<ResolvedSpecRule, { kind: 'trigger' }>;
/** Opponent contexts of the action: those hit, and every one supplied. */
type SpecOpponents = { hit: readonly AttackTargetRebuffContext[]; all: readonly AttackTargetRebuffContext[] };
type SpecEvent = { kind: 'entry' } | { kind: 'action'; action: PlannerAction }
  | { kind: 'field-applied'; pairId: string; field: TimedField['kind']; id: string };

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

function specEventMatches(rule: SpecTriggerRule, event: SpecEvent, ownerPairId: string): boolean {
  const on = rule.on;
  if (on.kind === 'entry' || event.kind === 'entry') return on.kind === 'entry' && event.kind === 'entry';
  const actorOk = (actorPairId: string) => on.by === 'any-ally' || (on.by === 'self') === (actorPairId === ownerPairId);
  if (on.kind === 'field-applied' || event.kind === 'field-applied') {
    return on.kind === 'field-applied' && event.kind === 'field-applied' && actorOk(event.pairId)
      && on.field === event.field && (on.id === 'any' || sameFieldId(on.id, event.id));
  }
  const { action } = event;
  if (!actorOk(action.actorPairId)) return false;
  if (on.kind === 'sync-used') return action.kind === 'sync';
  if (on.kind === 'max-used') return action.kind === 'max';
  const moveId = Number(action.id.split('@')[0]);
  if (on.kind === 'trainer-move-used') return action.kind === 'trainer-move' && (on.moveId === undefined || moveId === on.moveId);
  if (action.kind !== 'move') return false;
  if (on.requiresSuccess && action.successful === false) return false;
  if (on.moveId !== undefined && moveId !== on.moveId) return false;
  if (on.buddyMove && !action.buddyMove) return false;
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
function specTriggerOpponents(state: PlannerBattleState, conditions: readonly TriggerCondition[], opponents: SpecOpponents): SpecOpponents | null {
  let result = opponents;
  for (const condition of conditions) {
    if (condition.kind === 'field-active') { if (!specFieldActive(state, condition)) return null; continue; }
    if (condition.kind === 'opponent-damage-field') {
      const id = `${condition.type} Damage Field`.toLowerCase();
      if (!state.fields.some((f) => f.kind === 'damage-field' && f.side === 'opponents' && f.id.toLowerCase() === id
        && (f.remainingDurationSeconds === undefined || f.remainingDurationSeconds > 0))) return null;
      continue;
    }
    const hit = result.hit.filter((target) => (target.conditions ?? []).some((c) => condition.conditions.includes(c.trim().toLowerCase())));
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
  opponents: SpecOpponents, extendField: <T extends TimedField>(field: T) => T): void {
  switch (effect.kind) {
    case 'raise-stat':
      return applyEffect(state, { kind: 'raise-stat', stat: effect.stat, ranks: effect.ranks, target: specEffectTarget(effect.target, ownerPairId, event) }, ownerPairId);
    case 'grant-next':
      return applyEffect(state, { kind: 'grant-next', next: effect.next, ranks: effect.ranks, target: specEffectTarget(effect.target, ownerPairId, event) }, ownerPairId);
    case 'grant-super-effective-next':
      return applyEffect(state, { kind: 'grant-super-effective-up-next', target: specEffectTarget(effect.target, ownerPairId, event) }, ownerPairId);
    case 'reduce-sync-countdown':
      return applyEffect(state, { kind: 'reduce-sync-countdown', ranks: effect.ranks }, ownerPairId);
    case 'raise-type-rebuff':
      return applyEffect(state, { kind: 'raise-type-rebuff', typeId: typeIdByName(effect.type), ranks: effect.ranks, target: specEffectTarget(effect.target, ownerPairId, event) }, ownerPairId);
    case 'apply-field':
      return applyEffect(state, { kind: 'apply-field', field: extendField({ kind: effect.field, id: effect.id, side: 'allies', remainingActions: null,
        ...(effect.variant ? { variant: effect.variant } : {}) }) }, ownerPairId);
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
      // Same values as the engine's other Move Break sources (docs/dragon-resource-mechanics.md).
      for (const target of effect.target === 'all-opponents' ? opponents.all : opponents.hit)
        state.opponentBreaks[target.targetId] = { ...state.opponentBreaks[target.targetId],
          [effect.category]: { multiplier: 1.5, remainingMoves: 2 } };
      return;
    }
    case 'restore-mp': {
      const owner = pairState(state, ownerPairId);
      const trainer = new Set(owner.trainerMoveIds ?? []);
      const keys = effect.move === 'buddy' ? owner.buddyMoveIds ?? []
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

/** Fire every spec trigger matching the event, in team then mechanic order. Mutates state. */
export function runSpecTriggers(state: PlannerBattleState, event: SpecEvent,
  mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>, opponents: SpecOpponents,
  extendField: <T extends TimedField>(field: T) => T): void {
  for (const [ownerPairId, mechanics] of mechanicsByPair) for (const [index, mechanic] of mechanics.entries()) {
    if (mechanic.kind !== 'spec-rule' || mechanic.rule.kind !== 'trigger') continue;
    const rule = mechanic.rule;
    if (!specEventMatches(rule, event, ownerPairId)) continue;
    const reached = specTriggerOpponents(state, rule.when, opponents);
    if (!reached) continue;
    const owner = pairState(state, ownerPairId);
    const key = `${mechanic.family}#${index}`;
    const used = owner.specTriggerUses?.[key] ?? 0;
    if (rule.limit && used >= rule.limit.perBattle) continue;
    owner.specTriggerUses = { ...owner.specTriggerUses, [key]: used + 1 };
    for (const effect of rule.effects) applySpecEffect(state, effect, ownerPairId, event, reached, extendField);
    state.history.push(`spec:${mechanic.family}:${ownerPairId}`);
  }
}

/**
 * Fire field-applied spec triggers for every field application recorded since `from`, including ones those
 * triggers cause (e.g. a circle that sets a zone), in order. Mutates state.
 */
export function runFieldAppliedTriggers(state: PlannerBattleState, from: number,
  mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>, opponents: SpecOpponents,
  extendField: <T extends TimedField>(field: T) => T): void {
  const hasRules = [...mechanicsByPair.values()].some((ms) => ms.some((m) => m.kind === 'spec-rule'
    && m.rule.kind === 'trigger' && m.rule.on.kind === 'field-applied'));
  if (!hasRules) return;
  for (let index = from; index < (state.fieldApplications?.length ?? 0); index += 1) {
    if (index - from > 50) throw new Error('Field-applied spec triggers did not settle (more than 50 applications).');
    const applied = state.fieldApplications![index]!;
    runSpecTriggers(state, { kind: 'field-applied', pairId: applied.pairId, field: applied.kind, id: applied.id },
      mechanicsByPair, opponents, extendField);
  }
}
