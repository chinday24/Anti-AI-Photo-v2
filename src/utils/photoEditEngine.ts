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
  boxBlurRgba,
  clampByte,
  clampCropRect,
  computeAutoColorAdjustments,
  computeAutoLipMaskInRoi,
  computeColorAdjustedPixel,
  DEFAULT_COLOR_ADJUSTMENTS,
  detectAutoSpotsInRgba,
  detectAutoTrimBounds,
  evalBilinearBackdrop,
  fitBilinearBackdropModel,
  FULL_CROP,
  getOrientedDimensions,
  hexToRgb,
  isColorModified,
  transformFaceZonesForEdit,
} from './photoEditLogic';

const AUTO_TRIM_MAX_DIM = 512;
const AUTO_COLOR_MAX_DIM = 256;
const AUTO_SPOT_MAX_DIM = 640;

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
 * Ultra-fast (<20ms) automatic blemish/acne & uniform backdrop dust detector.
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

  const oriented = getOrientedDimensions(srcW, srcH, edit.rotation);
  const crop = clampCropRect(edit.crop);
  const cropW = Math.max(24, Math.round(oriented.width * crop.w));
  const cropH = Math.max(24, Math.round(oriented.height * crop.h));
  const scale = Math.min(1, AUTO_SPOT_MAX_DIM / Math.max(cropW, cropH));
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

  const imgData = ctx.getImageData(0, 0, dw, dh);
  const mappedFaces = transformFaceZonesForEdit(rawFaceZones, edit);
  const spots = detectAutoSpotsInRgba(imgData.data, dw, dh, mappedFaces, options);
  canvas.width = 0;
  canvas.height = 0;

  const stamp = Date.now();
  return spots.map((s, idx) => ({
    id: `auto_spot_${stamp}_${idx}`,
    tool: 'spot_heal',
    points: [{ x: s.x, y: s.y }],
    radius: s.radius,
    strength: s.kind === 'backdrop' ? 0.96 : 0.90,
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

/**
 * Upgraded Photoshop-style Spot Healing Brush:
 * 1) Samples the surrounding annular ring (1.10r .. 1.85r) with luminance outlier trimming
 *    so nearby hairs, shadows, or adjacent blemishes do NOT darken the healed spot.
 * 2) Transfers subtle high-frequency micro-texture/grain from the cleanest matching ring
 *    offset so healed skin retains natural pores instead of looking plasticky or blurred.
 */
function applySpotHealStroke(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  stroke: RetouchStroke
): void {
  const maxDim = Math.max(w, h);
  const r = Math.max(3, Math.round(stroke.radius * maxDim));
  const outerR = Math.round(r * 1.55);
  const strength = Math.max(0.1, Math.min(1, stroke.strength || 0.92));

  const stepDist = Math.max(r * 0.55, 2);
  const dabs: Array<{ x: number; y: number }> = [];
  for (const p of stroke.points) {
    const px = p.x * w;
    const py = p.y * h;
    if (dabs.length === 0) {
      dabs.push({ x: px, y: py });
    } else {
      const last = dabs[dabs.length - 1];
      if (Math.hypot(px - last.x, py - last.y) >= stepDist) {
        dabs.push({ x: px, y: py });
      }
    }
  }

  for (const dab of dabs) {
    const cx = Math.round(dab.x);
    const cy = Math.round(dab.y);
    const x0 = Math.max(0, cx - outerR);
    const y0 = Math.max(0, cy - outerR);
    const x1 = Math.min(w - 1, cx + outerR);
    const y1 = Math.min(h - 1, cy + outerR);
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    if (bw < 4 || bh < 4) continue;

    const imgData = ctx.getImageData(x0, y0, bw, bh);
    const data = imgData.data;

    // Sample annular ring (1.10r .. 1.85r)
    const innerSq = (r * 1.1) ** 2;
    const outerSq = outerR * outerR;
    const ringR: number[] = [];
    const ringG: number[] = [];
    const ringB: number[] = [];
    const ringLum: number[] = [];
    const sampleStep = outerR > 26 ? 2 : 1;

    for (let py = y0; py <= y1; py += sampleStep) {
      for (let px = x0; px <= x1; px += sampleStep) {
        const d2 = (px - cx) ** 2 + (py - cy) ** 2;
        if (d2 >= innerSq && d2 <= outerSq) {
          const idx = ((py - y0) * bw + (px - x0)) * 4;
          const pr = data[idx];
          const pg = data[idx + 1];
          const pb = data[idx + 2];
          ringR.push(pr);
          ringG.push(pg);
          ringB.push(pb);
          ringLum.push(0.2126 * pr + 0.7152 * pg + 0.0722 * pb);
        }
      }
    }
    if (ringLum.length < 4) continue;

    // Compute median luminance & MAD to reject outlier ring pixels (hair/shadow/neighbor spot)
    const sortedLum = [...ringLum].sort((a, b) => a - b);
    const medLum = sortedLum[sortedLum.length >> 1];
    const devs = sortedLum.map((v) => Math.abs(v - medLum)).sort((a, b) => a - b);
    const mad = Math.max(6, devs[devs.length >> 1] * 2.0);
    const minCleanLum = medLum * 0.82;

    let rs = 0;
    let gs = 0;
    let bs = 0;
    let ls = 0;
    let kept = 0;
    for (let k = 0; k < ringLum.length; k++) {
      if (Math.abs(ringLum[k] - medLum) <= mad && ringLum[k] >= minCleanLum) {
        rs += ringR[k];
        gs += ringG[k];
        bs += ringB[k];
        ls += ringLum[k];
        kept++;
      }
    }
    if (kept < 2) {
      for (let k = 0; k < ringLum.length; k++) {
        rs += ringR[k];
        gs += ringG[k];
        bs += ringB[k];
        ls += ringLum[k];
      }
      kept = ringLum.length;
    }

    const avgR = rs / kept;
    const avgG = gs / kept;
    const avgB = bs / kept;
    const avgLum = ls / kept;

    // Fill spot with soft cosine feather + clean micro-texture transfer
    const rSq = r * r;
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const dx = px - cx;
        const dy = py - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 > rSq) continue;

        const normDist = Math.sqrt(d2) / r;
        const t = Math.max(0, Math.min(1, 1 - (normDist - 0.42) / 0.58));
        const feather = (normDist < 0.42 ? 1 : Math.pow(t, 1.4)) * strength;

        // Pull subtle high-frequency grain from mirrored outer clean ring
        const mag = Math.max(0.001, Math.sqrt(d2));
        const sampleDist = r * 1.42;
        const sx = Math.min(x1, Math.max(x0, Math.round(cx + (dx / mag) * sampleDist))) - x0;
        const sy = Math.min(y1, Math.max(y0, Math.round(cy + (dy / mag) * sampleDist))) - y0;
        const sIdx = (sy * bw + sx) * 4;

        const sLum =
          0.2126 * data[sIdx] + 0.7152 * data[sIdx + 1] + 0.0722 * data[sIdx + 2];
        const isCleanSource = Math.abs(sLum - medLum) <= mad * 1.1;

        const grain = isCleanSource ? (sLum - avgLum) * 0.42 : 0;
        const targetR = isCleanSource ? avgR * 0.76 + data[sIdx] * 0.24 + grain * 0.3 : avgR;
        const targetG = isCleanSource ? avgG * 0.76 + data[sIdx + 1] * 0.24 + grain * 0.3 : avgG;
        const targetB = isCleanSource ? avgB * 0.76 + data[sIdx + 2] * 0.24 + grain * 0.3 : avgB;

        const idx = ((py - y0) * bw + (px - x0)) * 4;
        data[idx] = clampByte(data[idx] * (1 - feather) + targetR * feather);
        data[idx + 1] = clampByte(data[idx + 1] * (1 - feather) + targetG * feather);
        data[idx + 2] = clampByte(data[idx + 2] * (1 - feather) + targetB * feather);
      }
    }

    ctx.putImageData(imgData, x0, y0);
  }
}

