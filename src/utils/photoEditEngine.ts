import type {
  ColorAdjustments,
  DetectedFaceZone,
  LipMask,
  PhotoCropRect,
  PhotoEditConfig,
  RetouchStroke,
} from '../types/studio';
import {
  type AutoSpotDetectOptions,
  blendLipTintPixel,
  clampByte,
  clampCropRect,
  computeAutoColorAdjustments,
  computeAutoLipMaskInRoi,
  computeColorAdjustedPixel,
  DEFAULT_COLOR_ADJUSTMENTS,
  type DetectedAutoSpot,
  detectAutoSpotsInRgba,
  detectAutoTrimBounds,
  FULL_CROP,
  getOrientedDimensions,
  hexToRgb,
  isColorModified,
  transformFaceZonesForEdit,
} from './photoEditLogic';
import {
  detectBodySpotsInRgba,
  flattenBackdropRgba,
  type PersonMask,
  healStrokeRegion,
  smoothWrinkleRegion,
} from './retouchCore';

import { getHairMask, getPersonMask } from '../services/personSegmenter';
import { touchesHair } from './hairGuard';
import { flattenBackgroundRgba } from './backdropFlatten';
import { isOnSkin, touchesFaceFeature } from './skinGate';
import { getFaceFeatureMask } from '../services/faceMeshLips';
import { smoothClothesRgba } from './clothesSmooth';

const AUTO_TRIM_MAX_DIM = 512;
const AUTO_COLOR_MAX_DIM = 256;
const AUTO_SPOT_MAX_DIM = 640;
const BODY_SPOT_MAX_DIM = 1600; // moles on arms and legs are only a few pixels wide

function loadImageQuick(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith('data:') && !src.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không thể tải ảnh để xử lý.'));
    img.src = src;
  });
}

