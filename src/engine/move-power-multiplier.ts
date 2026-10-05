import type { TypedMechanic } from '../domain/mechanics.js';

/** Separate from the additive power-passive group (PoMaTools GaugeCost logic). */
export function resolveMovePowerMultiplier(mechanics: readonly TypedMechanic[], isSync: boolean, typeId?: number, isMax = false): number {
  let result = 1;
  for (const mechanic of mechanics) {
    if (mechanic.kind === 'entry-type-move-multiplier') {
      if (!Number.isInteger(mechanic.typeId) || mechanic.typeId < 1 || mechanic.typeId > 18
        || !Number.isFinite(mechanic.multiplier) || mechanic.multiplier <= 0) throw new Error('Invalid entry type multiplier.');
      // Scenario evaluation begins after battle entry; replay uses the same build mechanics.
      if (!isSync && !isMax && mechanic.typeId === typeId) result *= mechanic.multiplier;
      continue;
    }
    if (mechanic.kind !== 'move-power-multiplier') continue;
    if (!Number.isFinite(mechanic.multiplier) || mechanic.multiplier <= 0) {
      throw new Error('Move power multiplier must be finite and positive.');
    }
    if (!isSync) result *= mechanic.multiplier;
  }
  return result;
}
