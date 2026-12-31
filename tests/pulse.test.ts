import assert from "node:assert/strict";
import test from "node:test";
import { pulseValue } from "../apps/web/src/ui/pulse.ts";

test("pulse cycles from rest to its midpoint and back each period", () => {
  assert.equal(pulseValue(0, 1400), 1);
  assert.ok(Math.abs(pulseValue(700, 1400)) < 1e-9);
  assert.ok(Math.abs(pulseValue(1400, 1400) - 1) < 1e-9);
  assert.ok(Math.abs(pulseValue(350, 1400) - 0.5) < 1e-9);
  assert.ok(Math.abs(pulseValue(2100, 1400)) < 1e-9);
});

test("pulse rests for missing or invalid periods", () => {
  for (const period of [0, -5, Number.NaN]) assert.equal(pulseValue(123, period), 1);
});