function drawOrientedSource(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  rotation: 0 | 90 | 180 | 270,
  flipX: boolean,
  targetW: number,
  targetH: number
): void {
  ctx.save();
  ctx.translate(targetW / 2, targetH / 2);
  if (flipX) ctx.scale(-1, 1);
  if (rotation !== 0) ctx.rotate((rotation * Math.PI) / 180);
  const drawW = rotation === 90 || rotation === 270 ? targetH : targetW;
  const drawH = rotation === 90 || rotation === 270 ? targetW : targetH;
  ctx.drawImage(source, 0, 0, srcW, srcH, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
}

/**
 * Ultra-fast (<5ms) automatic excess border detector on a 256px thumbnail.
 */
export async function autoDetectPhotoBorderCrop(
  src: string,
  tolerance = 28,
  marginPct = 0,
  rotation: 0 | 90 | 180 | 270 = 0,
  flipX = false
): Promise<PhotoCropRect> {
  const img = await loadImageQuick(src);
  const srcW = img.naturalWidth;
  const srcH = img.naturalHeight;
  if (srcW < 8 || srcH < 8) return { ...FULL_CROP };

  const oriented = getOrientedDimensions(srcW, srcH, rotation);
  const scale = Math.min(1, AUTO_TRIM_MAX_DIM / Math.max(oriented.width, oriented.height));
  const dw = Math.max(16, Math.round(oriented.width * scale));
  const dh = Math.max(16, Math.round(oriented.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = dw;
  canvas.height = dh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { ...FULL_CROP };

  drawOrientedSource(ctx, img, srcW, srcH, rotation, flipX, dw, dh);
  img.src = ''; // free the decoded original right away
  const imgData = ctx.getImageData(0, 0, dw, dh);
  const crop = detectAutoTrimBounds(imgData.data, dw, dh, tolerance, marginPct);
  canvas.width = 0;
  canvas.height = 0;
  return crop;
}

/**
 * Ultra-fast (<5ms) histogram-based Auto Đẹp color & exposure balancer.
 */
export async function autoAnalyzePhotoColor(
  src: string,
  crop: PhotoCropRect = FULL_CROP,
  rotation: 0 | 90 | 180 | 270 = 0,
  flipX = false
): Promise<ColorAdjustments> {
  const img = await loadImageQuick(src);
  const srcW = img.naturalWidth;
  const srcH = img.naturalHeight;
  if (srcW < 8 || srcH < 8) return { ...DEFAULT_COLOR_ADJUSTMENTS };

  const oriented = getOrientedDimensions(srcW, srcH, rotation);
  const safeCrop = clampCropRect(crop);
  const fullW = oriented.width;
  const fullH = oriented.height;
  const cropW = Math.max(16, Math.round(fullW * safeCrop.w));
  const cropH = Math.max(16, Math.round(fullH * safeCrop.h));
  const scale = Math.min(1, AUTO_COLOR_MAX_DIM / Math.max(cropW, cropH));
  const dw = Math.max(16, Math.round(cropW * scale));
  const dh = Math.max(16, Math.round(cropH * scale));
  const ow = Math.max(dw, Math.round(dw / safeCrop.w));
  const oh = Math.max(dh, Math.round(dh / safeCrop.h));

  const canvas = document.createElement('canvas');
  canvas.width = dw;
  canvas.height = dh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { ...DEFAULT_COLOR_ADJUSTMENTS };

  ctx.save();
  ctx.translate(-Math.round(safeCrop.x * ow), -Math.round(safeCrop.y * oh));
  drawOrientedSource(ctx, img, srcW, srcH, rotation, flipX, ow, oh);
  img.src = ''; // free the decoded original right away
  ctx.restore();

  const imgData = ctx.getImageData(0, 0, dw, dh);
  const adj = computeAutoColorAdjustments(imgData.data, dw, dh);
  canvas.width = 0;
  canvas.height = 0;
  return adj;
}

/**
 * Automatic blemish / mole / dust detector.
 * - Faces: each face is scanned in its own crop, so heal spots are sized to the face and never
 *   too large on full-body or group photos.
 * - Arms, legs, neck: separate high resolution scan matched to the person's own skin colour.
 * Returns non-destructive spot_heal strokes prefixed with `auto_spot_` so users can
 * undo or clear all automatic dots separately from manual strokes.
 */
export async function autoDetectPhotoSpots(
  src: string,
  edit: PhotoEditConfig,
  rawFaceZones?: DetectedFaceZone[],
  options: AutoSpotDetectOptions = {}
): Promise<RetouchStroke[]> {
  const img = await loadImageQuick(src);
  const srcW = img.naturalWidth;
  const srcH = img.naturalHeight;
  if (srcW < 24 || srcH < 24) return [];
  const aiMask = await getPersonMask(src, img, srcW, srcH).catch(() => null);
  // Exact eyes / brows / nose / lips / face outline from Face Mesh, kept free of auto spots
  const featureCanvas = rawFaceZones?.length
    ? await getFaceFeatureMask(src, img, srcW, srcH, rawFaceZones).catch(() => null)
    : null;

  const oriented = getOrientedDimensions(srcW, srcH, edit.rotation);
  const crop = clampCropRect(edit.crop);
  const cropW = Math.max(24, Math.round(oriented.width * crop.w));
  const cropH = Math.max(24, Math.round(oriented.height * crop.h));
  const scale = Math.min(1, BODY_SPOT_MAX_DIM / Math.max(cropW, cropH));
  const dw = Math.max(24, Math.round(cropW * scale));
  const dh = Math.max(24, Math.round(cropH * scale));
  const ow = Math.max(dw, Math.round(dw / crop.w));
  const oh = Math.max(dh, Math.round(dh / crop.h));

  const canvas = document.createElement('canvas');
  canvas.width = dw;
  canvas.height = dh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];

  ctx.save();
  ctx.translate(-Math.round(crop.x * ow), -Math.round(crop.y * oh));
  drawOrientedSource(ctx, img, srcW, srcH, edit.rotation, edit.flipX, ow, oh);
  ctx.restore();
  img.src = ''; // free the decoded original right away

  const faces = transformFaceZonesForEdit(rawFaceZones, edit);
  const maxDim = Math.max(dw, dh);
  const spots: DetectedAutoSpot[] = [];
  const addSpots = (found: DetectedAutoSpot[]) => {
    for (const s of found) {
      const clash = spots.some(
        (p) => Math.hypot((p.x - s.x) * dw, (p.y - s.y) * dh) < (p.radius + s.radius) * maxDim * 0.7
      );
      if (!clash) spots.push(s);
    }
  };

  // Runs the 640px detector on one region of the working canvas
  const part = document.createElement('canvas');
  const scanRegion = (
    x0: number,
    y0: number,
    rw: number,
    rh: number,
    opts: AutoSpotDetectOptions
  ): DetectedAutoSpot[] => {
    const k = Math.min(1, AUTO_SPOT_MAX_DIM / Math.max(rw, rh));
    const pw = Math.max(24, Math.round(rw * k));
    const ph = Math.max(24, Math.round(rh * k));
    part.width = pw;
    part.height = ph;
    const pctx = part.getContext('2d', { willReadFrequently: true });
    if (!pctx) return [];
    pctx.imageSmoothingQuality = 'high';
    pctx.drawImage(canvas, x0, y0, rw, rh, 0, 0, pw, ph);
    const pt = (p?: { x: number; y: number }) =>
      p && { x: (p.x * dw - x0) / rw, y: (p.y * dh - y0) / rh };
    const zones: DetectedFaceZone[] = faces.map((f) => ({
      ...f,
      x: (f.x * dw - x0) / rw,
      y: (f.y * dh - y0) / rh,
      rx: (f.rx * dw) / rw,
      ry: (f.ry * dh) / rh,
      rightEye: pt(f.rightEye),
      leftEye: pt(f.leftEye),
      nose: pt(f.nose),
      mouth: pt(f.mouth),
      lipMask: undefined,
    }));
    const data = pctx.getImageData(0, 0, pw, ph).data;
    return detectAutoSpotsInRgba(data, pw, ph, zones, opts).map((s) => ({
      ...s,
      x: (x0 + s.x * rw) / dw,
      y: (y0 + s.y * rh) / dh,
      radius: (s.radius * Math.max(rw, rh)) / maxDim,
    }));
  };

  for (const f of faces) {
    if (f.rx * dw < 16) continue; // too few pixels to tell a blemish from a feature
    const x0 = Math.max(0, Math.floor((f.x - f.rx * 2.6) * dw));
    const y0 = Math.max(0, Math.floor((f.y - f.ry * 2.6) * dh));
    const x1 = Math.min(dw, Math.ceil((f.x + f.rx * 2.6) * dw));
    const y1 = Math.min(dh, Math.ceil((f.y + f.ry * 2.6) * dh));
    if (x1 - x0 < 24 || y1 - y0 < 24) continue;
    addSpots(scanRegion(x0, y0, x1 - x0, y1 - y0, { ...options, includeBackdropDust: false }));
  }

  const full = ctx.getImageData(0, 0, dw, dh).data;
  addSpots(
    detectBodySpotsInRgba(full, dw, dh, faces, {
      sensitivity: options.sensitivity,
      aiMask: aiMask ? orientPersonMask(aiMask, edit, crop, dw, dh) : undefined,
    })
  );

  if (options.includeBackdropDust) {
    addSpots(scanRegion(0, 0, dw, dh, options).filter((s) => s.kind === 'backdrop'));
  }

  // Never heal on or right beside hair: it drags strands into a visible streak
  const hairCanvas = aiMask ? getHairMask(aiMask) : null;
  const hair = hairCanvas ? orientPersonMask(hairCanvas, edit, crop, dw, dh) : undefined;
  const skinMask = aiMask ? orientPersonMask(aiMask, edit, crop, dw, dh) : undefined;
  const features = featureCanvas ? orientPersonMask(featureCanvas, edit, crop, dw, dh, 2048) : undefined;
  const safeSpots = spots
    .filter(
      (s) =>
        !features ||
        s.kind === 'backdrop' ||
        !touchesFaceFeature(s.x, s.y, (s.radius * maxDim) / dw, (s.radius * maxDim) / dh, features)
    )
    .filter((s) => !touchesHair(full, dw, dh, s.x * dw, s.y * dh, s.radius * maxDim, hair))
    // With the AI mask: blemishes must sit fully on skin, dust fully off the person
    .filter(
      (s) =>
        !skinMask ||
        isOnSkin(s.kind, s.x, s.y, (s.radius * maxDim) / dw, (s.radius * maxDim) / dh, skinMask, hair)
    );

  canvas.width = 0;
  canvas.height = 0;
  part.width = 0;
  part.height = 0;

  const stamp = Date.now();
  return safeSpots.map((s, idx) => ({
    id: `auto_spot_${stamp}_${idx}`,
    tool: 'spot_heal',
    points: [{ x: s.x, y: s.y }],
    radius: s.radius,
    strength: 1,
  }));
}

/**
 * Computes minimum distance^2 from point (px, py) to a polyline stroke.
 */
function distSqToStroke(
  px: number,
  py: number,
  pts: Array<{ x: number; y: number }>
): number {
  if (pts.length === 0) return Infinity;
  if (pts.length === 1) {
    const dx = px - pts[0].x;
    const dy = py - pts[0].y;
    return dx * dx + dy * dy;
  }
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i].x;
    const ay = pts[i].y;
    const bx = pts[i + 1].x;
    const by = pts[i + 1].y;
    const vx = bx - ax;
    const vy = by - ay;
    const lenSq = vx * vx + vy * vy;
    let t = 0;
    if (lenSq > 0.0001) {
      t = ((px - ax) * vx + (py - ay) * vy) / lenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
    }
    const cx = ax + vx * t;
    const cy = ay + vy * t;
    const dx = px - cx;
    const dy = py - cy;
    const d2 = dx * dx + dy * dy;
    if (d2 < best) best = d2;
  }
  return best;
}

