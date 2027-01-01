// Buddy moves are locked until their Activation Condition holds. The simulator lets the user record any move, so this only
// reports whether a move is active; the rotation search uses it to leave locked moves out.
import type { PlannerAction } from '../domain/battle-state.js';
import type { BattleSession } from './battle-session.js';
import { hasMove, maxMovesUsed } from './battle-state.js';
import { POKEMON_TYPES } from '../domain/pokemon-types.js';
import { findPairMove } from './pair-moves.js';

const PINCH_HP_PERCENT = 25;
const TIMES: Record<string, number> = { once: 1, 'one time': 1, twice: 2, 'three times': 3, 'a total of five times': 5 };
const RANKS: Record<string, number> = { one: 1, two: 2, three: 3 };
const WEATHER: Record<string, string> = { sunny: 'sun', rainy: 'rain', sandstorm: 'sandstorm', hailstorm: 'hail' };
const STATUS = ['poisoned', 'badly poisoned', 'burned', 'paralyzed', 'asleep', 'frozen'];
const NEXT = { Physical: 'physicalMovesUpNext', Special: 'specialMovesUpNext' } as const;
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
  // "Cannot be deactivated": once used it has been active. "When this move is used": the count starts again after each use, and what
  // happens while the move is already active is not saved up for the next time (docs/USER_CONFIRMED_RANK_RULES.md).
  if (usesSoFar && /Cannot be deactivated/.test(text[2]!)) return true;
  const since = usesSoFar && /When this move is used/.test(text[2]!) ? user.countsAtLastUse?.[key] : undefined;
  let m: RegExpMatchArray | null;
  if ((m = condition.match(/^When the user uses any moves? (once|one time|twice|three times)\.$/))) return user.actionsTaken - (since?.actions ?? 0) >= TIMES[m[1]!]!;
  if ((m = condition.match(/^When the user uses a sync move (once|one time)\.$/))) return user.syncsUsed > (since?.syncs ?? 0);
  if ((m = condition.match(/^When your team’s sync pair uses a sync move (once|one time)\.$/)))
    return Object.values(s.battle.pairStates).reduce((sum, state) => sum + state.syncsUsed, 0) > (since?.teamSyncs ?? 0);
  if (/^When your team’s sync pair uses a max move one time\.$/.test(condition)) return maxMovesUsed(s.battle) > (since?.teamMax ?? 0);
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
  if ((m = condition.match(/^When (?:the weather turns (EX )?(sunny|rainy)|an? (sandstorm|hailstorm) is caused)\.$/)))
    return s.battle.fields.some((field) => field.kind === 'weather' && field.id === WEATHER[(m![2] ?? m![3])!] && (!m![1] || field.variant === 'ex'));
  if ((m = condition.match(/^When (\w+ (?:Damage Field|Circle \(\w+\))|the (?:Physical|Special) Damage Reduction effect) (?:is applied|applies) to the (?:allied|opponent’s) field of play\.$/))) {
    const id = m[1]!.replace(/^the | effect$/g, '');
    return s.battle.fields.some((field) => field.id === id);
  }
  if ((m = condition.match(/^When there is at least one (.+? or .+?|\w+) Pokémon on the opponent’s field of play\.$/))) return onEnemies(s, m[1]!.split(/,? or |, /));
  if ((m = condition.match(/^When there is at least one Pokémon affected by a status condition(.*?) on the opponent’s field of play\.$/)))
    return onEnemies(s, [...STATUS, ...m[1]!.split(/,? or |, /)]);
  if ((m = condition.match(/^When there is at least one Pokémon with a lowered (\w+) Type Rebuff on the opponent’s field of play\.$/))) {
    const type = POKEMON_TYPES.find(([, name]) => name === m![1])?.[0];
    return s.enemies.some((enemy) => !enemy.fainted && type !== undefined && (enemy.typeRebuffRanks[type] ?? 0) < 0);
  }
  if ((m = condition.match(/^When the user is (?:affected by a status condition|(burned|asleep))\.$/)))
    return (user.statusConditions ?? []).some((status) => (m![1] ? [m![1]] : STATUS).includes(status.toLowerCase()));
  if (/^When the user’s Sync Move ↑ Next effect is increased\.$/.test(condition)) return user.syncMoveUpNext > 0;
  if (/^When the user’s Physical Moves ↑ Next effect or Special Moves ↑ Next effect is increased\.$/.test(condition)) return user.physicalMovesUpNext + user.specialMovesUpNext > 0;
  if ((m = condition.match(/^When the user’s (Physical|Special) Moves ↑ Next effect is (?:increased|rank (one|two|three) or higher)\.$/)))
    return user[NEXT[m[1] as keyof typeof NEXT]] >= RANKS[m[2] ?? 'one']!;
  if ((m = condition.match(/^When the user’s (Attack|Sp\. Atk|Defense|Sp\. Def|Speed) is raised to its maximum stat rank\.$/))) return (user[STAT_RANKS[m[1]!]!] ?? 0) >= 6;
  if (/^When the user’s Defense and Sp\. Def total six stat ranks or higher\.$/.test(condition)) return (user.defenseRank ?? 0) + (user.specialDefenseRank ?? 0) >= 6;
  if (/^When the sync buff of the user’s team is zero\.$/.test(condition)) return s.battle.syncBuffRanks === 0;
  if (/^When the sync buff of the user’s team is one or more\.$/.test(condition)) return s.battle.syncBuffRanks > 0;
  if (/^When the user’s \S+ Mega Evolves\.$/.test(condition)) return megaEvolved(s, action.actorPairId);
  if (/^When the user’s \S+ has not Mega Evolved\.$/.test(condition)) return !megaEvolved(s, action.actorPairId);
  if (/^When an ally Mega Evolves\.$/.test(condition)) return s.builds.some((build) => megaEvolved(s, build.pair.id));
  if (/^When the user’s HP is full\.$/.test(condition)) return (user.currentHPPercent ?? 100) >= 100;
  if ((m = condition.match(/^When the user’s HP is less than (\d+)%\.$/))) return (user.currentHPPercent ?? 100) < Number(m[1]);
  if ((m = condition.match(/^When the user’s (Trainer|Pokémon) uses (?:any moves|a move) (once|one time)\.$/)))
    return usesOf(s, action.actorPairId, (own) => (own.kind === 'trainer-move') === (m![1] === 'Trainer') && own.kind !== 'sync' && own.kind !== 'max' && own.id.split('@')[0] !== key, since?.uses) > 0;
  if ((m = condition.match(/^When the user uses any moves, sync move, or max move (a total of five times)\.$/))) return user.actionsTaken - (since?.actions ?? 0) >= TIMES[m[1]!]!;
  if ((m = condition.match(/^When the user uses ([A-Z][\w’ ]+)\.$/))) return usesOf(s, action.actorPairId, (own) => own.label.split(' →')[0] === m![1], since?.uses) > 0;
  if ((m = condition.match(/^When the remaining MP for the user’s ([A-Z][\w’ ]+) is (one|two|three) or lower\.$/))) {
    const berry = s.actions.find((own) => own.actorPairId === action.actorPairId && own.label.split(' →')[0] === m![1]);
    return berry?.maximumUses ? (user.remainingUses[berry.id.split('@')[0]!] ?? berry.maximumUses) <= RANKS[m[2]!]! : condition;
  }
  // Move Gauge Acceleration counts while a passive's field is up (Quick Tempo), and from the first use of a move that applies it (its end is
  // not modelled).
  if (/^When the Move Gauge Acceleration effect is applied to the allied field of play\.$/.test(condition))
    return s.battle.fields.some((field) => field.id === 'Move Gauge Acceleration') || s.builds.some(({ pair: ally }) => [...ally.moves, ...(ally.syncMove ? [ally.syncMove] : [])].some((move) => (s.battle.pairStates[ally.id]?.actionUses[String(move.id)] ?? 0) > 0
      && /Applies the Move Gauge Acceleration effect[^.]* to the allied field of play/.test((move.description ?? '').replace(/\s+/g, ' '))));
  if (/^When (?:any allies use moves a total of three times|an ally’s Pokémon uses any moves three times)\.$/.test(condition))
    return Object.values(s.battle.pairStates).reduce((sum, state) => sum + state.actionsTaken, 0) - (since?.teamActions ?? 0) >= 3;
  return condition;
}

