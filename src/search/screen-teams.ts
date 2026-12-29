// Tries every pair as the third member next to a fixed core without giving each the same effort: everyone gets a short search, and
// only teams that keep up get a longer one. How short the first look may be was measured: docs/ROTATION-SEARCH.md, "Trying every third pair".
import type { PlannerAction } from '../domain/battle-state.js';
import { startSession, type SessionSetup } from '../engine/battle-session.js';
import { sameActions, searchRotationAndGrids, type RotationBuildOptions, type RotationWithBuilds } from './rotation-builds.js';

export interface ScreenStage {
  effort: Pick<RotationBuildOptions, 'beamWidth' | 'starts' | 'tries' | 'rounds' | 'gridTries'>;
  /** A team goes on with at least this share of the stage's best damage. */
  share: number;
  /** This many of the best go on whatever their share. */
  atLeast: number;
}

export const SCREEN_STAGES: readonly ScreenStage[] = [
  { effort: { beamWidth: 2, starts: 1, tries: 120, rounds: 0, gridTries: 60 }, share: 0.55, atLeast: 50 },
  { effort: { beamWidth: 6, tries: 150, rounds: 1, gridTries: 90 }, share: 0.65, atLeast: 20 },
];

/** Which teams go on after a stage, given each one's damage. Teams searched in several processes are compared here together. */
export function keepsUp(totals: readonly number[], stage: Pick<ScreenStage, 'share' | 'atLeast'>): boolean[] {
  const ranked = [...totals].sort((a, b) => b - a);
  const limit = Math.min((ranked[0] ?? 0) * stage.share, ranked[Math.min(stage.atLeast, ranked.length) - 1] ?? 0);
  return totals.map((total) => total >= limit);
}

/** How many actions of the core's order come before the new pair's sync in the second of the orders below. */
const BEFORE_SYNC = 5;

/**
 * Two orders to start a team's search from, made from a good order of the same core with any other third pair: the new pair's setup
 * moves and limited attacks first, its sync at once or a few actions later, then what the core did. A short search from nothing rarely
 * finds such a long setup by itself, and that is what hid the best partners. What isn't possible or helps nothing drops out.
 */
export function setupFirst(setup: SessionSetup, known: readonly PlannerAction[]): PlannerAction[][] {
  const session = startSession(setup), core = sameActions(session, known);
  const inCore = new Set(core.map((action) => action.actorPairId));
  const mine = session.actions.filter((action) => !inCore.has(action.actorPairId));
  const moves = mine.filter((action) => action.kind !== 'sync'), sync = mine.filter((action) => action.kind === 'sync').slice(0, 1);
  const first = [...moves.filter((action) => !action.damageCategory), ...moves.filter((action) => action.damageCategory && action.maximumUses)];
  return [[...first, ...sync, ...core], [...first, ...core.slice(0, BEFORE_SYNC), ...sync, ...core.slice(BEFORE_SYNC)]];
}

/**
 * One team's search in a stage. Never worse than the stage before: that result stays when it did more. `known` holds good orders of the
 * core; each gets the stage's `tries`, so two orders take up to twice as long.
 */
export function lookAt(setup: SessionSetup, options: RotationBuildOptions, stage: ScreenStage, known: ReadonlyArray<readonly PlannerAction[]> = [], before?: RotationWithBuilds): RotationWithBuilds {
  const from = [...options.from ?? [], ...known.flatMap((order) => setupFirst(setup, order))];
  const found = searchRotationAndGrids(setup, { ...options, ...stage.effort, tries: (stage.effort.tries ?? options.tries ?? 3_000) * Math.max(1, known.length), from, rankCells: false });
  return before && before.total >= found.total ? before : found;
}

export interface ScreenedTeam<Id> {
  id: Id;
  /** The best rotation found for the team. */
  found: RotationWithBuilds;
  /** Stages the team took part in: fewer than there are when it was dropped. */
  stages: number;
}

/**
 * All teams, those that got furthest first and then by damage. `known` holds good orders of the core, each with any third pair
 * (only the core's own steps are used). Give two or three that differ: from one alone, partners with a long setup of their own look weak.
 */
export function screenTeams<Id>(teams: ReadonlyArray<{ id: Id; setup: SessionSetup }>, options: RotationBuildOptions, known: ReadonlyArray<readonly PlannerAction[]>, stages = SCREEN_STAGES): ScreenedTeam<Id>[] {
  const results = teams.map(({ id, setup }) => ({ id, setup, found: undefined as RotationWithBuilds | undefined, stages: 0 }));
  let left = results;
  for (const stage of stages) {
    for (const team of left) { team.found = lookAt(team.setup, options, stage, known, team.found); team.stages++; }
    const goesOn = keepsUp(left.map((team) => team.found!.total), stage);
    left = left.filter((_, index) => goesOn[index]);
  }
  return results.map(({ id, found, stages: reached }) => ({ id, found: found!, stages: reached })).sort((a, b) => b.stages - a.stages || b.found.total - a.found.total);
}