/** Reads the pixels around a stroke once, edits them in place and writes them back. */
function editStrokeRegion(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  stroke: RetouchStroke,
  pad: number,
  edit: (data: Uint8ClampedArray, bw: number, bh: number, pts: Array<{ x: number; y: number }>) => void
): void {
  if (stroke.points.length === 0) return;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of stroke.points) {
    minX = Math.min(minX, p.x * w);
    minY = Math.min(minY, p.y * h);
    maxX = Math.max(maxX, p.x * w);
    maxY = Math.max(maxY, p.y * h);
  }
  const x0 = Math.max(0, Math.floor(minX - pad));
  const y0 = Math.max(0, Math.floor(minY - pad));
  const bw = Math.min(w - 1, Math.ceil(maxX + pad)) - x0 + 1;
  const bh = Math.min(h - 1, Math.ceil(maxY + pad)) - y0 + 1;
  if (bw < 4 || bh < 4) return;
  const imgData = ctx.getImageData(x0, y0, bw, bh);
  edit(imgData.data, bw, bh, stroke.points.map((p) => ({ x: p.x * w - x0, y: p.y * h - y0 })));
  ctx.putImageData(imgData, x0, y0);
}

/** Spot healing brush: texture-preserving patch blended to the surrounding skin. */
function applySpotHealStroke(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  stroke: RetouchStroke
): void {
  const r = Math.max(3, Math.round(stroke.radius * Math.max(w, h)));
  const strength = Math.max(0.1, Math.min(1, (stroke.strength || 0.92) * 1.08));
  editStrokeRegion(ctx, w, h, stroke, r * 4.7 + 8, (data, bw, bh, pts) =>
    healStrokeRegion(data, bw, bh, pts, r, strength)
  );
}

