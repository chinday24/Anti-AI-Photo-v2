import { FaceDetector, FilesetResolver } from '@mediapipe/tasks-vision';
import type { DetectedFacePoint, DetectedFaceZone } from '../types/studio';
import { zoneFromMesh } from '../utils/faceMeshZone';
import { meshCandidates } from './faceMeshLips';

const WASM_BASE_PATH = '/mediapipe/wasm';
const MODEL_ASSET_PATH = '/mediapipe/blaze_face_short_range.tflite';
const DETECT_MAX_EDGE = 512; // Higher res keeps secondary, tilted & distant wedding faces sharp
const TILE_DETECT_EDGE = 384;
const MIN_CONFIDENCE = 0.32;
const EXTRA_PASS_CONFIDENCE = 0.5; // zoomed / rotated passes must be surer, to avoid false faces
const CACHE_MAX_ENTRIES = 2000;
const UNCONFIRMED_MIN_SCORE = 0.65; // kept even if Face Mesh cannot confirm it (profile, tiny)
const MAX_TILT_RAD = 0.65; // ~37 deg safety clamp

interface NativeFaceDetectorLike {
  detect: (
    image: CanvasImageSource
  ) => Promise<
    Array<{ boundingBox: { x: number; y: number; width: number; height: number } }>
  >;
}

export interface DetectFacesOptions {
  /** Also run 2x2 overlapping tile scan to catch small/distant faces in group shots */
  boostGroup?: boolean;
  /**
   * Batch export speed mode (the v2.0 behaviour): full frame first, tiles only for
   * groups or when nothing was found, no 3x3 / rotated passes and no Face Mesh check.
   * A precise result already cached (e.g. from the preview) is still reused.
   */
  fast?: boolean;
}

let detectorInstance: FaceDetector | null = null;
let detectorInitPromise: Promise<FaceDetector | null> | null = null;
let nativeDetectorInstance: NativeFaceDetectorLike | null | undefined;
let detectQueue: Promise<unknown> = Promise.resolve();
let scratchCanvas: HTMLCanvasElement | null = null;
let scratchCtx: CanvasRenderingContext2D | null = null;

// Stores raw unpadded normalized face zones sorted by prominence descending
const rawFaceCache = new Map<string, DetectedFaceZone[]>();

function cacheSet(key: string, value: DetectedFaceZone[]): void {
  if (rawFaceCache.has(key)) {
    rawFaceCache.delete(key);
  }
  rawFaceCache.set(key, value);
  if (rawFaceCache.size > CACHE_MAX_ENTRIES) {
    const oldestKey = rawFaceCache.keys().next().value;
    if (oldestKey !== undefined) rawFaceCache.delete(oldestKey);
  }
}

export function getCachedDetectedFaces(srcKey: string): DetectedFaceZone[] | null {
  const hit = rawFaceCache.get(srcKey);
  if (!hit) return null;
  rawFaceCache.delete(srcKey);
  rawFaceCache.set(srcKey, hit);
  return hit;
}

/** Forget the detected faces of a photo that was removed. */
export function releaseFaceDetection(srcKey: string): void {
  rawFaceCache.delete(srcKey);
  rawFaceCache.delete(`${srcKey}#grp`);
}

export function clearFaceDetectionCache(): void {
  rawFaceCache.clear();
}

function getScratchCanvas(w: number, h: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
} {
  if (!scratchCanvas) {
    scratchCanvas = document.createElement('canvas');
  }
  if (scratchCanvas.width !== w) scratchCanvas.width = w;
  if (scratchCanvas.height !== h) scratchCanvas.height = h;
  if (!scratchCtx) {
    scratchCtx = scratchCanvas.getContext('2d', { willReadFrequently: false });
  }
  return { canvas: scratchCanvas, ctx: scratchCtx };
}

