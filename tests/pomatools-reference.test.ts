import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { extractScalingTables, familyReference, hasNewReferenceEvidence,
  loadPomaToolsReference, referenceDirectory, type PomaToolsReference } from '../src/development/pomatools-reference.js';

const fixtureBundle = ['SINGLE_STAT_SYNC_MULTIPLIERS=[0,.17,.33,.5,.67,.84,1]',
  'SINGLE_STAT_MOVE_MULTIPLIERS=[0,.05,.1,.15,.2,.25,.3]',
  'TOTAL_STAT_SYNC_MULTIPLIERS=[0,.07,.13,.2,.27,.33,.4]',
  'TOTAL_STAT_MOVE_MULTIPLIERS=[0,.02,.05,.07,.1,.13,.15]',
  'GAUGE_SYNC_MULTIPLIERS=[0,.16,.33,.5,.67,.84,1]'].join(',');
const reference: PomaToolsReference = { schemaVersion: 1, fetchedAt: '2026-10-04T00:00:00Z',
  sources: [], tables: extractScalingTables(fixtureBundle), models: {
    '16010501': [{ effect: 'PowerBoost', boost: { scope: 'Sync', value: 0 },
      condition: { logic: 'SingleStatScaling' } }],
    '13012701': [{ effect: 'PowerBoost', boost: { scope: 'Move', value: 0.1 },
      condition: { logic: 'Abnormal' } }],
  } };

test('extracts literal numeric tables without executing upstream code and rejects drift', () => {
  assert.deepEqual(reference.tables.SINGLE_STAT_SYNC_MULTIPLIERS, [0, 0.17, 0.33, 0.5, 0.67, 0.84, 1]);
  assert.throws(() => extractScalingTables('HTML fallback'), /no longer exposes/);
  assert.throws(() => extractScalingTables(fixtureBundle.replace('.84', 'arbitraryCode()')), /Invalid/);
});

test('family evidence selects IDs and relevant tables, preserving dynamic zero and missing IDs', () => {
  const evidence = familyReference(reference, [16010501, 999]) as {
    passiveModels: { id: number; models: unknown }[]; scalingTables: Record<string, number[]>;
  };
  assert.deepEqual(evidence.passiveModels.map((record) => record.id), [16010501, 999]);
  assert.deepEqual(evidence.passiveModels[0]!.models, reference.models['16010501']);
  assert.equal(evidence.passiveModels[1]!.models, null);
  assert.deepEqual(Object.keys(evidence.scalingTables), ['SINGLE_STAT_SYNC_MULTIPLIERS', 'SINGLE_STAT_MOVE_MULTIPLIERS']);
  assert.deepEqual((familyReference(reference, [13012701]) as { scalingTables: unknown }).scalingTables, {});
});

test('research retries require new usable evidence rather than a new fetch timestamp', () => {
  const first = familyReference(reference, [16010501]);
  assert.ok(hasNewReferenceEvidence(undefined, first));
  assert.equal(hasNewReferenceEvidence(first, familyReference({ ...reference, fetchedAt: 'later' }, [16010501])), false);
  assert.equal(hasNewReferenceEvidence(undefined, familyReference(reference, [999])), false);
  assert.equal(hasNewReferenceEvidence(undefined, undefined), false);
});

test('snapshot reads verify source hashes before exposing models and reject mixed data', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pomatools-reference-test-'));
  try {
    assert.equal(await loadPomaToolsReference(root), undefined);
    const directory = join(root, referenceDirectory);
    await mkdir(directory, { recursive: true });
    const models = JSON.stringify(reference.models);
    const sources = [{ url: 'https://pomatools.site/data/generated_passive_models.json', file: 'passive-models.json',
      sha256: createHash('sha256').update(models).digest('hex'), bytes: Buffer.byteLength(models) }];
    const { models: _models, ...manifest } = reference;
    await writeFile(join(directory, 'manifest.json'), JSON.stringify({ ...manifest, sources }));
    await writeFile(join(directory, 'passive-models.json'), models);
    assert.deepEqual((await loadPomaToolsReference(root))!.models, reference.models);
    await writeFile(join(directory, 'passive-models.json'), '{}');
    await assert.rejects(loadPomaToolsReference(root), /hash mismatch/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
