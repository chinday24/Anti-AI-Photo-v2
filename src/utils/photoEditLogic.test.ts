import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyAspectRatioToCrop,
  blendLipTintPixel,
  clampCropRect,
  computeAutoColorAdjustments,
  computeAutoLipMaskInRoi,
  computeColorAdjustedPixel,
  DEFAULT_COLOR_ADJUSTMENTS,
  DEFAULT_PHOTO_EDIT,
  detectAutoSpotsInRgba,
  detectAutoTrimBounds,
  evalBilinearBackdrop,
  fitBilinearBackdropModel,
  getEditedOutputDimensions,
  hasActivePhotoEdit,
  hexToRgb,
  isSameColor,
  isSkinToneRgb,
  parseColorPresets,
  transformFaceZonesForEdit,
} from './photoEditLogic.ts';

function makeSolidRgba(
  w: number,
  h: number,
  r: number,
  g: number,
  b: number
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const idx = i * 4;
    buf[idx] = r;
    buf[idx + 1] = g;
    buf[idx + 2] = b;
    buf[idx + 3] = 255;
  }
  return buf;
}

test('detectAutoTrimBounds trims uniform white borders accurately', () => {
  const w = 100;
  const h = 100;
  const rgba = makeSolidRgba(w, h, 255, 255, 255);
  // Draw inner photo region from (15, 20) to (84, 79)
  for (let y = 20; y < 80; y++) {
    for (let x = 15; x < 85; x++) {
      const idx = (y * w + x) * 4;
      rgba[idx] = 80;
      rgba[idx + 1] = 120;
      rgba[idx + 2] = 180;
    }
  }
  const crop = detectAutoTrimBounds(rgba, w, h, 24, 0);
  assert.ok(Math.abs(crop.x - 0.15) < 0.03, `expected x ~0.15, got ${crop.x}`);
  assert.ok(Math.abs(crop.y - 0.2) < 0.03, `expected y ~0.20, got ${crop.y}`);
  assert.ok(Math.abs(crop.w - 0.7) < 0.04, `expected w ~0.70, got ${crop.w}`);
  assert.ok(Math.abs(crop.h - 0.6) < 0.04, `expected h ~0.60, got ${crop.h}`);
});

test('detectAutoTrimBounds trims black letterbox bars', () => {
  const w = 80;
  const h = 100;
  const rgba = makeSolidRgba(w, h, 8, 8, 8);
  for (let y = 16; y < 84; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      rgba[idx] = 200;
      rgba[idx + 1] = 140;
      rgba[idx + 2] = 110;
    }
  }
  const crop = detectAutoTrimBounds(rgba, w, h, 20, 0);
  assert.ok(crop.y > 0.12 && crop.y < 0.2, `expected top trim, got ${crop.y}`);
  assert.ok(crop.h > 0.6 && crop.h < 0.74, `expected height ~0.68, got ${crop.h}`);
  assert.equal(crop.x, 0);
  assert.equal(crop.w, 1);
});

test('detectAutoTrimBounds leaves clean borderless image untouched', () => {
  const w = 60;
  const h = 60;
  const rgba = makeSolidRgba(w, h, 0, 0, 0);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      rgba[idx] = (x * 4) % 255;
      rgba[idx + 1] = (y * 4) % 255;
      rgba[idx + 2] = ((x + y) * 3) % 255;
    }
  }
  const crop = detectAutoTrimBounds(rgba, w, h, 24, 0.5);
  assert.deepEqual(crop, { x: 0, y: 0, w: 1, h: 1 });
});

test('clampCropRect and applyAspectRatioToCrop stay normalized inside [0, 1]', () => {
  const clamped = clampCropRect({ x: -0.2, y: 0.9, w: 0.5, h: 0.5 });
  assert.equal(clamped.x, 0);
  assert.equal(clamped.y, 0.5);
  assert.equal(clamped.w, 0.5);
  assert.equal(clamped.h, 0.5);

  const square = applyAspectRatioToCrop(
    { x: 0, y: 0, w: 1, h: 1 },
    1,
    1200,
    800
  );
  const pxW = square.w * 1200;
  const pxH = square.h * 800;
  assert.ok(Math.abs(pxW - pxH) < 2, `expected square crop, got ${pxW}x${pxH}`);
  assert.ok(square.x >= 0 && square.y >= 0);
  assert.ok(square.x + square.w <= 1.0001 && square.y + square.h <= 1.0001);
});

