import type { InferenceSession, Tensor } from 'onnxruntime-web';
import type { DetectedFacePoint, DetectedFaceZone } from '../types/studio';
import { createCanvas } from '../utils/canvas';
import {
  decodeYunet,
  acceptFace,
  hasFaceLayout,
  rollAngle,
  median,
  mergeCandidates,
  sameFace,
  toFaceZone,
  YUNET_SIZE,
  type RawFace,
} from '../utils/faceGeometry';

/**
 * Offline face detection with two models shipped with the app:
 * YuNet (MIT, OpenCV Zoo) finds candidates, BlazeFace (Apache-2.0, MediaPipe,
 * converted to ONNX) gives a second opinion on each zoomed candidate.
 * The same code runs for the preview (page) and the batch export (workers).
 * Rejected candidates never come back.
 */
const MODEL_PATH = 'models/face_detection_yunet_2023mar.onnx';
const VERIFIER_PATH = 'models/face_verify_blazeface.onnx';
const VERIFIER_SIZE = 128;
const VERIFIER_CROPS = [1.6, 2.0, 2.8];
const CANDIDATE_SCORE = 0.35; // worth a closer look
const VERIFY_CROPS = [2.0, 2.8, 4.0]; // crop side, in face sizes
const VERIFY_INPUT = 320; // model input for the zoomed checks (4x cheaper than 640)
const MAX_CANDIDATES = 24;
const CACHE_MAX_ENTRIES = 2000;

export interface DetectFacesOptions {
  /** Also scan 2x2 overlapping tiles to catch small/distant faces in group shots */
  boostGroup?: boolean;
}

type Ort = typeof import('onnxruntime-web');

let sessionPromise: Promise<{
  ort: Ort;
  session: InferenceSession;
  verifier: InferenceSession;
}> | null = null;
let baseUrl: string | null = null;
let queue: Promise<unknown> = Promise.resolve();
let scratch: HTMLCanvasElement | null = null;
let verifyCanvas: HTMLCanvasElement | null = null;

const rawFaceCache = new Map<string, DetectedFaceZone[]>();

/** Workers cannot resolve app-relative paths on their own. */
export function setFaceModelBaseUrl(url: string): void {
  baseUrl = url;
}

function loadSession() {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      // Same build as the AI eraser, so no extra wasm is added to the installer
      const ort = (await import('onnxruntime-web/webgpu')) as unknown as Ort;
      ort.env.logLevel = 'error';
      ort.env.wasm.numThreads = 1; // parallelism comes from the render workers
      const create = async (path: string) => {
        const res = await fetch(new URL(path, baseUrl ?? document.baseURI).href);
        if (!res.ok) throw new Error(`Không tải được model nhận diện khuôn mặt (HTTP ${res.status})`);
        return ort.InferenceSession.create(new Uint8Array(await res.arrayBuffer()), {
          executionProviders: ['wasm'],
        });
      };
      return { ort, session: await create(MODEL_PATH), verifier: await create(VERIFIER_PATH) };
    })();
    sessionPromise.catch(() => {
      sessionPromise = null;
    });
  }
  return sessionPromise;
}

export function warmupFaceDetector(): void {
  void loadSession().catch(() => undefined);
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
  for (const key of [...rawFaceCache.keys()]) {
    if (key === srcKey || key.startsWith(`${srcKey}#`)) rawFaceCache.delete(key);
  }
}

export function clearFaceDetectionCache(): void {
  rawFaceCache.clear();
}

interface Region {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** Square model input, a multiple of 32; the region is fitted inside it */
  size: number;
  turn?: 0 | 90 | 180 | 270;
  filter?: string;
}