async function initMediaPipeDetector(): Promise<FaceDetector | null> {
  if (detectorInstance) return detectorInstance;
  if (detectorInitPromise) return detectorInitPromise;

  detectorInitPromise = (async () => {
    try {
      const vision = await FilesetResolver.forVisionTasks(WASM_BASE_PATH);
      try {
        detectorInstance = await FaceDetector.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: MODEL_ASSET_PATH,
            delegate: 'GPU',
          },
          runningMode: 'IMAGE',
          minDetectionConfidence: MIN_CONFIDENCE,
          minSuppressionThreshold: 0.28,
        });
        return detectorInstance;
      } catch {
        detectorInstance = await FaceDetector.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: MODEL_ASSET_PATH,
            delegate: 'CPU',
          },
          runningMode: 'IMAGE',
          minDetectionConfidence: MIN_CONFIDENCE,
          minSuppressionThreshold: 0.28,
        });
        return detectorInstance;
      }
    } catch (err) {
      console.warn('MediaPipe FaceDetector unavailable, falling back:', err);
      detectorInitPromise = null;
      return null;
    }
  })();

  return detectorInitPromise;
}

function getNativeDetector(): NativeFaceDetectorLike | null {
  if (nativeDetectorInstance !== undefined) return nativeDetectorInstance;
  if (typeof window === 'undefined') {
    nativeDetectorInstance = null;
    return null;
  }
  const Ctor = (
    window as unknown as {
      FaceDetector?: new (opts?: {
        fastMode?: boolean;
        maxDetectedFaces?: number;
      }) => NativeFaceDetectorLike;
    }
  ).FaceDetector;
  if (typeof Ctor !== 'function') {
    nativeDetectorInstance = null;
    return null;
  }
  try {
    nativeDetectorInstance = new Ctor({ fastMode: true, maxDetectedFaces: 12 });
  } catch {
    nativeDetectorInstance = null;
  }
  return nativeDetectorInstance;
}