test('computeColorAdjustedPixel is identity on defaults and respects warm/cool/BW', () => {
  assert.deepEqual(
    computeColorAdjustedPixel(120, 130, 140, DEFAULT_COLOR_ADJUSTMENTS),
    [120, 130, 140]
  );

  const brighter = computeColorAdjustedPixel(100, 100, 100, {
    ...DEFAULT_COLOR_ADJUSTMENTS,
    exposure: 35,
  });
  assert.ok(brighter[0] > 125 && brighter[1] > 125 && brighter[2] > 125);

  const warmer = computeColorAdjustedPixel(128, 128, 128, {
    ...DEFAULT_COLOR_ADJUSTMENTS,
    temperature: 40,
  });
  assert.ok(warmer[0] > warmer[2], `expected warmer R > B, got ${warmer}`);

  const bw = computeColorAdjustedPixel(220, 80, 40, {
    ...DEFAULT_COLOR_ADJUSTMENTS,
    saturation: -100,
  });
  assert.ok(Math.abs(bw[0] - bw[1]) <= 1 && Math.abs(bw[1] - bw[2]) <= 1);
});

test('blendLipTintPixel shifts tint toward lip color while preserving luminance contrast', () => {
  const red = hexToRgb('#C8233C');
  const darkLip = blendLipTintPixel(90, 70, 70, red, 0.7, 0.2);
  const brightLip = blendLipTintPixel(200, 175, 175, red, 0.7, 0.2);
  assert.ok(darkLip[0] > darkLip[1], 'expected red shift on dark lip pixel');
  assert.ok(
    brightLip[0] > darkLip[0] && brightLip[1] > darkLip[1],
    'expected natural highlight/shadow contrast preserved'
  );
});

test('hasActivePhotoEdit and getEditedOutputDimensions handle rotation and crop', () => {
  assert.equal(hasActivePhotoEdit(undefined), false);
  assert.equal(hasActivePhotoEdit(DEFAULT_PHOTO_EDIT), false);

  const rotated = {
    ...DEFAULT_PHOTO_EDIT,
    rotation: 90 as const,
    crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 },
  };
  assert.equal(hasActivePhotoEdit(rotated), true);
  assert.deepEqual(getEditedOutputDimensions(1000, 600, rotated), {
    width: 480,
    height: 800,
  });
});

test('detectAutoTrimBounds ignores dust specks on white border and cleans transition sliver', () => {
  const w = 100;
  const h = 100;
  const rgba = makeSolidRgba(w, h, 255, 255, 255);
  // Inner photo region from (16, 16) to (83, 83)
  for (let y = 16; y < 84; y++) {
    for (let x = 16; x < 84; x++) {
      const idx = (y * w + x) * 4;
      rgba[idx] = 60;
      rgba[idx + 1] = 100;
      rgba[idx + 2] = 150;
    }
  }
  // Sprinkle stray dark scanner dust specks inside the white border (2 pixels per row)
  rgba[(5 * w + 20) * 4] = 30;
  rgba[(5 * w + 20) * 4 + 1] = 30;
  rgba[(5 * w + 20) * 4 + 2] = 30;
  rgba[(0 * w + 4) * 4] = 20; // even on edge row 0!
  // Add a 1px soft anti-aliased transition hairline at y=15 (slightly off-white)
  for (let x = 16; x < 84; x++) {
    const idx = (15 * w + x) * 4;
    rgba[idx] = 228;
    rgba[idx + 1] = 230;
    rgba[idx + 2] = 232;
  }

  const crop = detectAutoTrimBounds(rgba, w, h, 24, 0);
  assert.ok(crop.y >= 0.16 && crop.y <= 0.18, `expected sliver trimmed cleanly, got y=${crop.y}`);
  assert.ok(crop.x >= 0.15 && crop.x <= 0.18, `expected left border trimmed past dust, got x=${crop.x}`);
  assert.ok(crop.w <= 0.70, `expected trimmed width <= 0.70, got ${crop.w}`);
});

