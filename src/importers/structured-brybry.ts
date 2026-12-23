import type { Stats } from '../domain/pair.js';
import type { StructuredMove, StructuredPair } from '../domain/structured-pair.js';
import { parameterArray, resolveMoveDescription, type TextResources } from './resolve-text.js';

type JsonRecord = Record<string, unknown>;
export type Dataset = Record<string, JsonRecord[] | Record<string, string>>;

const asRecords = (dataset: Dataset, name: string): JsonRecord[] => dataset[name] as JsonRecord[] ?? [];
const asNames = (dataset: Dataset, name: string): Record<string, string> => dataset[name] as Record<string, string> ?? {};
const numericArray = (value: unknown): number[] => Array.isArray(value) ? value.map(Number) : [];
const valueAt = (values: number[], index: number): number => values[index] ?? values.at(-1) ?? 0;

function buildStats(monster: JsonRecord, index: number): Stats {
  return {
    hp: valueAt(numericArray(monster.hpValues), index),
    attack: valueAt(numericArray(monster.atkValues), index),
    defense: valueAt(numericArray(monster.defValues), index),
    specialAttack: valueAt(numericArray(monster.spaValues), index),
    specialDefense: valueAt(numericArray(monster.spdValues), index),
    speed: valueAt(numericArray(monster.speValues), index),
  };
}

function addPotential(stats: Stats): Stats {
  return {
    hp: stats.hp + 100,
    attack: stats.attack + 40,
    defense: stats.defense + 40,
    specialAttack: stats.specialAttack + 40,
    specialDefense: stats.specialDefense + 40,
    speed: stats.speed + 40,
  };
}

function expandDescriptionParts(template: string | undefined, parts: Record<string, string>): string | null {
  if (!template) return null;
  return template.replace(/\[Name:MoveDescriptionPartsIdTag Idx="(\d+)" \]/g,
    (_match, id: string) => parts[id] ?? `[Unsupported description part ${id}]`).replace(/\s+\n/g, '\n').trim();
}

function nameForTrainer(trainer: JsonRecord, base: JsonRecord, dataset: Dataset): string {
  const verbose = asNames(dataset, 'trainer_verbose_name')[String(trainer.trainerId)];
  if (verbose) return verbose.replaceAll('\n', ' ');
  const names = asNames(dataset, 'trainer_name');
  return (names[String(base.altTrainerNameId)] ?? names[String(base.trainerNameId)]
    ?? asNames(dataset, 'common').base_trainer_name ?? 'Trainer (Scottie/Bettie)').replaceAll('\n', ' ');
}

function mapMove(moveId: number, dataset: Dataset): StructuredMove | null {
  if (!moveId) return null;
  const move = asRecords(dataset, 'Move').find((entry) => Number(entry.moveId) === moveId);
  if (!move) return null;
  const expanded = expandDescriptionParts(asNames(dataset, 'move_description')[String(moveId)], asNames(dataset, 'move_description_parts'));
  const resources: TextResources = {
    digits: asRecords(dataset, 'MoveAndPassiveSkillDigit'),
    numberNames: asNames(dataset, 'passive_skill_and_move_number'),
    tagNames: asNames(dataset, 'tag_name_with_prepositions'),
    moveNames: asNames(dataset, 'move_name'),
    passiveNames: asNames(dataset, 'passive_skill_name'),
    passiveNameParts: asNames(dataset, 'passive_skill_name_parts'),
    passiveDescriptions: asNames(dataset, 'passive_skill_description'),
    passiveDescriptionParts: asNames(dataset, 'passive_skill_description_parts'),
  };
  return {
    id: moveId,
    name: asNames(dataset, 'move_name')[String(moveId)]?.replaceAll('\n', ' ') ?? `Move ${moveId}`,
    description: expanded ? resolveMoveDescription(moveId, expanded, resources) : null,
    category: String(move.category ?? 'Unknown'),
    group: String(move.group ?? 'Unknown'),
    typeId: Number(move.type ?? 0),
    target: String(move.target ?? 'Unknown'),
    gauge: Number(move.gaugeDrain ?? 0),
    basePower: Number(move.power ?? 0),
    accuracy: Number(move.accuracy ?? 0),
    uses: Number(move.uses ?? 0),
    tags: String(move.tags ?? 'none'),
    parameters: parameterArray(moveId, resources.digits),
  };
}

/**
 * Add hand-written ids (config/early-tracker-ids.json, trainer id -> tracker id) for pairs SyncPairsTracker does not list yet.
 * Changes `trackerIds` and returns the trainer ids it added. Throws if the tracker lists the pair under another id, or uses
 * the id for another pair: GVGPlanner's saved teams would point at the wrong pair.
 */
export function addEarlyTrackerIds(trackerIds: Map<string, string>, early: Readonly<Record<string, string>>): string[] {
  const added: string[] = [];
  for (const [trainerId, id] of Object.entries(early)) {
    const listed = trackerIds.get(trainerId);
    if (listed === id) continue;
    if (listed) throw new Error(`Trainer ${trainerId} has early id ${id}, but SyncPairsTracker uses ${listed}. Fix config/early-tracker-ids.json.`);
    if ([...trackerIds.values()].includes(id)) throw new Error(`Early id ${id} (trainer ${trainerId}) already belongs to another pair.`);
    trackerIds.set(trainerId, id);
    added.push(trainerId);
  }
  return added;
}