export function warmupFaceDetector(): void {
  void initMediaPipeDetector();
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function buildAnatomicalFaceZone(
  bx: number,
  by: number,
  bw: number,
  bh: number,
  score: number,
  kps: {
    rightEye?: DetectedFacePoint;
    leftEye?: DetectedFacePoint;
    nose?: DetectedFacePoint;
    mouth?: DetectedFacePoint;
  }
): DetectedFaceZone | null {
  if (bw <= 0 || bh <= 0) return null;
  // Reject extreme aspect ratios (false positives on textures/fabric)
  const aspect = bw / bh;
  if (aspect < 0.42 || aspect > 2.25) return null;

  let cx = bx + bw * 0.5;
  // Shift slightly up to cover forehead/hairline along with eyes & chin
  let cy = by + bh * 0.46;
  let rx = bw * 0.52;
  let ry = bh * 0.62;
  let tiltRad: number | undefined;

  if (kps.rightEye && kps.leftEye) {
    const dx = kps.leftEye.x - kps.rightEye.x;
    const dy = kps.leftEye.y - kps.rightEye.y;
    const eyeDist = Math.hypot(dx, dy);
    if (eyeDist > 0.015) {
      let angle = Math.atan2(dy, dx);
      if (Math.abs(angle) > Math.PI / 2) {
        angle = angle > 0 ? angle - Math.PI : angle + Math.PI;
      }
      if (Math.abs(angle) > 0.04) {
        tiltRad = Math.max(-MAX_TILT_RAD, Math.min(MAX_TILT_RAD, angle));
      }
      const eyeMidX = (kps.leftEye.x + kps.rightEye.x) * 0.5;
      const eyeMidY = (kps.leftEye.y + kps.rightEye.y) * 0.5;
      if (kps.mouth) {
        const faceMidX = eyeMidX * 0.52 + kps.mouth.x * 0.48;
        const faceMidY = eyeMidY * 0.56 + kps.mouth.y * 0.44;
        // Blend anatomical midpoint with bounding box center for rock-solid coverage
        cx = cx * 0.45 + faceMidX * 0.55;
        cy = cy * 0.45 + faceMidY * 0.55;
        const eyeMouthDist = Math.hypot(kps.mouth.x - eyeMidX, kps.mouth.y - eyeMidY);
        rx = Math.max(rx, eyeDist * 1.18);
        ry = Math.max(ry, eyeMouthDist * 1.68);
      } else {
        rx = Math.max(rx, eyeDist * 1.15);
      }
    }
  }

  if (rx < 0.02 || ry < 0.022) return null;

  return {
    x: clamp01(cx),
    y: clamp01(cy),
    rx: Math.max(0.032, Math.min(0.46, rx)),
    ry: Math.max(0.036, Math.min(0.46, ry)),
    score,
    rightEye: kps.rightEye,
    leftEye: kps.leftEye,
    nose: kps.nose,
    mouth: kps.mouth,
    tiltRad,
  };
}

function zoneIoU(a: DetectedFaceZone, b: DetectedFaceZone): number {
  const ax1 = a.x - a.rx;
  const ax2 = a.x + a.rx;
  const ay1 = a.y - a.ry;
  const ay2 = a.y + a.ry;
  const bx1 = b.x - b.rx;
  const bx2 = b.x + b.rx;
  const by1 = b.y - b.ry;
  const by2 = b.y + b.ry;

  const ix = Math.max(0, Math.min(ax2, bx2) - Math.max(ax1, bx1));
  const iy = Math.max(0, Math.min(ay2, by2) - Math.max(ay1, by1));
  const inter = ix * iy;
  if (inter <= 0) return 0;

  const areaA = Math.max(1e-6, (ax2 - ax1) * (ay2 - ay1));
  const areaB = Math.max(1e-6, (bx2 - bx1) * (by2 - by1));
  return inter / (areaA + areaB - inter);
}

function zoneCenterContained(inner: DetectedFaceZone, outer: DetectedFaceZone): boolean {
  const dx = (inner.x - outer.x) / Math.max(0.01, outer.rx);
  const dy = (inner.y - outer.y) / Math.max(0.01, outer.ry);
  return dx * dx + dy * dy < 0.72;
}

function mergeOverlappingFaces(zones: DetectedFaceZone[]): DetectedFaceZone[] {
  if (zones.length <= 1) return zones;

  // Sort highest confidence first so NMS retains the cleanest detection
  const sorted = [...zones].sort((a, b) => (b.score ?? 0.5) - (a.score ?? 0.5));
  const kept: DetectedFaceZone[] = [];

  for (const cand of sorted) {
    const matchIdx = kept.findIndex(
      (existing) =>
        zoneIoU(existing, cand) > 0.34 ||
        (zoneCenterContained(cand, existing) && Math.min(cand.rx, existing.rx) / Math.max(cand.rx, existing.rx) > 0.45) ||
        (zoneCenterContained(existing, cand) && Math.min(cand.rx, existing.rx) / Math.max(cand.rx, existing.rx) > 0.45)
    );
    if (matchIdx === -1) {
      kept.push(cand);
    } else {
      const existing = kept[matchIdx];
      // Subtle weighted center/radius fusion keeps multi-pass detections rock-steady
      const wA = existing.score ?? 0.5;
      const wB = (cand.score ?? 0.5) * 0.65;
      const wSum = wA + wB;
      kept[matchIdx] = {
        ...existing,
        x: (existing.x * wA + cand.x * wB) / wSum,
        y: (existing.y * wA + cand.y * wB) / wSum,
        rx: Math.max(existing.rx, (existing.rx * wA + cand.rx * wB) / wSum),
        ry: Math.max(existing.ry, (existing.ry * wA + cand.ry * wB) / wSum),
        score: Math.max(existing.score ?? 0, cand.score ?? 0),
        tiltRad: existing.tiltRad ?? cand.tiltRad,
      };
    }
  }

  return kept;
}

function rankFacesByProminence(zones: DetectedFaceZone[]): DetectedFaceZone[] {
  return [...zones].sort((a, b) => {
    const areaA = a.rx * a.ry;
    const areaB = b.rx * b.ry;
    const scoreA = areaA * (0.45 + (a.score ?? 0.5));
    const scoreB = areaB * (0.45 + (b.score ?? 0.5));
    return scoreB - scoreA;
  });
}

function detectOnRegion(
  mp: FaceDetector,
  source: CanvasImageSource,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  fullW: number,
  fullH: number,
  targetEdge: number,
  filter?: string,
  minScore = MIN_CONFIDENCE
): DetectedFaceZone[] {
  const scale = Math.min(1, targetEdge / Math.max(sw, sh));
  const dw = Math.max(64, Math.round(sw * scale));
  const dh = Math.max(64, Math.round(sh * scale));
  const { canvas, ctx } = getScratchCanvas(dw, dh);
  if (!ctx) return [];

  ctx.save();
  ctx.clearRect(0, 0, dw, dh);
  if (filter) {
    ctx.filter = filter;
  }
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, dw, dh);
  ctx.restore();

  const out: DetectedFaceZone[] = [];
  try {
    const result = mp.detect(canvas);
    const detections = result.detections || [];
    for (const d of detections) {
      const box = d.boundingBox;
      if (!box || box.width <= 0 || box.height <= 0) continue;
      const score = d.categories?.[0]?.score ?? 0.5;
      if (score < minScore) continue;

      const mapPt = (kp?: { x: number; y: number }): DetectedFacePoint | undefined => {
        if (!kp || !Number.isFinite(kp.x) || !Number.isFinite(kp.y)) return undefined;
        return {
          x: clamp01((sx + kp.x * sw) / fullW),
          y: clamp01((sy + kp.y * sh) / fullH),
        };
      };

      const kps = d.keypoints || [];
      const bx = (sx + (box.originX / dw) * sw) / fullW;
      const by = (sy + (box.originY / dh) * sh) / fullH;
      const bw = ((box.width / dw) * sw) / fullW;
      const bh = ((box.height / dh) * sh) / fullH;

      const zone = buildAnatomicalFaceZone(bx, by, bw, bh, score, {
        rightEye: mapPt(kps[0]),
        leftEye: mapPt(kps[1]),
        nose: mapPt(kps[2]),
        mouth: mapPt(kps[3]),
      });
      if (zone) out.push(zone);
    }
  } catch (err) {
    console.warn('MediaPipe region detect failed:', err);
  }
  return out;
}