test('computeAutoColorAdjustments lifts dark underexposed warm image naturally', () => {
  const w = 64;
  const h = 64;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const lum = 45 + Math.round(((x + y) / (w + h)) * 55); // dark 45..100 range
      rgba[idx] = lum + 24; // warm cast
      rgba[idx + 1] = lum + 5;
      rgba[idx + 2] = Math.max(0, lum - 18);
      rgba[idx + 3] = 255;
    }
  }
  const adj = computeAutoColorAdjustments(rgba, w, h);
  assert.ok(adj.exposure > 10, `expected exposure lift, got ${adj.exposure}`);
  assert.ok(adj.shadows > 0, `expected shadow lift, got ${adj.shadows}`);
  assert.ok(adj.contrast > 0, `expected contrast recovery, got ${adj.contrast}`);
  assert.ok(adj.temperature < 0, `expected cool compensation for warm cast, got ${adj.temperature}`);
});

test('parseColorPresets round-trips saved presets and drops broken entries', () => {
  const color = { ...DEFAULT_COLOR_ADJUSTMENTS, exposure: 12, temperature: -8, whiteBalance: 'custom' as const };
  const saved = JSON.stringify([
    { id: 'a', name: 'Studio', color },
    { id: 'b', name: 'Hỏng' },
    null,
    { id: 'c', name: 'Lố', color: { exposure: 900, vignette: -5, contrast: 'x' } },
  ]);
  const list = parseColorPresets(saved);
  assert.deepEqual(list.map((p) => p.id), ['a', 'c']);
  assert.deepEqual(list[0].color, color);
  assert.equal(isSameColor(list[0].color, color), true);
  assert.equal(isSameColor(list[0].color, { ...color, colorEnabled: false }), false);
  assert.equal(list[1].color.exposure, 100);
  assert.equal(list[1].color.vignette, 0);
  assert.equal(list[1].color.contrast, 0);
  assert.deepEqual(parseColorPresets('{bad'), []);
  assert.deepEqual(parseColorPresets(null), []);
});

test('isSkinToneRgb classifies warm skin tones and rejects blue/green backgrounds', () => {
  assert.equal(isSkinToneRgb(220, 178, 152), true); // fair Asian skin
  assert.equal(isSkinToneRgb(176, 128, 98), true); // golden/tan skin
  assert.equal(isSkinToneRgb(110, 74, 54), true); // deep skin
  assert.equal(isSkinToneRgb(40, 140, 220), false); // blue studio wall
  assert.equal(isSkinToneRgb(40, 200, 70), false); // green screen
});

