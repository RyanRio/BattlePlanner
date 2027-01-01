// A pair's moves: the ones it starts with, its max moves and the ones it gets during battle (Glorious Thunder, another form's moves, Tera moves).
import type { StructuredMove, StructuredPair } from '../domain/structured-pair.js';

/** Type id of Terapagos's Stellar moves in the move table. They keep counting as its own type as well (user-confirmed). */
const STELLAR_MOVE_TYPE = 99;
const own = (pair: StructuredPair, move: StructuredMove): StructuredMove => move.typeId === STELLAR_MOVE_TYPE ? { ...move, typeId: pair.typeId } : move;

export interface PairMove {
  move: StructuredMove;
  /** Moves the pair gets during battle: which one makes way for it, and in which forms (null = after that move was used). */
  inBattle?: { replaces: number | null; forms: string[] | null };
}

/** Every move and sync move a pair can have in battle. Those of the start come first, in game order, then the max moves, then the in-battle ones. */
export function pairMoves(pair: StructuredPair): PairMove[] {
  return [...pair.moves.map((move) => ({ move })), ...(pair.syncMove ? [{ move: pair.syncMove }] : []),
    ...(pair.maxMoves ?? []).map((move) => ({ move: own(pair, move) })),
    ...(pair.inBattleMoves ?? []).map(({ move, replaces, forms }) => ({ move: own(pair, move), inBattle: { replaces, forms } }))];
}
export const findPairMove = (pair: StructuredPair, moveId: number): StructuredMove | null =>
  pairMoves(pair).find((entry) => entry.move.id === moveId)?.move ?? null;
/** Forms in which another move has taken this one's place. */
export const formsWithout = (pair: StructuredPair, moveId: number): string[] =>
  (pair.inBattleMoves ?? []).flatMap((entry) => entry.replaces === moveId ? entry.forms ?? [] : []);
/** Whether another move takes this one's place for good once it has been used (The Original Thunder: Glorious Thunder). */
export const makesWayOnceUsed = (pair: StructuredPair, moveId: number): boolean =>
  (pair.inBattleMoves ?? []).some((entry) => entry.replaces === moveId && entry.forms === null);
/** The Tera move a pair gets once it has Terastallized (Green Jasper Tera Blast). Terapagos's Tera Starstorm in Stellar Form is one as well. */
export const isTeraMove = (pair: StructuredPair, moveId: number): boolean => (pair.inBattleMoves ?? []).some(({ move, replaces, forms }) =>
  move.id === moveId && replaces === null && forms?.some((name) => pair.forms?.some((form) => form.name === name && form.kind === 'tera')) === true);
/** Max moves and G-Max moves (Brybry's group "Maxmove"). */
export const isMaxMove = (move: Pick<StructuredMove, 'group'>): boolean => move.group === 'Maxmove';
export const isSyncMove = (pair: StructuredPair, move: StructuredMove): boolean => move.group === 'Sync' || pair.syncMove?.id === move.id;
