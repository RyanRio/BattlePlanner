import assert from 'node:assert/strict';
import test from 'node:test';
import { workerCodexConfig, reportsAccessFailure } from '../src/development/worker-access.js';

test('isolated Windows workers explicitly enable a native sandbox implementation', () => {
  assert.deepEqual(workerCodexConfig('win32'), { forced_login_method: 'api', windows: { sandbox: 'unelevated' } });
  assert.deepEqual(workerCodexConfig('linux'), { forced_login_method: 'api' });
});

test('workspace policy failures cannot be silently recorded as mechanics research', () => {
  assert.equal(reportsAccessFailure({ summary: 'No code changed. The workspace is read-only.',
    evidence: ['Both file-listing commands were blocked by policy.'] }), true);
  assert.equal(reportsAccessFailure({ summary: 'Could not inspect the repository.',
    evidence: ['Permission denied while listing the source directory.'] }), true);
  assert.equal(reportsAccessFailure({ summary: 'Need evidence for stacking identical grid passives.',
    evidence: ['The source descriptions do not establish whether chances stack.'] }), false);
});
