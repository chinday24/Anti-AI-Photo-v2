import { FaceDetector, FilesetResolver } from '@mediapipe/tasks-vision';
import type { DetectedFacePoint, DetectedFaceZone } from '../types/studio';
import { zoneFromMesh } from '../utils/faceMeshZone';
import { meshCandidates } from './faceMeshLips';
import {
  hasFaceAnatomy,
  meshMatchesCandidate,
  rankFaces,
  NO_MESH_MIN_SCORE,
  UNCONFIRMED_MIN_SCORE,
} from '../utils/faceGeometry';

const WASM_BASE_PATH = '/mediapipe/wasm';
const MODEL_ASSET_PATH = '/mediapipe/blaze_face_short_range.tflite';
const DETECT_MAX_EDGE = 512; // Higher res keeps secondary, tilted & distant wedding faces sharp
const TILE_DETECT_EDGE = 384;
// Low on purpose: these are only proposals, Face Mesh decides which of them are faces
const MIN_CONFIDENCE = 0.35;
// Preview and export are analysed at the same size, so they agree with each other
const ANALYSIS_MAX_EDGE = 1600;
const MAX_CANDIDATES = 24;
const CACHE_MAX_ENTRIES = 2000;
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

/** Forget the detected faces of a photo that was removed (all scan modes and edit variants). */
export function releaseFaceDetection(srcKey: string): void {
  for (const key of [...rawFaceCache.keys()]) {
    if (key === srcKey || key.startsWith(`${srcKey}#`)) rawFaceCache.delete(key);
  }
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
  srcW: number,
  srcH: number,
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
    // Angles and distances need real pixels: photos are not square
    const dx = (kps.leftEye.x - kps.rightEye.x) * srcW;
    const dy = (kps.leftEye.y - kps.rightEye.y) * srcH;
    const eyeDist = Math.hypot(dx, dy);
    if (eyeDist > Math.max(bw * srcW, bh * srcH) * 0.08) {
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
        const eyeMouthDist = Math.hypot((kps.mouth.x - eyeMidX) * srcW, (kps.mouth.y - eyeMidY) * srcH);
        rx = Math.max(rx, (eyeDist * 1.18) / srcW);
        ry = Math.max(ry, (eyeMouthDist * 1.68) / srcH);
      } else {
        rx = Math.max(rx, (eyeDist * 1.15) / srcW);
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
  filter?: string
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
      if (score < MIN_CONFIDENCE) continue;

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

      const zone = buildAnatomicalFaceZone(bx, by, bw, bh, score, fullW, fullH, {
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
    mp, canvas, 0, 0, cw, ch, cw, ch, DETECT_MAX_EDGE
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

type Zone = DetectedFaceZone & { verified?: boolean };

/**
 * Keep only candidates that Face Mesh confirms as a face (exact position and tilt).
 * Unconfirmed ones (lettering, dolls, fabric, hands, flowers) are dropped for good;
 * only a near-certain detection with face-like keypoints survives without it.
 */
async function verifyWithFaceMesh(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  candidates: Zone[]
): Promise<Zone[]> {
  if (candidates.length === 0) return [];
  const px = (p?: DetectedFacePoint) => p && { x: p.x * srcW, y: p.y * srcH };
  const anatomy = (c: Zone) =>
    hasFaceAnatomy(
      { rightEye: px(c.rightEye), leftEye: px(c.leftEye), nose: px(c.nose), mouth: px(c.mouth) },
      c.rx * srcW * 2,
      c.ry * srcH * 2
    );
  const confirm = (cand: Zone, points: { x: number; y: number }[] | null): Zone | null => {
    if (!points) return null;
    const zone = zoneFromMesh(points, srcW, srcH, cand.score ?? 0.5);
    return meshMatchesCandidate(zone, cand, srcW, srcH) ? { ...zone, verified: true } : null;
  };

  const meshes = await meshCandidates(source, srcW, srcH, candidates);
  if (!meshes) {
    return candidates.filter((c) => (c.score ?? 0) >= NO_MESH_MIN_SCORE && anatomy(c));
  }
  const out: Array<Zone | null> = candidates.map((c, i) => confirm(c, meshes[i]));

  // A second, wider look for those that failed (head partly outside the first crop)
  const failed = candidates.map((_, i) => i).filter((i) => !out[i]);
  if (failed.length > 0) {
    const retry = await meshCandidates(source, srcW, srcH, failed.map((i) => candidates[i]), 1.7);
    failed.forEach((i, n) => {
      const cand = candidates[i];
      out[i] =
        confirm(cand, retry?.[n] ?? null) ??
        ((cand.score ?? 0) >= UNCONFIRMED_MIN_SCORE && anatomy(cand) ? cand : null);
    });
  }
  return out.filter((z): z is Zone => z !== null);
}

/** Run one scan of an n x n grid of overlapping zoomed tiles. */
function detectTiles(mp: FaceDetector, source: CanvasImageSource, w: number, h: number, n: number): Zone[] {
  const out: Zone[] = [];
  const tw = Math.round((w / n) * 1.3);
  const th = Math.round((h / n) * 1.3);
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const ox = Math.round((col * (w - tw)) / (n - 1));
      const oy = Math.round((row * (h - th)) / (n - 1));
      out.push(...detectOnRegion(mp, source, ox, oy, tw, th, w, h, TILE_DETECT_EDGE));
    }
  }
  return out;
}

async function scanFaces(
  mp: FaceDetector,
  source: CanvasImageSource,
  w: number,
  h: number,
  boostGroup: boolean
): Promise<Zone[]> {
  const maxDim = Math.max(w, h);
  const tried: Zone[] = [];
  const accepted: Zone[] = [];
  const consider = async (found: Zone[]) => {
    // A spot that was already judged (kept or rejected) is not judged again
    const fresh = mergeOverlappingFaces(found)
      .filter((c) => !tried.some((t) => zoneIoU(t, c) > 0.6))
      .slice(0, MAX_CANDIDATES);
    tried.push(...fresh);
    accepted.push(...(await verifyWithFaceMesh(source, w, h, fresh)));
  };

  // Stage 1: enough for ordinary portraits and groups
  const first: Zone[] = detectOnRegion(mp, source, 0, 0, w, h, w, h, DETECT_MAX_EDGE);
  if (maxDim >= 480) first.push(...detectTiles(mp, source, w, h, 2));
  if (boostGroup && maxDim >= 720) first.push(...detectTiles(mp, source, w, h, 3));
  await consider(first);

  // Extra stages only while no real face has been confirmed (small, dim, lying)
  if (accepted.length === 0 && maxDim >= 480) {
    await consider([
      ...(boostGroup ? [] : detectTiles(mp, source, w, h, 3)),
      ...(maxDim >= 900 ? detectTiles(mp, source, w, h, 4) : []),
    ]);
  }
  if (accepted.length === 0) {
    await consider(
      detectOnRegion(mp, source, 0, 0, w, h, w, h, DETECT_MAX_EDGE, 'brightness(1.24) contrast(1.26)')
    );
  }
  if (accepted.length === 0) {
    for (const turn of [90, 270, 180] as const) {
      await consider(detectRotated(mp, source, w, h, turn));
      if (accepted.length > 0) break;
    }
  }
  return accepted;
}

async function scanNative(source: CanvasImageSource, w: number, h: number): Promise<Zone[]> {
  const nativeDet = getNativeDetector();
  if (!nativeDet) return [];
  const scale = Math.min(1, DETECT_MAX_EDGE / Math.max(w, h));
  const dw = Math.max(64, Math.round(w * scale));
  const dh = Math.max(64, Math.round(h * scale));
  const { canvas, ctx } = getScratchCanvas(dw, dh);
  if (!ctx) return [];
  ctx.clearRect(0, 0, dw, dh);
  ctx.drawImage(source, 0, 0, dw, dh);
  const out: Zone[] = [];
  try {
    for (const f of await nativeDet.detect(canvas)) {
      const b = f.boundingBox;
      if (!b || b.width <= 0 || b.height <= 0) continue;
      const z = buildAnatomicalFaceZone(b.x / dw, b.y / dh, b.width / dw, b.height / dh, 0.72, w, h, {});
      if (z) out.push(z);
    }
  } catch {
    // ignore native fallback error
  }
  return out;
}

/**
 * Offline face detection from an already-decoded image. Preview, editor and batch
 * export all use this one path, so every exported face has passed the same checks.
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
  // A group result is strictly richer, so it also serves single-person lookups
  const lookup = () =>
    getCachedDetectedFaces(cacheKey) ?? (boostGroup ? null : getCachedDetectedFaces(`${srcKey}#grp`));

  const cached = lookup();
  if (cached) return cached;

  return runSerialized(async () => {
    const rechecked = lookup();
    if (rechecked) return rechecked;

    const k = Math.min(1, ANALYSIS_MAX_EDGE / Math.max(srcW, srcH));
    const w = Math.max(1, Math.round(srcW * k));
    const h = Math.max(1, Math.round(srcH * k));
    let analysis = source;
    let copy: HTMLCanvasElement | null = null;
    if (k < 1) {
      copy = document.createElement('canvas');
      copy.width = w;
      copy.height = h;
      const ctx = copy.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source, 0, 0, w, h);
      analysis = copy;
    }
    try {
      const mp = await initMediaPipeDetector();
      const found = mp
        ? await scanFaces(mp, analysis, w, h, boostGroup)
        : await verifyWithFaceMesh(analysis, w, h, await scanNative(analysis, w, h));
      const merged = rankFaces(mergeOverlappingFaces(found));
      cacheSet(cacheKey, merged);
      return merged;
    } finally {
      if (copy) {
        copy.width = 0;
        copy.height = 0;
      }
    }
  });
}
