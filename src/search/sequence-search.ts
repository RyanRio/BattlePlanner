import type { PlannerAction, PlannerBattleState } from '../domain/battle-state.js';
import { type AttackTargetResolver, type ScoreTransition, applyActionWithTeamTriggers } from '../engine/battle-state.js';
import type { TypedMechanic } from '../domain/mechanics.js';

export interface SequenceSearchOptions {
  maxActions: number;
  beamWidth?: number;
  scoreTransition?: ScoreTransition;
  attackTargets?: AttackTargetResolver;
}

export interface SequenceSearchResult {
  state: PlannerBattleState;
  actions: PlannerAction[];
  score: number;
  exploredStates: number;
  pruned: boolean;
}

interface Candidate {
  state: PlannerBattleState;
  actions: PlannerAction[];
  score: number;
}

const stateKey = (state: PlannerBattleState): string => JSON.stringify({
  moveGauge: state.moveGauge,
  enforceGauge: state.enforceGauge,
  syncCountdown: state.syncCountdown,
  syncBuffRanks: state.syncBuffRanks,
  pairStates: state.pairStates,
  mpTrick: state.mpTrick,
  fields: state.fields,
  opponentRebuffRanks: state.opponentRebuffRanks,
});

export function searchActionSequences(
  initial: PlannerBattleState,
  actions: PlannerAction[],
  mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>,
  scoreState: (state: PlannerBattleState) => number,
  options: SequenceSearchOptions,
): SequenceSearchResult {
  const attackTargets = options.attackTargets ?? options.scoreTransition?.attackTargets;
  if (!attackTargets && actions.some(action => action.kind === 'move' && action.damageCategory
    && action.successful !== false && !action.targetPairId
    && !initial.pairStates[action.actorPairId]?.firstAttackTargetRebuffUsed
    && mechanicsByPair.get(action.actorPairId)?.some(mechanic => mechanic.kind === 'first-attack-target-rebuff'))) {
    throw new Error('Sequence search requires an attackTargets resolver for first attack target rebuff.');
  }
  const beamWidth = options.beamWidth ?? 2_000;
  let frontier: Candidate[] = [{ state: initial, actions: [], score: scoreState(initial) }];
  let best = frontier[0]!;
  let exploredStates = 1;
  let pruned = false;
  for (let depth = 0; depth < options.maxActions; depth++) {
    const nextByState = new Map<string, Candidate>();
    for (const candidate of frontier) for (const action of actions) {
      let state: PlannerBattleState;
      try {
        state = applyActionWithTeamTriggers(candidate.state, action, mechanicsByPair, actions,
          attackTargets?.(candidate.state, action));
      } catch {
        continue;
      }
      exploredStates++;
      const score = options.scoreTransition
        ? options.scoreTransition(candidate.state, action, state, candidate.score)
        : scoreState(state);
      const entry = { state, actions: [...candidate.actions, action], score };
      const key = stateKey(state);
      const previous = nextByState.get(key);
      if (!previous || entry.score > previous.score) nextByState.set(key, entry);
      if (entry.score > best.score || (entry.score === best.score && entry.actions.length < best.actions.length)) best = entry;
    }
    const ranked = [...nextByState.values()].sort((a, b) => b.score - a.score
      || b.state.syncBuffRanks - a.state.syncBuffRanks || a.actions.map((action) => action.id).join(',').localeCompare(b.actions.map((action) => action.id).join(',')));
    if (ranked.length > beamWidth) pruned = true;
    frontier = ranked.slice(0, beamWidth);
    if (!frontier.length) break;
  }
  return { ...best, exploredStates, pruned };
}
