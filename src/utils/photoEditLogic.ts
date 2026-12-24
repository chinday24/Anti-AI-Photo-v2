import type {
  ColorAdjustments,
  DetectedFaceZone,
  LipMask,
  PhotoCropRect,
  PhotoEditConfig,
  WhiteBalanceMode,
} from '../types/studio';

export const FULL_CROP: PhotoCropRect = { x: 0, y: 0, w: 1, h: 1 };

export const DEFAULT_COLOR_ADJUSTMENTS: ColorAdjustments = {
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  temperature: 0,
  tint: 0,
  vibrance: 0,
  saturation: 0,
  clarity: 0,
  vignette: 0,
};

export const DEFAULT_PHOTO_EDIT: PhotoEditConfig = {
  crop: { ...FULL_CROP },
  rotation: 0,
  flipX: false,
  color: { ...DEFAULT_COLOR_ADJUSTMENTS },
  autoBackdropSmooth: false,
  autoBackdropStrength: 0.72,
  autoBackdropTolerance: 36,
  autoLipEnabled: false,
  autoLipColor: '#C8233C',
  autoLipOpacity: 0.52,
  autoLipGloss: 0.25,
  strokes: [],
};

export const WHITE_BALANCE_OPTIONS: {
  id: WhiteBalanceMode;
  name: string;
  temperature: number;
  tint: number;
}[] = [
  { id: 'as_shot', name: 'As Shot', temperature: 0, tint: 0 },
  { id: 'auto', name: 'Auto', temperature: 0, tint: 0 }, // values computed from the image
  { id: 'daylight', name: 'Daylight', temperature: 8, tint: 4 },
  { id: 'cloudy', name: 'Cloudy', temperature: 18, tint: 8 },
  { id: 'shade', name: 'Shade', temperature: 28, tint: 10 },
  { id: 'tungsten', name: 'Tungsten', temperature: -42, tint: -4 },
  { id: 'fluorescent', name: 'Fluorescent', temperature: -18, tint: 22 },
];

export interface ColorPresetOption {
  id: string;
  name: string;
  color: ColorAdjustments;
}

export const COLOR_PRESETS: ColorPresetOption[] = [
  {
    id: 'original',
    name: 'Ảnh gốc',
    color: { ...DEFAULT_COLOR_ADJUSTMENTS },
  },
  {
    id: 'korean_bright',
    name: 'Sáng trong Hàn',
    color: {
      exposure: 18,
      contrast: -6,
      highlights: -18,
      shadows: 26,
      whites: 12,
      blacks: 6,
      temperature: -6,
      tint: 8,
      vibrance: 10,
      saturation: -6,
      clarity: 12,
      vignette: 0,
    },
  },
  {
    id: 'rosy_portrait',
    name: 'Da hồng hào',
    color: {
      exposure: 10,
      contrast: 8,
      highlights: -12,
      shadows: 18,
      whites: 8,
      blacks: -4,
      temperature: 6,
      tint: 16,
      vibrance: 14,
      saturation: 2,
      clarity: 10,
      vignette: 8,
    },
  },
  {
    id: 'wedding_luxury',
    name: 'Cưới sang trọng',
    color: {
      exposure: 6,
      contrast: 16,
      highlights: -22,
      shadows: 16,
      whites: 10,
      blacks: -10,
      temperature: 10,
      tint: 4,
      vibrance: 8,
      saturation: -8,
      clarity: 18,
      vignette: 18,
    },
  },
  {
    id: 'warm_film',
    name: 'Film ấm nhẹ',
    color: {
      exposure: 4,
      contrast: 10,
      highlights: -20,
      shadows: 22,
      whites: -4,
      blacks: 14,
      temperature: 26,
      tint: 6,
      vibrance: 12,
      saturation: -10,
      clarity: 8,
      vignette: 22,
    },
  },
  {
    id: 'bw_studio',
    name: 'Đen trắng mịn',
    color: {
      exposure: 6,
      contrast: 26,
      highlights: -14,
      shadows: 14,
      whites: 12,
      blacks: -14,
      temperature: 0,
      tint: 0,
      vibrance: 0,
      saturation: -100,
      clarity: 22,
      vignette: 20,
    },
  },
];

const COLOR_KEYS = Object.keys(DEFAULT_COLOR_ADJUSTMENTS) as Array<
  Exclude<keyof ColorAdjustments, 'whiteBalance' | 'colorEnabled'>
>;

/** Same visible result: every slider and the colour on/off switch match. */
export function isSameColor(a: ColorAdjustments, b: ColorAdjustments): boolean {
  return (
    COLOR_KEYS.every((k) => a[k] === b[k]) &&
    (a.colorEnabled !== false) === (b.colorEnabled !== false)
  );
}

/** Reads saved user presets, dropping broken entries and clamping values to slider range. */
export function parseColorPresets(raw: string | null): ColorPresetOption[] {
  if (!raw) return [];
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const out: ColorPresetOption[] = [];
  for (const item of list) {
    const p = item as Partial<ColorPresetOption> | null;
    if (!p || typeof p.id !== 'string' || typeof p.name !== 'string' || !p.color) continue;
    const color: ColorAdjustments = { ...DEFAULT_COLOR_ADJUSTMENTS };
    for (const k of COLOR_KEYS) {
      const v = Number(p.color[k]);
      const min = k === 'clarity' || k === 'vignette' ? 0 : -100;
      color[k] = Number.isFinite(v) ? Math.max(min, Math.min(100, v)) : 0;
    }
    if (p.color.colorEnabled === false) color.colorEnabled = false;
    const wb = p.color.whiteBalance;
    if (wb === 'custom' || WHITE_BALANCE_OPTIONS.some((o) => o.id === wb)) color.whiteBalance = wb;
    out.push({ id: p.id, name: p.name, color });
  }
  return out;
}

export const LIP_COLOR_SWATCHES: Array<{ name: string; hex: string }> = [
  { name: 'Đỏ thuần', hex: '#C8233C' },
  { name: 'Hồng phấn', hex: '#E87C9A' },
  { name: 'Hồng baby', hex: '#F08FA8' },
  { name: 'Hồng cánh sen', hex: '#D9507A' },
  { name: 'Hồng đào', hex: '#DF6E73' },
  { name: 'Cam đất', hex: '#C25B43' },
  { name: 'Hồng đất', hex: '#B45D6A' },
  { name: 'Đỏ rượu', hex: '#8A1C32' },
  { name: 'San hô', hex: '#E0575E' },
];

export const CROP_ASPECT_PRESETS: Array<{
  id: string;
  label: string;
  ratio: number | null;
}> = [
  { id: 'free', label: 'Tự do', ratio: null },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '2:3', label: '2:3', ratio: 2 / 3 },
  { id: '3:2', label: '3:2', ratio: 3 / 2 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
];

export function clonePhotoEdit(edit?: PhotoEditConfig): PhotoEditConfig {
  if (!edit) {
    return {
      crop: { ...FULL_CROP },
      rotation: 0,
      flipX: false,
      color: { ...DEFAULT_COLOR_ADJUSTMENTS },
      autoBackdropSmooth: false,
      autoBackdropStrength: 0.72,
      autoBackdropTolerance: 36,
      autoLipEnabled: false,
      autoLipColor: '#C8233C',
      autoLipOpacity: 0.52,
      autoLipGloss: 0.25,
      autoClothesSmooth: false,
      autoClothesStrength: 0.6,
      strokes: [],
    };
  }
  return {
    crop: { ...edit.crop },
    rotation: edit.rotation,
    flipX: edit.flipX,
    color: { ...edit.color },
    autoBackdropSmooth: edit.autoBackdropSmooth,
    autoBackdropStrength: edit.autoBackdropStrength,
    autoBackdropTolerance: edit.autoBackdropTolerance,
    autoLipEnabled: Boolean(edit.autoLipEnabled),
    autoLipColor: edit.autoLipColor || '#C8233C',
    autoLipOpacity: edit.autoLipOpacity ?? 0.52,
    autoLipGloss: edit.autoLipGloss ?? 0.25,
    autoClothesSmooth: Boolean(edit.autoClothesSmooth),
    autoClothesStrength: edit.autoClothesStrength ?? 0.6,
    strokes: edit.strokes.map((s) => ({
      ...s,
      points: s.points.map((p) => ({ ...p })),
    })),
  };
}

