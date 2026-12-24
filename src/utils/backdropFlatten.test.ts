import assert from 'node:assert/strict';
import test from 'node:test';
import { flattenBackgroundRgba } from './backdropFlatten.ts';

test('folds on a busy printed backdrop are evened out, person and print stay', () => {
  const w = 400;
  const h = 400;
  const img = new Uint8ClampedArray(w * h * 4);
  const mask = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const person = x > 150 && x < 250 && y > 150;
      let v = 170 + 18 * Math.sin((x + y) / 9);
      if (y > 60 && y < 90) v = 40; // dark lettering band
      img.set([v, v * 0.6, v * 0.3, 255], i);
      mask.set([person ? 255 : 0, 0, 0, 255], i);
    }
  }
  const before = img.slice();
  flattenBackgroundRgba(img, w, h, 0.72, 36, [], { data: mask, width: w, height: h });
  const wave = (a: Uint8ClampedArray) => {
    let s = 0;
    for (let x = 30; x < 130; x++) s += Math.abs(a[(250 * w + x) * 4] - a[(250 * w + x + 14) * 4]);
    return s;
  };
  assert.ok(wave(img) < wave(before) * 0.45, `${wave(before)} -> ${wave(img)}`);
  assert.ok(img[(75 * w + 80) * 4] < 70);
  for (let x = 165; x < 235; x++) assert.equal(img[(250 * w + x) * 4], before[(250 * w + x) * 4]);
});
