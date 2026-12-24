// Buddy moves are locked until their Activation Condition holds. The simulator lets the user record any move, so this only
// reports whether a move is active; the rotation search uses it to leave locked moves out.
import type { PlannerAction } from '../domain/battle-state.js';
import type { BattleSession } from './battle-session.js';
import { hasMove } from './battle-state.js';
import { findPairMove } from './pair-moves.js';

const PINCH_HP_PERCENT = 25;
const TIMES: Record<string, number> = { once: 1, 'one time': 1, twice: 2, 'three times': 3 };
const STAT_RANKS: Record<string, 'attackRank' | 'specialAttackRank' | 'defenseRank' | 'specialDefenseRank' | 'speedRank' | 'evasivenessRank'> = {
  'Attack': 'attackRank', 'Sp. Atk': 'specialAttackRank', 'Defense': 'defenseRank', 'Sp. Def': 'specialDefenseRank', 'Speed': 'speedRank', 'evasiveness': 'evasivenessRank' };

/** true / false, or the condition's text when the battle state does not answer it. */
export function moveActive(s: BattleSession, action: PlannerAction): boolean | string {
  if (!hasMove(s.battle, action)) return false;
  const pair = s.builds.find((build) => build.pair.id === action.actorPairId)?.pair;
  const key = action.id.split('@')[0]!;
  const text = pair && findPairMove(pair, Number(key))?.description?.replace(/\s+/g, ' ')
    .match(/Activation Condition: (.+?\.) Deactivation Condition: (.+?\.)(?= |$)/);
  if (!text) return true;
  const condition = text[1]!, user = s.battle.pairStates[action.actorPairId]!;
  const usesSoFar = user.actionUses[key] ?? 0;
  // "Cannot be deactivated": once used it has been active. "When this move is used": the condition must hold anew for each use.
  if (usesSoFar && /Cannot be deactivated/.test(text[2]!)) return true;
  const cycles = /When this move is used/.test(text[2]!) ? usesSoFar + 1 : 1;
  let m: RegExpMatchArray | null;
  if ((m = condition.match(/^When the user uses any moves? (once|one time|twice|three times)\.$/))) return user.actionsTaken - usesSoFar >= TIMES[m[1]!]! * cycles;
  if ((m = condition.match(/^When the user uses a sync move (once|one time)\.$/))) return user.syncsUsed >= cycles;
  if ((m = condition.match(/^When your team’s sync pair uses a sync move (once|one time)\.$/)))
    return Object.values(s.battle.pairStates).reduce((sum, state) => sum + state.syncsUsed, 0) >= cycles;
  if ((m = condition.match(/^When the user’s (Attack|Sp\. Atk|Defense|Sp\. Def|Speed|evasiveness) is raised\.$/))) return (user[STAT_RANKS[m[1]!]!] ?? 0) > 0;
  if (/^When a circle is applied to the allied field of play\.$/.test(condition)) return s.battle.fields.some((field) => field.kind === 'circle' && field.side === 'allies');
  if ((m = condition.match(/^When an? (\w+) Circle is applied to the allied field of play\.$/)))
    return s.battle.fields.some((field) => field.kind === 'circle' && field.side === 'allies' && field.id.startsWith(`${m![1]} Circle`));
  if (/^When weather, terrain, or zone effects are activated\.$/.test(condition)) return s.battle.fields.some((field) => ['weather', 'terrain', 'zone'].includes(field.kind));
  if ((m = condition.match(/^When the field of play’s (?:zone|terrain) turns into (?:an? )?(\w+ (?:Zone|Terrain))\.$/))) return s.battle.fields.some((field) => field.id === m![1]);
  if (/^When there is at least one Pokémon with a lowered Type Rebuff on the opponent’s field of play\.$/.test(condition))
    return s.enemies.some((enemy) => !enemy.fainted && Object.values(enemy.typeRebuffRanks).some((rank) => (rank ?? 0) < 0));
  if (/^When the user is not in a pinch\.$/.test(condition)) return (user.currentHPPercent ?? 100) > PINCH_HP_PERCENT;
  if ((m = condition.match(/^When the user’s HP is at (\d+)% or more\.$/))) return (user.currentHPPercent ?? 100) >= Number(m[1]);
  return condition;
}