export function isCropModified(crop: PhotoCropRect): boolean {
  return (
    crop.x > 0.002 ||
    crop.y > 0.002 ||
    crop.w < 0.998 ||
    crop.h < 0.998
  );
}

export function isColorModified(color: ColorAdjustments): boolean {
  return (
    color.exposure !== 0 ||
    color.contrast !== 0 ||
    color.highlights !== 0 ||
    color.shadows !== 0 ||
    color.whites !== 0 ||
    color.blacks !== 0 ||
    color.temperature !== 0 ||
    color.tint !== 0 ||
    color.vibrance !== 0 ||
    color.saturation !== 0 ||
    color.clarity !== 0 ||
    color.vignette !== 0
  );
}

export function hasActivePhotoEdit(edit?: PhotoEditConfig): boolean {
  if (!edit) return false;
  if (edit.rotation !== 0 || edit.flipX) return true;
  if (isCropModified(edit.crop)) return true;
  if (isColorModified(edit.color)) return true;
  if (edit.autoBackdropSmooth && edit.autoBackdropStrength > 0.01) return true;
  if (edit.autoClothesSmooth) return true;
  if (edit.autoLipEnabled && (edit.autoLipOpacity ?? 0.52) > 0.01) return true;
  if (edit.strokes.length > 0) return true;
  return false;
}

export function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function clampByte(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

export function clampCropRect(rect: PhotoCropRect): PhotoCropRect {
  const minSize = 0.05;
  let w = Number.isFinite(rect.w) ? rect.w : 1;
  let h = Number.isFinite(rect.h) ? rect.h : 1;
  w = Math.max(minSize, Math.min(1, w));
  h = Math.max(minSize, Math.min(1, h));
  let x = Number.isFinite(rect.x) ? rect.x : 0;
  let y = Number.isFinite(rect.y) ? rect.y : 0;
  x = Math.max(0, Math.min(1 - w, x));
  y = Math.max(0, Math.min(1 - h, y));
  return { x, y, w, h };
}

export function applyAspectRatioToCrop(
  rect: PhotoCropRect,
  ratio: number | null,
  imgW: number,
  imgH: number
): PhotoCropRect {
  const safe = clampCropRect(rect);
  if (!ratio || ratio <= 0 || imgW <= 0 || imgH <= 0) return safe;

  const cx = safe.x + safe.w / 2;
  const cy = safe.y + safe.h / 2;
  const curPxW = safe.w * imgW;
  const curPxH = safe.h * imgH;

  let nextPxW = curPxW;
  let nextPxH = nextPxW / ratio;
  if (nextPxH > curPxH) {
    nextPxH = curPxH;
    nextPxW = nextPxH * ratio;
  }
  if (nextPxW > imgW) {
    nextPxW = imgW;
    nextPxH = nextPxW / ratio;
  }
  if (nextPxH > imgH) {
    nextPxH = imgH;
    nextPxW = nextPxH * ratio;
  }

  const nw = nextPxW / imgW;
  const nh = nextPxH / imgH;
  return clampCropRect({
    x: cx - nw / 2,
    y: cy - nh / 2,
    w: nw,
    h: nh,
  });
}

export function getOrientedDimensions(
  srcW: number,
  srcH: number,
  rotation: 0 | 90 | 180 | 270
): { width: number; height: number } {
  if (rotation === 90 || rotation === 270) {
    return { width: srcH, height: srcW };
  }
  return { width: srcW, height: srcH };
}

export function getEditedOutputDimensions(
  srcW: number,
  srcH: number,
  edit?: PhotoEditConfig
): { width: number; height: number } {
  if (!edit) return { width: srcW, height: srcH };
  const oriented = getOrientedDimensions(srcW, srcH, edit.rotation);
  const crop = clampCropRect(edit.crop);
  return {
    width: Math.max(1, Math.round(oriented.width * crop.w)),
    height: Math.max(1, Math.round(oriented.height * crop.h)),
  };
}

/**
 * Pro-grade lightweight edge-trim detector:
 * 1) Uses per-side MEDIAN border color (immune to scanner dust specks & corner noise).
 * 2) Scans rows/cols with adaptive percentage tolerance (handles mild scanner shading & JPEG noise).
 * 3) Runs an anti-sliver refinement pass to strip 1–2px anti-aliased white/black transition hairlines.
 */
export function detectAutoTrimBounds(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  tolerance = 28,
  marginPct = 0
): PhotoCropRect {
  if (width < 8 || height < 8 || rgba.length < width * height * 4) {
    return { ...FULL_CROP };
  }

  const tol = Math.max(4, Math.min(100, tolerance));
  const tolSq = tol * tol * 3;
  // Slightly wider tolerance only for detecting soft anti-aliased border transition slivers
  const sliverTolSq = Math.min(120, tol * 1.45) ** 2 * 3;

  const medianOf = (arr: number[]): number => {
    if (arr.length === 0) return 0;
    arr.sort((a, b) => a - b);
    const mid = arr.length >> 1;
    return arr.length % 2 === 0 ? (arr[mid - 1] + arr[mid]) * 0.5 : arr[mid];
  };

  const sampleMedianRowColor = (y: number): [number, number, number] => {
    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];
    const step = Math.max(1, Math.floor(width / 32));
    for (let x = 0; x < width; x += step) {
      const idx = (y * width + x) * 4;
      rs.push(rgba[idx]);
      gs.push(rgba[idx + 1]);
      bs.push(rgba[idx + 2]);
    }
    return [medianOf(rs), medianOf(gs), medianOf(bs)];
  };

  const sampleMedianColColor = (
    x: number,
    yStart: number,
    yEnd: number
  ): [number, number, number] => {
    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];
    const span = Math.max(1, yEnd - yStart + 1);
    const step = Math.max(1, Math.floor(span / 32));
    for (let y = yStart; y <= yEnd; y += step) {
      const idx = (y * width + x) * 4;
      rs.push(rgba[idx]);
      gs.push(rgba[idx + 1]);
      bs.push(rgba[idx + 2]);
    }
    return [medianOf(rs), medianOf(gs), medianOf(bs)];
  };

  const rowMatchRatio = (
    y: number,
    ref: [number, number, number],
    maxDistSq: number
  ): number => {
    let matched = 0;
    let total = 0;
    const step = width > 180 ? 2 : 1;
    for (let x = 0; x < width; x += step) {
      const idx = (y * width + x) * 4;
      const dr = rgba[idx] - ref[0];
      const dg = rgba[idx + 1] - ref[1];
      const db = rgba[idx + 2] - ref[2];
      total++;
      if (dr * dr + dg * dg + db * db <= maxDistSq) matched++;
    }
    return matched / Math.max(1, total);
  };

  const colMatchRatio = (
    x: number,
    yStart: number,
    yEnd: number,
    ref: [number, number, number],
    maxDistSq: number
  ): number => {
    let matched = 0;
    let total = 0;
    const span = yEnd - yStart + 1;
    const step = span > 180 ? 2 : 1;
    for (let y = yStart; y <= yEnd; y += step) {
      const idx = (y * width + x) * 4;
      const dr = rgba[idx] - ref[0];
      const dg = rgba[idx + 1] - ref[1];
      const db = rgba[idx + 2] - ref[2];
      total++;
      if (dr * dr + dg * dg + db * db <= maxDistSq) matched++;
    }
    return matched / Math.max(1, total);
  };

  const topRef = sampleMedianRowColor(0);
  const botRef = sampleMedianRowColor(height - 1);

  const maxTrimH = Math.floor(height * 0.45);
  const maxTrimW = Math.floor(width * 0.45);
  const BORDER_KEEP_RATIO = 0.94; // Allows up to 6% dust specks/JPEG artifacts on border row

  let top = 0;
  while (top < maxTrimH && rowMatchRatio(top, topRef, tolSq) >= BORDER_KEEP_RATIO) {
    top++;
  }
  let bottom = height - 1;
  while (
    bottom > height - 1 - maxTrimH &&
    rowMatchRatio(bottom, botRef, tolSq) >= BORDER_KEEP_RATIO
  ) {
    bottom--;
  }
  // If top and bottom both ran to the cap (uniform flat photo), abort vertical trim
  if (top >= maxTrimH && bottom <= height - 1 - maxTrimH) {
    top = 0;
    bottom = height - 1;
  }

  // Anti-sliver cleanup for top/bottom blurred transition hairlines (when real border was found)
  if (top >= height * 0.015) {
    for (let k = 0; k < 2 && top < maxTrimH; k++) {
      if (rowMatchRatio(top, topRef, sliverTolSq) >= 0.58) top++;
      else break;
    }
  }
  if (height - 1 - bottom >= height * 0.015) {
    for (let k = 0; k < 2 && bottom > height - 1 - maxTrimH; k++) {
      if (rowMatchRatio(bottom, botRef, sliverTolSq) >= 0.58) bottom--;
      else break;
    }
  }

  const leftRef = sampleMedianColColor(0, top, bottom);
  const rightRef = sampleMedianColColor(width - 1, top, bottom);

  let left = 0;
  while (left < maxTrimW && colMatchRatio(left, top, bottom, leftRef, tolSq) >= BORDER_KEEP_RATIO) {
    left++;
  }
  let right = width - 1;
  while (
    right > width - 1 - maxTrimW &&
    colMatchRatio(right, top, bottom, rightRef, tolSq) >= BORDER_KEEP_RATIO
  ) {
    right--;
  }
  // If left and right both ran to the cap (solid studio backdrop/uniform region), abort horizontal trim
  if (left >= maxTrimW && right <= width - 1 - maxTrimW) {
    left = 0;
    right = width - 1;
  }

  // Anti-sliver cleanup for left/right blurred transition hairlines
  if (left >= width * 0.015) {
    for (let k = 0; k < 2 && left < maxTrimW; k++) {
      if (colMatchRatio(left, top, bottom, leftRef, sliverTolSq) >= 0.58) left++;
      else break;
    }
  }
  if (width - 1 - right >= width * 0.015) {
    for (let k = 0; k < 2 && right > width - 1 - maxTrimW; k++) {
      if (colMatchRatio(right, top, bottom, rightRef, sliverTolSq) >= 0.58) right--;
      else break;
    }
  }

  // Require at least 1.5% border detected on any side to avoid noisy micro-crops
  if (
    top < height * 0.015 &&
    height - 1 - bottom < height * 0.015 &&
    left < width * 0.015 &&
    width - 1 - right < width * 0.015
  ) {
    return { ...FULL_CROP };
  }

  const padX = (marginPct / 100) * width;
  const padY = (marginPct / 100) * height;
  const x0 = Math.max(0, left - padX);
  const y0 = Math.max(0, top - padY);
  const x1 = Math.min(width, right + 1 + padX);
  const y1 = Math.min(height, bottom + 1 + padY);

  return clampCropRect({
    x: x0 / width,
    y: y0 / height,
    w: (x1 - x0) / width,
    h: (y1 - y0) / height,
  });
}

