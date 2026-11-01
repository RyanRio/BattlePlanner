import assert from 'node:assert/strict';
import test from 'node:test';
import { resolvePassiveMechanics } from '../src/engine/resolve-passives.js';
import type { TypedMechanic } from '../src/domain/mechanics.js';

const unknown: TypedMechanic = { kind: 'unsupported', sourceId: 'parent', reason: 'Compound' };
const known: TypedMechanic = { kind: 'ignored-healing', reason: 'Policy' };

test('browser resolution expands decoded children and retains real unresolved children', () => {
  const passives = resolvePassiveMechanics([
    { id: 1, childIds: [2, 3], mechanics: [unknown] },
    { id: 2, childIds: [], mechanics: [known] },
    { id: 3, childIds: [4], mechanics: [unknown] },
    { id: 4, childIds: [], mechanics: [unknown] },
    { id: 5, childIds: [2], mechanics: [unknown] },
    { id: 6, childIds: [4], mechanics: [known] },
  ]);
  assert.deepEqual(passives.get(1), [known, unknown]);
  assert.deepEqual(passives.get(5), [known]);
  // A complete explicit parent decoder takes precedence over child fallback.
  assert.deepEqual(passives.get(6), [known]);
});

test('missing and cyclic compound references stay visibly unsupported', () => {
  const passives = resolvePassiveMechanics([
    { id: 1, childIds: [2], mechanics: [unknown] },
    { id: 2, childIds: [1], mechanics: [unknown] },
    { id: 3, childIds: [999], mechanics: [unknown] },
  ]);
  for (const id of [1, 2, 3]) assert.equal(passives.get(id)?.[0]?.kind, 'unsupported');
});
