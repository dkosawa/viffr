import test from 'node:test';
import assert from 'node:assert/strict';
import { CardStroke, coast } from '../apps/web/src/sessions/card-motion.ts';

test('short strokes turn one card, fast flicks coast farther in either direction', () => {
  for (const sign of [-1, 1]) {
    const short = new CardStroke(0);
    short.move(sign * 26, 30);
    assert.equal(short.landing(34, 0, -sign * .16, true, false), -sign);
    const fast = new CardStroke(0);
    fast.move(sign * 120, 60);
    assert.equal(fast.landing(66, 0, -sign * .75, true, false), -3 * sign);
    assert.equal(fast.landing(66, 0, -sign * .75, true, true), -sign, 'reduced motion');
    assert.equal(fast.landing(400, 0, -sign * .75, true, false), -sign, 'no stale momentum');
  }
});

test('recent movement determines release after a hold, then decelerates and stops exactly', () => {
  const stroke = new CardStroke(0);
  stroke.move(-28, 20); stroke.move(-28, 980); stroke.move(-148, 1040);
  const target = stroke.landing(1050, 0, .9, true, false);
  assert.equal(target, 3);
  const a = coast(.9, target, 100), b = coast(.9, target, 200);
  assert.ok(a > .9 && b > a && b < target && b - a < a - .9);
  assert.equal(coast(.9, target, 1200), target);
});
