import type { TypedMechanic } from '../domain/mechanics.js';
import type { SpecEffect } from '../domain/mechanic-spec.js';
import { POKEMON_TYPES } from '../domain/pokemon-types.js';

export type ProcEffectKind = 'stat-lowering' | 'stat-raising' | 'interference' | 'status';

/**
 * Chance of an additional effect of the user's moves, sync moves or passive procs after "Raises the chance of …"
 * passives (On a Roll, Aggravation): base × (1 + the sum of each source's rank), capped at 100%; a `certain` source
 * (The Bridge Between Pokémon and Humans) makes it 100%. User-confirmed, December 2026.
 */
export function effectiveProcChance(basePercent: number, kind: ProcEffectKind | null, mechanics: readonly TypedMechanic[]): number {
  if (!kind) return basePercent;
  let bonus = 0;
  for (const m of mechanics) {
    if (m.kind !== 'spec-rule' || m.rule.kind !== 'modifier' || m.rule.modifier.kind !== 'proc-chance-boost' || m.rule.modifier.effects !== kind) continue;
    if (m.rule.modifier.certain) return 100;
    bonus += (m.rule.modifier.multiplier ?? 1) - 1;
  }
  return Math.min(100, basePercent * (1 + bonus));
}

/** Multiplier for stat drops caused by the additional effects of one of the user's moves (The Bridge ×6, Lunge ×3). */
export function moveStatDropMultiplier(moveId: number, mechanics: readonly TypedMechanic[], statusMove = false, targetConditions: readonly string[] = []): number {
  return mechanics.reduce((product, m) => m.kind === 'spec-rule' && m.rule.kind === 'modifier' && m.rule.modifier.kind === 'move-stat-drop-multiplier'
    && (m.rule.modifier.moveId === undefined || m.rule.modifier.moveId === moveId) && (!m.rule.modifier.statusMoves || statusMove)
    && (!m.rule.modifier.targetConditions || targetConditions.some((c) => (m.rule as { modifier: { targetConditions: string[] } }).modifier.targetConditions.includes(c.trim().toLowerCase()))) ? product * m.rule.modifier.multiplier : product, 1);
}

/** "When an ally leaves an opponent poisoned, leaves it badly poisoned instead" is on the team. */
export const upgradesPoison = (mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>): boolean => [...mechanicsByPair.values()]
  .some((mechanics) => mechanics.some((m) => m.kind === 'spec-rule' && m.rule.kind === 'modifier' && m.rule.modifier.kind === 'poison-upgrade'));

/**
 * The type an attack takes from the user's type-changing passives ("Normal-type moves become Fairy-type moves", "changes the type … to that
 * of the target's weakness"), or undefined when it keeps its own.
 */
export function shiftedTypeId(mechanics: readonly TypedMechanic[], attack: { id: number; typeId?: number | undefined; kind: 'move' | 'sync' | 'max' }, weaknessTypeId?: number): number | undefined {
  const idOf = (name: string) => POKEMON_TYPES.find(([, typeName]) => typeName === name)?.[0];
  const own = POKEMON_TYPES.find(([id]) => id === attack.typeId)?.[1];
  // The narrower change comes first: Hilbert & Genesect's Normal moves become Bug moves, except against the weaknesses its other passive names.
  for (const m of mechanics) {
    if (m.kind !== 'spec-rule' || m.rule.kind !== 'modifier' || m.rule.modifier.kind !== 'move-type-to-weakness') continue;
    const { moveIds, types } = m.rule.modifier;
    if (attack.kind === 'move' && weaknessTypeId !== undefined && (!moveIds || moveIds.includes(attack.id))
      && (!types || types.some((name) => idOf(name) === weaknessTypeId))) return weaknessTypeId;
  }
  for (const m of mechanics) {
    if (m.kind !== 'spec-rule' || m.rule.kind !== 'modifier') continue;
    const change = m.rule.modifier;
    if (change.kind === 'move-type-change' && (change.from === own || change.sync && attack.kind === 'sync')) {
      const to = idOf(change.to);
      if (to === undefined) throw new Error(`Unknown type ${change.to} in move-type-change.`);
      return to;
    }
  }
  return undefined;
}

/** Which boostable kind a passive proc's effects are (null when mixed or not boostable). */
export function procEffectKind(effects: readonly SpecEffect<number>[]): ProcEffectKind | null {
  const kindOf = (e: SpecEffect<number>): ProcEffectKind | null => e.kind === 'lower-opponent-stat' ? 'stat-lowering'
    : e.kind === 'inflict-opponent-condition' && e.condition !== 'restrained'
      ? ['flinching', 'confused', 'trapped'].includes(e.condition) ? 'interference' : 'status'
    : e.kind === 'choose-one' ? same(e.options.map(kindOf)) : e.kind === 'all-of' ? same(e.effects.map(kindOf)) : null;
  const same = (kinds: Array<ProcEffectKind | null>) => kinds.length && kinds.every((k) => k && k === kinds[0]) ? kinds[0]! : null;
  return same(effects.map(kindOf));
}

export type TargetProtection = 'damage-reduction-passives' | 'damage-reduction-fields' | 'critical-protection' | 'enduring' | 'miss';
/** Enemy protections the pair's attacks get past (Piercing Blows, Working Man's Methods, Piercing Gaze, Unhindered, …), and those the move's own text ignores (Sunsteel Strike). */
export function targetProtectionBypasses(mechanics: readonly TypedMechanic[], moveText?: string | null): Set<TargetProtection> {
  const own: TargetProtection[] = [
    ...(/Ignores passive skills that would reduce the damage of this attack\./.test(moveText ?? '') ? ['damage-reduction-passives' as const] : []),
    ...(/Ignores passive skills that would protect the target against a critical hit\./.test(moveText ?? '') ? ['critical-protection' as const] : [])];
  return new Set([...own, ...mechanics.flatMap((m) => m.kind === 'spec-rule' && m.rule.kind === 'modifier' && m.rule.modifier.kind === 'bypass-target-protection'
    ? m.rule.modifier.ignores : [])]);
}
