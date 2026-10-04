import type { PlannerAction, PlannerBattleState } from '../domain/battle-state.js';
import type { TypedMechanic } from '../domain/mechanics.js';
import { type AttackTargetResolver, type ScoreTransition, applyActionWithTeamTriggers } from '../engine/battle-state.js';

export interface ReplayStep {
  index: number;
  action: PlannerAction;
  before: PlannerBattleState;
  after: PlannerBattleState;
  scoreDelta: number;
  cumulativeScore: number;
}

export function replaySequence(
  initial: PlannerBattleState,
  actions: PlannerAction[],
  mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>,
  scoreTransition: ScoreTransition,
  availableActions: PlannerAction[] = actions,
  attackTargets: AttackTargetResolver | undefined = scoreTransition.attackTargets,
): ReplayStep[] {
  const steps: ReplayStep[] = [];
  let state = initial;
  let cumulativeScore = 0;
  for (const [index, action] of actions.entries()) {
    const after = applyActionWithTeamTriggers(state, action, mechanicsByPair, availableActions, attackTargets?.(state, action));
    const score = scoreTransition(state, action, after, cumulativeScore);
    steps.push({ index: index + 1, action, before: state, after, scoreDelta: score - cumulativeScore, cumulativeScore: score });
    state = after;
    cumulativeScore = score;
  }
  return steps;
}
