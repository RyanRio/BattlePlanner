import assert from 'node:assert/strict';
import test from 'node:test';
import { collectResearchAnswers } from '../src/development/research-input.js';

test('research questions collect named answers as evidence, preserving literal user text', async () => {
  const prompts: string[] = [];
  const responses = ['  30 seconds  ', 'rank x 10%; do not infer stacking'];
  const answers = await collectResearchAnswers(['How long does Extension 3 add?', 'What is the coefficient?'], async (question) => {
    prompts.push(question);
    return responses.shift()!;
  });
  assert.deepEqual(answers, [
    { question: 'How long does Extension 3 add?', answer: '30 seconds' },
    { question: 'What is the coefficient?', answer: 'rank x 10%; do not infer stacking' },
  ]);
  assert.equal(prompts.length, 2);
  assert.match(prompts[0]!, /Enter to defer/);
});

test('blank responses defer the whole task and do not fabricate missing evidence', async () => {
  let count = 0;
  const answers = await collectResearchAnswers(['First', 'Second'], async () => { count++; return ' '; });
  assert.equal(answers, undefined);
  assert.equal(count, 1);
  assert.equal(await collectResearchAnswers([], async () => { throw new Error('Unexpected question'); }), undefined);
});
