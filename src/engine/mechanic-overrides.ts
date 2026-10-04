import type { TypedMechanic } from '../domain/mechanics.js';

export interface MechanicOverrideDocument {
  schemaVersion: 1;
  passives: Record<string, TypedMechanic[]>;
}

const KINDS = new Set<TypedMechanic['kind']>([
  'stat-add', 'move-power-add', 'move-accuracy-add', 'learn-move', 'passive-reference', 'additional-move-effect',
  'damage-boost', 'team-scaled-damage-boost', 'type-rebuff-change', 'guaranteed-critical',
  'team-scaled-countdown-reduction', 'countdown-reduction', 'entry-next', 'entry-type-rebuff', 'entry-team-stat',
  'entry-field', 'move-success-team-stat', 'field-triggered-next', 'field-duration-extension',
  'ally-targeted-super-effective-next', 'ally-attack-next', 'team-sync-follow-up',
  'circle-applies-damage-reduction', 'unsupported',
]);

export const emptyMechanicOverrides = (): MechanicOverrideDocument => ({ schemaVersion: 1, passives: {} });

export function parseMechanicList(value: string): TypedMechanic[] {
  const parsed = JSON.parse(value) as unknown;
  if (!Array.isArray(parsed) || parsed.length === 0) throw new Error('A passive override must be a non-empty JSON array.');
  for (const [index, mechanic] of parsed.entries()) {
    if (!mechanic || typeof mechanic !== 'object' || !('kind' in mechanic)
      || typeof mechanic.kind !== 'string' || !KINDS.has(mechanic.kind as TypedMechanic['kind'])) {
      throw new Error(`Mechanic ${index + 1} has an unknown or missing kind.`);
    }
  }
  return parsed as TypedMechanic[];
}

export function parseMechanicOverrides(value: string): MechanicOverrideDocument {
  const parsed = JSON.parse(value) as Partial<MechanicOverrideDocument>;
  if (parsed.schemaVersion !== 1 || !parsed.passives || typeof parsed.passives !== 'object') {
    throw new Error('Unsupported mechanic override document.');
  }
  for (const [id, mechanics] of Object.entries(parsed.passives)) {
    if (!/^\d+$/.test(id)) throw new Error(`Invalid passive id ${id}.`);
    parseMechanicList(JSON.stringify(mechanics));
  }
  return parsed as MechanicOverrideDocument;
}

export function applyMechanicOverrides(
  base: ReadonlyMap<number, TypedMechanic[]>,
  overrides: MechanicOverrideDocument,
): Map<number, TypedMechanic[]> {
  const result = new Map(base);
  for (const [id, mechanics] of Object.entries(overrides.passives)) result.set(Number(id), structuredClone(mechanics));
  return result;
}