/** Edge-preserving backdrop wrinkle smoothing brush. */
function applyWrinkleSmoothStroke(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  stroke: RetouchStroke
): void {
  const r = Math.max(8, Math.round(stroke.radius * Math.max(w, h)));
  const strength = Math.max(0.1, Math.min(1, stroke.strength || 0.75));
  const tol = Math.max(10, Math.min(95, stroke.tolerance ?? 38));
  editStrokeRegion(ctx, w, h, stroke, r * 1.6, (data, bw, bh, pts) =>
    smoothWrinkleRegion(data, bw, bh, pts, r, strength, tol)
  );
}

/**
 * Natural lip tint stroke rasterized once so overlapping drags never darken unevenly.
 */
function applyLipTintStroke(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  stroke: RetouchStroke
): void {
  if (stroke.points.length === 0) return;
  const maxDim = Math.max(w, h);
  const r = Math.max(3, Math.round(stroke.radius * maxDim));
  const lipRgb = hexToRgb(stroke.color || '#C8233C');
  const strength = Math.max(0.05, Math.min(1, stroke.strength || 0.55));
  const gloss = Math.max(0, Math.min(1, stroke.gloss ?? 0.25));

  const pts = stroke.points.map((p) => ({ x: p.x * w, y: p.y * h }));
  let minX = w;
  let minY = h;
  let maxX = 0;
  let maxY = 0;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  const pad = r + 3;
  const x0 = Math.max(0, Math.floor(minX - pad));
  const y0 = Math.max(0, Math.floor(minY - pad));
  const x1 = Math.min(w - 1, Math.ceil(maxX + pad));
  const y1 = Math.min(h - 1, Math.ceil(maxY + pad));
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  if (bw < 2 || bh < 2) return;

  const imgData = ctx.getImageData(x0, y0, bw, bh);
  const data = imgData.data;
  const rSq = r * r;

  for (let py = 0; py < bh; py++) {
    const wy = y0 + py;
    for (let px = 0; px < bw; px++) {
      const wx = x0 + px;
      const d2 = distSqToStroke(wx, wy, pts);
      if (d2 > rSq) continue;

      const norm = Math.sqrt(d2) / r;
      // Soft feather around lip edge so lipstick never looks sharp/cutout
      const tLip = Math.max(0, Math.min(1, 1 - (norm - 0.45) / 0.55));
      const mask = norm < 0.45 ? 1 : Math.pow(tLip, 1.5);
      const alpha = mask * strength;
      if (alpha <= 0.01) continue;

      const idx = (py * bw + px) * 4;
      const [nr, ng, nb] = blendLipTintPixel(
        data[idx],
        data[idx + 1],
        data[idx + 2],
        lipRgb,
        alpha,
        gloss
      );
      data[idx] = nr;
      data[idx + 1] = ng;
      data[idx + 2] = nb;
    }
  }

  ctx.putImageData(imgData, x0, y0);
}

/** Auto backdrop wrinkle flattener; faces, hair and body are protected (see retouchCore). */
function applyAutoBackdropSmooth(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  strength: number,
  tolerance: number,
  faceZones?: DetectedFaceZone[],
  person?: PersonMask
): void {
  const imgData = ctx.getImageData(0, 0, w, h);
  const plain = flattenBackdropRgba(imgData.data, w, h, strength, tolerance, faceZones ?? [], person);
  // Printed / busy backdrops: the plain-fabric pass finds little, this one covers the rest
  const busy = flattenBackgroundRgba(imgData.data, w, h, strength, tolerance, faceZones ?? [], person);
  if (plain || busy) {
    ctx.putImageData(imgData, 0, 0);
  }
}

/**
 * Tints lips using a Face Mesh mask (already mapped into output space).
 * Returns false when the mask has no usable lip area so the caller can fall back.
 */
