export const LUCKY_SKILLS = [
  { id: 13016403, name: 'Super Powered 3' },
  { id: 17043701, name: 'Supreme Entry' },
  { id: 15010101, name: 'Head Start 1' },
  { id: 15010301, name: 'Adrenaline 1' },
  { id: 13010602, name: 'Critical Strike 2' },
  { id: 13010603, name: 'Critical Strike 3' },
] as const;

export const luckySkillName = (id: number | null | undefined): string =>
  id ? LUCKY_SKILLS.find((skill) => skill.id === id)?.name ?? `Lucky Skill ${id}` : 'None';
