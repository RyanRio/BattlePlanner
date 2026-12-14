import { createHash } from 'node:crypto';
import type { StructuredPair } from '../domain/structured-pair.js';
import type { TypedMechanic } from '../domain/mechanics.js';
import { mechanicDamagePriority, damagePriorityOrder, type DamagePriority } from './mechanic-priority.js';
import { damageScopeExclusion, type DamageScopeExclusion } from './damage-scope.js';

export interface ChallengeSelection {
  id: string;
  name: string;
  significantPairs: Array<{ pairId: string; label: string; category: string; leaderName: string }>;
}
export interface PassiveRecord {
  id: number; name: string; description: string; childIds: number[]; mechanics: TypedMechanic[];
}
export interface MechanicsCatalog {
  passives: PassiveRecord[];
  gridAbilities: Array<{ abilityId: string; mechanic: TypedMechanic }>;
}
export interface MechanicFamily {
  id: string;
  memberFamilies?: MechanicFamily[];
  excludedPassives?: DamageScopeExclusion[];
  parentContexts?: Array<{ passiveId: number; referencedChildId: number; parent: PassiveRecord;
    siblings: PassiveRecord[]; pairId: string; pairName: string; source: string }>;
  pattern: string;
  passives: PassiveRecord[];
  pairs: Array<{ id: string; trackerPairId: string; name: string; categories: string[]; leaders: string[] }>;
  sources: string[];
  damagePriority?: DamagePriority;
  priorityReason?: string;
}
export interface MechanicsQueue {
  schemaVersion: 1;
  challenge: { id: string; name: string };
  selectedPairCount: number;
  matchedPairCount: number;
  unmatchedPairs: ChallengeSelection['significantPairs'];
  missingPassiveIds: number[];
  families: MechanicFamily[];
  excludedPassives?: DamageScopeExclusion[];
}

// Group rank variants, retaining full source descriptions for the worker to distinguish clauses.
export function familyPattern(description: string, name: string): string {
  return (description.trim() || name).toLowerCase().replace(/[’�]/g, "'")
    .replace(/\b\d+(?:\.\d+)?\b/g, '#')
    .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\b/g, '#')
    .replace(/\branks\b/g, 'rank')
    .replace(/\s+/g, ' ').trim();
}

/** Recover an attempt's source family after catalog regeneration marks its decoder supported.
 * This affects scheduling only and never changes the real catalog or its supported status. */
export function restoreAttemptFamily(challenge: ChallengeSelection, pairs: StructuredPair[],
  catalog: MechanicsCatalog, familyId: string): MechanicFamily | undefined {
  const schedulingCatalog: MechanicsCatalog = { ...catalog, passives: catalog.passives.map((record) => {
    const id = createHash('sha256').update(familyPattern(record.description, record.name)).digest('hex').slice(0, 16);
    return id === familyId ? { ...record, mechanics: [...record.mechanics,
      { kind: 'unsupported' as const, sourceId: String(record.id), reason: 'Saved attempt awaits verification' }] } : record;
  }) };
  const family = buildMechanicsQueue(challenge, pairs, schedulingCatalog).families.find((candidate) => candidate.id === familyId);
  if (!family) return undefined;
  // Keep the actual source records, not the temporary scheduling markers, in worker prompts.
  return { ...family, passives: family.passives.map((record) => catalog.passives.find((source) => source.id === record.id)!) };
}

