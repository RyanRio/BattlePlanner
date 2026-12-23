export const DAMAGE_ROLLS = [0.90, 0.91, 0.92, 0.93, 0.94, 0.95, 0.96, 0.97, 0.98, 0.99, 1] as const;
export const GENERAL_RANK_MULTIPLIERS = [0.55, 0.58, 0.62, 0.66, 0.71, 0.8, 1, 1.25, 1.4, 1.5, 1.6, 1.7, 1.8] as const;

export interface DamageInput {
  basePower: number;
  moveLevel: 1 | 2 | 3 | 4 | 5;
  /** Superawakening's percentage points, added to the move-level bonus (e.g. 40 at 5/5 makes 160% of base power). */
  superawakeningPowerPercent?: number;
  /** Multipliers on the move-level power itself, applied in order before grid power is added. */
  basePowerMultipliers?: Array<{ label: string; value: number; round: 'floor' | 'ceil' }>;
  gridPower: number;
  additivePowerBoosts: Array<{ label: string; value: number }>;
  conditionalMoveMultiplier: number;
  attackStat: number;
  attackRank: number;
  additiveAttack: number;
  additiveAttackSources?: Array<{ label: string; value: number }>;
  attackStatMultipliers: Array<{ label: string; value: number }>;
  defenseStat: number;
  defenseRank: number;
  defenseStatReductionMitigation?: number;
  critical: boolean;
  environmentMultipliers: Array<{ label: string; value: number }>;
  gearDamageMultiplier: number;
  /** What makes up the gear damage multiplier (e.g. gear-set effects that applied); shown in the trace. */
  gearDamageSources?: string[];
}

export interface DamageTraceStep {
  label: string;
  operation: string;
  input: number;
  output: number;
}

export interface DamageResult {
  movePower: number;
  attack: number;
  defense: number;
  environmentMultiplier: number;
  rolls: Array<{ roll: number; damage: number }>;
  trace: DamageTraceStep[];
}

const rankMultiplier = (rank: number): number => GENERAL_RANK_MULTIPLIERS[Math.max(0, Math.min(12, Math.trunc(rank) + 6))]!;

export function mitigatedRankMultiplier(rank: number, mitigation = 0): number {
  const normal = rankMultiplier(rank);
  return rank < 0 ? 1 - (1 - normal) * (1 - Math.max(0, Math.min(1, mitigation))) : normal;
}

export function powerAtMoveLevel(basePower: number, moveLevel: 1 | 2 | 3 | 4 | 5, superawakeningPercent = 0): number {
  if (superawakeningPercent) return Math.floor(basePower * (100 + (moveLevel - 1) * 5 + superawakeningPercent) / 100);
  return Math.floor(basePower + Math.floor(basePower * (moveLevel - 1) * 5 / 100));
}

export function calculateDamage(input: DamageInput): DamageResult {
  const trace: DamageTraceStep[] = [];
  const superawakeningPercent = input.superawakeningPowerPercent ?? 0;
  let movePower = powerAtMoveLevel(input.basePower, input.moveLevel, superawakeningPercent);
  trace.push({ label: 'Move-level power', operation: superawakeningPercent
    ? `floor(base × ${100 + (input.moveLevel - 1) * 5 + superawakeningPercent}%), Superawakening +${superawakeningPercent}%`
    : `floor(base + floor(base × ${(input.moveLevel - 1) * 5}%))`, input: input.basePower, output: movePower });
  for (const multiplier of input.basePowerMultipliers ?? []) {
    const before = movePower;
    const exact = movePower * multiplier.value;
    // 1e-9 absorbs floating-point noise at whole numbers.
    movePower = multiplier.round === 'ceil' ? Math.ceil(exact - 1e-9) : Math.floor(exact + 1e-9);
    trace.push({ label: multiplier.label, operation: `${multiplier.round}(power × ${multiplier.value})`, input: before, output: movePower });
  }
  const beforeGrid = movePower;
  movePower += input.gridPower;
  trace.push({ label: 'Grid power', operation: `+ ${input.gridPower}`, input: beforeGrid, output: movePower });
  const additiveBoost = input.additivePowerBoosts.reduce((sum, boost) => sum + boost.value, 0);
  const beforeAdditive = movePower;
  const boostedPower = movePower * (1 + additiveBoost);
  // Decimal coefficients can land a few floating-point ULPs below an integer
  // (250 * (1 + .84), for example). Preserve mathematical flooring there.
  const nearestPower = Math.round(boostedPower);
  const roundingTolerance = 4 * Number.EPSILON * Math.max(1, Math.abs(boostedPower));
  movePower = Math.floor(Math.abs(boostedPower - nearestPower) <= roundingTolerance ? nearestPower : boostedPower);
  trace.push({ label: 'Additive power boosts', operation: `${input.additivePowerBoosts.map((boost) => `${boost.label} +${boost.value * 100}%`).join(' · ') || 'none'}; floor(power × ${1 + additiveBoost})`, input: beforeAdditive, output: movePower });
  const beforeConditional = movePower;
  movePower = Math.floor(movePower * input.conditionalMoveMultiplier);
  trace.push({ label: 'Move multiplier', operation: `floor(power × ${input.conditionalMoveMultiplier})`, input: beforeConditional, output: movePower });

  let attack = input.attackStat + input.additiveAttack;
  trace.push({ label: 'Attack additions', operation: input.additiveAttackSources?.map((source) => `${source.label} +${source.value}`).join(' · ') || `+ ${input.additiveAttack}`, input: input.attackStat, output: attack });
  const beforeRank = attack;
  attack = Math.floor(attack * rankMultiplier(input.attackRank));
  trace.push({ label: 'Attack rank', operation: `floor(stat × ${rankMultiplier(input.attackRank)})`, input: beforeRank, output: attack });
  for (const multiplier of input.attackStatMultipliers) {
    const before = attack;
    attack = Math.floor(attack * multiplier.value);
    trace.push({ label: multiplier.label, operation: `floor(stat × ${multiplier.value})`, input: before, output: attack });
  }

  const effectiveDefenseRank = input.critical && input.defenseRank > 0 ? 0 : input.defenseRank;
  const defenseMultiplier = mitigatedRankMultiplier(effectiveDefenseRank, input.defenseStatReductionMitigation);
  const defense = Math.floor(input.defenseStat * defenseMultiplier);
  trace.push({ label: 'Defense rank', operation: `floor(stat × ${defenseMultiplier})`, input: input.defenseStat, output: defense });
  const environmentMultiplier = input.environmentMultipliers.reduce((product, modifier) => product * modifier.value, 1);
  trace.push({ label: 'Environment', operation: input.environmentMultipliers.map((modifier) => `${modifier.label} ×${modifier.value}`).join(' · ') || 'none', input: 1, output: environmentMultiplier });
  trace.push({ label: 'Gear damage', operation: `× ${input.gearDamageMultiplier}${input.gearDamageSources?.length ? ` (${input.gearDamageSources.join(' + ')})` : ''}`,
    input: 1, output: input.gearDamageMultiplier });
  const rolls = DAMAGE_ROLLS.map((roll) => ({
    roll,
    damage: Math.floor(movePower * (attack * 0.5 / defense * environmentMultiplier * input.gearDamageMultiplier * roll)),
  }));
  trace.push({
    label: 'Damage range',
    operation: 'floor(power × (attack × 0.5 ÷ defense) × environment × gear × roll)',
    input: 0.9,
    output: rolls[0]!.damage,
  });
  return { movePower, attack, defense, environmentMultiplier, rolls, trace };
}
