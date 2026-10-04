export const LUCKY_SKILLS = [
  { id: 13016403, name: 'Super Powered 3' },
] as const;

export const luckySkillName = (id: number | null | undefined): string =>
  id ? LUCKY_SKILLS.find((skill) => skill.id === id)?.name ?? `Lucky Skill ${id}` : 'None';
