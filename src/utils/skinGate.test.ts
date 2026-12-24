import assert from 'node:assert/strict';
import test from 'node:test';
import { touchesFaceFeature } from './skinGate.ts';

// 100x100 mask with an "eye" block at x 40..60, y 40..50 (alpha 255)
const W = 100;
const data = new Uint8ClampedArray(W * W * 4);
for (let y = 40; y < 50; y++) for (let x = 40; x < 60; x++) data[(y * W + x) * 4 + 3] = 255;
const mask = { data, width: W, height: W };

test('a spot on the feature is rejected', () => {
  assert.equal(touchesFaceFeature(0.5, 0.45, 0.01, 0.01, mask), true);
});

test('a spot whose edge reaches the feature is rejected', () => {
  assert.equal(touchesFaceFeature(0.5, 0.55, 0.04, 0.04, mask), true);
});

test('a spot on clear skin is kept', () => {
  assert.equal(touchesFaceFeature(0.5, 0.75, 0.03, 0.03, mask), false);
  assert.equal(touchesFaceFeature(0.2, 0.2, 0.02, 0.02, mask), false);
});
