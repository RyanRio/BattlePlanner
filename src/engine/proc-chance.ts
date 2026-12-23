import type { TypedMechanic } from '../domain/mechanics.js';
import type { SpecEffect } from '../domain/mechanic-spec.js';

export type ProcEffectKind = 'stat-lowering' | 'interference';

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
export function moveStatDropMultiplier(moveId: number, mechanics: readonly TypedMechanic[]): number {
  return mechanics.reduce((product, m) => m.kind === 'spec-rule' && m.rule.kind === 'modifier' && m.rule.modifier.kind === 'move-stat-drop-multiplier'
    && (m.rule.modifier.moveId === undefined || m.rule.modifier.moveId === moveId) ? product * m.rule.modifier.multiplier : product, 1);
}

/** Which boostable kind a passive proc's effects are (null when mixed or not boostable). */
export function procEffectKind(effects: readonly SpecEffect<number>[]): ProcEffectKind | null {
  const kindOf = (e: SpecEffect<number>): ProcEffectKind | null => e.kind === 'lower-opponent-stat' ? 'stat-lowering'
    : e.kind === 'inflict-opponent-condition' && e.condition !== 'restrained' ? 'interference'
    : e.kind === 'choose-one' ? same(e.options.map(kindOf)) : e.kind === 'all-of' ? same(e.effects.map(kindOf)) : null;
  const same = (kinds: Array<ProcEffectKind | null>) => kinds.length && kinds.every((k) => k && k === kinds[0]) ? kinds[0]! : null;
  return same(effects.map(kindOf));
}

export type TargetProtection = 'damage-reduction-passives' | 'damage-reduction-fields' | 'critical-protection' | 'enduring' | 'miss';
/** Enemy protections the pair's attacks get past (Piercing Blows, Working Man's Methods, Piercing Gaze, Unhindered, …). */
export function targetProtectionBypasses(mechanics: readonly TypedMechanic[]): Set<TargetProtection> {
  return new Set(mechanics.flatMap((m) => m.kind === 'spec-rule' && m.rule.kind === 'modifier' && m.rule.modifier.kind === 'bypass-target-protection'
    ? m.rule.modifier.ignores : []));
}