export function buildMechanicsQueue(
  challenge: ChallengeSelection, pairs: StructuredPair[], catalog: MechanicsCatalog,
): MechanicsQueue {
  if (!challenge.id || !challenge.name || !challenge.significantPairs.length) {
    throw new Error('The current challenge must have an ID, name, and curated relevant pairs.');
  }
  const selected = new Map<string, ChallengeSelection['significantPairs']>();
  for (const entry of challenge.significantPairs) {
    if (!entry.pairId || !entry.category) throw new Error('Malformed challenge pair selection.');
    selected.set(entry.pairId, [...(selected.get(entry.pairId) ?? []), entry]);
  }
  const records = new Map(catalog.passives.map((record) => [record.id, record]));
  const abilities = new Map(catalog.gridAbilities.map((record) => [record.abilityId, record.mechanic]));
  const matched = new Set<string>();
  const missing = new Set<number>();
  const families = new Map<string, MechanicFamily>();
  const excluded = new Map<number, DamageScopeExclusion>();
  for (const pair of pairs) {
    const entries = selected.get(pair.trackerPairId);
    if (!entries) continue;
    matched.add(pair.trackerPairId);
    const pairUsage = { id: pair.id, trackerPairId: pair.trackerPairId, name: pair.displayName,
      categories: [...new Set(entries.map((entry) => entry.category))].sort(),
      leaders: [...new Set(entries.map((entry) => entry.leaderName).filter(Boolean))].sort() };
    const visit = (id: number, source: string, ancestors = new Set<number>()): void => {
      if (ancestors.has(id)) return;
      const record = records.get(id);
      if (!record) { missing.add(id); return; }
      const exclusion = damageScopeExclusion(record);
      if (exclusion) { excluded.set(id, exclusion); return; }
      const branch = new Set(ancestors).add(id);
      if (record.childIds.length) {
        for (const child of record.childIds) visit(child, source, branch);
      }
      // Compound containers are audited through their children. Preserve mixed partial decodes as work.
      if (!record.mechanics.some((mechanic) => mechanic.kind === 'unsupported')
        || (record.childIds.length && record.mechanics.every((mechanic) => mechanic.kind === 'unsupported'))) return;
      const pattern = familyPattern(record.description, record.name);
      const familyId = createHash('sha256').update(pattern).digest('hex').slice(0, 16);
      const family: MechanicFamily = families.get(familyId) ?? { id: familyId, pattern, passives: [], pairs: [], sources: [] };
      if (!family.passives.some((passive) => passive.id === id)) family.passives.push(record);
      if (!family.pairs.some((usage) => usage.id === pair.id)) family.pairs.push(pairUsage);
      if (!family.sources.includes(source)) family.sources.push(source);
      const path = [...ancestors];
      for (const [index, parentId] of path.entries()) {
        const parent = records.get(parentId)!;
        const referencedChildId = path[index + 1] ?? id;
        const contexts = family.parentContexts ??= [];
        if (!contexts.some((context) => context.passiveId === id && context.parent.id === parentId
          && context.pairId === pair.id && context.source === source)) {
          contexts.push({ passiveId: id, referencedChildId, parent,
            siblings: parent.childIds.filter((child) => child !== referencedChildId)
              .flatMap((child) => records.get(child) ? [records.get(child)!] : []),
            pairId: pair.id, pairName: pair.displayName, source });
        }
      }
      families.set(familyId, family);
    };
    pair.passiveSkillIds.forEach((id) => visit(id, 'base-passive'));
    for (const form of pair.forms ?? []) form.passiveSkillIds.forEach((id) => visit(id, 'base-passive'));
    if (pair.superawakening) {
      visit(pair.superawakening.passiveId, 'superawakening');
      pair.superawakening.passiveSkillIds.forEach((id) => visit(id, 'superawakening'));
    }
    for (const cell of pair.grid) {
      const mechanic = abilities.get(cell.abilityId);
      if (mechanic?.kind === 'passive-reference' || mechanic?.kind === 'additional-move-effect') {
        visit(mechanic.passiveSkillId, 'grid');
      }
    }
  }
  return { schemaVersion: 1, challenge: { id: challenge.id, name: challenge.name },
    excludedPassives: [...excluded.values()],
    selectedPairCount: selected.size, matchedPairCount: matched.size,
    unmatchedPairs: challenge.significantPairs.filter((entry) => !matched.has(entry.pairId)),
    missingPassiveIds: [...missing].sort((a, b) => a - b),
    families: [...families.values()].map((family) => {
      const assessments = family.passives.map((record) => mechanicDamagePriority(record.description || record.name));
      const assessment = assessments.sort((a, b) => damagePriorityOrder[a.priority] - damagePriorityOrder[b.priority])[0]!;
      return { ...family, damagePriority: assessment.priority, priorityReason: assessment.reason };
    }).sort((a, b) => damagePriorityOrder[a.damagePriority] - damagePriorityOrder[b.damagePriority]
      || b.pairs.length - a.pairs.length || a.id.localeCompare(b.id)) };
}
