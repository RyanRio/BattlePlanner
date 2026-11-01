import assert from 'node:assert/strict';
import test from 'node:test';
import { isHealingOnlyPassive } from '../src/domain/healing-scope.js';
import { decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';
import { parseMechanicList } from '../src/engine/mechanic-overrides.js';
import { damageScopeExclusion } from '../src/development/damage-scope.js';

const firstAid = 'Restores the user’s HP by approximately 40% of its maximum HP the first time it is in a pinch each battle.';
test('pure HP recovery and healing enhancements are intentional no-ops without rule research', () => {
  for (const description of [firstAid,
    'Restores the user’s HP whenever its Pokémon takes an action when a circle applies to the allied field of play.',
    'Has a chance (50%) of restoring the user’s HP when its move is successful.',
    'Restores the HP of all allied sync pairs when the user is hit by an attack move.',
    'Increases the amount of HP restored by the user’s healing moves.',
    'Applies the Gradual Healing effect to all allied sync pairs when the user uses a move that has the heals effect tag.']) {
    const record = { id: 123, name: 'Healing', description, childIds: [] };
    assert.equal(isHealingOnlyPassive(record), true, description);
    const decoded = decodeKnownDamagePassive(record);
    assert.equal(decoded[0]?.kind, 'ignored-healing');
    assert.deepEqual(parseMechanicList(JSON.stringify(decoded)), decoded);
    assert.equal(damageScopeExclusion({ ...record, mechanics: decoded })?.passiveId, 123);
  }
});

test('mixed healing with damage, next effects, stats or resource changes remains agent work', () => {
  for (const description of [
    `${firstAid} Increases the user’s Special Moves ↑ Next effect by three ranks.`,
    `${firstAid} Powers up the user’s moves.`,
    'Restores the user’s HP and raises its Attack when its move is successful.',
    'Restores the user’s HP and charges the move gauge when its move is successful.',
    'Reduces the MP for the user’s Recover by one and restores its HP when its HP drops to half or below.',
    'Powers up moves when HP is full.', '',
  ]) assert.equal(isHealingOnlyPassive({ description, childIds: [] }), false, description);
  assert.equal(isHealingOnlyPassive({ description: firstAid, childIds: [1] }), false);
});