export function normalizeStructuredPairs(
  dataset: Dataset,
  sourceVersion: string,
  /** SyncPairsTracker canonical id (dexNumber|pokemonNumber, as GVGPlanner uses) by game trainer id. */
  trackerIdsByTrainer: ReadonlyMap<string, string> = new Map(),
): StructuredPair[] {
  const trainers = asRecords(dataset, 'Trainer').filter((trainer) =>
    trainer.scheduleId !== 'NEVER_CHECK_DICTIONARY' && trainer.scheduleId !== 'NEVER' && Number(trainer.scoutMethod) !== 3);
  const trainerBases = asRecords(dataset, 'TrainerBase');
  const monsters = asRecords(dataset, 'Monster');
  const monsterBases = asRecords(dataset, 'MonsterBase');
  const exRoles = asRecords(dataset, 'TrainerExRole');
  const panels = asRecords(dataset, 'AbilityPanel');
  const releaseConditions = asRecords(dataset, 'AbilityReleaseCondition');
  const teamSkillRows = asRecords(dataset, 'TeamSkill');
  const teamSkillTags = asNames(dataset, 'team_skill_tag');
  const monsterNames = asNames(dataset, 'monster_name');

  return trainers.flatMap((trainer): StructuredPair[] => {
    const trainerId = String(trainer.trainerId);
    const trainerBase = trainerBases.find((base) => String(base.id) === String(trainer.trainerBaseId));
    const monster = monsters.find((entry) => String(entry.monsterId) === String(trainer.monsterId));
    if (!trainerBase || !monster) return [];
    const monsterBase = monsterBases.find((base) => Number(base.monsterBaseId) === Number(monster.monsterBaseId));
    if (!monsterBase) return [];
    const trainerName = nameForTrainer(trainer, trainerBase, dataset);
    const pokemonName = monsterNames[String(monsterBase.monsterNameId)] ?? `Monster ${monster.monsterBaseId}`;
    const moveIds = [trainer.move1Id, trainer.move2Id, trainer.move3Id, trainer.move4Id].map(Number).filter(Boolean);
    const progression: Record<keyof Stats, number[]> = {
      hp: numericArray(monster.hpValues), attack: numericArray(monster.atkValues), defense: numericArray(monster.defValues),
      specialAttack: numericArray(monster.spaValues), specialDefense: numericArray(monster.spdValues), speed: numericArray(monster.speValues),
    };
    const teamSkillIds = [1, 2, 3, 4, 5].map((index) => Number(trainer[`teamSkill${index}Id`] ?? 0)).filter(Boolean);
    const teamSkills = teamSkillIds.flatMap((id) => {
      const themeId = Number(teamSkillRows.find((row) => Number(row.teamSkillId) === id && Number(row.teamSkillPropNum) === 1)?.teamSkillPropValue ?? 0);
      if (!themeId) return [];
      const groupNumber = Math.floor(themeId / 10_000);
      return [{
        id,
        themeId,
        theme: teamSkillTags[String(themeId)] ?? `Theme ${themeId}`,
        group: (groupNumber === 2001 ? 'type' : groupNumber < 2004 ? 'category' : 'description') as 'type' | 'category' | 'description',
      }];
    });
    const trainerNumber = String(trainerBase.actorId ?? '').match(/^ch(\d{4})/)?.[1];
    const pokemonNumber = Number(monsterBase.dexNumber).toString().padStart(4, '0');
    const grid = panels.filter((panel) => String(panel.trainerId) === trainerId && Number(panel.version) === 0).map((panel) => {
      const conditions = Array.isArray(panel.conditionIds) ? panel.conditionIds.map(Number) : [];
      const levels = conditions.map((conditionId) => releaseConditions.find((condition) => Number(condition.conditionId) === conditionId))
        .filter((condition) => condition && [6, 7].includes(Number(condition.type))).map((condition) => Number(condition!.parameter));
      return {
        cellId: Number(panel.cellId), abilityId: String(panel.abilityId),
        energyCost: Number(panel.energyCost), orbCost: Number(panel.orbCost), requiredMoveLevel: Math.max(1, ...levels),
        x: Number(panel.x), y: Number(panel.y), z: Number(panel.z),
      };
    });
    return [{
      schemaVersion: 2,
      id: trainerId,
      trainerId,
      // Pair identity comes from SyncPairsTracker itself (matched on the game's trainer id), never derived from names or
      // numbers: an unmatched or ambiguous pair is explicitly unmapped, unless config/early-tracker-ids.json names its id.
      trackerPairId: trackerIdsByTrainer.get(trainerId) ?? `unmapped:${trainerId}`,
      trainerBaseId: Number(trainer.trainerBaseId),
      monsterId: String(trainer.monsterId),
      monsterBaseId: Number(monster.monsterBaseId),
      displayName: `${trainerName} & ${pokemonName}`,
      trainerName,
      pokemonName,
      roleId: Number(trainer.role),
      typeId: Number(trainer.type),
      weaknessTypeId: Number(trainer.weakness),
      rarity: Number(trainer.rarity),
      scheduleId: String(trainer.scheduleId),
      exAvailable: trainer.exScheduleId !== 'NEVER',
      exRoleId: Number(exRoles.find((role) => String(role.trainerId) === trainerId)?.role ?? -1) >= 0
        ? Number(exRoles.find((role) => String(role.trainerId) === trainerId)!.role) : null,
      stats: {
        maxLevel: buildStats(monster, 6),
        maxLevelFiveStarPlus: addPotential(buildStats(monster, 6)),
        rawProgression: progression,
      },
      moves: moveIds.map((id) => mapMove(id, dataset)).filter((move): move is StructuredMove => move !== null),
      syncMove: mapMove(Number(monster.syncMoveId), dataset),
      passiveSkillIds: [1, 2, 3, 4, 5].map((index) => Number(trainer[`passive${index}Id`] ?? 0)).filter(Boolean),
      teamSkillIds,
      teamSkills,
      gridNodeCount: grid.length,
      grid,
      source: { provider: 'brybry-structured', sourceVersion },
    }];
  });
}
