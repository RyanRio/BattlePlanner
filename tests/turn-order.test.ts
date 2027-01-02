// When the enemies act: Ryan's own orders, with the rows as he wrote them, and what a search does with the rule.
import assert from 'node:assert/strict';
import test from 'node:test';
import { battleStart, enemyTurnLimits, extraTime, nextInOrder, type TurnStep } from '../src/search/turn-order.js';

/** "sF L C": Florian's sync, then Leaf and Carmine; "aK" = the first sync of an Arc Suit pair. "J!" = all enemies flinch from the move, "J?" = from a passive, a 1 after it = only the enemy whose move is due; "!-" = the sync countdown wasn't at 0 before the move. */
const read = (text: string): TurnStep[] => text.replaceAll('|', ' ').split(/\s+/).filter(Boolean).map((word) => ({ actorPairId: word.replace(/^[sa]|[!?]1?-?$/g, ''), sync: /^[sa]/.test(word), busy: word.startsWith('a'),
  flinch: word.includes('!') ? 'move' : word.includes('?') ? 'passive' : null, one: word.includes('1'), late: word.endsWith('-') }));
/** The same order with | where the enemies act and ~ where they lose their turn. */
function rows(text: string) {
  let order = battleStart;
  const out = read(text).map((step, i) => {
    const next = nextInOrder(order, step);
    order = next.order;
    return `${next.before === 'enemy-turn' ? '| ' : next.before === 'lost-turn' ? '~ ' : ''}${text.replaceAll('|', ' ').split(/\s+/).filter(Boolean)[i]}`;
  });
  return { text: out.join(' '), turns: order.enemyTurns };
}

test('Ryan\'s 3-ticket Bug order: every row he wrote fits before one enemy turn', () => {
  // Leaf, Florian, Carmine (2026-12-25). His sync alone goes with the row after it, and so would the move alone after "florian sync, paldea circle".
  const order = 'L F C | F | sF L C F | C | sC L F | L F C | sL F C | C F | sF C F | F C L | sF C L F';
  assert.deepEqual(rows(order), { text: order, turns: 10 });
});

test('Ryan\'s 3-ticket Rock order: seven enemy turns, one lost to Pebbly Rock Slide', () => {
  // Paxton, peRrin, Brock.
  assert.deepEqual(rows('P B R R! sR P R B sB R P B R P B P sP R B R B sB R B'),
    { text: 'P B R | R! | sR P R B ~ sB R P B | R P B | P | sP R B | R B | sB R B', turns: 7 });
});

test('the electric conga: rows of 2, 4 and 4, and after Juliana\'s flinch three more actions', () => {
  // Blue, Red, Hilbert; then Juliana, Hilbert, Red.
  assert.deepEqual(rows('B R sB H R B sR H B R'), { text: 'B R | sB H R B | sR H B R', turns: 2 });
  assert.deepEqual(rows('sJ H R sR H J! H sR R'), { text: 'sJ H R | sR H J! ~ H sR R', turns: 1 });
});

test('no pair moves twice in a row without an enemy turn, unless its own passive made the enemies flinch', () => {
  assert.deepEqual(rows('A A A A'), { text: 'A | A | A | A', turns: 3 });
  assert.deepEqual(rows('A B C A B C'), { text: 'A B C | A B C', turns: 1 });
  assert.deepEqual(rows('A B C! C'), { text: 'A B C! | C', turns: 1 });
  assert.deepEqual(rows('A B C? C'), { text: 'A B C? ~ C', turns: 0 });
  assert.deepEqual(rows('A B C! A B C'), { text: 'A B C! ~ A B | C', turns: 1 });
});

test('after its first sync an Arc Suit pair waits for the enemies, the other two don\'t (Ryan, 2026-12-26)', () => {
  assert.deepEqual(rows('sK R B K'), { text: 'sK R B K', turns: 0 }, 'sync, two moves and the quad queue');
  assert.deepEqual(rows('aK R B K'), { text: 'aK R B | K', turns: 1 });
  assert.deepEqual(rows('aK R B K sK K'), { text: 'aK R B | K | sK K', turns: 2 }, 'only the first sync');
});

test('the enemy whose attack is due flinches: that attack is lost, and only Staggering lets the same pair go on (Ryan, 2027-01-01)', () => {
  // Left, center and right pair; the right one makes the center flinch.
  assert.deepEqual(rows('L C R!1 L C R'), { text: 'L C R!1 ~ L C | R', turns: 1 });
  assert.deepEqual(rows('L C R?1 L C R L'), { text: 'L C R?1 ~ L C R | L', turns: 1 });
  // Lusamine's Power Gem, Perrin's Head Smash, Lusamine's sync move; then all three.
  assert.deepEqual(rows('L P sL L D P L'), { text: 'L P | sL L D P | L', turns: 2 });
  assert.deepEqual(rows('L P?1 sL L D P L'), { text: 'L P?1 ~ sL L D P | L', turns: 1 });
  // Held up, the pair waits for another enemy's move, and the lost one is over by then.
  assert.deepEqual(rows('L C R!1 R L C L'), { text: 'L C R!1 | R L C | L', turns: 2 });
});

test('after a flinch without Staggering, a sync move needs a countdown that was at 0 before it (Ryan, 2027-01-01)', () => {
  assert.deepEqual(rows('L C R! sL L C'), { text: 'L C R! ~ sL L C', turns: 0 });
  assert.deepEqual(rows('L C R!- sL L C'), { text: 'L C R!- | sL L C', turns: 1 });
  assert.deepEqual(rows('L C R!1 sL L C'), { text: 'L C R!1 ~ sL L C', turns: 0 });
  assert.deepEqual(rows('L C R!1- sL L C'), { text: 'L C R!1- | sL L C', turns: 1 });
  assert.deepEqual(rows('L C R!- L C'), { text: 'L C R!- ~ L C', turns: 0 }, 'moves still use the lost attack');
  assert.deepEqual(rows('L C R!- L sC C'), { text: 'L C R!- ~ L | sC C', turns: 1 }, 'a sync move behind one of them comes too late as well');
  // With Staggering the countdown doesn't matter.
  assert.deepEqual(rows('L C R?1- sL L C R'), { text: 'L C R?1- ~ sL L C R', turns: 0 });
});

test('enemy turns beyond one per three actions take half an action each', () => {
  const limits = enemyTurnLimits(3);
  assert.deepEqual([7, 9, 10, 12].map((turns) => extraTime(turns, limits)), [0, 0, 0.5, 1.5]);
  assert.equal(limits.most, 12);
});
