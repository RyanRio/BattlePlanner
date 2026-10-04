import assert from 'node:assert/strict';
import test from 'node:test';
import { TEAM_SKILL_LEVEL } from '../src/domain/query.js';

test('treats Team Skills as permanently maxed', () => {
  assert.equal(TEAM_SKILL_LEVEL, 4);
});
