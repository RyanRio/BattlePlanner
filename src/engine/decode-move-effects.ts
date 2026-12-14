import { multistrikeOf } from './multistrike.js';
import type { BattleEffect, PlannerAction } from '../domain/battle-state.js';
import type { StructuredMove } from '../domain/structured-pair.js';

const numeric = (move: StructuredMove, index: number): number => Number(move.parameters[index] ?? 0);
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const count = (value: string): number => Number(value) || NUMBER_WORDS[value.toLowerCase()] || 0;

export function decodeMoveBattleEffects(move: StructuredMove, actorPairId: string, targetPairId?: string): PlannerAction {
  const description = move.description ?? '';
  const effects: BattleEffect[] = [];
  const firstUseEffects: BattleEffect[] = [];
  const countdown = description.match(/Reduces the user[^\s]*s sync move countdown by (\w+)/i);
  if (countdown) {
    const effect = { kind: 'reduce-sync-countdown' as const, ranks: count(countdown[1]!) || numeric(move, 0) };
    if (/first time this attack move is successful/i.test(description)) firstUseEffects.push(effect); else effects.push(effect);
  }
  const allyCountdown = description.match(/Reduces the sync move countdown of an ally by (\w+)/i);
  if (allyCountdown) effects.push({ kind: 'reduce-sync-countdown', ranks: count(allyCountdown[1]!) });
  const teamNext = description.match(/Increases the Physical Moves[^N]*Next effect and Special Moves[^N]*Next effect of all allied sync pairs by\s+(\w+)/i);
  if (teamNext) {
    const ranks = count(teamNext[1]!);
    effects.push({ kind: 'grant-next', next: 'physical', ranks, target: 'all-allies' });
    effects.push({ kind: 'grant-next', next: 'special', ranks, target: 'all-allies' });
  }
  const specialNext = description.match(/Increases the Special Moves[^N]*Next effect of all allied sync pairs by (\w+)/i);
  if (specialNext) effects.push({ kind: 'grant-next', next: 'special', ranks: count(specialNext[1]!), target: 'all-allies' });
  const circle = description.match(/Applies ([A-Za-z]+ Circle \([^)]+\)) to the allied field of play/i);
  if (circle) effects.push({ kind: 'apply-field', field: { kind: 'circle', id: circle[1]!, side: 'allies', remainingActions: null } });
  const damageField = description.match(/Applies ([A-Za-z]+) Damage Field to the opponents. field of play/i);
  if (damageField) effects.push({ kind: 'apply-field', field: { kind: 'damage-field', id: `${damageField[1]} Damage Field`, side: 'opponents', remainingActions: null, baseDurationSeconds: 50 } });
  const terrain = description.match(/Turns the field of play.s terrain into (EX )?([A-Za-z]+ Terrain)/i);
  if (terrain) {
    const effect = { kind: 'apply-field' as const, field: { kind: 'terrain' as const, id: terrain[2]!, side: 'allies' as const,
      remainingActions: null, variant: terrain[1] ? 'ex' as const : 'normal' as const, baseDurationSeconds: 50 } };
    if (/terrain into .+? the first time this attack move is successful each battle/i.test(description)) firstUseEffects.push(effect);
    else effects.push(effect);
  }
  const userAttack = description.match(/Raises the user.s Attack by (\w+) stat ranks?/i);
  if (userAttack) effects.push({ kind: 'raise-stat', stat: 'attack', ranks: count(userAttack[1]!), target: 'self' });
  const userSpecialAttack = description.match(/Raises the user.s Sp\.\s*Atk by (\w+) stat ranks?/i);
  if (userSpecialAttack) effects.push({ kind: 'raise-stat', stat: 'specialAttack', ranks: count(userSpecialAttack[1]!), target: 'self' });
  const userCritical = description.match(/Raises the user.s critical-hit rate by (\w+) stat ranks?/i);
  if (userCritical) effects.push({ kind: 'raise-stat', stat: 'criticalRate', ranks: count(userCritical[1]!), target: 'self' });
  const allyTarget = targetPairId ? { pairId: targetPairId } as const : 'self' as const;
  const allAlliesAttackSpecial = description.match(/Raises the Attack and Sp\.\s*Atk of all allied sync pairs by (\w+) stat ranks?/i);
  if (allAlliesAttackSpecial) {
    const ranks = count(allAlliesAttackSpecial[1]!);
    effects.push({ kind: 'raise-stat', stat: 'attack', ranks, target: 'all-allies' });
    effects.push({ kind: 'raise-stat', stat: 'specialAttack', ranks, target: 'all-allies' });
  }
  const allyAttack = description.match(/Raises an ally.s Attack by (\w+) stat ranks?/i);
  if (allyAttack) effects.push({ kind: 'raise-stat', stat: 'attack', ranks: count(allyAttack[1]!), target: allyTarget });
  const allySpecialAttack = description.match(/Raises an ally.s Sp\.\s*Atk by (\w+) stat ranks?/i);
  if (allySpecialAttack) effects.push({ kind: 'raise-stat', stat: 'specialAttack', ranks: count(allySpecialAttack[1]!), target: allyTarget });
  const allyCritical = description.match(/Raises an ally.s critical-hit rate by (\w+) stat ranks?/i);
  if (allyCritical) effects.push({ kind: 'raise-stat', stat: 'criticalRate', ranks: count(allyCritical[1]!), target: allyTarget });
  const selfRebuff = description.match(/Raises the user.s (\w+) Type Rebuff by (\w+) ranks?/i);
  if (selfRebuff) effects.push({ kind: 'raise-type-rebuff', typeId: move.typeId, ranks: count(selfRebuff[2]!), target: 'self' });
  const requiresPriorActions = /Activation Condition:\s*When the user uses any move once/i.test(description) ? 1 : undefined;
  const fieldActivation = description.match(/Activation Condition:\s*When an? (\w+) Circle is applied/i);
  const variableGauge = description.match(/Uses a maximum of (\w+)\s*slots of the user.s move gauge[\s\S]*?raises the critical-hit rate of all allied sync pairs[\s\S]*?zero to (\w+) stat ranks?/i);
  return {
    id: targetPairId ? `${move.id}@${targetPairId}` : String(move.id), label: move.name, moveName: move.name, actorPairId,
    ...(targetPairId ? { targetPairId } : {}),
    kind: move.group === 'Sync' ? 'sync' : move.category === 'Status' && move.typeId === 0 ? 'trainer-move' : 'move',
    targetsOpponents: move.target === 'OpponentSingle' || move.target === 'OpponentAll',
    ...(move.group !== 'Sync' && move.category === 'Status' && move.typeId !== 0 ? { pokemonStatusMove: true } : {}),
    // Imported effect-tag bit 25 is Berry (e.g. Lum Berry, move 18501).
    ...(move.group === 'Buddy' ? { buddyMove: true } : {}),
    moveTarget: move.target,
    typeId: move.typeId,
    ...(multistrikeOf(move) ? { multistrike: multistrikeOf(move)! } : {}),
    // Bit 2 is Quick Move: cross-checked against Bulbapedia's move list (Quick Attack, Fly, Phantom Force … tagged; Ice Shard not).
    effectTags: [...(String(move.tags) === 'Berry' || ((Number(move.tags) & 33554432) !== 0) ? ['Berry'] : []),
      ...(String(move.tags) === 'QuickMove' || ((Number(move.tags) & 4) !== 0) ? ['QuickMove'] : []),
      // Shadow Force: "The user takes on a shadow presence" (Super Shadow reacts to it).
      ...(/takes on a shadow presence/i.test(description) ? ['ShadowPresence'] : [])],
    gaugeCost: move.gauge,
    ...(variableGauge ? { variableGauge: { minimum: 0, maximum: count(variableGauge[1]!), scaledEffects: [{
      kind: 'raise-stat' as const, stat: 'criticalRate' as const, ranksPerGauge: count(variableGauge[2]!) / count(variableGauge[1]!), target: 'all-allies' as const,
    }] } } : {}),
    ...(move.category === 'Physical' ? { damageCategory: 'physical' as const }
      : move.category === 'Special' ? { damageCategory: 'special' as const } : {}),
    ...(move.uses > 0 ? { maximumUses: move.uses } : {}),
    ...(firstUseEffects.length ? { firstUseEffects } : {}),
    ...(requiresPriorActions ? { requiresPriorActions } : {}),
    ...(fieldActivation ? { requiresFieldPrefix: `${fieldActivation[1]} Circle` } : {}),
    ...(/successful hits with this attack become critical hits/i.test(description) ? { guaranteedCritical: true } : {}),
    effects,
  };
}

