import { multistrikeOf } from './multistrike.js';
import { readMoveText } from './move-text.js';
import type { PlannerAction } from '../domain/battle-state.js';
import type { StructuredMove } from '../domain/structured-pair.js';

const TAG_BITS = { Heals: 256, Absorbs: 512, Recoil: 2048 } as const;
/** Whether the move has the effect tag, by name or, for moves with several tags, by bit. */
export const hasTag = (move: Pick<StructuredMove, 'tags'>, tag: keyof typeof TAG_BITS): boolean =>
  String(move.tags) === tag || ((Number(move.tags) & TAG_BITS[tag]) !== 0);

export function decodeMoveBattleEffects(move: StructuredMove, actorPairId: string, targetPairId?: string): PlannerAction {
  const description = move.description ?? '';
  const text = readMoveText(move.description, targetPairId ? { pairId: targetPairId } : 'self');
  const requiresPriorActions = /Activation Condition:\s*When the user uses any move once/i.test(description) ? 1 : undefined;
  const fieldActivation = description.match(/Activation Condition:\s*When an? (\w+) Circle is applied/i);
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
      // Read off moves that combine tags: Sitrus Berry = Berry + 256, Matcha Gotcha = 512 + 32, Flare Blitz = 2048 + 32.
      ...(['Heals', 'Absorbs', 'Recoil'] as const).filter((tag) => hasTag(move, tag)),
      // Shadow Force: "The user takes on a shadow presence" (Super Shadow reacts to it).
      ...(/takes on a shadow presence/i.test(description) ? ['ShadowPresence'] : [])],
    gaugeCost: move.gauge,
    ...(text.variableGauge ? { variableGauge: text.variableGauge } : {}),
    ...(move.category === 'Physical' ? { damageCategory: 'physical' as const }
      : move.category === 'Special' ? { damageCategory: 'special' as const } : {}),
    ...(move.uses > 0 ? { maximumUses: move.uses } : {}),
    ...(text.firstUseEffects.length ? { firstUseEffects: text.firstUseEffects } : {}),
    ...(text.inForm ? { formEffects: { form: text.inForm.form, effects: text.inForm.effects, firstUseEffects: text.inForm.firstUseEffects } } : {}),
    ...(text.unread.length ? { unreadText: text.unread } : {}),
    ...(requiresPriorActions ? { requiresPriorActions } : {}),
    ...(fieldActivation ? { requiresFieldPrefix: `${fieldActivation[1]} Circle` } : {}),
    ...(/successful hits with this attack become critical hits/i.test(description) ? { guaranteedCritical: true } : {}),
    effects: text.effects,
  };
}

