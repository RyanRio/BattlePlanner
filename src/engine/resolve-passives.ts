import type { TypedMechanic } from '../domain/mechanics.js';

/** Shared by the browser and Node loader so compound support means the same thing. */
export function resolvePassiveMechanics(passives: Array<{ id: number; childIds?: number[]; mechanics: TypedMechanic[] }>): Map<number, TypedMechanic[]> {
  const records = new Map(passives.map((record) => [record.id, record]));
  const resolved = new Map<number, TypedMechanic[]>();
  const visit = (id: number, visiting = new Set<number>()): TypedMechanic[] => {
    if (resolved.has(id)) return resolved.get(id)!;
    if (visiting.has(id)) return [{ kind: 'unsupported', sourceId: String(id), reason: 'Cyclic passive reference' }];
    const record = records.get(id);
    if (!record) return [{ kind: 'unsupported', sourceId: String(id), reason: 'Missing passive record' }];
    const supported = record.mechanics.filter((mechanic) => mechanic.kind !== 'unsupported');
    const mechanics = supported.length ? supported : record.childIds?.length
      ? record.childIds.flatMap((child) => visit(child, new Set(visiting).add(id))) : record.mechanics;
    resolved.set(id, mechanics);
    return mechanics;
  };
  for (const id of records.keys()) visit(id);
  return resolved;
}
