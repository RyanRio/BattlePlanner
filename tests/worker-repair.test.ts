import assert from 'node:assert/strict';
import test from 'node:test';
import { VerificationFailure, withVerificationRepairs, repairPrompt } from '../src/development/worker-repair.js';
import { allowedForPlan, planPrompt, type WorkerPlan } from '../src/development/worker-plan.js';

test('controller diagnostics repair the existing implementation before successful verification', async () => {
  const prompts: (string | undefined)[] = [];
  const records: number[] = [];
  const diff = { fixtureFixed: false };
  let commits = 0;
  const result = await withVerificationRepairs({ maxRepairs: 2,
    run: async (diagnostics) => {
      prompts.push(diagnostics);
      if (diagnostics) diff.fixtureFixed = true;
      return diff;
    },
    verify: async (implementation) => {
      if (!implementation.fixtureFixed) throw new VerificationFailure('TS2345: maximumUses: undefined');
      commits++;
    },
    beforeRepair: async (_diagnostics, repair) => { records.push(repair); },
  });
  assert.equal(result, diff);
  assert.deepEqual(prompts, [undefined, 'TS2345: maximumUses: undefined']);
  assert.deepEqual(records, [1]);
  assert.equal(commits, 1);
});

test('repair retries are bounded and can be disabled', async () => {
  for (const maxRepairs of [0, 2]) {
    let turns = 0;
    await assert.rejects(withVerificationRepairs({ maxRepairs,
      run: async () => ++turns,
      verify: async () => { throw new VerificationFailure('test failed'); },
      beforeRepair: async () => {},
    }), /test failed/);
    assert.equal(turns, maxRepairs + 1);
  }
});

test('policy errors and repair budget stops do not cause additional retries', async () => {
  let turns = 0;
  await assert.rejects(withVerificationRepairs({ maxRepairs: 2,
    run: async () => ++turns,
    verify: async () => { throw new Error('out-of-scope paths'); },
    beforeRepair: async () => {},
  }), /out-of-scope/);
  assert.equal(turns, 1);
  await assert.rejects(withVerificationRepairs({ maxRepairs: 2,
    run: async () => { if (turns > 1) throw new Error('token limit'); return ++turns; },
    verify: async () => { throw new VerificationFailure('TS2345'); },
    beforeRepair: async () => {},
  }), /token limit/);
  assert.equal(turns, 2);
});

test('decoder route forbids changing execution or types; extension stays within application scope', () => {
  const plan: WorkerPlan = { route: 'decoder-only', mechanicKinds: ['damage-boost'], rationale: 'existing execution' };
  for (const path of ['src/engine/decode-mechanics.ts', 'tests/parser.test.ts', 'docs/mechanics.md']) assert.ok(allowedForPlan(path, plan));
  for (const path of ['src/domain/mechanics.ts', 'src/engine/battle-state.ts', 'src/ui/main.ts', 'tsconfig.json']) assert.equal(allowedForPlan(path, plan), false);
  assert.ok(allowedForPlan('src/engine/battle-state.ts', { ...plan, route: 'engine-extension' }));
  assert.equal(allowedForPlan('src/development/mechanics-agent.ts'), false);
  assert.match(planPrompt({ description: 'source' }), /without editing/);
  assert.match(repairPrompt('TS2345'), /omit optional fields/);
});
