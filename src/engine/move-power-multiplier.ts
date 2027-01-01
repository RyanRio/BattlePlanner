import type { TypedMechanic } from '../domain/mechanics.js';

/** Both groups below, combined. */
export function resolveMovePowerMultiplier(mechanics: readonly TypedMechanic[], isSync: boolean, typeId?: number, isMax = false, moveId?: number): number {
  const { base, type } = resolveMovePowerMultipliers(mechanics, isSync, typeId, isMax, moveId);
  return base * type;
}

/**
 * Separate from the additive power-passive group. `base` (Hit the Gas and similar, PoMaTools GaugeCost logic) multiplies
 * the move-level power before grid power is added; `type` (entry Tera) multiplies after it.
 */
export function resolveMovePowerMultipliers(mechanics: readonly TypedMechanic[], isSync: boolean, typeId?: number,
  isMax = false, moveId?: number): { base: number; type: number } {
  let base = 1;
  let type = 1;
  for (const mechanic of mechanics) {
    if (mechanic.kind === 'entry-type-move-multiplier') {
      if (!Number.isInteger(mechanic.typeId) || mechanic.typeId < 1 || mechanic.typeId > 18
        || !Number.isFinite(mechanic.multiplier) || mechanic.multiplier <= 0) throw new Error('Invalid entry type multiplier.');
      // Scenario evaluation begins after battle entry; replay uses the same build mechanics.
      if (!isSync && !isMax && mechanic.typeId === typeId) type *= mechanic.multiplier;
      continue;
    }
    if (mechanic.kind !== 'move-power-multiplier') continue;
    if (!Number.isFinite(mechanic.multiplier) || mechanic.multiplier <= 0) {
      throw new Error('Move power multiplier must be finite and positive.');
    }
    if (mechanic.moveIds && !(moveId !== undefined && mechanic.moveIds.includes(moveId))) continue;
    if (!isSync && !isMax) base *= mechanic.multiplier;
  }
  return { base, type };
}