/** Detect on a rotated copy of the photo and map the result back to the original frame. */
function detectRotated(
  mp: FaceDetector,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  turn: 90 | 180 | 270
): DetectedFaceZone[] {
  const scale = Math.min(1, DETECT_MAX_EDGE / Math.max(srcW, srcH));
  const w = Math.max(64, Math.round(srcW * scale));
  const h = Math.max(64, Math.round(srcH * scale));
  const sideways = turn !== 180;
  const canvas = document.createElement('canvas');
  canvas.width = sideways ? h : w;
  canvas.height = sideways ? w : h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((turn * Math.PI) / 180);
  ctx.drawImage(source, -w / 2, -h / 2, w, h);

  // Normalized point in the rotated copy -> normalized point in the original
  const back = (p?: DetectedFacePoint): DetectedFacePoint | undefined => {
    if (!p) return undefined;
    if (turn === 90) return { x: p.y, y: 1 - p.x };
    if (turn === 270) return { x: 1 - p.y, y: p.x };
    return { x: 1 - p.x, y: 1 - p.y };
  };

  const cw = canvas.width;
  const ch = canvas.height;
  return detectOnRegion(
    mp, canvas, 0, 0, cw, ch, cw, ch, DETECT_MAX_EDGE, undefined, EXTRA_PASS_CONFIDENCE
  ).map((z) => ({
    ...z,
    ...back({ x: z.x, y: z.y })!,
    rx: sideways ? z.ry : z.rx,
    ry: sideways ? z.rx : z.ry,
    rightEye: back(z.rightEye),
    leftEye: back(z.leftEye),
    nose: back(z.nose),
    mouth: back(z.mouth),
    tiltRad: undefined,
  }));
}