/** Run the model on one region of the photo; results are in photo pixels. */
async function runRegion(
  source: CanvasImageSource,
  region: Region,
  minScore: number
): Promise<RawFace[]> {
  const { ort, session } = await loadSession();
  const { sx, sy, sw, sh, size, turn = 0, filter } = region;
  const scale = size / Math.max(sw, sh);
  const dw = sw * scale;
  const dh = sh * scale;

  if (!scratch) scratch = createCanvas(size, size);
  if (scratch.width !== size) scratch.width = scratch.height = size;
  const ctx = scratch.getContext('2d', { willReadFrequently: true })!;
  ctx.save();
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (filter) ctx.filter = filter;
  ctx.translate(size / 2, size / 2);
  ctx.rotate((turn * Math.PI) / 180);
  ctx.drawImage(source, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();

  const rgba = ctx.getImageData(0, 0, size, size).data;
  const n = size * size;
  const input = new Float32Array(3 * n); // BGR planes, 0..255
  for (let i = 0; i < n; i++) {
    input[i] = rgba[i * 4 + 2];
    input[n + i] = rgba[i * 4 + 1];
    input[2 * n + i] = rgba[i * 4];
  }
  const outputs = await session.run({
    [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, size, size]),
  });
  const data: Record<string, Float32Array> = {};
  for (const [name, tensor] of Object.entries(outputs as Record<string, Tensor>)) {
    data[name] = tensor.data as Float32Array;
  }

  // Model input pixels -> photo pixels (undo the centring, turn and scale)
  const rad = (-turn * Math.PI) / 180;
  const cos = Math.round(Math.cos(rad));
  const sin = Math.round(Math.sin(rad));
  const back = (p: DetectedFacePoint): DetectedFacePoint => {
    const x = p.x - size / 2;
    const y = p.y - size / 2;
    return {
      x: sx + sw / 2 + (x * cos - y * sin) / scale,
      y: sy + sh / 2 + (x * sin + y * cos) / scale,
    };
  };

  return decodeYunet(data, minScore, size).map((f) => {
    const c = back({ x: f.x + f.w / 2, y: f.y + f.h / 2 });
    const sideways = turn === 90 || turn === 270;
    const w = (sideways ? f.h : f.w) / scale;
    const h = (sideways ? f.w : f.h) / scale;
    return {
      x: c.x - w / 2,
      y: c.y - h / 2,
      w,
      h,
      score: f.score,
      points: f.points.map(back),
      turn,
      filter,
    };
  });
}

/** BlazeFace score of an upright, zoomed crop around the candidate (median of 3 zooms). */
async function secondOpinion(source: CanvasImageSource, face: RawFace): Promise<number> {
  const { ort, verifier } = await loadSession();
  if (!verifyCanvas) verifyCanvas = createCanvas(VERIFIER_SIZE, VERIFIER_SIZE);
  const ctx = verifyCanvas.getContext('2d', { willReadFrequently: true })!;
  const n = VERIFIER_SIZE * VERIFIER_SIZE;
  const scores: number[] = [];
  for (const mult of VERIFIER_CROPS) {
    const k = VERIFIER_SIZE / (Math.max(face.w, face.h) * mult);
    ctx.save();
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, VERIFIER_SIZE, VERIFIER_SIZE);
    ctx.imageSmoothingQuality = 'high';
    if (face.filter) ctx.filter = face.filter;
    ctx.translate(VERIFIER_SIZE / 2, VERIFIER_SIZE / 2);
    ctx.rotate(-rollAngle(face));
    ctx.scale(k, k);
    ctx.drawImage(source, -(face.x + face.w / 2), -(face.y + face.h / 2));
    ctx.restore();
    const rgba = ctx.getImageData(0, 0, VERIFIER_SIZE, VERIFIER_SIZE).data;
    const input = new Float32Array(n * 3); // RGB, -1..1
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 3; c++) input[i * 3 + c] = rgba[i * 4 + c] / 127.5 - 1;
    }
    const out = await verifier.run({
      [verifier.inputNames[0]]: new ort.Tensor('float32', input, [1, VERIFIER_SIZE, VERIFIER_SIZE, 3]),
    });
    let logit = -100;
    for (const v of (out.classificators as Tensor).data as Float32Array) if (v > logit) logit = v;
    scores.push(1 / (1 + Math.exp(-logit)));
  }
  return median(scores);
}

