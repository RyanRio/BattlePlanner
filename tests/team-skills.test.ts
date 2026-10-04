import assert from 'node:assert/strict';
import test from 'node:test';
import type { StructuredPair } from '../src/domain/structured-pair.js';
import { resolveTeamSkills } from '../src/engine/team-skills.js';

const pair = (id: string, name: string, roleId: number, skills: StructuredPair['teamSkills']): StructuredPair => ({
  id, displayName: name, roleId, teamSkills: skills,
} as StructuredPair);

test('activates a theme at two pairs and sums each role-specific level-4 bonus', () => {
  const ground = { id: 1, themeId: 20010009, theme: 'Ground', group: 'type' as const };
  const sinnoh = { id: 2, themeId: 20020004, theme: 'Sinnoh', group: 'category' as const };
  const result = resolveTeamSkills([
    pair('a', 'Multi Pair', 6, [ground, sinnoh]),
    pair('b', 'Tech Pair', 3, [ground, sinnoh]),
    pair('c', 'Support Pair', 2, []),
  ], 'Ground');
  assert.deepEqual(result.activeThemes.map((theme) => theme.theme), ['Ground', 'Sinnoh']);
  assert.deepEqual(result.bonus, { hp: 62, attack: 56, defense: 0, specialAttack: 56, specialDefense: 0, speed: 0 });
});

test('type Team Skill offense only applies to attacks of that type', () => {
  const ground = { id: 1, themeId: 20010009, theme: 'Ground', group: 'type' as const };
  const result = resolveTeamSkills([pair('a', 'Strike', 0, [ground]), pair('b', 'Tech', 3, [ground])], 'Rock');
  assert.equal(result.bonus.attack, 0);
  assert.equal(result.bonus.specialAttack, 0);
  assert.equal(result.bonus.hp, 24);
});

test('does not activate a theme owned by only one pair', () => {
  const result = resolveTeamSkills([pair('a', 'Solo', 0, [{ id: 1, themeId: 20010009, theme: 'Ground', group: 'type' }])], 'Ground');
  assert.deepEqual(result.activeThemes, []);
  assert.deepEqual(result.bonus, { hp: 0, attack: 0, defense: 0, specialAttack: 0, specialDefense: 0, speed: 0 });
});