export function expandAndFilterFaceZones(
  rawZones: DetectedFaceZone[],
  maxPeople = 2,
  padding = 1.28
): DetectedFaceZone[] {
  const limit = Math.max(1, Math.min(12, Math.round(maxPeople || 2)));
  const basePad = Math.max(0.85, Math.min(2.0, padding || 1.28));
  return rawZones.slice(0, limit).map((z) => {
    // Slightly widen margin on smaller/distant faces so thick watermarks never clip eyes/chin
    const smallBoost = z.rx < 0.08 ? 1.12 : z.rx < 0.12 ? 1.05 : 1.0;
    const pad = Math.min(2.15, basePad * smallBoost);
    return {
      x: z.x,
      y: z.y,
      rx: Math.max(0.045, Math.min(0.47, z.rx * pad)),
      ry: Math.max(0.05, Math.min(0.47, z.ry * pad)),
      score: z.score,
      rightEye: z.rightEye,
      leftEye: z.leftEye,
      nose: z.nose,
      mouth: z.mouth,
      tiltRad: z.tiltRad,
    };
  });
}

function runSerialized<T>(task: () => Promise<T>): Promise<T> {
  const next = detectQueue.then(task, task);
  detectQueue = next.catch(() => {});
  return next;
}

/**
 * Confirm candidates with Face Mesh: confirmed faces get exact position / tilt,
 * weak unconfirmed ones (fabric, hands, toys...) are dropped.
 */
async function verifyWithFaceMesh(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  candidates: DetectedFaceZone[]
): Promise<DetectedFaceZone[]> {
  if (candidates.length === 0) return candidates;
  const meshes = await meshCandidates(source, srcW, srcH, candidates);
  if (!meshes) return candidates;

  const kept: DetectedFaceZone[] = [];
  candidates.forEach((cand, i) => {
    const points = meshes[i];
    if (points) {
      const zone = zoneFromMesh(points, srcW, srcH, Math.max(0.9, cand.score ?? 0));
      // The mesh must be this face, not a neighbour that fell inside the crop
      if (zoneCenterContained(zone, cand)) {
        kept.push(zone);
        return;
      }
    }
    if ((cand.score ?? 0) >= UNCONFIRMED_MIN_SCORE) kept.push(cand);
  });

  // Never end up empty when the detector had a reasonably sure candidate
  if (kept.length === 0) {
    const best = [...candidates].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];
    if ((best.score ?? 0) >= EXTRA_PASS_CONFIDENCE) kept.push(best);
  }
  return kept;
}

/**
 * Multi-pass adaptive offline face detection directly from an already-decoded image/bitmap.
 * Pass 1: 512px full-frame (ultra-fast for normal portraits).
 * Pass 2: 2x2 overlapping tiles (group shots / distant faces) + lighting boost if dark/backlit.
 * Pass 3: Center-crop zoom if still 0 faces found.
 */