function applyParsedLipMask(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  mask: LipMask,
  lipRgb: [number, number, number],
  opacity: number,
  gloss: number
): boolean {
  const { cols, rows, data: md } = mask;
  let minC = cols;
  let minR = rows;
  let maxC = -1;
  let maxR = -1;
  let strong = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (md[r * cols + c] > 40) {
        strong++;
        if (c < minC) minC = c;
        if (c > maxC) maxC = c;
        if (r < minR) minR = r;
        if (r > maxR) maxR = r;
      }
    }
  }
  if (strong < 6 || maxC < 0) return false;

  const x0 = Math.max(0, Math.floor((mask.x0 + (minC / cols) * mask.w) * w) - 3);
  const x1 = Math.min(w - 1, Math.ceil((mask.x0 + ((maxC + 1) / cols) * mask.w) * w) + 3);
  const y0 = Math.max(0, Math.floor((mask.y0 + (minR / rows) * mask.h) * h) - 3);
  const y1 = Math.min(h - 1, Math.ceil((mask.y0 + ((maxR + 1) / rows) * mask.h) * h) + 3);
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  if (bw < 4 || bh < 3) return false;

  const imgData = ctx.getImageData(x0, y0, bw, bh);
  const px = imgData.data;
  let touched = 0;

  for (let y = 0; y < bh; y++) {
    const fy = (((y0 + y + 0.5) / h - mask.y0) / mask.h) * rows - 0.5;
    if (fy < -0.5 || fy > rows - 0.5) continue;
    const ry0 = Math.max(0, Math.min(rows - 1, Math.floor(fy)));
    const ry1 = Math.min(rows - 1, ry0 + 1);
    const ty = Math.max(0, Math.min(1, fy - ry0));
    for (let x = 0; x < bw; x++) {
      const fx = (((x0 + x + 0.5) / w - mask.x0) / mask.w) * cols - 0.5;
      if (fx < -0.5 || fx > cols - 0.5) continue;
      const cx0 = Math.max(0, Math.min(cols - 1, Math.floor(fx)));
      const cx1 = Math.min(cols - 1, cx0 + 1);
      const tx = Math.max(0, Math.min(1, fx - cx0));
      const a = md[ry0 * cols + cx0];
      const b = md[ry0 * cols + cx1];
      const c = md[ry1 * cols + cx0];
      const d = md[ry1 * cols + cx1];
      const v = ((a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty) / 255;
      // Smoothstep edge: clean lip contour without hard cut-out
      const t = Math.max(0, Math.min(1, (v - 0.14) / 0.6));
      const m = t * t * (3 - 2 * t);
      if (m <= 0.01) continue;

      const i = (y * bw + x) * 4;
      const [nr, ng, nb] = blendLipTintPixel(px[i], px[i + 1], px[i + 2], lipRgb, m * opacity, gloss);
      px[i] = nr;
      px[i + 1] = ng;
      px[i + 2] = nb;
      touched++;
    }
  }

  if (touched === 0) return false;
  ctx.putImageData(imgData, x0, y0);
  return true;
}

/**
 * Self-calibrating automatic lip tint powered by BlazeFace mouth ROI +
 * relative cheek-to-lip chrominance segmentation (zero extra model downloads).
 */