/**
 * Pure histogram-based "Auto Đẹp" studio enhancer.
 * Balances under/over exposure, stretches crushed dynamic range gently,
 * lifts muddy shadows, and applies safe damped white balance without washing out skin tones.
 */
export function computeAutoColorAdjustments(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): ColorAdjustments {
  const base: ColorAdjustments = { ...DEFAULT_COLOR_ADJUSTMENTS };
  const totalPixels = width * height;
  if (totalPixels < 64 || rgba.length < totalPixels * 4) return base;

  const hist = new Uint32Array(256);
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let count = 0;
  let satSum = 0;

  // Stride sampling for ultra-fast histogram analysis
  const stride = totalPixels > 30000 ? 4 : totalPixels > 8000 ? 2 : 1;
  for (let i = 0; i < totalPixels; i += stride) {
    const idx = i * 4;
    if (rgba[idx + 3] < 200) continue;
    const r = rgba[idx];
    const g = rgba[idx + 1];
    const b = rgba[idx + 2];
    const lum = Math.min(255, Math.max(0, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)));
    hist[lum]++;
    count++;

    // Exclude near-clipped blacks/whites from grey-world white balance
    if (lum > 24 && lum < 236) {
      sumR += r;
      sumG += g;
      sumB += b;
    }
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    if (maxC > 0) satSum += (maxC - minC) / maxC;
  }

  if (count < 32) return base;

  const percentile = (p: number): number => {
    const target = count * p;
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= target) return i;
    }
    return 255;
  };

  const p2 = percentile(0.02);
  const p50 = percentile(0.5);
  const p98 = percentile(0.98);
  const range = Math.max(1, p98 - p2);
  const avgSat = satSum / count;

  // Exposure correction toward airy natural portrait midtone (~132)
  const midDiff = 137 - p50;
  const exposure = Math.max(-28, Math.min(34, Math.round(midDiff * 0.42)));

  // Lift shadows gently when dark, recover highlights when bright
  const shadows = p2 > 10 && p50 < 120 ? Math.min(26, Math.round((120 - p50) * 0.35)) : 8;
  const highlights = p98 > 242 ? -Math.min(22, Math.round((p98 - 235) * 0.85)) : 0;

  // Contrast & dynamic range recovery when histogram is flat/hazy
  const contrast = range < 175 ? Math.min(26, Math.round((188 - range) * 0.24)) : 10;
  const whites = p98 < 232 ? Math.min(20, Math.round((238 - p98) * 0.42)) : 0;
  const blacks = p2 > 22 ? Math.min(18, Math.round((p2 - 12) * 0.38)) : 0;

  // Gentle damped white balance (capped small so golden hour / creative tones stay natural)
  let temperature = 0;
  let tint = 0;
  const wbTotal = sumR + sumG + sumB;
  if (wbTotal > 0) {
    const avgR = sumR / Math.max(1, count);
    const avgG = sumG / Math.max(1, count);
    const avgB = sumB / Math.max(1, count);
    const avgAll = (avgR + avgG + avgB) / 3;
    if (avgAll > 20) {
      // Positive temp warms image (reduce blue cast), negative cools yellow cast
      const rbDiff = (avgB - avgR) / avgAll;
      temperature = Math.max(-18, Math.min(18, Math.round(rbDiff * 36)));
      const gDiff = (avgG - (avgR + avgB) * 0.5) / avgAll;
      tint = Math.max(-12, Math.min(12, Math.round(gDiff * 28)));
    }
  }

  // Slight vibrance boost when image feels muted
  const vibrance = avgSat < 0.28 ? Math.min(26, Math.round((0.32 - avgSat) * 95)) : 14;
  const clarity = range < 190 ? 16 : 12;

  // Avoid noisy micro-adjustments on an already balanced neutral image
  const normalizeZero = (v: number) => (Math.abs(v) <= 2 ? 0 : v);

  return {
    exposure: normalizeZero(exposure),
    contrast: normalizeZero(contrast),
    highlights: normalizeZero(highlights),
    shadows: normalizeZero(shadows),
    whites: normalizeZero(whites),
    blacks: normalizeZero(blacks),
    temperature: normalizeZero(temperature),
    tint: normalizeZero(tint),
    vibrance: normalizeZero(vibrance),
    saturation: 0,
    clarity,
    vignette: 0,
  };
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = (hex || '#C8233C').replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return [Number.isFinite(r) ? r : 200, Number.isFinite(g) ? g : 35, Number.isFinite(b) ? b : 60];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return [Number.isFinite(r) ? r : 200, Number.isFinite(g) ? g : 35, Number.isFinite(b) ? b : 60];
  }
  return [200, 35, 60];
}

/**
 * Pure Photoshop-like per-pixel color pipeline.
 * Order: Exposure -> Temp/Tint -> Highlights/Shadows -> Whites/Blacks -> Contrast -> Vibrance/Saturation.
 */