test('detectAutoSpotsInRgba detects red acne on cheek & backdrop dust while protecting eyes and lips', () => {
  const w = 160;
  const h = 160;
  const rgba = makeSolidRgba(w, h, 232, 232, 236); // uniform studio grey backdrop

  // Face oval at center (0.5, 0.5, rx=0.25, ry=0.30) filled with smooth skin tone
  const cx = w * 0.5;
  const cy = h * 0.5;
  const rx = w * 0.25;
  const ry = h * 0.30;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      if (dx * dx + dy * dy <= 1.0) {
        const i = (y * w + x) * 4;
        rgba[i] = 216;
        rgba[i + 1] = 176;
        rgba[i + 2] = 152;
      }
    }
  }

  const paintDot = (px: number, py: number, r: number, cr: number, cg: number, cb: number) => {
    for (let y = Math.floor(py - r); y <= Math.ceil(py + r); y++) {
      for (let x = Math.floor(px - r); x <= Math.ceil(px + r); x++) {
        if ((x - px) ** 2 + (y - py) ** 2 <= r * r && x >= 0 && x < w && y >= 0 && y < h) {
          const i = (y * w + x) * 4;
          rgba[i] = cr;
          rgba[i + 1] = cg;
          rgba[i + 2] = cb;
        }
      }
    }
  };

  // Synthetic red pimple on left lower cheek (safe skin region)
  const acneX = Math.round(cx - rx * 0.52);
  const acneY = Math.round(cy + ry * 0.14);
  paintDot(acneX, acneY, 2.3, 195, 78, 72);

  // Synthetic dark eyes (MUST be excluded!)
  const eyeY = Math.round(cy - ry * 0.19);
  paintDot(Math.round(cx - rx * 0.36), eyeY, 2.5, 45, 35, 30);
  paintDot(Math.round(cx + rx * 0.36), eyeY, 2.5, 45, 35, 30);

  // Synthetic dark dust speck on flat backdrop (top-left corner)
  const dustX = 24;
  const dustY = 24;
  paintDot(dustX, dustY, 1.8, 75, 75, 80);

  const spots = detectAutoSpotsInRgba(
    rgba,
    w,
    h,
    [{ x: 0.5, y: 0.5, rx: 0.25, ry: 0.30, score: 0.99 }],
    { sensitivity: 65, includeBackdropDust: true }
  );

  const foundAcne = spots.some(
    (s) => s.kind === 'skin' && Math.hypot(s.x * w - acneX, s.y * h - acneY) < 6
  );
  const foundDust = spots.some(
    (s) => s.kind === 'backdrop' && Math.hypot(s.x * w - dustX, s.y * h - dustY) < 6
  );
  const hitEye = spots.some(
    (s) =>
      Math.hypot(s.x * w - (cx - rx * 0.36), s.y * h - eyeY) < 8 ||
      Math.hypot(s.x * w - (cx + rx * 0.36), s.y * h - eyeY) < 8
  );

  assert.equal(foundAcne, true, `expected acne dot detected, spots=${JSON.stringify(spots)}`);
  assert.equal(foundDust, true, `expected backdrop dust detected, spots=${JSON.stringify(spots)}`);
  assert.equal(hitEye, false, 'eyes MUST never be targeted by auto spot detector');
});

test('fitBilinearBackdropModel tracks directional softbox gradient accurately', () => {
  const w = 100;
  const h = 100;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const val = Math.round(230 - (x / w) * 60 - (y / h) * 30);
      rgba[i] = val;
      rgba[i + 1] = val;
      rgba[i + 2] = val + 5;
      rgba[i + 3] = 255;
    }
  }
  const model = fitBilinearBackdropModel(rgba, w, h);
  const mid = evalBilinearBackdrop(model, 0.5, 0.5);
  assert.ok(model.tl[0] > model.tr[0] + 35, 'expected brighter left than right corner');
  assert.ok(Math.abs(mid[0] - 185) < 12, `expected midtone ~185, got ${mid[0]}`);
});

test('computeAutoLipMaskInRoi segments red lips accurately and skips teeth & flat skin', () => {
  const w = 80;
  const h = 48;
  const skin: [number, number, number] = [215, 178, 154];
  const rgba = makeSolidRgba(w, h, skin[0], skin[1], skin[2]);

  // Flat uniform skin must return empty mask
  const flat = computeAutoLipMaskInRoi(rgba, w, h, skin);
  assert.equal(flat.coverage, 0);

  // Paint oval lips + bright white teeth slit in middle
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (x - w / 2) / 20;
      const dy = (y - h / 2) / 9;
      if (dx * dx + dy * dy <= 1.0) {
        const i = (y * w + x) * 4;
        rgba[i] = 196;
        rgba[i + 1] = 102;
        rgba[i + 2] = 106;
      }
      // teeth band
      if (Math.abs(x - w / 2) < 9 && Math.abs(y - h / 2) < 2) {
        const i = (y * w + x) * 4;
        rgba[i] = 242;
        rgba[i + 1] = 240;
        rgba[i + 2] = 236;
      }
    }
  }

  const res = computeAutoLipMaskInRoi(rgba, w, h, skin);
  assert.ok(res.coverage > 0.08 && res.coverage < 0.45, `unexpected lip coverage ${res.coverage}`);
  // Corner cheek skin pixel must be 0
  assert.equal(res.mask[2 * w + 2], 0);
  // Upper lip pixel must be strongly masked
  assert.ok(res.mask[Math.round(h / 2 - 5) * w + Math.round(w / 2)] > 0.4);
  // Teeth center should stay suppressed vs upper lip
  assert.ok(
    res.mask[Math.round(h / 2) * w + Math.round(w / 2)] <
      res.mask[Math.round(h / 2 - 5) * w + Math.round(w / 2)]
  );
});