function applyAutoLipTint(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  hexColor: string,
  opacity: number,
  gloss: number,
  faceZones?: DetectedFaceZone[]
): void {
  const safeOp = Math.max(0, Math.min(1, opacity));
  if (safeOp <= 0.01 || !faceZones || faceZones.length === 0) return;

  const lipRgb = hexToRgb(hexColor || '#C8233C');
  const safeGloss = Math.max(0, Math.min(1, gloss));

  const sampleCheekMedian = (
    cx: number,
    cy: number,
    halfW: number,
    halfH: number
  ): [number, number, number] | null => {
    const x0 = Math.max(0, Math.floor(cx - halfW));
    const y0 = Math.max(0, Math.floor(cy - halfH));
    const x1 = Math.min(w - 1, Math.ceil(cx + halfW));
    const y1 = Math.min(h - 1, Math.ceil(cy + halfH));
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    if (bw < 2 || bh < 2) return null;
    const data = ctx.getImageData(x0, y0, bw, bh).data;
    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];
    const step = Math.max(1, Math.floor((bw * bh) / 120));
    for (let i = 0; i < data.length; i += 4 * step) {
      rs.push(data[i]);
      gs.push(data[i + 1]);
      bs.push(data[i + 2]);
    }
    if (rs.length === 0) return null;
    const med = (arr: number[]) => {
      arr.sort((a, b) => a - b);
      const m = arr.length >> 1;
      return arr.length % 2 === 0 ? (arr[m - 1] + arr[m]) * 0.5 : arr[m];
    };
    return [med(rs), med(gs), med(bs)];
  };

  for (const f of faceZones) {
    // Preferred: exact Face Mesh upper/lower-lip mask. Falls through to the heuristic if unusable.
    if (f.lipMask && applyParsedLipMask(ctx, w, h, f.lipMask, lipRgb, safeOp, safeGloss)) {
      continue;
    }
    // Anchor mouth ROI directly on exact BlazeFace mouth keypoint when available!
    const eyeDistPx =
      f.leftEye && f.rightEye
        ? Math.hypot((f.leftEye.x - f.rightEye.x) * w, (f.leftEye.y - f.rightEye.y) * h)
        : f.rx * 0.72 * w;
    const roiCx = (f.mouth ? f.mouth.x : f.x) * w;
    const roiCy = (f.mouth ? f.mouth.y : f.y + f.ry * 0.48) * h;
    const roiHalfW = Math.max(10, Math.max(eyeDistPx * 0.68, f.rx * 0.48 * w));
    const roiHalfH = Math.max(7, Math.max(eyeDistPx * 0.44, f.ry * 0.30 * h));

    const x0 = Math.max(0, Math.floor(roiCx - roiHalfW));
    const y0 = Math.max(0, Math.floor(roiCy - roiHalfH));
    const x1 = Math.min(w - 1, Math.ceil(roiCx + roiHalfW));
    const y1 = Math.min(h - 1, Math.ceil(roiCy + roiHalfH));
    const rw = x1 - x0 + 1;
    const rh = y1 - y0 + 1;
    if (rw < 10 || rh < 7) continue;

    // Self-calibrate skin baseline from the local mouth ROI rim (corners just outside lips)
    // so side-lit studio lighting/shadows on distant cheeks never skew lip segmentation!
    const imgData = ctx.getImageData(x0, y0, rw, rh);
    const data = imgData.data;
    const rimR: number[] = [];
    const rimG: number[] = [];
    const rimB: number[] = [];
    const padX = Math.max(2, Math.floor(rw * 0.14));
    const padY = Math.max(2, Math.floor(rh * 0.16));
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        if (x < padX || x >= rw - padX || y < padY || y >= rh - padY) {
          const i = (y * rw + x) * 4;
          const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
          if (lum > 45 && lum < 245) {
            rimR.push(data[i]);
            rimG.push(data[i + 1]);
            rimB.push(data[i + 2]);
          }
        }
      }
    }
    const med = (arr: number[], fb: number) => {
      if (arr.length === 0) return fb;
      arr.sort((a, b) => a - b);
      const m = arr.length >> 1;
      return arr.length % 2 === 0 ? (arr[m - 1] + arr[m]) * 0.5 : arr[m];
    };
    const fallbackPatch = sampleCheekMedian(roiCx, roiCy - roiHalfH * 0.9, 6, 4);
    const cheekRgb: [number, number, number] =
      rimR.length >= 12
        ? [med(rimR, 200), med(rimG, 160), med(rimB, 140)]
        : fallbackPatch || [205, 165, 145];

    const { mask, coverage } = computeAutoLipMaskInRoi(data, rw, rh, cheekRgb);
    if (coverage < 0.015) continue;

    for (let i = 0, p = 0; p < mask.length; i += 4, p++) {
      const m = mask[p];
      if (m <= 0.01) continue;
      const [nr, ng, nb] = blendLipTintPixel(
        data[i],
        data[i + 1],
        data[i + 2],
        lipRgb,
        m * safeOp,
        safeGloss
      );
      data[i] = nr;
      data[i + 1] = ng;
      data[i + 2] = nb;
    }

    ctx.putImageData(imgData, x0, y0);
  }
}

/**
 * Lightweight 3x3 unsharp mask for crisp Photoshop-like clarity/detail.
 */
function applyUnsharpMaskFast(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  clarity: number
): void {
  const amount = Math.max(0, Math.min(100, clarity)) / 120;
  if (amount <= 0.01 || w < 3 || h < 3) return;
  const copy = new Uint8ClampedArray(data);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      const l = i - 4;
      const r = i + 4;
      const u = i - w * 4;
      const d = i + w * 4;
      for (let c = 0; c < 3; c++) {
        const blur = (copy[l + c] + copy[r + c] + copy[u + c] + copy[d + c]) * 0.25;
        data[i + c] = clampByte(copy[i + c] + (copy[i + c] - blur) * amount);
      }
    }
  }
}

function applyVignette(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  vignette: number
): void {
  const strength = Math.max(0, Math.min(100, vignette)) / 145;
  if (strength <= 0.01) return;
  const cx = w / 2;
  const cy = h / 2;
  const maxR = Math.hypot(cx, cy);
  const grad = ctx.createRadialGradient(cx, cy, maxR * 0.38, cx, cy, maxR);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, `rgba(0,0,0,${strength.toFixed(3)})`);
  ctx.save();
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

/** One repaired window; x/y/w/h are 0..1 of the cropped + oriented frame. */
export interface AiPatchTile {
  x: number;
  y: number;
  w: number;
  h: number;
  canvas: HTMLCanvasElement; // transparent outside the repaired strokes
}

