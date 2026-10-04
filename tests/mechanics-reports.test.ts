import assert from 'node:assert/strict';
import test from 'node:test';
import { redactContext, traceContext } from '../src/development/mechanics-reports.js';
import { threadUsageDelta } from '../src/development/worker-usage.js';

test('context export retains recorded instructions, prompts and outputs without reasoning or duplicated usage', () => {
  const usage = { input_tokens: 100, cached_input_tokens: 60, output_tokens: 10 };
  const record = { type: 'token_usage_record', payload: { response_id: 'response-1', usage } };
  const result = traceContext([
    { type: 'session_meta', payload: { base_instructions: { text: 'Runtime instructions' } } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ text: 'Actual task prompt' }] } },
    { type: 'response_item', payload: { type: 'custom_tool_call', call_id: 'read-1', name: 'exec', input: 'Read a targeted file' } },
    { type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'read-1', output: 'Full file output' } },
    { type: 'response_item', payload: { type: 'reasoning', text: 'Excluded reasoning' } },
    record, record,
  ]);
  assert.match(result.markdown, /Actual task prompt/);
  assert.match(result.markdown, /Full file output/);
  assert.doesNotMatch(result.markdown, /Excluded reasoning/);
  assert.equal(result.stats.inputTokens, 100);
  assert.equal(result.stats.cachedInputTokens, 60);
  assert.equal(result.stats.toolOutputCharacters, 16);
  assert.equal(result.stats.largestToolOutputs[0].call, 'exec: Read a targeted file');
});

test('context redacts recognizable credentials', () => {
  assert.equal(redactContext('sk-proj-abcdefghijklmnopqrstuv'), '[REDACTED_API_KEY]');
  assert.equal(redactContext('Bearer abcdefghijklmnopqrstuv'), 'Bearer [REDACTED_TOKEN]');
});

test('cumulative SDK thread counters are counted once across planning, implementation, repairs and resume', () => {
  const usage = (input: number, output: number) => ({ input_tokens: input, output_tokens: output,
    cached_input_tokens: 0, cache_write_input_tokens: 0, reasoning_output_tokens: 0 });
  const totals = [usage(100, 10), usage(300, 30), usage(350, 35)];
  let previous: ReturnType<typeof usage> | undefined;
  let counted = 0;
  for (const total of totals) {
    const delta = threadUsageDelta(total, previous);
    counted += delta.input_tokens + delta.output_tokens;
    previous = total;
  }
  assert.equal(counted, 385);
  assert.equal(threadUsageDelta(usage(400, 40), previous).input_tokens, 50);
  assert.throws(() => threadUsageDelta(usage(10, 1), previous), /counter decreased/);
});
