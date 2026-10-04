import assert from 'node:assert/strict';
import test from 'node:test';
import { initialBattleState } from '../src/engine/battle-state.js';
import { renderSequenceHtml } from '../src/report/sequence-html.js';
import { replaySequence } from '../src/search/replay-sequence.js';

test('renders a self-contained visual timeline with state deltas and score', () => {
  const action = { id: 'setup', label: '<Setup & Boost>', actorPairId: 'a', kind: 'trainer-move' as const, gaugeCost: 0,
    effects: [{ kind: 'grant-next' as const, next: 'physical' as const, ranks: 2, target: 'self' as const }] };
  const steps = replaySequence(initialBattleState(['a']), [action], new Map(), (_before, _action, _after, score) => score + 123);
  const html = renderSequenceHtml(steps, { title: 'Sequence', pairNames: new Map([['a', 'Pair A']]) });
  assert.match(html, /PMUN 0 → 2/);
  assert.match(html, /123 total/);
  assert.match(html, /&lt;Setup &amp; Boost&gt;/);
  assert.doesNotMatch(html, /<Setup & Boost>/);
});
