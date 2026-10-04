import { readFile } from 'node:fs/promises';
import type { TypedMechanic } from '../domain/mechanics.js';
import type { MechanicsLookup } from './scenario.js';

interface MechanicsCatalog {
  passives: Array<{ id: number; childIds: number[]; mechanics: TypedMechanic[] }>;
  gridAbilities: Array<{ abilityId: string; mechanic: TypedMechanic }>;
}

export async function loadMechanicsCatalog(filename: string): Promise<MechanicsLookup> {
  const catalog = JSON.parse(await readFile(filename, 'utf8')) as MechanicsCatalog;
  const records = new Map(catalog.passives.map((passive) => [passive.id, passive]));
  const resolved = new Map<number, TypedMechanic[]>();
  const resolvePassive = (id: number, visiting = new Set<number>()): TypedMechanic[] => {
    if (resolved.has(id)) return resolved.get(id)!;
    if (visiting.has(id)) return [];
    const record = records.get(id);
    if (!record) return [];
    const branch = new Set(visiting).add(id);
    const supported = record.mechanics.filter((mechanic) => mechanic.kind !== 'unsupported');
    const mechanics = supported.length ? supported
      : record.childIds.length ? record.childIds.flatMap((childId) => resolvePassive(childId, branch))
        : record.mechanics;
    resolved.set(id, mechanics);
    return mechanics;
  };
  for (const id of records.keys()) resolvePassive(id);
  return {
    passives: resolved,
    gridAbilities: new Map(catalog.gridAbilities.map((ability) => [ability.abilityId, ability.mechanic])),
  };
}