export function computeColorAdjustedPixel(
  rIn: number,
  gIn: number,
  bIn: number,
  adj: ColorAdjustments
): [number, number, number] {
  let r = rIn / 255;
  let g = gIn / 255;
  let b = bIn / 255;

  // Exposure (EV stops approximation)
  if (adj.exposure !== 0) {
    const mul = Math.pow(2, adj.exposure / 65);
    r *= mul;
    g *= mul;
    b *= mul;
  }

  // Temperature (warm/cool) & Tint (green/magenta)
  if (adj.temperature !== 0) {
    const t = adj.temperature / 260;
    r += t;
    b -= t;
  }
  if (adj.tint !== 0) {
    const tn = adj.tint / 300;
    g -= tn;
    r += tn * 0.45;
    b += tn * 0.45;
  }

  // Luminance-based Highlights & Shadows (smooth quadratic masks)
  if (adj.highlights !== 0 || adj.shadows !== 0) {
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const clampedLum = lum < 0 ? 0 : lum > 1 ? 1 : lum;
    const shMask = (1 - clampedLum) * (1 - clampedLum);
    const hiMask = clampedLum * clampedLum;
    const delta = (adj.shadows / 240) * shMask + (adj.highlights / 240) * hiMask;
    r += delta;
    g += delta;
    b += delta;
  }

  // Whites & Blacks point stretching
  if (adj.whites !== 0 || adj.blacks !== 0) {
    const blackPt = -adj.blacks / 420;
    const whitePt = 1 - adj.whites / 420;
    const span = Math.max(0.2, whitePt - blackPt);
    r = (r - blackPt) / span;
    g = (g - blackPt) / span;
    b = (b - blackPt) / span;
  }

  // Contrast (mid-tone pivot at 0.5)
  if (adj.contrast !== 0) {
    const factor = 1 + adj.contrast / 130;
    // Linear pivot blended with a smoothstep S-curve: richer mids, gentler highlight/shadow clipping
    const sCurve = (v: number) => {
      const t = v < 0 ? 0 : v > 1 ? 1 : v;
      return t * t * (3 - 2 * t);
    };
    const mixS = Math.min(0.5, Math.abs(adj.contrast) / 120);
    const curve = (v: number) => {
      const lin = (v - 0.5) * factor + 0.5;
      return adj.contrast > 0 ? lin * (1 - mixS) + sCurve(lin) * mixS : lin;
    };
    r = curve(r);
    g = curve(g);
    b = curve(b);
  }

  // Vibrance (protects already-saturated & skin tones) + Saturation
  if (adj.vibrance !== 0 || adj.saturation !== 0) {
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC - minC;
    let vibWeight = Math.max(0, 1 - sat * 1.15);
    // Skin-ish warm hues (R > G > B, moderate saturation) get a softer boost so faces never turn orange
    if (r > g && g > b && sat < 0.6 && (g - b) / Math.max(0.001, r - b) > 0.25) {
      vibWeight *= 0.55;
    }
    const totalSat = 1 + adj.saturation / 100 + (adj.vibrance / 130) * vibWeight;
    const safeSat = Math.max(0, totalSat);
    r = lum + (r - lum) * safeSat;
    g = lum + (g - lum) * safeSat;
    b = lum + (b - lum) * safeSat;
  }

  return [
    clampByte(r * 255),
    clampByte(g * 255),
    clampByte(b * 255),
  ];
}

/**
 * Same result as running computeColorAdjustedPixel() on every pixel, but for a whole
 * RGBA buffer in place: constants are worked out once and nothing is allocated per
 * pixel, which makes colour grading several times faster on big exports.
 */
export function applyColorAdjustmentsRgba(data: Uint8ClampedArray, adj: ColorAdjustments): void {
  const doExposure = adj.exposure !== 0;
  const mul = doExposure ? Math.pow(2, adj.exposure / 65) : 1;
  const doTemp = adj.temperature !== 0;
  const t = adj.temperature / 260;
  const doTint = adj.tint !== 0;
  const tn = adj.tint / 300;
  const doHS = adj.highlights !== 0 || adj.shadows !== 0;
  const shK = adj.shadows / 240;
  const hiK = adj.highlights / 240;
  const doWB = adj.whites !== 0 || adj.blacks !== 0;
  const blackPt = -adj.blacks / 420;
  const whitePt = 1 - adj.whites / 420;
  const span = Math.max(0.2, whitePt - blackPt);
  const doContrast = adj.contrast !== 0;
  const factor = 1 + adj.contrast / 130;
  const mixS = Math.min(0.5, Math.abs(adj.contrast) / 120);
  const contrastUp = adj.contrast > 0;
  const doSat = adj.vibrance !== 0 || adj.saturation !== 0;
  const satBase = 1 + adj.saturation / 100;
  const vibK = adj.vibrance / 130;

  const curve = (v: number) => {
    const lin = (v - 0.5) * factor + 0.5;
    if (!contrastUp) return lin;
    const c = lin < 0 ? 0 : lin > 1 ? 1 : lin;
    return lin * (1 - mixS) + c * c * (3 - 2 * c) * mixS;
  };
  const toByte = (v: number) => {
    const x = v * 255;
    if (!Number.isFinite(x)) return 0;
    return x <= 0 ? 0 : x >= 255 ? 255 : Math.round(x);
  };

  for (let i = 0; i < data.length; i += 4) {
    let r = data[i] / 255;
    let g = data[i + 1] / 255;
    let b = data[i + 2] / 255;

    if (doExposure) {
      r *= mul;
      g *= mul;
      b *= mul;
    }
    if (doTemp) {
      r += t;
      b -= t;
    }
    if (doTint) {
      g -= tn;
      r += tn * 0.45;
      b += tn * 0.45;
    }
    if (doHS) {
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const cl = lum < 0 ? 0 : lum > 1 ? 1 : lum;
      const delta = shK * ((1 - cl) * (1 - cl)) + hiK * (cl * cl);
      r += delta;
      g += delta;
      b += delta;
    }
    if (doWB) {
      r = (r - blackPt) / span;
      g = (g - blackPt) / span;
      b = (b - blackPt) / span;
    }
    if (doContrast) {
      r = curve(r);
      g = curve(g);
      b = curve(b);
    }
    if (doSat) {
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
      const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
      const sat = maxC - minC;
      let vibWeight = Math.max(0, 1 - sat * 1.15);
      if (r > g && g > b && sat < 0.6 && (g - b) / Math.max(0.001, r - b) > 0.25) {
        vibWeight *= 0.55;
      }
      const safeSat = Math.max(0, satBase + vibK * vibWeight);
      r = lum + (r - lum) * safeSat;
      g = lum + (g - lum) * safeSat;
      b = lum + (b - lum) * safeSat;
    }

    data[i] = toByte(r);
    data[i + 1] = toByte(g);
    data[i + 2] = toByte(b);
  }
}

/**
 * Natural Soft-Light / Color-preserving lip tint blend with optional gloss boost.
 * Preserves natural lip creases, highlights, and shadows instead of flat painting.
 */
export function blendLipTintPixel(
  rIn: number,
  gIn: number,
  bIn: number,
  lipRgb: [number, number, number],
  opacity: number,
  gloss = 0.25
): [number, number, number] {
  const rawAlpha = Math.max(0, Math.min(1, opacity));
  if (rawAlpha <= 0) return [rIn, gIn, bIn];
  // Perceptual opacity curve: low/mid sliders already give a visible, fresh pink
  const alpha = 1 - Math.pow(1 - rawAlpha, 1.45);

  const nr = rIn / 255;
  const ng = gIn / 255;
  const nb = bIn / 255;
  const lr = lipRgb[0] / 255;
  const lg = lipRgb[1] / 255;
  const lb = lipRgb[2] / 255;

  const baseLum = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;
  const lipLum = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;

  // 1) "Color" blend: take the lipstick hue/chroma but keep the natural lip luminance
  //    (creases, highlights and shadows survive). Shift is damped so highlights don't clip to flat white.
  const lumShift = (baseLum - lipLum) * 0.82;
  const colR = lr + lumShift;
  const colG = lg + lumShift;
  const colB = lb + lumShift;

  // 2) Soft-light layer adds depth so lips don't look flat-painted
  const soft = (base: number, blend: number) =>
    blend <= 0.5
      ? base - (1 - 2 * blend) * base * (1 - base)
      : base + (2 * blend - 1) * (Math.sqrt(Math.max(0, base)) - base);

  // 3) Fresh lift: dark/dull lips get a bit brighter so pink reads as healthy, not muddy
  const freshLift = Math.max(0, 0.46 - baseLum) * 0.22;

  let tr = Math.max(0, Math.min(1, colR)) * 0.62 + soft(nr, lr) * 0.38 + freshLift * lr;
  let tg = Math.max(0, Math.min(1, colG)) * 0.62 + soft(ng, lg) * 0.38 + freshLift * lg;
  let tb = Math.max(0, Math.min(1, colB)) * 0.62 + soft(nb, lb) * 0.38 + freshLift * lb;

  // Optional subtle gloss highlight on brighter lip ridges
  if (gloss > 0) {
    const lum = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;
    if (lum > 0.48) {
      const shine = Math.pow((lum - 0.48) / 0.52, 1.8) * gloss * 0.55;
      tr += shine;
      tg += shine;
      tb += shine;
    }
  }

  return [
    clampByte((nr * (1 - alpha) + tr * alpha) * 255),
    clampByte((ng * (1 - alpha) + tg * alpha) * 255),
    clampByte((nb * (1 - alpha) + tb * alpha) * 255),
  ];
}

