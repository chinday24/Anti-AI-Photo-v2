import assert from 'node:assert/strict';
import test from 'node:test';
import { touchesHair } from './hairGuard.ts';

test('spots beside hair strands are rejected, spots on clean skin are kept', () => {
  const w = 200;
  const h = 200;
  const img = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const mole = (x - 150) ** 2 + (y - 100) ** 2 < 16;
      const hair = x > 40 && x < 48;
      img.set(hair ? [35, 25, 20, 255] : mole ? [110, 70, 60, 255] : [215, 170, 145, 255], (y * w + x) * 4);
    }
  }
  assert.equal(touchesHair(img, w, h, 150, 100, 6), false);
  assert.equal(touchesHair(img, w, h, 56, 100, 6), true);
});
