import assert from 'node:assert/strict';
import test from 'node:test';
import { smoothClothesRgba } from './clothesSmooth.ts';

test('creases soften on clothes only, embroidery edge and backdrop stay', () => {
  const w = 400;
  const h = 300;
  const img = new Uint8ClampedArray(w * h * 4);
  const mask = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let v = 110 + 14 * Math.sin(x / 3);
      if (y > 200 && y < 230) v = 235; // bright embroidery band
      img.set([v, v, v, 255], i);
      mask.set([255, x < 250 ? 255 : 0, 0, 255], i);
    }
  }
  const before = img.slice();
  assert.equal(smoothClothesRgba(img, w, h, 0.8, { data: mask, width: w, height: h }), true);
  const at = (a: Uint8ClampedArray, x: number, y: number) => a[(y * w + x) * 4];
  const spread = (a: Uint8ClampedArray) => {
    let s = 0;
    for (let x = 60; x < 180; x++) s += Math.abs(at(a, x, 100) - 110);
    return s / 120;
  };
  assert.ok(spread(img) < spread(before) * 0.6, `${spread(before)} -> ${spread(img)}`);
  assert.ok(at(img, 100, 215) > 215);
  for (let x = 260; x < w; x++) assert.equal(at(img, x, 100), at(before, x, 100));
});