/**
 * Transforms normalized face zones from raw source coordinates into
 * rotated, flipped, and cropped PhotoEdit output coordinates.
 */
export function transformFaceZonesForEdit(
  zones: DetectedFaceZone[] | undefined,
  edit: Pick<PhotoEditConfig, 'crop' | 'rotation' | 'flipX'>
): DetectedFaceZone[] {
  if (!zones || zones.length === 0) return [];
  const crop = clampCropRect(edit.crop);
  const out: DetectedFaceZone[] = [];

  const transformPoint = (pt?: { x: number; y: number }) => {
    if (!pt) return undefined;
    let px = pt.x;
    let py = pt.y;
    if (edit.rotation === 90) {
      const nx = 1 - py;
      const ny = px;
      px = nx;
      py = ny;
    } else if (edit.rotation === 180) {
      px = 1 - px;
      py = 1 - py;
    } else if (edit.rotation === 270) {
      const nx = py;
      const ny = 1 - px;
      px = nx;
      py = ny;
    }
    if (edit.flipX) px = 1 - px;
    return {
      x: (px - crop.x) / crop.w,
      y: (py - crop.y) / crop.h,
    };
  };

  for (const f of zones) {
    const center = transformPoint({ x: f.x, y: f.y })!;
    const rotatedAxes = edit.rotation === 90 || edit.rotation === 270;
    const crx = (rotatedAxes ? f.ry : f.rx) / crop.w;
    const cry = (rotatedAxes ? f.rx : f.ry) / crop.h;

    if (
      center.x + crx < 0 ||
      center.x - crx > 1 ||
      center.y + cry < 0 ||
      center.y - cry > 1
    ) {
      continue;
    }

    out.push({
      x: center.x,
      y: center.y,
      rx: Math.max(0.01, crx),
      ry: Math.max(0.01, cry),
      score: f.score,
      rightEye: transformPoint(f.rightEye),
      leftEye: transformPoint(f.leftEye),
      nose: transformPoint(f.nose),
      mouth: transformPoint(f.mouth),
      lipMask: f.lipMask ? transformLipMask(f.lipMask, edit, crop, transformPoint) : undefined,
    });
  }

  return out;
}

/**
 * Resamples a source-space lip mask into rotated / flipped / cropped output space
 * (inverse mapping, bilinear) so the Face Mesh mask follows every edit exactly.
 */
function transformLipMask(
  mask: LipMask,
  edit: Pick<PhotoEditConfig, 'rotation' | 'flipX'>,
  crop: PhotoCropRect,
  forward: (pt?: { x: number; y: number }) => { x: number; y: number } | undefined
): LipMask | undefined {
  const corners = [
    forward({ x: mask.x0, y: mask.y0 }),
    forward({ x: mask.x0 + mask.w, y: mask.y0 }),
    forward({ x: mask.x0, y: mask.y0 + mask.h }),
    forward({ x: mask.x0 + mask.w, y: mask.y0 + mask.h }),
  ];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const c of corners) {
    if (!c) return undefined;
    if (c.x < minX) minX = c.x;
    if (c.y < minY) minY = c.y;
    if (c.x > maxX) maxX = c.x;
    if (c.y > maxY) maxY = c.y;
  }
  const ow = maxX - minX;
  const oh = maxY - minY;
  if (ow <= 0 || oh <= 0) return undefined;

  const cols = mask.cols;
  const rows = mask.rows;
  const data = new Uint8Array(cols * rows);

  for (let v = 0; v < rows; v++) {
    const oy = minY + ((v + 0.5) / rows) * oh;
    for (let u = 0; u < cols; u++) {
      const ox = minX + ((u + 0.5) / cols) * ow;
      // output (cropped) -> full oriented image
      let px = ox * crop.w + crop.x;
      const py = oy * crop.h + crop.y;
      if (edit.flipX) px = 1 - px;
      // undo rotation -> source normalized
      let sx = px;
      let sy = py;
      if (edit.rotation === 90) {
        sx = py;
        sy = 1 - px;
      } else if (edit.rotation === 180) {
        sx = 1 - px;
        sy = 1 - py;
      } else if (edit.rotation === 270) {
        sx = 1 - py;
        sy = px;
      }
      // sample source mask bilinearly
      const fx = ((sx - mask.x0) / mask.w) * cols - 0.5;
      const fy = ((sy - mask.y0) / mask.h) * rows - 0.5;
      if (fx < -0.5 || fy < -0.5 || fx > cols - 0.5 || fy > rows - 0.5) continue;
      const x0 = Math.max(0, Math.min(cols - 1, Math.floor(fx)));
      const y0 = Math.max(0, Math.min(rows - 1, Math.floor(fy)));
      const x1 = Math.min(cols - 1, x0 + 1);
      const y1 = Math.min(rows - 1, y0 + 1);
      const tx = Math.max(0, Math.min(1, fx - x0));
      const ty = Math.max(0, Math.min(1, fy - y0));
      const a = mask.data[y0 * cols + x0];
      const b = mask.data[y0 * cols + x1];
      const c = mask.data[y1 * cols + x0];
      const d = mask.data[y1 * cols + x1];
      data[v * cols + u] = Math.round(
        (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty
      );
    }
  }

  return { x0: minX, y0: minY, w: ow, h: oh, cols, rows, data };
}

/**
 * Separable 2-pass box blur over an RGBA Uint8ClampedArray (O(W*H), independent of radius).
 */
export function boxBlurRgba(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  radius: number
): Uint8ClampedArray {
  const r = Math.max(1, Math.min(32, Math.round(radius)));
  const temp = new Uint8ClampedArray(src.length);
  const out = new Uint8ClampedArray(src.length);
  const win = r * 2 + 1;

  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    let rs = 0;
    let gs = 0;
    let bs = 0;
    for (let k = -r; k <= r; k++) {
      const cx = k < 0 ? 0 : k >= w ? w - 1 : k;
      const idx = (rowOff + cx) * 4;
      rs += src[idx];
      gs += src[idx + 1];
      bs += src[idx + 2];
    }
    for (let x = 0; x < w; x++) {
      const dst = (rowOff + x) * 4;
      temp[dst] = rs / win;
      temp[dst + 1] = gs / win;
      temp[dst + 2] = bs / win;
      temp[dst + 3] = src[dst + 3];

      const remX = x - r < 0 ? 0 : x - r;
      const addX = x + r + 1 >= w ? w - 1 : x + r + 1;
      const rIdx = (rowOff + remX) * 4;
      const aIdx = (rowOff + addX) * 4;
      rs += src[aIdx] - src[rIdx];
      gs += src[aIdx + 1] - src[rIdx + 1];
      bs += src[aIdx + 2] - src[rIdx + 2];
    }
  }

  for (let x = 0; x < w; x++) {
    let rs = 0;
    let gs = 0;
    let bs = 0;
    for (let k = -r; k <= r; k++) {
      const cy = k < 0 ? 0 : k >= h ? h - 1 : k;
      const idx = (cy * w + x) * 4;
      rs += temp[idx];
      gs += temp[idx + 1];
      bs += temp[idx + 2];
    }
    for (let y = 0; y < h; y++) {
      const dst = (y * w + x) * 4;
      out[dst] = rs / win;
      out[dst + 1] = gs / win;
      out[dst + 2] = bs / win;
      out[dst + 3] = temp[dst + 3];

      const remY = y - r < 0 ? 0 : y - r;
      const addY = y + r + 1 >= h ? h - 1 : y + r + 1;
      const rIdx = (remY * w + x) * 4;
      const aIdx = (addY * w + x) * 4;
      rs += temp[aIdx] - temp[rIdx];
      gs += temp[aIdx + 1] - temp[rIdx + 1];
      bs += temp[aIdx + 2] - temp[rIdx + 2];
    }
  }

  return out;
}

