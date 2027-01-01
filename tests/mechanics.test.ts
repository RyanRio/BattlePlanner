import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeGridAbility, decodeKnownDamagePassive } from '../src/engine/decode-mechanics.js';

test('Max Move: Dark Zone decodes only the complete use-triggered description', () => {
  const passive = { id: 19063601, name: 'Max Move: Dark Zone', childIds: [],
    description: 'Turns the field of play\u2019s zone into a Dark Zone after using the user\u2019s max move. (A Dark Zone powers up Dark-type attacks.)' };
  const expected = [{ kind: 'max-move-field', field: { kind: 'zone', id: 'Dark Zone' } }];
  assert.deepEqual(decodeKnownDamagePassive(passive), expected);
  assert.deepEqual(decodeKnownDamagePassive({ ...passive, description: passive.description.replaceAll('\u2019', "'") }), expected);
  for (const description of [
    passive.description.replace('Dark-type', 'Fairy-type'),
    passive.description.replace('max move', 'sync move'),
    passive.description.replace('after using', 'after successfully using'),
    passive.description.replace('after using', 'the first time using'),
    `${passive.description} Raises the user\u2019s Attack by one stat rank.`,
  ]) assert.equal(decodeKnownDamagePassive({ ...passive, description })[0]?.kind, 'unsupported');
  assert.equal(decodeKnownDamagePassive({ ...passive, childIds: [123] })[0]?.kind, 'unsupported');
});

test('Normal Zone debut decodes every clause and rejects partial descriptions', () => {
  const passive = { id: 19053201, name: 'Debut: Normal Zone', childIds: [],
    description: 'Turns the field of play\u2019s zone into a Normal Zone the first time the user enters a battle each battle. (A Normal Zone powers up Normal-type attacks.)' };
  const expected = [{ kind: 'entry-field', field: { kind: 'zone', id: 'Normal Zone' }, extensionSeconds: 0 }];
  assert.deepEqual(decodeKnownDamagePassive(passive), expected);
  assert.deepEqual(decodeKnownDamagePassive({ ...passive, description: passive.description.replace('\u2019', "'") }), expected);
  for (const description of [
    passive.description.replace('Normal-type', 'Fairy-type'),
    passive.description.replace('the first time the user enters', 'every time the user enters'),
    `${passive.description} Raises the user\u2019s Attack by one stat rank.`,
  ]) {
    assert.equal(decodeKnownDamagePassive({ ...passive, description })[0]?.kind, 'unsupported');
  }
  assert.equal(decodeKnownDamagePassive({ ...passive, childIds: [123] })[0]?.kind, 'unsupported');
});

test('decodes numeric grid ability types without localized text', () => {
  assert.deepEqual(decodeGridAbility({ abilityId: '1200000020', type: 2, passiveId: 0, moveId: 0, value: 20 }),
    { kind: 'stat-add', stat: 'attack', value: 20 });
  assert.deepEqual(decodeGridAbility({ abilityId: '2106076003', type: 9, passiveId: 0, moveId: 6076, value: 3 }),
    { kind: 'move-power-add', moveId: 6076, value: 3 });
  assert.deepEqual(decodeGridAbility({ abilityId: '1701030100000', type: 7, passiveId: 17010301, moveId: 0, value: 0 }),
    { kind: 'passive-reference', passiveSkillId: 17010301 });
});

test('decodes an initial reliable passive family', () => {
  assert.deepEqual(decodeKnownDamagePassive({ id: 1, name: 'Critical Strike 2', description: '', childIds: [] }), [{
    kind: 'damage-boost', scope: 'all', additive: 0.2, condition: { kind: 'critical-hit' },
  }]);
});

test('decodes Super Powered 3 as a super-effective-only 30% boost', () => {
  assert.deepEqual(decodeKnownDamagePassive({ id: 13016403, name: 'Super Powered 3', description:
    'Powers up the user’s moves and sync move that are super effective.', childIds: [] }), [
    { kind: 'damage-boost', scope: 'move-and-sync', additive: 0.3, condition: { kind: 'super-effective' } },
  ]);
});

test('decodes fixed-second WTZ extension ranks', () => {
  assert.deepEqual(decodeKnownDamagePassive({ id: 4, name: 'Grassy Terrain Extension 5', childIds: [],
    description: 'Extends the duration of Grassy Terrain when the terrain turns into Grassy Terrain while the user is on the field.' }), [
    { kind: 'field-duration-extension', field: 'Grassy Terrain', seconds: 50 },
  ]);
});

test('decodes a circle-on-entry grid passive with its duration extension', () => {
  assert.deepEqual(decodeKnownDamagePassive({ id: 19060005, name: 'Debut: Galar C (Def) on Field & Extension 5', childIds: [],
    description: 'Applies Galar Circle (Defensive) to the allied field of play the first time the user enters a battle each battle. Extends the duration of Galar Circle (Defensive) when Galar Circle (Defensive) is applied to the allied field of play.' }), [{
    kind: 'entry-field', field: { kind: 'circle', id: 'Galar Circle (Defensive)' }, extensionSeconds: 50,
  }]);
});