/**
 * Edge-preserving backdrop wrinkle smoothing brush.
 */
function applyWrinkleSmoothStroke(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  stroke: RetouchStroke
): void {
  if (stroke.points.length === 0) return;
  const maxDim = Math.max(w, h);
  const r = Math.max(8, Math.round(stroke.radius * maxDim));
  const blurRadius = Math.max(4, Math.min(24, Math.round(r * 0.42)));
  const strength = Math.max(0.1, Math.min(1, stroke.strength || 0.75));
  const tol = Math.max(10, Math.min(95, stroke.tolerance ?? 38));
  const tolSq = tol * tol * 3 * 1.5;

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

  const pad = r + blurRadius;
  const x0 = Math.max(0, Math.floor(minX - pad));
  const y0 = Math.max(0, Math.floor(minY - pad));
  const x1 = Math.min(w - 1, Math.ceil(maxX + pad));
  const y1 = Math.min(h - 1, Math.ceil(maxY + pad));
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  if (bw < 4 || bh < 4) return;

  const imgData = ctx.getImageData(x0, y0, bw, bh);
  const src = imgData.data;
  const blurred = boxBlurRgba(src, bw, bh, blurRadius);
  const rSq = r * r;

  for (let py = 0; py < bh; py++) {
    const wy = y0 + py;
    for (let px = 0; px < bw; px++) {
      const wx = x0 + px;
      const d2 = distSqToStroke(wx, wy, pts);
      if (d2 > rSq) continue;

      const idx = (py * bw + px) * 4;
      const dr = src[idx] - blurred[idx];
      const dg = src[idx + 1] - blurred[idx + 1];
      const db = src[idx + 2] - blurred[idx + 2];
      const diffSq = dr * dr + dg * dg + db * db;
      // Preserve sharp edges (hair, shoulders, objects) while smoothing fabric wrinkles
      const edgeWeight = Math.max(0, 1 - diffSq / tolSq);
      if (edgeWeight <= 0.01) continue;

      const norm = Math.sqrt(d2) / r;
      const spatial = 1 - norm * norm;
      const alpha = Math.min(1, spatial * edgeWeight * strength * 1.2);

      src[idx] = clampByte(src[idx] * (1 - alpha) + blurred[idx] * alpha);
      src[idx + 1] = clampByte(src[idx + 1] * (1 - alpha) + blurred[idx + 1] * alpha);
      src[idx + 2] = clampByte(src[idx + 2] * (1 - alpha) + blurred[idx + 2] * alpha);
    }
  }

  ctx.putImageData(imgData, x0, y0);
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

/**
 * Pro Studio Backdrop Wrinkle Flattener (fast O(W*H)):
 * 1) Fits a 4-corner bilinear lighting falloff surface so softbox/window gradients stay natural.
 * 2) Runs 2-scale bilateral smoothing (broad fabric waves + medium creases).
 * 3) Locks sharp edges via Sobel luminance gradient so wispy hair, shoulders & props stay razor sharp.
 * 4) Protects detected BlazeFace faces, hair crowns, and tapered torso silhouettes.
 */
function applyAutoBackdropSmooth(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  strength: number,
  tolerance: number,
  faceZones?: DetectedFaceZone[]
): void {
  // Perceptual boost: the same slider now flattens folds noticeably harder
  const safeStr = 1 - Math.pow(1 - Math.max(0, Math.min(1, strength)), 1.7);
  if (safeStr <= 0.02 || w < 16 || h < 16) return;

  const imgData = ctx.getImageData(0, 0, w, h);
  const src = imgData.data;

  // 4-corner median bilinear studio gradient model
  const model = fitBilinearBackdropModel(src, w, h);

  // Two-scale smoothing: broad blur removes deep folds, medium blur cleans crease ridges
  const maxDim = Math.max(w, h);
  const blurBroad = boxBlurRgba(src, w, h, Math.max(10, Math.min(44, Math.round(maxDim * 0.04))));
  const blurFine = boxBlurRgba(src, w, h, Math.max(5, Math.min(20, Math.round(maxDim * 0.016))));

  // Precompute fast luminance array for Sobel gradient lock
  const lum = new Float32Array(w * h);
  for (let i = 0, p = 0; i < src.length; i += 4, p++) {
    lum[p] = 0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2];
  }

  const tolSq = Math.max(12, tolerance * 1.4) ** 2 * 3;
  const edgeTolSq = Math.max(10, tolerance * 1.2) ** 2 * 3;
  const sobelCutoff = Math.max(28, tolerance * 2.0);
  const hasFaces = Boolean(faceZones && faceZones.length > 0);

  for (let y = 1; y < h - 1; y++) {
    const ny = y / h;
    const rowOff = y * w;
    for (let x = 1; x < w - 1; x++) {
      const nx = x / w;

      // Protect face + hair halo above face + tapered shoulder/torso silhouette
      let subjectProtect = 0;
      if (hasFaces) {
        for (const f of faceZones!) {
          // Face + hair crown
          const dx = (nx - f.x) / (f.rx * 1.55);
          const dy = (ny - (f.y - f.ry * 0.22)) / (f.ry * 1.75);
          const d2 = dx * dx + dy * dy;
          if (d2 < 1.0) {
            subjectProtect = Math.max(subjectProtect, Math.min(1, (1 - d2) * 2.2));
          }
          // Shoulders / torso
          if (ny > f.y + f.ry * 0.3) {
            const tx = (nx - f.x) / (f.rx * 2.35);
            const ty = (ny - (f.y + f.ry * 2.1)) / (f.ry * 3.0);
            const td2 = tx * tx + ty * ty;
            if (td2 < 1.0) {
              subjectProtect = Math.max(subjectProtect, Math.min(0.96, (1 - td2) * 1.8));
            }
          }
        }
      } else {
        const cx = (nx - 0.5) / 0.28;
        const cy = (ny - 0.56) / 0.38;
        const cd2 = cx * cx + cy * cy;
        if (cd2 < 1.0) subjectProtect = Math.min(0.85, (1 - cd2) * 1.5);
      }
      if (subjectProtect >= 0.96) continue;

      const p = rowOff + x;
      const idx = p * 4;

      // Match pixel against local bilinear lighting surface (NOT a single flat RGB!)
      const [br, bg, bb] = evalBilinearBackdrop(model, nx, ny);
      const dbr = src[idx] - br;
      const dbg = src[idx + 1] - bg;
      const dbb = src[idx + 2] - bb;
      const bgMatch = Math.max(0, 1 - (dbr * dbr + dbg * dbg + dbb * dbb) / tolSq);
      if (bgMatch <= 0.02) continue;

      // Sobel edge gradient lock preserves hair strands, clothing outlines, and studio props
      const gx =
        -lum[p - w - 1] + lum[p - w + 1] -
        2 * lum[p - 1] + 2 * lum[p + 1] -
        lum[p + w - 1] + lum[p + w + 1];
      const gy =
        -lum[p - w - 1] - 2 * lum[p - w] - lum[p - w + 1] +
        lum[p + w - 1] + 2 * lum[p + w] + lum[p + w + 1];
      const gMag = Math.hypot(gx, gy) * 0.25;
      const sobelLock = Math.max(0, 1 - gMag / sobelCutoff);
      if (sobelLock <= 0.02) continue;

      // Blend target between broad wave flattening and fine crease removal
      const targetR = blurBroad[idx] * 0.72 + blurFine[idx] * 0.28;
      const targetG = blurBroad[idx + 1] * 0.72 + blurFine[idx + 1] * 0.28;
      const targetB = blurBroad[idx + 2] * 0.72 + blurFine[idx + 2] * 0.28;

      const edr = src[idx] - targetR;
      const edg = src[idx + 1] - targetG;
      const edb = src[idx + 2] - targetB;
      const rangeWeight = Math.max(0, 1 - (edr * edr + edg * edg + edb * edb) / edgeTolSq);
      if (rangeWeight <= 0.02) continue;

      // Softly nudge flattened shadows a tiny bit closer to the ideal lighting plane
      const planePull = safeStr * bgMatch * sobelLock * rangeWeight * 0.36;
      const alpha = Math.min(
        1,
        safeStr * bgMatch * sobelLock * rangeWeight * (1 - subjectProtect) * 1.25
      );

      const finalR = targetR * (1 - planePull) + br * planePull;
      const finalG = targetG * (1 - planePull) + bg * planePull;
      const finalB = targetB * (1 - planePull) + bb * planePull;

      src[idx] = clampByte(src[idx] * (1 - alpha) + finalR * alpha);
      src[idx + 1] = clampByte(src[idx + 1] * (1 - alpha) + finalG * alpha);
      src[idx + 2] = clampByte(src[idx + 2] * (1 - alpha) + finalB * alpha);
    }
  }

  ctx.putImageData(imgData, 0, 0);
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

export interface RenderEditOptions {
  maxEdge?: number; // e.g. 1200 for silky 60fps interactive preview, omit for full resolution export
  faceZones?: DetectedFaceZone[];
  targetCanvas?: HTMLCanvasElement;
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

  // Step 2: Spot healing (blemishes / dust / scratches)
  for (const s of edit.strokes) {
    if (s.tool === 'spot_heal') {
      applySpotHealStroke(ctx, outW, outH, s);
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
      mappedFaces
    );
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

  return canvas;
}
