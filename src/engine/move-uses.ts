// How often a build can use one move around one sync move of its own, found by playing it: the engine's rules for MP, forms and moves that
// make way for another count, so nothing else has to repeat them (GVGPlanner's /compare, damage check, role forecasts and default grids ask this).
import type { PairBuildSelection } from '../domain/scenario.js';
import type { StructuredPair } from '../domain/structured-pair.js';
import { commitAction, defaultSelection, previewAction, startSession, type BattleSession } from './battle-session.js';
import { hasMove, resolveVariableGaugeAction } from './battle-state.js';
import { findPairMove } from './pair-moves.js';
import type { MechanicsLookup } from './scenario.js';

/** Counting stops here: more than any comparison asks for (Cynthia & Spiritomb's Evil Spirit Shadow Ball has 108 MP). */
const MOST = 9;

/** Someone who only fills a place. */
const nobody = (build: PairBuildSelection, id: string): PairBuildSelection => {
  const { forms: _forms, baseForm: _base, inBattleMoves: _moves, superawakening: _awakening, ...pair } = build.pair;
  return { ...build, pair: { ...pair, id, displayName: '', moves: [], syncMove: null, passiveSkillIds: [], teamSkills: [], grid: [] } as unknown as StructuredPair,
    selectedGridCellIds: [], superawakeningLevel: 0, isEx: false, exRoleUnlocked: false, luckySkillId: null } as unknown as PairBuildSelection;
};

/**
 * Uses of a move before and after the pair's own first sync move together, with what certainly happens: chances (MP Refresh) and what other
 * actions give back are left out. Infinity for a move without MP. A move that takes another one's place comes after one use of that one.
 */
export function usesAroundSync(build: PairBuildSelection, lookup: MechanicsLookup, moveId: number): number {
  if (!findPairMove(build.pair, moveId)?.uses) return Infinity;
  let s = startSession({ builds: [build, nobody(build, 'nobody-1'), nobody(build, 'nobody-2')], lookup, opponentCount: 1, weaknessTypeId: build.pair.typeId,
    syncCountdown: 0, syncBuffRanks: 0, enforceGauge: false,
    enemy: { defense: 100, specialDefense: 100, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {} } });
  // What has to be set up first (an earlier action, a circle) is taken as done, as everywhere the prepared damage is worked out.
  s = { ...s, actions: s.actions.map(({ requiresPriorActions: _prior, requiresFieldPrefix: _field, ...action }) => action) };
  const own = (id: number) => s.actions.find((action) => action.actorPairId === build.pair.id && Number(action.id.split('@')[0]) === id);
  const can = (action: BattleSession['actions'][number]) => hasMove(s.battle, action)
    && (!action.maximumUses || (s.battle.pairStates[build.pair.id]!.remainingUses[action.id.split('@')[0]!] ?? action.maximumUses) > 0);
  const play = (action: BattleSession['actions'][number]) => {
    const preview = previewAction(s, action.variableGauge ? resolveVariableGaugeAction(action, action.variableGauge.maximum) : action);
    s = commitAction(s, preview, { selected: defaultSelection(preview), record: false });
  };
  const move = own(moveId);
  if (!move) return 0;
  const first = move.replacesMoveId === undefined ? undefined : own(move.replacesMoveId);
  if (first) play(first);
  let uses = 0;
  const useUp = () => { while (uses < MOST && can(move)) { play(move); uses++; } };
  useUp();
  // The enemy never falls here, and the countdown is the player's to wait for.
  s = { ...s, battle: { ...s.battle, syncCountdown: 0 } };
  const sync = s.actions.find((action) => action.actorPairId === build.pair.id && action.kind === 'sync' && hasMove(s.battle, action));
  if (sync) { play(sync); useUp(); }
  return uses;
}