test('decodes Arc-style team scaling without flattening it to its base value', () => {
  const mechanics = decodeKnownDamagePassive({
    id: 29010301,
    name: 'Earth Myth',
    description: 'Powers up the moves of all allied sync pairs by 10%. The more allied sync pairs with the Ground theme you have on your team, the higher these percentages are. (Each additional sync pair powers up moves by 10%. The maximum power-up is 30%.)',
    childIds: [],
  });
  assert.deepEqual(mechanics, [{
    kind: 'team-scaled-damage-boost', scope: 'move', theme: 'Ground', base: 0.1, perAdditionalPair: 0.1, maximum: 0.3,
  }]);
});

test('decodes team-scaled entry countdown and circle-triggered Next effects', () => {
  assert.deepEqual(decodeKnownDamagePassive({ id: 1, name: 'Paldea Rush', childIds: [], description:
    'Reduces the user’s sync move countdown by one the first time it enters a battle. The more allied sync pairs with the Paldea theme you have on your team, the greater the reduction is. (Each additional sync pair increases the reduction by one, and the maximum reduction is three.)' }), [{
    kind: 'team-scaled-countdown-reduction', trigger: 'entry', theme: 'Paldea', base: 1, perAdditionalPair: 1, maximum: 3, stackingKey: 'Paldea Rush',
  }]);
  assert.deepEqual(decodeKnownDamagePassive({ id: 2, name: 'Circle boost', childIds: [], description:
    'Increases the Special Moves ↑ Next effect of all allied sync pairs by one rank when the user applies Paldea Circle (Special) to the allied field of play.' }), [{
    kind: 'field-triggered-next', field: 'Paldea Circle (Special)', next: 'special', ranks: 1, target: 'all-allies',
  }]);
});

test('decodes Head Start and Adrenaline as distinct Superawakening countdown triggers', () => {
  assert.deepEqual(decodeKnownDamagePassive({ id: 15010101, name: 'Head Start 1', childIds: [],
    description: 'Reduces the user’s sync move countdown by one the first time it enters a battle each battle.' }), [
    { kind: 'countdown-reduction', trigger: 'entry', ranks: 1, sourceName: 'Head Start 1' },
  ]);
  assert.deepEqual(decodeKnownDamagePassive({ id: 15010301, name: 'Adrenaline 1', childIds: [],
    description: 'Reduces the sync move countdown by one the first time the user’s sync move is used each battle.' }), [
    { kind: 'countdown-reduction', trigger: 'first-sync', ranks: 1, sourceName: 'Adrenaline 1' },
  ]);
});

test('master-style team scaling applies to moves and sync moves', () => {
  assert.deepEqual(decodeKnownDamagePassive({ id: 3, name: 'Paldea master passive', childIds: [], description:
    'Powers up the moves and sync moves of all allied sync pairs by 20%. The more allied sync pairs with the Paldea theme you have on your team, the higher these percentages are. (Each additional sync pair powers up moves and sync moves by 15%. The maximum power-up is 50%.)' }), [{
    kind: 'team-scaled-damage-boost', scope: 'move-and-sync', theme: 'Paldea', base: 0.2, perAdditionalPair: 0.15, maximum: 0.5,
  }]);
});

test('compound master passive retains its guaranteed-critical clause', () => {
  const decoded = decodeKnownDamagePassive({ id: 28040901, name: 'Paldea’s Bold Curiosity', childIds: [], description:
    'Powers up the moves and sync moves of all allied sync pairs by 20%. The more allied sync pairs with the Paldea theme you have on your team, the higher these percentages are. (Each additional sync pair powers up moves and sync moves by 15%. The maximum power-up is 50%.) Except in certain circumstances, successful hits with the user’s following attacks become critical hits: Pokémon’s moves or sync move.' });
  assert.ok(decoded.some((mechanic) => mechanic.kind === 'team-scaled-damage-boost'));
  assert.ok(decoded.some((mechanic) => mechanic.kind === 'guaranteed-critical'));
});

test('decodes Florian entry boosts and Ball Guy Pep Rally', () => {
  assert.deepEqual(decodeKnownDamagePassive({ id: 99042101, name: 'The Teal Mask’s Hidden Power', childIds: [],
    description: 'Increases the user’s Sync Move ↑ Next effect by five ranks the first time it enters a battle each battle. Raises the user’s Grass Type Rebuff by one rank the first time it enters a battle each battle.' }), [
    { kind: 'entry-next', next: 'sync', ranks: 5 }, { kind: 'entry-type-rebuff', typeId: 5, ranks: 1 },
  ]);
  assert.deepEqual(decodeKnownDamagePassive({ id: 18044102, name: 'Pep Rally 2', childIds: [],
    description: 'Raises the Speed of all allied sync pairs by two stat ranks when the user’s move is successful.' }), [
    { kind: 'move-success-team-stat', stat: 'speed', ranks: 2 },
  ]);
  assert.deepEqual(decodeKnownDamagePassive({ id: 18090302, name: 'Team Speedy Entry 2', childIds: [],
    description: 'Raises the Speed of all allied sync pairs by two stat ranks when the user enters a battle.' }), [
    { kind: 'entry-team-stat', stat: 'speed', ranks: 2 },
  ]);
});