/** LaMa repairs for one photo, drawn in order on top of the cropped + oriented image. */
export interface AiInpaintPatch {
  geometryKey: string;
  strokeIds: Set<string>;
  tiles: AiPatchTile[];
}

/** Strokes the AI repaints (auto / manual spots and the AI erase brush). */
export const isAiInpaintStroke = (s: RetouchStroke) => s.tool === 'spot_heal' || s.tool === 'ai_erase';

export function aiPatchGeometryKey(edit: PhotoEditConfig): string {
  const c = clampCropRect(edit.crop);
  return [edit.rotation, edit.flipX ? 1 : 0, c.x, c.y, c.w, c.h].map((v) => Number(v).toFixed(5)).join('|');
}

/** A patch is only valid for the same framing, and only while all of its strokes still exist. */
function usableAiPatch(patch: AiInpaintPatch | null | undefined, edit: PhotoEditConfig): AiInpaintPatch | null {
  if (!patch || patch.strokeIds.size === 0 || patch.geometryKey !== aiPatchGeometryKey(edit)) return null;
  const ids = new Set(edit.strokes.map((s) => s.id));
  for (const id of patch.strokeIds) if (!ids.has(id)) return null;
  return patch;
}

export interface RenderEditOptions {
  maxEdge?: number; // e.g. 1200 for silky 60fps interactive preview, omit for full resolution export
  faceZones?: DetectedFaceZone[];
  targetCanvas?: HTMLCanvasElement;
  personMask?: HTMLCanvasElement | null; // source-oriented, from getPersonMask()
  aiPatch?: AiInpaintPatch | null; // from services/lamaInpainter
  aiPending?: boolean; // editor preview: the model will repair AI-erase strokes, show them as a mask meanwhile
}

/** Cropped + oriented photo with no retouching, the input the AI repairs. */
export function renderInpaintBase(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  edit: PhotoEditConfig,
  maxEdge: number
): HTMLCanvasElement {
  return renderEditedToCanvas(
    source,
    srcW,
    srcH,
    {
      ...edit,
      color: DEFAULT_COLOR_ADJUSTMENTS,
      autoBackdropSmooth: false,
      autoClothesSmooth: false,
      autoLipEnabled: false,
      strokes: [],
    },
    { maxEdge }
  );
}