/**
 * Whether the move attacks at once. The engine doesn't model the action spent on getting ready ("The user gets ready to attack"), so a
 * search leaves such a move out while nothing skips it.
 */
export function attacksAtOnce(s: BattleSession, action: PlannerAction): boolean {
  const pair = s.builds.find((build) => build.pair.id === action.actorPairId)?.pair;
  const text = pair && findPairMove(pair, Number(action.id.split('@')[0]))?.description?.replace(/\s+/g, ' ');
  if (!text?.includes('The user gets ready to attack.')) return true;
  const skipped = text.match(/The preparation period is skipped when (.+?), and (?:the user|it) will attack right away\./)?.[1];
  const user = s.battle.pairStates[action.actorPairId]!;
  return skipped !== undefined && (/weather is sunny/.test(skipped) && s.battle.fields.some((field) => field.id === 'sun')
    || /has Mega Evolved/.test(skipped) && megaEvolved(s, action.actorPairId)
    || /a circle applies to the allied field of play/.test(skipped) && s.battle.fields.some((field) => field.kind === 'circle' && field.side === 'allies')
    // The state doesn't follow Enduring (it only matters when hit). Sygna Suit Lusamine (Alt.), the only one with this, enters with it.
    || /has the Enduring effect applied/.test(skipped)
    || /Special Moves ↑ Next effect is increased/.test(skipped) && user.specialMovesUpNext > 0);
}

const onEnemies = (s: BattleSession, conditions: readonly string[]) => s.enemies.some((enemy) => !enemy.fainted
  && enemy.conditions.some((condition) => conditions.includes(condition.toLowerCase())));

const megaEvolved = (s: BattleSession, pairId: string) => {
  const form = s.battle.pairStates[pairId]?.form;
  return s.builds.some(({ pair }) => pair.id === pairId && pair.forms?.some((entry) => entry.kind === 'mega' && entry.name === form)) || s.battle.pairStates[pairId]?.transformed === true;
};

/** How often the pair has used the actions that `which` picks (a move with several targets counts once). */
const usesOf = (s: BattleSession, pairId: string, which: (action: PlannerAction) => boolean, before: Record<string, number> = {}) =>
  [...new Set(s.actions.filter((action) => action.actorPairId === pairId && which(action)).map((action) => action.id.split('@')[0]!))]
    .reduce((sum, id) => sum + (s.battle.pairStates[pairId]!.actionUses[id] ?? 0) - (before[id] ?? 0), 0);