/**
 * Separable 2-pass box blur over a Float32Array scalar mask (0..1).
 */
export function boxBlurScalar(
  src: Float32Array,
  w: number,
  h: number,
  radius: number
): Float32Array {
  const r = Math.max(1, Math.min(18, Math.round(radius)));
  const temp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const win = r * 2 + 1;

  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    let acc = 0;
    for (let k = -r; k <= r; k++) {
      const cx = k < 0 ? 0 : k >= w ? w - 1 : k;
      acc += src[rowOff + cx];
    }
    for (let x = 0; x < w; x++) {
      temp[rowOff + x] = acc / win;
      const remX = x - r < 0 ? 0 : x - r;
      const addX = x + r + 1 >= w ? w - 1 : x + r + 1;
      acc += src[rowOff + addX] - src[rowOff + remX];
    }
  }

  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let k = -r; k <= r; k++) {
      const cy = k < 0 ? 0 : k >= h ? h - 1 : k;
      acc += temp[cy * w + x];
    }
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / win;
      const remY = y - r < 0 ? 0 : y - r;
      const addY = y + r + 1 >= h ? h - 1 : y + r + 1;
      acc += temp[addY * w + x] - temp[remY * w + x];
    }
  }

  return out;
}

/**
 * Broad YCbCr skin-tone classifier tuned for fair, golden, olive, and deep skin tones.
 */
export function isSkinToneRgb(r: number, g: number, b: number): boolean {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  if (y < 38 || y > 248) return false;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return cb >= 74 && cb <= 132 && cr >= 129 && cr <= 182 && r >= b - 8;
}

export interface DetectedAutoSpot {
  x: number; // 0..1 normalized
  y: number; // 0..1 normalized
  radius: number; // normalized relative to max(width, height)
  kind: 'skin' | 'backdrop';
  score: number;
}

export interface AutoSpotDetectOptions {
  sensitivity?: number; // 0..100, default 55
  includeBackdropDust?: boolean; // default true
  maxSpots?: number; // default 36
}

/**
 * Pure fast offline blemish / acne / backdrop dust detector.
 * Uses local Difference-of-Box anomaly scoring + redness differential on skin
 * while strictly protecting eyes, eyebrows, nostrils, and lips inside each BlazeFace oval.
 */
