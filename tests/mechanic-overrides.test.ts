import assert from 'node:assert/strict';
import test from 'node:test';
import { applyMechanicOverrides, parseMechanicList, parseMechanicOverrides } from '../src/engine/mechanic-overrides.js';

test('developer mechanic overrides replace imported passive semantics', () => {
  const list = parseMechanicList('[{"kind":"damage-boost","scope":"move","additive":0.2,"condition":{"kind":"always"}}]');
  const document = parseMechanicOverrides(JSON.stringify({ schemaVersion: 1, passives: { 123: list } }));
  const result = applyMechanicOverrides(new Map([[123, [{ kind: 'unsupported', sourceId: '123', reason: 'pending' } as const]]]), document);
  assert.equal(result.get(123)?.[0]?.kind, 'damage-boost');
});

test('developer mechanic overrides reject unknown language terms', () => {
  assert.throws(() => parseMechanicList('[{"kind":"do-anything"}]'), /unknown or missing kind/);
});
