import type { StructuredPair } from '../domain/structured-pair.js';
import { TEAM_SKILL_LEVEL } from '../domain/query.js';

export interface TeamSkillBonus {
  hp: number;
  attack: number;
  defense: number;
  specialAttack: number;
  specialDefense: number;
  speed: number;
}

export interface TeamSkillContribution extends TeamSkillBonus {
  pairId: string;
  pairName: string;
  themeId: number;
  theme: string;
  conditionalMoveType: string | null;
}

export interface TeamSkillResolution {
  level: typeof TEAM_SKILL_LEVEL;
  activeThemes: Array<{ themeId: number; theme: string; pairCount: number }>;
  bonus: TeamSkillBonus;
  contributions: TeamSkillContribution[];
}

const zeroBonus = (): TeamSkillBonus => ({ hp: 0, attack: 0, defense: 0, specialAttack: 0, specialDefense: 0, speed: 0 });

function pairBonus(roleId: number, group: StructuredPair['teamSkills'][number]['group']): TeamSkillBonus {
  const bonus = zeroBonus();
  const level = TEAM_SKILL_LEVEL;
  const kind = roleId <= 1 ? 'strike' : roleId === 2 ? 'support' : roleId === 4 ? 'sprint' : roleId === 5 ? 'field' : 'tech';
  if (group === 'type') {
    if (kind === 'strike') bonus.attack = bonus.specialAttack = 10 + 5 * level;
    if (kind === 'support') bonus.hp = 20 + 10 * level;
    if (kind === 'tech') { bonus.hp = 8 + 4 * level; bonus.attack = bonus.specialAttack = 8 + 4 * level; }
    if (kind === 'sprint') { bonus.attack = bonus.specialAttack = 8 + 4 * level; bonus.speed = 8 + 4 * level; }
    if (kind === 'field') { bonus.hp = 8 + 4 * level; bonus.speed = 8 + 4 * level; }
  } else if (group === 'category') {
    if (kind === 'strike') bonus.attack = bonus.specialAttack = 2 * level;
    if (kind === 'support') bonus.hp = 1 + 3 * level;
    if (kind === 'tech') { bonus.hp = -1 + 2 * level; bonus.attack = bonus.specialAttack = level; }
    if (kind === 'sprint') { bonus.attack = bonus.specialAttack = level; bonus.speed = -1 + 2 * level; }
    if (kind === 'field') { bonus.hp = -1 + 2 * level; bonus.speed = -1 + 2 * level; }
  } else {
    if (kind === 'strike') bonus.attack = bonus.specialAttack = 1 + 2 * level;
    if (kind === 'support') bonus.hp = 3 + 3 * level;
    if (kind === 'tech') { bonus.hp = 2 * level; bonus.attack = bonus.specialAttack = 1 + level; }
    if (kind === 'sprint') { bonus.attack = bonus.specialAttack = 1 + level; bonus.speed = 2 * level; }
    if (kind === 'field') { bonus.hp = 2 * level; bonus.speed = 2 * level; }
  }
  return bonus;
}

function add(target: TeamSkillBonus, source: TeamSkillBonus): void {
  for (const key of Object.keys(target) as Array<keyof TeamSkillBonus>) target[key] += source[key];
}

export function resolveTeamSkills(team: StructuredPair[], attackingMoveType: string): TeamSkillResolution {
  const counts = new Map<number, { theme: string; pairIds: Set<string> }>();
  for (const pair of team) for (const skill of pair.teamSkills) {
    const current = counts.get(skill.themeId) ?? { theme: skill.theme, pairIds: new Set<string>() };
    current.pairIds.add(pair.id);
    counts.set(skill.themeId, current);
  }
  const activeIds = new Set([...counts].filter(([, value]) => value.pairIds.size >= 2).map(([themeId]) => themeId));
  const contributions: TeamSkillContribution[] = [];
  const bonus = zeroBonus();
  for (const pair of team) for (const skill of pair.teamSkills) {
    if (!activeIds.has(skill.themeId)) continue;
    const stats = pairBonus(pair.roleId, skill.group);
    const conditionalMoveType = skill.group === 'type' ? skill.theme : null;
    if (conditionalMoveType && conditionalMoveType.toLowerCase() !== attackingMoveType.toLowerCase()) {
      stats.attack = 0;
      stats.specialAttack = 0;
    }
    add(bonus, stats);
    contributions.push({
      pairId: pair.id, pairName: pair.displayName, themeId: skill.themeId, theme: skill.theme,
      conditionalMoveType, ...stats,
    });
  }
  return {
    level: TEAM_SKILL_LEVEL,
    activeThemes: [...counts].filter(([, value]) => value.pairIds.size >= 2)
      .map(([themeId, value]) => ({ themeId, theme: value.theme, pairCount: value.pairIds.size })),
    bonus,
    contributions,
  };
}