export function detectAutoSpotsInRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  faceZones: DetectedFaceZone[] = [],
  options: AutoSpotDetectOptions = {}
): DetectedAutoSpot[] {
  if (width < 24 || height < 24 || rgba.length < width * height * 4) return [];

  const sensitivity = Math.max(0, Math.min(100, options.sensitivity ?? 55));
  const includeBackdropDust = options.includeBackdropDust ?? false;
  const maxSpots = Math.max(1, Math.min(80, options.maxSpots ?? 36));
  const maxDim = Math.max(width, height);

  // Baseline radius matches ~1.2% of image edge (broad enough to span typical blemishes)
  const baseR = Math.max(4, Math.min(14, Math.round(maxDim * 0.015)));
  const blurred = boxBlurRgba(rgba, width, height, baseR);

  // Higher sensitivity -> lower anomaly threshold (calibrated to ignore natural wall grain & faint freckles)
  const skinThreshold = 46 - sensitivity * 0.28; // 46 (strict) .. 18 (sensitive)
  const dustThreshold = 74 - sensitivity * 0.28; // 74 .. 46

  const isInOval = (nx: number, ny: number, cx: number, cy: number, rx: number, ry: number) => {
    const dx = (nx - cx) / Math.max(0.001, rx);
    const dy = (ny - cy) / Math.max(0.001, ry);
    return dx * dx + dy * dy <= 1.0;
  };

  const isProtectedFeature = (nx: number, ny: number, f: DetectedFaceZone): boolean => {
    // Use exact BlazeFace keypoints when available (accurate even on tilted / 3/4 profile heads!)
    const re = f.rightEye ?? { x: f.x - f.rx * 0.36, y: f.y - f.ry * 0.19 };
    const le = f.leftEye ?? { x: f.x + f.rx * 0.36, y: f.y - f.ry * 0.19 };
    const ns = f.nose ?? { x: f.x, y: f.y + f.ry * 0.15 };
    const mt = f.mouth ?? { x: f.x, y: f.y + f.ry * 0.49 };

    // Left/Right eyes + eyebrows
    if (isInOval(nx, ny, re.x, re.y - f.ry * 0.04, f.rx * 0.30, f.ry * 0.24)) return true;
    if (isInOval(nx, ny, le.x, le.y - f.ry * 0.04, f.rx * 0.30, f.ry * 0.24)) return true;
    // Nose bridge / tip / nostrils
    if (isInOval(nx, ny, ns.x, ns.y, f.rx * 0.26, f.ry * 0.25)) return true;
    // Generous mouth / lip corners / philtrum exclusion
    if (isInOval(nx, ny, mt.x, mt.y, f.rx * 0.50, f.ry * 0.30)) return true;
    return false;
  };

  const isInsideSkinFace = (nx: number, ny: number): DetectedFaceZone | null => {
    for (const f of faceZones) {
      // Keep slightly inside jawline/hairline boundary so dark hair & jaw shadows never smudge
      if (isInOval(nx, ny, f.x, f.y + f.ry * 0.02, f.rx * 0.80, f.ry * 0.85)) {
        if (!isProtectedFeature(nx, ny, f)) return f;
        return null;
      }
    }
    return null;
  };

  const isNearSubject = (nx: number, ny: number): boolean => {
    if (faceZones.length > 0) {
      for (const f of faceZones) {
        if (isInOval(nx, ny, f.x, f.y - f.ry * 0.1, f.rx * 1.65, f.ry * 1.75)) return true;
        if (ny > f.y && isInOval(nx, ny, f.x, f.y + f.ry * 2.0, f.rx * 2.3, f.ry * 2.8)) return true;
      }
      return false;
    }
    return isInOval(nx, ny, 0.5, 0.54, 0.30, 0.42);
  };

  const scoreMap = new Float32Array(width * height);
  const kindMap = new Uint8Array(width * height); // 0 none, 1 skin, 2 backdrop

  const margin = Math.max(4, Math.round(baseR * 0.9));

  for (let y = margin; y < height - margin; y++) {
    const ny = y / height;
    const rowOff = y * width;
    for (let x = margin; x < width - margin; x++) {
      const nx = x / width;
      const pIdx = rowOff + x;
      const i = pIdx * 4;
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      const br = blurred[i];
      const bg = blurred[i + 1];
      const bb = blurred[i + 2];

      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const bLum = 0.2126 * br + 0.7152 * bg + 0.0722 * bb;
      const lumDrop = bLum - lum;
      const colorDiff = Math.hypot(r - br, g - bg, b - bb);

      const face = isInsideSkinFace(nx, ny);
      if (face && isSkinToneRgb(br, bg, bb)) {
        // Ensure surrounding cross pixels are also roughly skin (reject jawline/backdrop/hair edges)
        const rr = Math.max(3, Math.round(baseR * 0.75));
        const nIdx = [
          (y * width + Math.max(0, x - rr)) * 4,
          (y * width + Math.min(width - 1, x + rr)) * 4,
          (Math.max(0, y - rr) * width + x) * 4,
          (Math.min(height - 1, y + rr) * width + x) * 4,
        ];
        let skinNeighbors = 0;
        for (let d = 0; d < 4; d++) {
          const di = nIdx[d];
          if (isSkinToneRgb(rgba[di], rgba[di + 1], rgba[di + 2])) skinNeighbors++;
        }
        if (skinNeighbors < 4) continue;

        // Red papule/acne signal + compact dark mark signal
        const redJump = (r - g) - (br - bg);
        const isRedBlemish = redJump > 5 && lumDrop > -12;
        const isDarkBlemish = lumDrop > 9 && colorDiff > 11;
        if (!isRedBlemish && !isDarkBlemish) continue;

        const score = Math.max(0, redJump * 1.95 + Math.max(0, lumDrop) * 1.15);
        if (score >= skinThreshold) {
          scoreMap[pIdx] = score;
          kindMap[pIdx] = 1;
        }
        continue;
      }

      if (includeBackdropDust && !isNearSubject(nx, ny) && colorDiff >= dustThreshold) {
        // Compare 4 outer ring points PAIRWISE (immune to the center speck shifting the blurred mean!)
        const rr = Math.max(4, Math.min(margin, baseR));
        const d0 = (y * width + (x - rr)) * 4;
        const d1 = (y * width + (x + rr)) * 4;
        const d2 = ((y - rr) * width + x) * 4;
        const d3 = ((y + rr) * width + x) * 4;
        const ringAvgR = (rgba[d0] + rgba[d1] + rgba[d2] + rgba[d3]) * 0.25;
        const ringAvgG = (rgba[d0 + 1] + rgba[d1 + 1] + rgba[d2 + 1] + rgba[d3 + 1]) * 0.25;
        const ringAvgB = (rgba[d0 + 2] + rgba[d1 + 2] + rgba[d2 + 2] + rgba[d3 + 2]) * 0.25;
        let maxRingVar = 0;
        const ds = [d0, d1, d2, d3];
        for (let d = 0; d < 4; d++) {
          const di = ds[d];
          const dv = Math.hypot(rgba[di] - ringAvgR, rgba[di + 1] - ringAvgG, rgba[di + 2] - ringAvgB);
          if (dv > maxRingVar) maxRingVar = dv;
        }
        const dustVsRing = Math.hypot(r - ringAvgR, g - ringAvgG, b - ringAvgB);
        if (
          maxRingVar <= 32 &&
          dustVsRing >= dustThreshold &&
          dustVsRing >= maxRingVar * 3.2
        ) {
          scoreMap[pIdx] = dustVsRing;
          kindMap[pIdx] = 2;
        }
      }
    }
  }

  // Non-maximum suppression within a local radius + reject elongated hair/line strokes
  const nmsR = Math.max(5, Math.round(baseR * 0.85));
  const candidates: DetectedAutoSpot[] = [];

  for (let y = margin; y < height - margin; y++) {
    const rowOff = y * width;
    for (let x = margin; x < width - margin; x++) {
      const pIdx = rowOff + x;
      const sc = scoreMap[pIdx];
      if (sc <= 0) continue;

      let isPeak = true;
      for (let dy = -nmsR; dy <= nmsR && isPeak; dy++) {
        const ny = y + dy;
        const nRow = ny * width;
        for (let dx = -nmsR; dx <= nmsR; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (scoreMap[nRow + x + dx] > sc) {
            isPeak = false;
            break;
          }
        }
      }
      if (!isPeak) continue;

      const i = pIdx * 4;
      const br = blurred[i];
      const bg = blurred[i + 1];
      const bb = blurred[i + 2];
      const kind = kindMap[pIdx] === 1 ? 'skin' : 'backdrop';

      // Verify compactness: count how many of 8 perimeter ring pixels match baseline (not a line/hair!)
      const checkR = Math.max(4, Math.round(baseR * 0.72));
      let anomalousRingPts = 0;
      const angles = 8;
      for (let a = 0; a < angles; a++) {
        const ang = (a / angles) * Math.PI * 2;
        const rx = Math.max(0, Math.min(width - 1, Math.round(x + Math.cos(ang) * checkR)));
        const ry = Math.max(0, Math.min(height - 1, Math.round(y + Math.sin(ang) * checkR)));
        const ri = (ry * width + rx) * 4;
        const rd = Math.hypot(rgba[ri] - br, rgba[ri + 1] - bg, rgba[ri + 2] - bb);
        if (rd > Math.max(18, sc * 0.52)) anomalousRingPts++;
      }
      // Reject hair strands / brow edges / garment seams spanning across the ring
      if (anomalousRingPts >= 3) continue;

      // Estimate compact spot radius by walking outward while anomaly stays significant
      const minHalfDiff = sc * 0.35;
      let estR = 2;
      for (let step = 1; step <= baseR; step++) {
        let hit = 0;
        const sPts = [
          [x + step, y],
          [x - step, y],
          [x, y + step],
          [x, y - step],
        ];
        for (const [sx, sy] of sPts) {
          if (sx < 0 || sx >= width || sy < 0 || sy >= height) continue;
          const si = (sy * width + sx) * 4;
          const d = Math.hypot(rgba[si] - br, rgba[si + 1] - bg, rgba[si + 2] - bb);
          if (d >= Math.max(10, minHalfDiff)) hit++;
        }
        if (hit >= 2) estR = step;
        else break;
      }

      const normR = Math.max(0.007, Math.min(0.017, ((estR + 2.4) * 1.24) / maxDim));
      candidates.push({
        x: x / width,
        y: y / height,
        radius: normR,
        kind,
        score: sc,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  // Enforce comfortable spacing between final spots
  const picked: DetectedAutoSpot[] = [];
  for (const c of candidates) {
    if (picked.length >= maxSpots) break;
    let overlaps = false;
    for (const p of picked) {
      const dist = Math.hypot(c.x - p.x, c.y - p.y);
      if (dist < (c.radius + p.radius) * 0.9) {
        overlaps = true;
        break;
      }
    }
    if (!overlaps) picked.push(c);
  }

  return picked;
}

export interface BilinearBackdropModel {
  tl: [number, number, number];
  tr: [number, number, number];
  bl: [number, number, number];
  br: [number, number, number];
}

/**
 * Fits a robust 4-corner bilinear lighting falloff surface from outer studio edges.
 * Uses median RGB patches so stray wisps of hair or studio props don't skew the model.
 */
export function fitBilinearBackdropModel(
  rgba: Uint8ClampedArray,
  w: number,
  h: number
): BilinearBackdropModel {
  const samplePatchMedian = (
    cxFrac: number,
    cyFrac: number,
    radFrac = 0.045
  ): [number, number, number] => {
    const x0 = Math.max(0, Math.floor((cxFrac - radFrac) * w));
    const x1 = Math.min(w - 1, Math.ceil((cxFrac + radFrac) * w));
    const y0 = Math.max(0, Math.floor((cyFrac - radFrac) * h));
    const y1 = Math.min(h - 1, Math.ceil((cyFrac + radFrac) * h));
    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];
    const stepX = Math.max(1, Math.floor((x1 - x0 + 1) / 8));
    const stepY = Math.max(1, Math.floor((y1 - y0 + 1) / 8));
    for (let y = y0; y <= y1; y += stepY) {
      for (let x = x0; x <= x1; x += stepX) {
        const i = (y * w + x) * 4;
        rs.push(rgba[i]);
        gs.push(rgba[i + 1]);
        bs.push(rgba[i + 2]);
      }
    }
    const med = (arr: number[]) => {
      if (arr.length === 0) return 128;
      arr.sort((a, b) => a - b);
      const m = arr.length >> 1;
      return arr.length % 2 === 0 ? (arr[m - 1] + arr[m]) * 0.5 : arr[m];
    };
    return [med(rs), med(gs), med(bs)];
  };

  const tl = samplePatchMedian(0.06, 0.07);
  const tr = samplePatchMedian(0.94, 0.07);
  let bl = samplePatchMedian(0.06, 0.72);
  let br = samplePatchMedian(0.94, 0.72);

  // If lower corner looks wildly different (e.g. table/chair prop), fall back toward upper corner
  if (Math.hypot(bl[0] - tl[0], bl[1] - tl[1], bl[2] - tl[2]) > 75) {
    bl = samplePatchMedian(0.05, 0.35);
  }
  if (Math.hypot(br[0] - tr[0], br[1] - tr[1], br[2] - tr[2]) > 75) {
    br = samplePatchMedian(0.95, 0.35);
  }

  return { tl, tr, bl, br };
}

export function evalBilinearBackdrop(
  model: BilinearBackdropModel,
  nx: number,
  ny: number
): [number, number, number] {
  const u = clamp01(nx);
  const v = clamp01(ny);
  const r =
    model.tl[0] * (1 - u) * (1 - v) +
    model.tr[0] * u * (1 - v) +
    model.bl[0] * (1 - u) * v +
    model.br[0] * u * v;
  const g =
    model.tl[1] * (1 - u) * (1 - v) +
    model.tr[1] * u * (1 - v) +
    model.bl[1] * (1 - u) * v +
    model.br[1] * u * v;
  const b =
    model.tl[2] * (1 - u) * (1 - v) +
    model.tr[2] * u * (1 - v) +
    model.bl[2] * (1 - u) * v +
    model.br[2] * u * v;
  return [r, g, b];
}

/**
 * Self-calibrating relative cheek-to-lip chrominance mask detector inside a mouth ROI.
 * Works offline without extra ML models by comparing lip redness/a* chroma against the
 * subject's own upper cheek skin baseline, excluding white teeth and dark mouth cavity.
 */
export function computeAutoLipMaskInRoi(
  roiRgba: Uint8ClampedArray,
  roiW: number,
  roiH: number,
  cheekRgb: [number, number, number]
): { mask: Float32Array; coverage: number } {
  const size = roiW * roiH;
  const empty = new Float32Array(size);
  if (roiW < 8 || roiH < 6 || roiRgba.length < size * 4) {
    return { mask: empty, coverage: 0 };
  }

  const cSum = Math.max(1, cheekRgb[0] + cheekRgb[1] + cheekRgb[2]);
  const cheekRNorm = cheekRgb[0] / cSum;
  const cheekA = (cheekRgb[0] - cheekRgb[1]) * 0.55 + (cheekRgb[0] - cheekRgb[2]) * 0.25;
  const cheekLum = Math.max(1, 0.2126 * cheekRgb[0] + 0.7152 * cheekRgb[1] + 0.0722 * cheekRgb[2]);
  // Yellow/warm bias of surrounding skin (g - b normalized by brightness; drops sharply toward rose/pink on lips!)
  const cheekBNorm = (cheekRgb[1] - cheekRgb[2]) / cheekLum;

  // Pass 1: score every pixel with relative redness + magenta (-b*) jump + soft horizontal ellipse prior
  const rawScore = new Float32Array(size);
  const cx0 = (roiW - 1) * 0.5;
  const cy0 = (roiH - 1) * 0.5;
  const rx0 = Math.max(2, roiW * 0.44);
  const ry0 = Math.max(2, roiH * 0.40);

  let weightedX = 0;
  let weightedY = 0;
  let totalWeight = 0;
  let maxScore = 0;

  for (let y = 0; y < roiH; y++) {
    const dy = (y - cy0) / ry0;
    const rowOff = y * roiW;
    for (let x = 0; x < roiW; x++) {
      const dx = (x - cx0) / rx0;
      const e2 = dx * dx + dy * dy;
      if (e2 > 1.25) continue;
      const prior = Math.max(0, 1 - e2 * 0.74);

      const i = (rowOff + x) * 4;
      const r = roiRgba[i];
      const g = roiRgba[i + 1];
      const b = roiRgba[i + 2];
      const lum = Math.max(1, 0.2126 * r + 0.7152 * g + 0.0722 * b);
      const sum = Math.max(1, r + g + b);
      const rNorm = r / sum;
      const aStar = (r - g) * 0.55 + (r - b) * 0.25;
      const bNorm = (g - b) / lum;

      // Reject open-mouth pitch-black cavity
      if (lum < 26) continue;

      // Reject bright neutral white teeth (low R-G chroma + high brightness)
      const rgDiff = r - g;
      if (lum > 155 && rgDiff < 16 && Math.abs(g - b) < 16) continue;

      const redDiff = (rNorm - cheekRNorm) * 195 + (aStar - cheekA) * 0.9;
      // Rose/magenta shift: human lips are consistently less yellow (lower G-B) than surrounding skin!
      const magentaJump = Math.max(0, (cheekBNorm - bNorm) * 115);
      // Slight boost when pixel is richer/deeper OR a rosy glossy lip highlight (rgDiff > 22)
      const lipChroma = Math.max(0, rgDiff - 14) * 0.55;
      const depthBoost = Math.max(0, Math.min(14, (cheekLum - lum) * 0.25));

      const sc = (Math.max(redDiff, 0) * 0.85 + magentaJump + lipChroma * 0.45 + depthBoost) * prior;
      // Require meaningful actual rose/red signal vs surrounding skin so uniform flat skin returns 0
      // Slightly more sensitive so pale pink lips on fair skin are still found
      const hasLipSignal = redDiff > 4 || (magentaJump > 6 && rgDiff > 13);
      if (hasLipSignal && sc > 4.5) {
        rawScore[rowOff + x] = sc;
        if (sc > maxScore) maxScore = sc;
        weightedX += x * sc;
        weightedY += y * sc;
        totalWeight += sc;
      }
    }
  }

  // Uniform skin or no distinct lip tone inside ROI -> return empty mask cleanly
  if (maxScore < 12 || totalWeight < 1) {
    return { mask: empty, coverage: 0 };
  }

  // Pass 2: Adaptive threshold anchored to peak lip centroid (handles tilted/smiling faces)
  const peakX = weightedX / totalWeight;
  const peakY = weightedY / totalWeight;
  const refRx = Math.max(3, roiW * 0.42);
  const refRy = Math.max(3, roiH * 0.34);

  const histScores: number[] = [];
  for (let y = 0; y < roiH; y++) {
    const dy = (y - peakY) / refRy;
    const rowOff = y * roiW;
    for (let x = 0; x < roiW; x++) {
      const dx = (x - peakX) / refRx;
      if (dx * dx + dy * dy > 1.15) continue;
      const s = rawScore[rowOff + x];
      if (s > 5) histScores.push(s);
    }
  }
  if (histScores.length < Math.max(6, size * 0.015)) {
    return { mask: empty, coverage: 0 };
  }

  histScores.sort((a, b) => a - b);
  const p82 = histScores[Math.min(histScores.length - 1, Math.floor(histScores.length * 0.82))];
  const lowThresh = Math.max(7.5, Math.min(24, p82 * 0.40));
  const highThresh = Math.max(lowThresh + 7, Math.min(46, p82 * 0.84));

  const binary = new Uint8Array(size);
  const softMask = new Float32Array(size);
  let seedIdx = -1;
  let seedVal = 0;

  for (let y = 0; y < roiH; y++) {
    const dy = (y - peakY) / refRy;
    const rowOff = y * roiW;
    for (let x = 0; x < roiW; x++) {
      const dx = (x - peakX) / refRx;
      const d2 = dx * dx + dy * dy;
      if (d2 > 1.12) continue;
      const idx = rowOff + x;
      const s = rawScore[idx] * (1 - d2 * 0.22);
      if (s >= lowThresh) {
        const t = clamp01((s - lowThresh) / (highThresh - lowThresh));
        softMask[idx] = t * t * (3 - 2 * t);
        binary[idx] = 1;
        if (s > seedVal) {
          seedVal = s;
          seedIdx = idx;
        }
      }
    }
  }

  if (seedIdx < 0) return { mask: empty, coverage: 0 };

  // Keep only the main lip component via fast BFS flood-fill from peak lip seed
  const keep = new Uint8Array(size);
  const queue = new Int32Array(size);
  let qHead = 0;
  let qTail = 0;
  queue[qTail++] = seedIdx;
  keep[seedIdx] = 1;

  while (qHead < qTail) {
    const cur = queue[qHead++];
    const cx = cur % roiW;
    const cy = (cur - cx) / roiW;
    if (cx > 0 && binary[cur - 1] && !keep[cur - 1]) {
      keep[cur - 1] = 1;
      queue[qTail++] = cur - 1;
    }
    if (cx < roiW - 1 && binary[cur + 1] && !keep[cur + 1]) {
      keep[cur + 1] = 1;
      queue[qTail++] = cur + 1;
    }
    if (cy > 0 && binary[cur - roiW] && !keep[cur - roiW]) {
      keep[cur - roiW] = 1;
      queue[qTail++] = cur - roiW;
    }
    if (cy < roiH - 1 && binary[cur + roiW] && !keep[cur + roiW]) {
      keep[cur + roiW] = 1;
      queue[qTail++] = cur + roiW;
    }
  }

  let activeCount = 0;
  for (let i = 0; i < size; i++) {
    if (!keep[i]) {
      softMask[i] = 0;
    } else if (softMask[i] > 0.15) {
      activeCount++;
    }
  }

  // Feather mask smoothly for realistic seamless lipstick edge
  const featherR = Math.max(1, Math.min(5, Math.round(roiW * 0.025)));
  const feathered = boxBlurScalar(softMask, roiW, roiH, featherR);
  return { mask: feathered, coverage: activeCount / size };
}
