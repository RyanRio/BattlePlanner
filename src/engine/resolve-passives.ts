import type { TypedMechanic } from '../domain/mechanics.js';

const IGNORED = new Set<TypedMechanic['kind']>(['ignored-healing', 'ignored-passive']);

/**
 * A compound passive's text decoder often recognises only some of its clauses ("Raises Sp. Atk by six … successful hits
 * become critical hits" → critical hits only), while each clause also has a passive of its own. So the clauses add to what
 * the parent decoded: a kind found in both comes from the clauses. Two exceptions:
 * - a parent with spec rules, or one the simulation ignores, was decided as a whole and is kept as it is;
 * - a clause that stays unsupported is reported only when the parent has nothing the clauses lack, because otherwise the
 *   parent's own decoder read that clause from the full text.
 */
function mergeCompound(own: TypedMechanic[], children: TypedMechanic[]): TypedMechanic[] {
  const supported = own.filter((mechanic) => mechanic.kind !== 'unsupported');
  if (!children.length) return supported.length ? supported : own;
  if (!supported.length) return children;
  if (supported.some((mechanic) => mechanic.kind === 'spec-rule') || supported.every((mechanic) => IGNORED.has(mechanic.kind))) return supported;
  const fromChildren = children.filter((mechanic) => mechanic.kind !== 'unsupported');
  const childKinds = new Set(fromChildren.map((mechanic) => mechanic.kind));
  const parentOnly = supported.filter((mechanic) => !childKinds.has(mechanic.kind));
  return [...parentOnly, ...fromChildren, ...(parentOnly.length ? [] : children.filter((mechanic) => mechanic.kind === 'unsupported'))];
}

/** Shared by the browser and Node loader so compound support means the same thing. */
export function resolvePassiveMechanics(passives: Array<{ id: number; childIds?: number[]; mechanics: TypedMechanic[] }>): Map<number, TypedMechanic[]> {
  const records = new Map(passives.map((record) => [record.id, record]));
  const resolved = new Map<number, TypedMechanic[]>();
  const visit = (id: number, visiting = new Set<number>()): TypedMechanic[] => {
    if (resolved.has(id)) return resolved.get(id)!;
    if (visiting.has(id)) return [{ kind: 'unsupported', sourceId: String(id), reason: 'Cyclic passive reference' }];
    const record = records.get(id);
    if (!record) return [{ kind: 'unsupported', sourceId: String(id), reason: 'Missing passive record' }];
    const children = (record.childIds ?? []).flatMap((child) => visit(child, new Set(visiting).add(id)));
    const mechanics = mergeCompound(record.mechanics, children);
    resolved.set(id, mechanics);
    return mechanics;
  };
  for (const id of records.keys()) visit(id);
  return resolved;
}
