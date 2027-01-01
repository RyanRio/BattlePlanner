import { multistrikeOf } from './multistrike.js';
import { readMoveText, type MoveText } from './move-text.js';
import type { PlannerAction } from '../domain/battle-state.js';
import type { TypedMechanic } from '../domain/mechanics.js';
import type { BattleEventSpec, SpecEffect, TriggerCondition } from '../domain/mechanic-spec.js';
import type { StructuredMove } from '../domain/structured-pair.js';

const TAG_BITS = { Heals: 256, Absorbs: 512, Recoil: 2048 } as const;
/** Whether the move has the effect tag, by name or, for moves with several tags, by bit. */
export const hasTag = (move: Pick<StructuredMove, 'tags'>, tag: keyof typeof TAG_BITS): boolean =>
  String(move.tags) === tag || ((Number(move.tags) & TAG_BITS[tag]) !== 0);

/**
 * The rules of a move's text as triggers of that move. `pairMoves`: the user's moves, for "If the remaining MP for the user's Sunny Day is one
 * or more …"; a rule about a move that isn't among them is reported as unread.
 */
export function moveTextRules(move: Pick<StructuredMove, 'id' | 'group' | 'category' | 'typeId'>, text: MoveText,
  pairMoves: readonly Pick<StructuredMove, 'id' | 'name'>[] = []): { rules: TypedMechanic[]; unread: string[] } {
  const rules: TypedMechanic[] = [], unread: string[] = [];
  const on: BattleEventSpec = move.group === 'Sync' ? { kind: 'sync-used', by: 'self' }
    : move.group === 'Maxmove' ? { kind: 'max-used', by: 'self' }
    : move.category === 'Status' && move.typeId === 0 ? { kind: 'trainer-move-used', by: 'self', moveId: move.id }
    : { kind: 'move-used', by: 'self', moveId: move.id, requiresSuccess: true };
  const plainName = (name: string) => name.replace(/['’]/g, '’').trim().toLowerCase();
  const named = (name: string) => pairMoves.find((candidate) => plainName(candidate.name) === plainName(name));
  for (const [index, rule] of text.rules.entries()) {
    const when: TriggerCondition[] = [...rule.when], effects: SpecEffect<number>[] = [...rule.effects];
    if (rule.mp) {
      const spent = named(rule.mp.move);
      if (!spent) { unread.push(rule.sentence); continue; }
      when.push(rule.mp.count === 'left' ? { kind: 'move-mp-left', moveId: spent.id } : { kind: 'move-mp-is', moveId: spent.id, count: rule.mp.count });
      if (rule.mp.spend) effects.unshift({ kind: 'reduce-mp', moveId: spent.id, amount: rule.mp.spend });
    }
    if (rule.restore) {
      const restored = named(rule.restore.move);
      if (!restored) { unread.push(rule.sentence); continue; }
      effects.push({ kind: 'restore-mp', move: 'move-id', moveId: restored.id, amount: rule.restore.amount });
    }
    rules.push({ kind: 'spec-rule', family: `move ${move.id}`, moveText: true, rule: { kind: 'trigger',
      on: rule.perHit && on.kind === 'move-used' ? { ...on, perHit: true } : on, when,
      ...(rule.chance !== undefined ? { chance: rule.chance } : {}), effects,
      ...(rule.firstUseOnly ? { limit: { perBattle: 1, group: `${move.id}:${index}` } } : {}) } });
  }
  return { rules, unread };
}

export function decodeMoveBattleEffects(move: StructuredMove, actorPairId: string, targetPairId?: string,
  pairMoves?: readonly StructuredMove[]): PlannerAction {
  const description = move.description ?? '';
  const text = readMoveText(move.description, targetPairId ? { pairId: targetPairId } : 'self');
  const own = moveTextRules(move, text, pairMoves), inForm = text.inForm && moveTextRules(move, text.inForm, pairMoves);
  const unread = [...text.unread, ...own.unread];
  const gaugeCut = description.match(/(?:(has Mega Evolved), also )?decreases the amount of move gauge slots needed to use this move by (two|one)(?: when the (?:terrain|zone) is (?:an? )?(\w+ (?:Terrain|Zone)))?\./i);
  const requiresPriorActions = /Activation Condition:\s*When the user uses any move once/i.test(description) ? 1 : undefined;
  const fieldActivation = description.match(/Activation Condition:\s*When an? (\w+) Circle is applied/i);
  return {
    id: targetPairId ? `${move.id}@${targetPairId}` : String(move.id), label: move.name, moveName: move.name, actorPairId,
    ...(targetPairId ? { targetPairId } : {}),
    kind: move.group === 'Sync' ? 'sync' : move.group === 'Maxmove' ? 'max' : move.category === 'Status' && move.typeId === 0 ? 'trainer-move' : 'move',
    targetsOpponents: move.target === 'OpponentSingle' || move.target === 'OpponentAll',
    ...(move.group !== 'Sync' && move.group !== 'Maxmove' && move.category === 'Status' && move.typeId !== 0 ? { pokemonStatusMove: true } : {}),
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
    ...(gaugeCut && (gaugeCut[1] || gaugeCut[3]) ? { gaugeCut: { slots: gaugeCut[2]!.toLowerCase() === 'two' ? 2 : 1, while: gaugeCut[1] ? 'mega' : gaugeCut[3]! } } : {}),
    ...(text.variableGauge ? { variableGauge: text.variableGauge } : {}),
    ...(move.category === 'Physical' ? { damageCategory: 'physical' as const }
      : move.category === 'Special' ? { damageCategory: 'special' as const } : {}),
    ...(move.uses > 0 ? { maximumUses: move.uses } : {}),
    ...(text.firstUseEffects.length ? { firstUseEffects: text.firstUseEffects } : {}),
    ...(text.inForm ? { formEffects: { form: text.inForm.form, effects: text.inForm.effects, firstUseEffects: text.inForm.firstUseEffects,
      ...(inForm!.rules.length ? { textRules: inForm!.rules } : {}) } } : {}),
    ...(own.rules.length ? { textRules: own.rules } : {}),
    ...(unread.length ? { unreadText: unread } : {}),
    ...(requiresPriorActions ? { requiresPriorActions } : {}),
    ...(fieldActivation ? { requiresFieldPrefix: `${fieldActivation[1]} Circle` } : {}),
    ...(/successful hits with this attack become critical hits/i.test(description) ? { guaranteedCritical: true } : {}),
    effects: text.effects,
  };
}