/** Apply the same crop / rotate / flip as the photo to the person mask. */
function orientPersonMask(
  mask: HTMLCanvasElement,
  edit: PhotoEditConfig,
  crop: PhotoCropRect,
  outW: number,
  outH: number,
  maxEdge = 512
): PersonMask | undefined {
  const scale = Math.min(1, maxEdge / Math.max(outW, outH));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(outW * scale));
  canvas.height = Math.max(1, Math.round(outH * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return undefined;
  const fullW = Math.max(1, Math.round(canvas.width / crop.w));
  const fullH = Math.max(1, Math.round(canvas.height / crop.h));
  ctx.translate(-Math.round(crop.x * fullW), -Math.round(crop.y * fullH));
  drawOrientedSource(ctx, mask, mask.width, mask.height, edit.rotation, edit.flipX, fullW, fullH);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/**
 * Full non-destructive editing pipeline:
 * Orientation & Crop -> Spot Heal -> Auto/Manual Wrinkle Smooth -> Lip Tint -> Color Grading -> Clarity -> Vignette
 */
export function renderEditedToCanvas(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  edit: PhotoEditConfig,
  opts: RenderEditOptions = {}
): HTMLCanvasElement {
  const oriented = getOrientedDimensions(srcW, srcH, edit.rotation);
  const crop = clampCropRect(edit.crop);

  let outW = Math.max(1, Math.round(oriented.width * crop.w));
  let outH = Math.max(1, Math.round(oriented.height * crop.h));

  if (opts.maxEdge && opts.maxEdge > 0 && Math.max(outW, outH) > opts.maxEdge) {
    const scale = opts.maxEdge / Math.max(outW, outH);
    outW = Math.max(1, Math.round(outW * scale));
    outH = Math.max(1, Math.round(outH * scale));
  }

  const canvas = opts.targetCanvas ?? document.createElement('canvas');
  if (canvas.width !== outW) canvas.width = outW;
  if (canvas.height !== outH) canvas.height = outH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;

  ctx.clearRect(0, 0, outW, outH);

  // Step 1: Draw oriented source cropped precisely to normalized crop rect
  const orientW = Math.max(1, Math.round(outW / crop.w));
  const orientH = Math.max(1, Math.round(outH / crop.h));

  if (
    edit.rotation === 0 &&
    !edit.flipX &&
    crop.x === 0 &&
    crop.y === 0 &&
    crop.w === 1 &&
    crop.h === 1
  ) {
    ctx.drawImage(source, 0, 0, srcW, srcH, 0, 0, outW, outH);
  } else {
    ctx.save();
    ctx.translate(-Math.round(crop.x * orientW), -Math.round(crop.y * orientH));
    drawOrientedSource(ctx, source, srcW, srcH, edit.rotation, edit.flipX, orientW, orientH);
    ctx.restore();
  }

  // Transform raw face zones accurately into cropped/rotated/flipped coordinates
  const mappedFaces = transformFaceZonesForEdit(opts.faceZones, edit);

  // Step 2a: AI inpainting (LaMa) for spot / AI-erase strokes it has already repaired
  const aiPatch = usableAiPatch(opts.aiPatch, edit);
  if (aiPatch) {
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    for (const t of aiPatch.tiles) {
      ctx.drawImage(t.canvas, t.x * outW, t.y * outH, t.w * outW, t.h * outH);
    }
    ctx.restore();
  }

  // Step 2b: Classic spot healing for everything the AI has not covered (no GPU, still loading)
  const pendingAiErase: RetouchStroke[] = [];
  for (const s of edit.strokes) {
    if (aiPatch?.strokeIds.has(s.id)) continue;
    if (s.tool === 'spot_heal') {
      applySpotHealStroke(ctx, outW, outH, s);
    } else if (s.tool === 'ai_erase') {
      if (opts.aiPending) pendingAiErase.push(s);
      else applySpotHealStroke(ctx, outW, outH, { ...s, strength: 1 });
    }
  }

  // Step 3: Auto backdrop wrinkle smoothing
  if (edit.autoBackdropSmooth && edit.autoBackdropStrength > 0.01) {
    applyAutoBackdropSmooth(
      ctx,
      outW,
      outH,
      edit.autoBackdropStrength,
      edit.autoBackdropTolerance || 36,
      mappedFaces,
      opts.personMask ? orientPersonMask(opts.personMask, edit, crop, outW, outH) : undefined
    );
  }

  // Step 3b: AI clothing crease smoothing (needs the segmentation mask)
  if (edit.autoClothesSmooth && opts.personMask) {
    const mask = orientPersonMask(opts.personMask, edit, crop, outW, outH);
    if (mask) {
      const imgData = ctx.getImageData(0, 0, outW, outH);
      if (smoothClothesRgba(imgData.data, outW, outH, edit.autoClothesStrength ?? 0.6, mask)) {
        ctx.putImageData(imgData, 0, 0);
      }
    }
  }

  // Step 4: Manual wrinkle smoothing brush strokes
  for (const s of edit.strokes) {
    if (s.tool === 'wrinkle_smooth') {
      applyWrinkleSmoothStroke(ctx, outW, outH, s);
    }
  }

  // Step 5: Auto lip tint + Manual lip tint brush strokes
  if (edit.autoLipEnabled && (edit.autoLipOpacity ?? 0.52) > 0.01) {
    applyAutoLipTint(
      ctx,
      outW,
      outH,
      edit.autoLipColor || '#C8233C',
      edit.autoLipOpacity ?? 0.52,
      edit.autoLipGloss ?? 0.25,
      mappedFaces
    );
  }
  for (const s of edit.strokes) {
    if (s.tool === 'lip_tint') {
      applyLipTintStroke(ctx, outW, outH, s);
    }
  }

  // Step 6: Photoshop-like color grading & clarity
  if (isColorModified(edit.color)) {
    const imgData = ctx.getImageData(0, 0, outW, outH);
    const data = imgData.data;
    const adj: ColorAdjustments =
      edit.color.colorEnabled === false
        ? { ...edit.color, temperature: 0, tint: 0, vibrance: 0, saturation: 0 }
        : edit.color;
    const hasPixelAdj =
      adj.exposure !== 0 ||
      adj.contrast !== 0 ||
      adj.highlights !== 0 ||
      adj.shadows !== 0 ||
      adj.whites !== 0 ||
      adj.blacks !== 0 ||
      adj.temperature !== 0 ||
      adj.tint !== 0 ||
      adj.vibrance !== 0 ||
      adj.saturation !== 0;

    if (hasPixelAdj) {
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = computeColorAdjustedPixel(data[i], data[i + 1], data[i + 2], adj);
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
      }
    }

    if (adj.clarity > 0) {
      applyUnsharpMaskFast(data, outW, outH, adj.clarity);
    }

    ctx.putImageData(imgData, 0, 0);

    if (adj.vignette > 0) {
      applyVignette(ctx, outW, outH, adj.vignette);
    }
  }

  // Editor preview only: AI-erase strokes waiting for the model are shown as a red mask
  if (pendingAiErase.length > 0) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 64, 64, 0.45)';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const maxDim = Math.max(outW, outH);
    for (const s of pendingAiErase) {
      ctx.lineWidth = Math.max(2, s.radius * maxDim * 2);
      ctx.beginPath();
      s.points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x * outW, p.y * outH) : ctx.lineTo(p.x * outW, p.y * outH)));
      if (s.points.length === 1) ctx.lineTo(s.points[0].x * outW + 0.01, s.points[0].y * outH);
      ctx.stroke();
    }
    ctx.restore();
  }

  return canvas;
}
