import type { PlannerAction } from '../domain/battle-state.js';
import type { TypedMechanic } from '../domain/mechanics.js';

/** The id of the move an action uses (ally-target variants add "@<pair id>"). */
export const actionMoveId = (action: Pick<PlannerAction, 'id'>): number => Number(action.id.split('@')[0]);

const none = (mechanic: TypedMechanic) => mechanic.onlyMove === undefined;

/** Holds the place of a passive that doesn't count: outcome ids and per-battle counts go by position in the pair's list. */
const NOTHING: TypedMechanic = { kind: 'ignored-healing', reason: 'A sync-grid passive of another move.' };

/** A pair's mechanics that count while it uses this move: a grid cell's "<move>: <passive>" only for its own move. Positions stay the same. */
export function mechanicsForMove(mechanics: readonly TypedMechanic[], moveId: number): readonly TypedMechanic[] {
  return mechanics.every(none) ? mechanics : mechanics.map((mechanic) => none(mechanic) || mechanic.onlyMove === moveId ? mechanic : NOTHING);
}

/** The team's mechanics during one action: the other pairs' move-specific passives have no move to act on. */
export function mechanicsDuringAction(mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>, action: PlannerAction): ReadonlyMap<string, readonly TypedMechanic[]> {
  if ([...mechanicsByPair.values()].every((mechanics) => mechanics.every(none))) return mechanicsByPair;
  return new Map([...mechanicsByPair].map(([pairId, mechanics]) => [pairId, pairId === action.actorPairId
    ? mechanicsForMove(mechanics, actionMoveId(action)) : mechanicsForMove(mechanics, NaN)]));
}
