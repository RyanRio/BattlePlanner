import { createHash } from 'node:crypto';
import type { MechanicFamily } from './mechanics-queue.js';

/** Keep queue priority order and verify a multi-family patch as one atomic unit. */
export function groupMechanicFamilies(families: MechanicFamily[], size: number): MechanicFamily[] {
  if (!Number.isSafeInteger(size) || size < 1) throw new Error('families-per-prompt must be a positive integer.');
  const groups: MechanicFamily[] = [];
  for (let offset = 0; offset < families.length; offset += size) {
    const members = families.slice(offset, offset + size);
    if (members.length === 1) { groups.push(members[0]!); continue; }
    const ids = members.map((family) => family.id).sort();
    const pairs = new Map<string, MechanicFamily['pairs'][number]>();
    for (const family of members) for (const pair of family.pairs) {
      const previous = pairs.get(pair.id);
      pairs.set(pair.id, { ...pair,
        categories: [...new Set([...(previous?.categories ?? []), ...pair.categories])].sort(),
        leaders: [...new Set([...(previous?.leaders ?? []), ...pair.leaders])].sort() });
    }
    groups.push({
      id: `group-${createHash('sha256').update(JSON.stringify(ids)).digest('hex').slice(0, 16)}`,
      pattern: `${members.length} mechanic families`, memberFamilies: members,
      parentContexts: members.flatMap((family) => family.parentContexts ?? []),
      passives: [...new Map(members.flatMap((family) => family.passives).map((passive) => [passive.id, passive])).values()],
      pairs: [...pairs.values()], sources: [...new Set(members.flatMap((family) => family.sources))],
      ...(members[0]!.damagePriority ? { damagePriority: members[0]!.damagePriority } : {}),
    });
  }
  return groups;
}

export function mechanicTaskIds(family: MechanicFamily): string[] {
  return family.memberFamilies?.map((member) => member.id) ?? [family.id];
}
