import type { PlannerAction, PlannerBattleState } from '../domain/battle-state.js';
import { syncBuffCountdownCut } from './battle-state.js';
import { evaluateActionDamageAcross, type ActionDamageContext, type EnemyTarget } from './action-damage.js';

interface RecordedDamageAction {
  action: PlannerAction;
  before: PlannerBattleState;
  after: PlannerBattleState;
  /** Every enemy on the field before the action; the target is `targetId`. */
  enemiesBefore: EnemyTarget[];
  targetId: string | null;
  calculatedDamage: number;
  range: [number, number] | null;
  rolls: Array<{ roll: number; damage: number }>;
  perEnemy: Array<{ targetId: string; range: [number, number]; rolls: Array<{ roll: number; damage: number }> }>;
}

/** Sync buffs affect outgoing damage and, for moves like Unrivaled Giga Impact, the sync countdown until the next sync. Rebase snapshots to
 * preserve exact proc choices, manual events, elapsed time, and earned sync buffs.
 * Recalculate from the recorded pre-action state rather than scaling rounded damage.
 */
export function recalculateStartingSyncBuffs<T extends RecordedDamageAction>(
  initial: PlannerBattleState,
  current: PlannerBattleState,
  history: readonly T[],
  startingBuffs: number,
  context: ActionDamageContext,
): { initial: PlannerBattleState; current: PlannerBattleState; history: T[] } {
  if (!Number.isInteger(startingBuffs) || startingBuffs < 0) throw new Error('Starting sync buffs must be a nonnegative integer.');
  const delta = startingBuffs - initial.syncBuffRanks;
  const rebase = (state: PlannerBattleState): PlannerBattleState => ({ ...structuredClone(state), syncBuffRanks: state.syncBuffRanks + delta });
  /** How much longer (or shorter) the countdown is than recorded, for as long as such a move's cut counts. */
  let countdownShift = 0;
  const shifted = (state: PlannerBattleState): PlannerBattleState => ({ ...state, syncCountdown: Math.max(0, state.syncCountdown + countdownShift) });
  const revised = history.map(entry => {
    const before = shifted(rebase(entry.before));
    const recordedCut = syncBuffCountdownCut(entry.before, entry.action), cut = syncBuffCountdownCut(before, entry.action);
    if (entry.action.kind === 'sync') countdownShift = 0;
    else if (countdownShift || recordedCut !== cut) {
      // A countdown that reached 0 hides how much was taken off; the action itself always takes one.
      const taken = Math.max(entry.before.syncCountdown - entry.after.syncCountdown - recordedCut, entry.after.actionIndex - entry.before.actionIndex);
      countdownShift = Math.max(0, before.syncCountdown - taken - cut) - entry.after.syncCountdown;
    }
    const alive = entry.enemiesBefore.filter((enemy) => !(enemy as { fainted?: boolean }).fainted);
    const damage = entry.targetId && alive.length ? evaluateActionDamageAcross(before, entry.action, context, alive, entry.targetId) : null;
    const rolls = damage?.total.map(roll => ({ ...roll })) ?? [];
    const range: [number, number] | null = rolls.length ? [rolls[0]!.damage, rolls.at(-1)!.damage] : null;
    const perEnemy = (damage?.perEnemy ?? []).map((hit) => ({ targetId: hit.targetId, rolls: hit.rolls,
      range: [hit.rolls[0]!.damage, hit.rolls.at(-1)!.damage] as [number, number] }));
    return { ...structuredClone(entry), before, after: shifted(rebase(entry.after)), rolls, range, perEnemy, calculatedDamage: range?.[1] ?? 0 };
  });
  return { initial: rebase(initial), current: shifted(rebase(current)), history: revised };
}
