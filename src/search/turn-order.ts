// How the enemies' turns count in a rotation search. When they act: engine/turn-order.ts.
export * from '../engine/turn-order.js';

/** How the enemies' turns count in a search. */
export interface EnemyTurnLimits {
  /** Enemy turns the number of actions already allows for; each one more takes `cost` of an action from it. */
  usual: number;
  cost: number;
  /** The enemies don't act more often than this, so an order that needs more can't be played. */
  most: number;
}
/**
 * Limits for an attack of so many tickets. One enemy turn per three actions is usual. An enemy turn is quicker than a buddy move (Ryan), so
 * one more counts as half an action. Played orders have 1 or 2 enemy turns with one ticket, 5 with two and 7 to 12 with three.
 */
export const enemyTurnLimits = (tickets: number): EnemyTurnLimits => ({ usual: 3 * tickets, cost: 0.5, most: 4 * tickets });
/** Actions used up by an order's enemy turns beyond the usual ones. */
export const extraTime = (enemyTurns: number, limits: EnemyTurnLimits): number => Math.max(0, enemyTurns - limits.usual) * limits.cost;
