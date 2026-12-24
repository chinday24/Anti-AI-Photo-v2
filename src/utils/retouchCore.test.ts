import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectBodySpotsInRgba,
  flattenBackdropRgba,
  healStrokeRegion,
  smoothWrinkleRegion,
} from './retouchCore.ts';

type Rgb = [number, number, number];
const SKIN: Rgb = [216, 176, 152];

/** Deterministic noise so results never vary between runs. */
function makeNoise(seed = 7) {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296 - 0.5;
  };
}

function paint(w: number, h: number, fn: (x: number, y: number) => Rgb): Uint8ClampedArray {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = fn(x, y);
      const i = (y * w + x) * 4;
      d[i] = c[0];
      d[i + 1] = c[1];
      d[i + 2] = c[2];
      d[i + 3] = 255;
    }
  }
  return d;
}

/** Mean absolute green difference over the selected pixels. */
function error(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  w: number,
  h: number,
  pick: (nx: number, ny: number) => boolean
): number {
  let sum = 0;
  let n = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!pick(x / w, y / h)) continue;
      const i = (y * w + x) * 4 + 1;
      sum += Math.abs(a[i] - b[i]);
      n++;
    }
  }
  return sum / n;
}

const FACE = { x: 0.5, y: 0.35, rx: 0.1, ry: 0.13, score: 0.99 };

function studio(w: number, h: number, folds: boolean) {
  return paint(w, h, (x, y) => {
    const nx = x / w;
    const ny = y / h;
    if (((nx - 0.5) / 0.1) ** 2 + ((ny - 0.35) / 0.13) ** 2 < 1) return SKIN;
    if (ny > 0.5 && Math.abs(nx - 0.5) < 0.2) return [60, 70, 120];
    let v = 205 - nx * 40 - ny * 20;
    if (folds) {
      v += Math.sin((nx * 9 + ny * 3) * Math.PI * 2) * 11; // broad waves
      if (Math.abs(((nx * 7 + ny * 2) % 1) - 0.5) < 0.02) v -= 22; // sharp creases
    }
    return [v, v - 2, v - 6];
  });
}

for (const [w, h] of [[600, 750], [2400, 3000]]) {
  test(`flattenBackdropRgba removes folds, keeps lighting and subject at ${w}x${h}`, () => {
    const clean = studio(w, h, false);
    const img = studio(w, h, true);
    const original = new Uint8ClampedArray(img);
    const wall = (nx: number, ny: number) => (nx < 0.24 || nx > 0.76) && ny > 0.02;
    const before = error(img, clean, w, h, wall);
    assert.equal(flattenBackdropRgba(img, w, h, 0.72, 36, [FACE]), true);
    const after = error(img, clean, w, h, wall);
    assert.ok(after < before * 0.35, `folds ${before.toFixed(2)} -> ${after.toFixed(2)}`);
    const face = (nx: number, ny: number) => ((nx - 0.5) / 0.1) ** 2 + ((ny - 0.35) / 0.13) ** 2 < 0.98;
    const body = (nx: number, ny: number) => ny > 0.52 && Math.abs(nx - 0.5) < 0.19;
    assert.equal(error(img, original, w, h, face), 0);
    assert.equal(error(img, original, w, h, body), 0);
  });
}

test('smoothWrinkleRegion softens a crease but keeps a dark strand', () => {
  const w = 300;
  const h = 200;
  const img = paint(w, h, (x, y) => {
    if (Math.abs(y - 60) < 1) return [35, 28, 25];
    const v = 190 - Math.max(0, 1 - Math.abs(x - 150) / 6) * 24;
    return [v, v, v];
  });
  smoothWrinkleRegion(img, w, h, [{ x: 150, y: 100 }], 70, 0.76, 38);
  const crease = img[(100 * w + 150) * 4];
  assert.ok(crease > 181, `crease still ${crease}`);
  assert.ok(img[(60 * w + 150) * 4] < 60, 'strand must survive');
});