export async function detectFacesFromDrawable(
  srcKey: string,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  options?: DetectFacesOptions
): Promise<DetectedFaceZone[]> {
  if (!srcKey || srcW <= 0 || srcH <= 0) return [];
  const boostGroup = Boolean(options?.boostGroup);
  const cacheKey = boostGroup ? `${srcKey}#grp` : srcKey;

  const cached = getCachedDetectedFaces(cacheKey);
  if (cached) return cached;

  // Reuse group result for non-group lookup since it's strictly richer
  if (!boostGroup) {
    const groupHit = getCachedDetectedFaces(`${srcKey}#grp`);
    if (groupHit) return groupHit;
  }

  const fast = Boolean(options?.fast);
  // Quick results live under their own key so the preview still gets the precise scan
  const storeKey = fast ? `${cacheKey}#fast` : cacheKey;
  if (fast) {
    const fastHit =
      getCachedDetectedFaces(storeKey) ??
      (!boostGroup ? getCachedDetectedFaces(`${srcKey}#grp#fast`) : null);
    if (fastHit) return fastHit;
  }

  return runSerialized(async () => {
    const rechecked =
      getCachedDetectedFaces(cacheKey) ?? (fast ? getCachedDetectedFaces(storeKey) : null);
    if (rechecked) return rechecked;

    const collected: DetectedFaceZone[] = [];
    const mp = await initMediaPipeDetector();

    if (mp) {
      // Pass 1: Full-frame 512px detection
      collected.push(
        ...detectOnRegion(mp, source, 0, 0, srcW, srcH, srcW, srcH, DETECT_MAX_EDGE)
      );

      const maxDim = Math.max(srcW, srcH);

      // Pass 2a: overlapping zoomed tiles find small / distant faces, even when a big
      // face was already found. The finer 3x3 grid runs for groups or when nothing was found.
      const grids: number[] = [];
      if (fast) {
        // v2.0 behaviour: tiles only for groups or when the full frame found nobody
        if (maxDim >= 480 && (boostGroup || collected.length === 0)) grids.push(2);
      } else {
        if (maxDim >= 480) grids.push(2);
        if (maxDim >= 960 && (boostGroup || collected.length === 0)) grids.push(3);
      }
      const tileMinScore = fast ? MIN_CONFIDENCE : EXTRA_PASS_CONFIDENCE;
      for (const n of grids) {
        const tw = Math.round((srcW / n) * 1.3);
        const th = Math.round((srcH / n) * 1.3);
        for (let row = 0; row < n; row++) {
          for (let col = 0; col < n; col++) {
            const ox = Math.round((col * (srcW - tw)) / (n - 1));
            const oy = Math.round((row * (srcH - th)) / (n - 1));
            collected.push(
              ...detectOnRegion(
                mp, source, ox, oy, tw, th, srcW, srcH,
                TILE_DETECT_EDGE, undefined, tileMinScore
              )
            );
          }
        }
      }

      // Pass 2b: Backlit / dark wedding photo brightness & contrast recovery (only if 0 faces yet)
      if (collected.length === 0) {
        collected.push(
          ...detectOnRegion(
            mp,
            source,
            0,
            0,
            srcW,
            srcH,
            srcW,
            srcH,
            DETECT_MAX_EDGE,
            'brightness(1.24) contrast(1.26)'
          )
        );
      }

      // Pass 3: Center-crop zoom fallback for distant single subjects (only if still 0 faces)
      if (collected.length === 0 && maxDim >= 420) {
        const cw = Math.round(srcW * 0.66);
        const ch = Math.round(srcH * 0.66);
        const cx = Math.round((srcW - cw) * 0.5);
        const cy = Math.round((srcH - ch) * 0.36);
        collected.push(
          ...detectOnRegion(
            mp,
            source,
            cx,
            cy,
            cw,
            ch,
            srcW,
            srcH,
            TILE_DETECT_EDGE,
            'contrast(1.12)'
          )
        );
      }
      // Pass 4: lying babies / sideways or upside-down heads (only if still nothing)
      if (collected.length === 0 && !fast) {
        for (const turn of [90, 270, 180] as const) {
          collected.push(...detectRotated(mp, source, srcW, srcH, turn));
          if (collected.length > 0) break;
        }
      }
    } else {
      const nativeDet = getNativeDetector();
      if (nativeDet) {
        const scale = Math.min(1, DETECT_MAX_EDGE / Math.max(srcW, srcH));
        const dw = Math.max(64, Math.round(srcW * scale));
        const dh = Math.max(64, Math.round(srcH * scale));
        const { canvas, ctx } = getScratchCanvas(dw, dh);
        if (ctx) {
          ctx.clearRect(0, 0, dw, dh);
          ctx.drawImage(source, 0, 0, dw, dh);
          try {
            const faces = await nativeDet.detect(canvas);
            for (const f of faces) {
              const b = f.boundingBox;
              if (!b || b.width <= 0 || b.height <= 0) continue;
              const z = buildAnatomicalFaceZone(
                b.x / dw,
                b.y / dh,
                b.width / dw,
                b.height / dh,
                0.72,
                {}
              );
              if (z) collected.push(z);
            }
          } catch {
            // ignore native fallback error
          }
        }
      }
    }

    const checked = fast
      ? mergeOverlappingFaces(collected)
      : await verifyWithFaceMesh(source, srcW, srcH, mergeOverlappingFaces(collected));
    const merged = rankFacesByProminence(mergeOverlappingFaces(checked));
    cacheSet(storeKey, merged);
    return merged;
  });
}