/** Zoom in on a candidate at three scales; keep it only if it still looks like a face. */
async function verify(source: CanvasImageSource, srcW: number, srcH: number, cand: RawFace) {
  const cx = cand.x + cand.w / 2;
  const cy = cand.y + cand.h / 2;
  const scores: number[] = [];
  let best: RawFace | null = null;
  for (const mult of VERIFY_CROPS) {
    const half = (Math.max(cand.w, cand.h) * mult) / 2;
    const sx = Math.max(0, cx - half);
    const sy = Math.max(0, cy - half);
    const sw = Math.min(srcW, cx + half) - sx;
    const sh = Math.min(srcH, cy + half) - sy;
    const hits = await runRegion(
      source,
      { sx, sy, sw, sh, size: VERIFY_INPUT, turn: cand.turn, filter: cand.filter },
      0.2
    );
    const hit = hits.filter((h) => sameFace(h, cand)).sort((a, b) => b.score - a.score)[0];
    scores.push(hit?.score ?? 0);
    if (hit && (!best || hit.score > best.score)) best = hit;
    // two weak zooms already decide the median
    if (scores.filter((v) => v < 0.65).length >= 2) return null;
  }
  const score = median(scores);
  if (!best || score < 0.65) return null;
  const face = { ...best, score };
  if (!hasFaceLayout(face)) return null;
  return acceptFace(score, await secondOpinion(source, face)) ? face : null;
}

async function detect(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  boostGroup: boolean
): Promise<DetectedFaceZone[]> {
  const full = { sx: 0, sy: 0, sw: srcW, sh: srcH, size: YUNET_SIZE };
  const accepted: RawFace[] = [];

  const consider = async (regions: Region[]) => {
    const found: RawFace[] = [];
    for (const region of regions) found.push(...(await runRegion(source, region, CANDIDATE_SCORE)));
    for (const cand of mergeCandidates(found).slice(0, MAX_CANDIDATES)) {
      if (accepted.some((a) => sameFace(a, cand))) continue;
      const face = await verify(source, srcW, srcH, cand);
      if (face) accepted.push(face);
    }
  };

  const tiles: Region[] = [];
  const tw = (srcW / 2) * 1.3;
  const th = (srcH / 2) * 1.3;
  for (const sy of [0, srcH - th]) {
    for (const sx of [0, srcW - tw]) tiles.push({ sx, sy, sw: tw, sh: th, size: YUNET_SIZE });
  }

  // Extra passes run only while no real face has been confirmed
  await consider(boostGroup ? [full, ...tiles] : [full]);
  if (!accepted.length && !boostGroup) await consider(tiles);
  if (!accepted.length) await consider([{ ...full, filter: 'brightness(1.3) contrast(1.2)' }]);
  for (const turn of [90, 270, 180] as const) {
    if (accepted.length) break; // lying babies / sideways heads
    await consider([{ ...full, turn }]);
  }

  return mergeCandidates(accepted)
    .sort((a, b) => b.score - a.score) // confidence, never size
    .map((f) => toFaceZone(f, srcW, srcH));
}

/** Detect faces in an already decoded image. Returns [] when there is no person. */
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
  const cached =
    getCachedDetectedFaces(cacheKey) ??
    (boostGroup ? null : getCachedDetectedFaces(`${srcKey}#grp`));
  if (cached) return cached;

  const next = queue.then(async () => {
    const again = getCachedDetectedFaces(cacheKey);
    if (again) return again;
    const faces = await detect(source, srcW, srcH, boostGroup);
    rawFaceCache.set(cacheKey, faces);
    if (rawFaceCache.size > CACHE_MAX_ENTRIES) {
      rawFaceCache.delete(rawFaceCache.keys().next().value!);
    }
    return faces;
  });
  queue = next.catch(() => undefined);
  return next;
}

/** Apply the user's limit and zone width. The limit is a maximum, never a quota. */
export function expandAndFilterFaceZones(
  rawZones: DetectedFaceZone[],
  maxPeople = 2,
  padding = 1.28
): DetectedFaceZone[] {
  const limit = Math.max(1, Math.min(12, Math.round(maxPeople || 2)));
  const pad = Math.max(0.85, Math.min(2.0, padding || 1.28));
  return rawZones.slice(0, limit).map((z) => ({
    ...z,
    rx: Math.min(0.47, z.rx * pad),
    ry: Math.min(0.47, z.ry * pad),
  }));
}
