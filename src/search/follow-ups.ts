// What an attack is worth to the ones after it. Type rebuffs, stat drops and conditions stay on the enemies until the stage falls, so an
// attack that leaves them can be worth more than its own damage, most of all before pairs without a rebuff of their own.
import type { PlannerAction } from '../domain/battle-state.js';
import { startSession, type BattleSession, type SessionEnemy, type SessionSetup } from '../engine/battle-session.js';
import { playOrder, type RotationSearchOptions } from './rotation-search.js';
import { sameActions } from './rotation-builds.js';

/** An attack that is played later on the same enemies: its team and sync buffs, its order, and the limits that order was searched with. */
export interface FollowUp { setup: SessionSetup; actions: readonly PlannerAction[]; options: RotationSearchOptions }

/** What stays on an enemy when an attack ends. Flinching doesn't. */
const lasting = (enemy: SessionEnemy) => ({
  attackRank: enemy.attackRank, specialAttackRank: enemy.specialAttackRank, defenseRank: enemy.defenseRank, specialDefenseRank: enemy.specialDefenseRank,
  speedRank: enemy.speedRank ?? 0, accuracyRank: enemy.accuracyRank ?? 0, evasivenessRank: enemy.evasivenessRank ?? 0, criticalRateRank: enemy.criticalRateRank ?? 0,
  typeRebuffRanks: Object.fromEntries(Object.entries(enemy.typeRebuffRanks).filter(([, rank]) => rank).sort(([a], [b]) => Number(a) - Number(b))),
  conditions: enemy.conditions.filter((condition) => !/^flinch/i.test(condition)).sort(),
});

/** The setup of an attack on the enemies as the one before left them. Their HP is up to the caller. */
export function startAfter(setup: SessionSetup, before: BattleSession): SessionSetup {
  const breaks = before.battle.opponentBreaks, fainted = before.enemies.filter((enemy) => enemy.fainted).map((enemy) => enemy.id);
  return { ...setup, enemyOverrides: before.enemies.map((enemy, index) => ({ ...setup.enemyOverrides?.[index], ...lasting(enemy) })),
    ...(breaks && Object.keys(breaks).length ? { opponentBreaks: breaks } : {}), ...(fainted.length ? { faintedEnemies: fainted } : {}) };
}

/**
 * For `leaves` of a search: the damage the follow-ups do, one after the other, to the enemies as they are now. With `enemyHp` only up to what
 * is left of each, so the search finds the attack with which the whole chain does the most.
 * The orders are played as they are, so search them again from what the found attack leaves.
 */
export function damageAfter(followUps: readonly FollowUp[], { enemyHp, enemyWeights }: { enemyHp?: readonly number[]; enemyWeights?: readonly number[] } = {}): (session: BattleSession, perEnemy: readonly number[]) => number {
  const known = new Map<string, number[]>();
  const damage = (session: BattleSession): number[] => {
    const key = JSON.stringify([session.enemies.map((enemy) => [lasting(enemy), enemy.fainted === true]), session.battle.opponentBreaks ?? null]);
    const had = known.get(key);
    if (had) return had;
    let before = session;
    const done = session.enemies.map(() => 0);
    for (const { setup, actions, options } of followUps) {
      const start = startSession(startAfter(setup, before)), played = playOrder(start, sameActions(start, actions), options);
      played.perEnemy.forEach((value, index) => { done[index]! += value; });
      before = played.session;
    }
    known.set(key, done);
    return done;
  };
  return (session, perEnemy) => damage(session).reduce((sum, value, index) =>
    sum + (enemyWeights?.[index] ?? 1) * (enemyHp?.[index] ? Math.min(value, Math.max(0, enemyHp[index]! - perEnemy[index]!)) : value), 0);
}
