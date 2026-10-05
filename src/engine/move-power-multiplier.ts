import type { TypedMechanic } from '../domain/mechanics.js';

/** Separate from the additive power-passive group (PoMaTools GaugeCost logic). */
export function resolveMovePowerMultiplier(mechanics: readonly TypedMechanic[], isSync: boolean): number {
  let result = 1;
  for (const mechanic of mechanics) {
    if (mechanic.kind !== 'move-power-multiplier') continue;
    if (!Number.isFinite(mechanic.multiplier) || mechanic.multiplier <= 0) {
      throw new Error('Move power multiplier must be finite and positive.');
    }
    if (!isSync) result *= mechanic.multiplier;
  }
  return result;
}
