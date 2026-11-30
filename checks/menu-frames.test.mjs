import test from "node:test";
import assert from "node:assert/strict";
import { menuFrames } from "../src/menu-frames.js";

test("the idle bodycam draws at twelve fps on both 60 and 144 Hz displays", () => {
  for (const hz of [60, 144]) {
    const draw = menuFrames();
    const frames = Array.from({length: hz}, (_,i) => 1000 * i / hz);
    assert.equal(frames.filter(t => draw(t, false, false)).length, 12);
    assert(frames.every(t => draw(1000 + t, true, false)));
  }
});

test("a hidden tab submits no frames, and restoring it paints immediately", () => {
  const draw = menuFrames();
  assert(draw(10, false, false));
  assert(!draw(18, false, false));
  assert(!draw(26, true, true));
  assert(draw(34, false, false));
  assert(draw(42, true, false));
  assert(draw(50, false, false));
  assert(draw(3000, false, false));
  assert(!draw(3006, false, false));
});