test('healStrokeRegion follows the light gradient and keeps skin grain', () => {
  const w = 160;
  const h = 160;
  const noise = makeNoise();
  const truth = (x: number): Rgb => [SKIN[0] - x * 0.3, SKIN[1] - x * 0.3, SKIN[2] - x * 0.3];
  const img = paint(w, h, (x, y) => {
    if (Math.hypot(x - 80, y - 80) < 7) return [95, 60, 50];
    const n = noise() * 10;
    const c = truth(x);
    return [c[0] + n, c[1] + n, c[2] + n];
  });
  healStrokeRegion(img, w, h, [{ x: 80, y: 80 }], 12, 1);
  let bias = 0;
  let sq = 0;
  let n = 0;
  for (let y = 74; y <= 86; y++) {
    for (let x = 74; x <= 86; x++) {
      const d = img[(y * w + x) * 4 + 1] - truth(x)[1];
      bias += d;
      sq += d * d;
      n++;
    }
  }
  bias /= n;
  const std = Math.sqrt(sq / n - bias * bias);
  assert.ok(Math.abs(bias) < 2.5, `colour off by ${bias.toFixed(2)}`);
  assert.ok(std > 1.7 && std < 4.5, `grain should be ~2.9, got ${std.toFixed(2)}`);
});

test('detectBodySpotsInRgba finds arm moles only, not anatomy, hair or face features', () => {
  const w = 900;
  const h = 1100;
  const noise = makeNoise(3);
  const face = { x: 0.5, y: 0.2, rx: 0.1, ry: 0.11, score: 0.99 };
  const moles = [[200, 700, 3], [215, 850, 2.4], [700, 760, 4]];
  const img = paint(w, h, (x, y) => {
    const n = noise() * 7;
    const skin: Rgb = [SKIN[0] + n, SKIN[1] + n, SKIN[2] + n];
    const dark: Rgb = [110 + n, 72 + n, 58 + n];
    if (((x - 450) / 90) ** 2 + ((y - 220) / 121) ** 2 < 1) {
      return Math.hypot(x - 430, y - 240) < 4 ? dark : skin; // nostril-like dot
    }
    const arm = Math.abs(x - 210) < 70 || Math.abs(x - 690) < 70;
    const torso = Math.abs(x - 450) < 140;
    if (y < 420 || (!arm && !torso)) return [120 + n, 140 + n, 165 + n];
    for (const [mx, my, r] of moles) if (Math.hypot(x - mx, y - my) <= r) return dark;
    if (torso && Math.hypot(x - 390, y - 600) < 11) return [165 + n, 105 + n, 95 + n]; // nipple
    if (arm && Math.abs(x - 700 - (y - 950) * 0.4) < 1.2 && Math.abs(y - 950) < 40) return dark; // hair
    return skin;
  });
  const spots = detectBodySpotsInRgba(img, w, h, [face], { sensitivity: 55 });
  for (const [mx, my, r] of moles) {
    const hit = spots.find((s) => Math.hypot(s.x * w - mx, s.y * h - my) < 3);
    assert.ok(hit, `mole at ${mx},${my} missed: ${JSON.stringify(spots)}`);
    assert.ok(hit.radius * h > r, 'heal radius must cover the mole');
  }
  assert.equal(spots.length, moles.length, `false hits: ${JSON.stringify(spots)}`);
  assert.deepEqual(detectBodySpotsInRgba(img, w, h, [], {}), []);
});

test('person mask keeps a limb that the face ovals do not cover', () => {
  const [w, h] = [600, 750];
  const limb = (nx: number, ny: number) => nx > 0.04 && nx < 0.2 && ny > 0.7 && ny < 0.8;
  const img = studio(w, h, true);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (limb(x / w, y / h)) {
        const v = 190 + ((x >> 3) % 2) * 6;
        img.set([v, v - 6, v - 12, 255], (y * w + x) * 4);
      }
    }
  }
  const original = new Uint8ClampedArray(img);
  const mask = paint(w, h, (x, y) => (limb(x / w, y / h) ? [255, 255, 255] : [0, 0, 0]));
  flattenBackdropRgba(img, w, h, 0.72, 36, [FACE], { data: mask, width: w, height: h });
  const inner = (nx: number, ny: number) => nx > 0.07 && nx < 0.17 && ny > 0.72 && ny < 0.78;
  assert.equal(error(img, original, w, h, inner), 0);
});