test('transformFaceZonesForEdit maps rotation, flipX, and crop accurately', () => {
  const raw = [{ x: 0.25, y: 0.25, rx: 0.1, ry: 0.15, score: 0.99 }];
  const rotated = transformFaceZonesForEdit(raw, {
    crop: { x: 0, y: 0, w: 1, h: 1 },
    rotation: 90,
    flipX: false,
  });
  assert.equal(rotated.length, 1);
  assert.ok(Math.abs(rotated[0].x - 0.75) < 0.001);
  assert.ok(Math.abs(rotated[0].y - 0.25) < 0.001);
  assert.ok(Math.abs(rotated[0].rx - 0.15) < 0.001);
  assert.ok(Math.abs(rotated[0].ry - 0.1) < 0.001);

  const cropped = transformFaceZonesForEdit(raw, {
    crop: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 },
    rotation: 0,
    flipX: false,
  });
  assert.equal(cropped.length, 1);
  assert.ok(Math.abs(cropped[0].x - 0.3) < 0.001);
  assert.ok(Math.abs(cropped[0].y - 0.3) < 0.001);
  assert.ok(Math.abs(cropped[0].rx - 0.2) < 0.001);
});

test('transformFaceZonesForEdit carries the Face Mesh lip mask through rotation and flip', () => {
  const cols = 20;
  const rows = 20;
  const data = new Uint8Array(cols * rows);
  // Lip blob in the top-left quadrant of the mask box (source space)
  for (let r = 2; r < 8; r++) for (let c = 2; c < 8; c++) data[r * cols + c] = 255;
  const raw = [
    {
      x: 0.5,
      y: 0.5,
      rx: 0.2,
      ry: 0.2,
      lipMask: { x0: 0.2, y0: 0.2, w: 0.6, h: 0.6, cols, rows, data },
    },
  ];
  const centroid = (m: { x0: number; y0: number; w: number; h: number; cols: number; rows: number; data: Uint8Array }) => {
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (let r = 0; r < m.rows; r++) {
      for (let c = 0; c < m.cols; c++) {
        if (m.data[r * m.cols + c] > 127) {
          sx += m.x0 + ((c + 0.5) / m.cols) * m.w;
          sy += m.y0 + ((r + 0.5) / m.rows) * m.h;
          n++;
        }
      }
    }
    return { x: sx / n, y: sy / n };
  };

  const none = transformFaceZonesForEdit(raw, { crop: { x: 0, y: 0, w: 1, h: 1 }, rotation: 0, flipX: false });
  const c0 = centroid(none[0].lipMask!);
  assert.ok(Math.abs(c0.x - 0.35) < 0.04 && Math.abs(c0.y - 0.35) < 0.04, `identity centroid ${c0.x},${c0.y}`);

  // rotation 90: source (x, y) -> (1 - y, x) so (0.35, 0.35) -> (0.65, 0.35)
  const rot = transformFaceZonesForEdit(raw, { crop: { x: 0, y: 0, w: 1, h: 1 }, rotation: 90, flipX: false });
  const c90 = centroid(rot[0].lipMask!);
  assert.ok(Math.abs(c90.x - 0.65) < 0.04 && Math.abs(c90.y - 0.35) < 0.04, `rot90 centroid ${c90.x},${c90.y}`);

  // flipX: (0.35, 0.35) -> (0.65, 0.35)
  const flip = transformFaceZonesForEdit(raw, { crop: { x: 0, y: 0, w: 1, h: 1 }, rotation: 0, flipX: true });
  const cf = centroid(flip[0].lipMask!);
  assert.ok(Math.abs(cf.x - 0.65) < 0.04 && Math.abs(cf.y - 0.35) < 0.04, `flip centroid ${cf.x},${cf.y}`);
});

