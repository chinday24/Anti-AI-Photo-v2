import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import type { DetectedFaceZone, LipMask } from '../types/studio';

/**
 * Exact lip mask from MediaPipe Face Mesh (Face Landmarker, 478 points), running offline.
 * The mask is the outer lip contour minus the mouth opening, so teeth are never tinted.
 * Any failure returns the faces unchanged and the colour-based fallback takes over.
 */
const WASM_BASE_PATH = '/mediapipe/wasm';
const MODEL_ASSET_PATH = '/mediapipe/face_landmarker.task';
const INPUT_SIZE = 512;
const MASK_SIZE = 256;
const MAX_FACES = 4;
const CACHE_MAX = 400;

// Face Mesh landmark indices, in contour order
const OUTER_LIP = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185];
const INNER_LIP = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191];

let landmarkerPromise: Promise<FaceLandmarker | null> | null = null;
let verifierPromise: Promise<FaceLandmarker | null> | null = null;
let meshInput: [HTMLCanvasElement, CanvasRenderingContext2D] | null = null;
const maskCache = new Map<string, Array<LipMask | null>>();

function createLandmarker(minConfidence: number): Promise<FaceLandmarker | null> {
  return (async () => {
    try {
      const vision = await FilesetResolver.forVisionTasks(WASM_BASE_PATH);
      const create = (delegate: 'GPU' | 'CPU') =>
        FaceLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: MODEL_ASSET_PATH, delegate },
          runningMode: 'IMAGE',
          numFaces: 1,
          minFaceDetectionConfidence: minConfidence,
          minFacePresenceConfidence: minConfidence,
        });
      return await create('GPU').catch(() => create('CPU'));
    } catch (err) {
      console.warn('Face Mesh unavailable:', err);
      return null;
    }
  })();
}

/** Lenient: used for lips / features on faces that are already confirmed. */
function loadLandmarker(): Promise<FaceLandmarker | null> {
  landmarkerPromise ??= createLandmarker(0.3).then((l) => {
    if (!l) landmarkerPromise = null;
    return l;
  });
  return landmarkerPromise;
}

/** Stricter: used to decide whether a detector candidate is a face at all. */
function loadVerifier(): Promise<FaceLandmarker | null> {
  verifierPromise ??= createLandmarker(0.5).then((l) => {
    if (!l) verifierPromise = null;
    return l;
  });
  return verifierPromise;
}

function newCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return [canvas, canvas.getContext('2d', { willReadFrequently: true })!];
}

/** Face Mesh on a square crop around one candidate face. Points are in source pixels. */
function meshCrop(
  landmarker: FaceLandmarker,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  face: DetectedFaceZone,
  zoomOut = 1
) {
  // Square crop around the face, so small faces in big photos still get enough pixels
  const side = Math.max(64, 2 * Math.max(face.rx * srcW, face.ry * srcH) * 1.25 * zoomOut);
  const left = face.x * srcW - side / 2;
  const top = face.y * srcH - side / 2;
  const ix0 = Math.max(0, left);
  const iy0 = Math.max(0, top);
  const ix1 = Math.min(srcW, left + side);
  const iy1 = Math.min(srcH, top + side);
  if (ix1 - ix0 < 8 || iy1 - iy0 < 8) return null;
  const k = INPUT_SIZE / side;

  meshInput ??= newCanvas(INPUT_SIZE);
  const [input, inputCtx] = meshInput;
  inputCtx.clearRect(0, 0, INPUT_SIZE, INPUT_SIZE);
  inputCtx.drawImage(
    source,
    ix0, iy0, ix1 - ix0, iy1 - iy0,
    (ix0 - left) * k, (iy0 - top) * k, (ix1 - ix0) * k, (iy1 - iy0) * k
  );
  const points = landmarker.detect(input).faceLandmarks?.[0];
  if (!points) return null;
  return { points, left, top, side };
}

/**
 * Double-check detector candidates with Face Mesh.
 * `mesh` is the 478 landmarks in source pixels, or null when no face is confirmed there.
 * Returns null when Face Mesh itself is unavailable.
 */
export async function meshCandidates(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  faces: DetectedFaceZone[],
  zoomOut = 1
): Promise<Array<{ x: number; y: number }[] | null> | null> {
  const landmarker = await loadVerifier();
  if (!landmarker) return null;
  return faces.map((face) => {
    try {
      const hit = meshCrop(landmarker, source, srcW, srcH, face, zoomOut);
      return hit
        ? hit.points.map((p) => ({ x: hit.left + p.x * hit.side, y: hit.top + p.y * hit.side }))
        : null;
    } catch (err) {
      console.warn('Face Mesh check failed:', err);
      return null;
    }
  });
}

// Facial features auto spot removal must never touch (filled as convex hulls, then widened)
const FEATURE_SETS = [
  [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246], // right eye
  [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466], // left eye
  [70, 63, 105, 66, 107, 55, 65, 52, 53, 46], // right eyebrow
  [300, 293, 334, 296, 336, 285, 295, 282, 283, 276], // left eyebrow
  [1, 2, 4, 5, 19, 94, 97, 98, 326, 327, 64, 294, 48, 278, 129, 358, 219, 439, 115, 344, 220, 440], // nose tip, wings, nostrils
  OUTER_LIP,
];
const FACE_OVAL = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148,
  176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];
const FEATURE_MAX_EDGE = 2048;
const MAX_FEATURE_FACES = 12;
const FEATURE_CACHE_MAX = 6;
const featureCache = new Map<string, HTMLCanvasElement | null>();

/** Forget cached Face Mesh results of a photo that was removed. */
export function releaseFaceMeshCache(srcKey: string): void {
  const prefix = `${srcKey}|`;
  for (const map of [featureCache, maskCache] as Array<Map<string, unknown>>) {
    for (const key of [...map.keys()]) if (key.startsWith(prefix)) map.delete(key);
  }
}

function convexHull(pts: { x: number; y: number }[]) {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: typeof p = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: typeof p = [];
  for (let i = p.length - 1; i >= 0; i--) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p[i]) <= 0) upper.pop();
    upper.push(p[i]);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/**
 * Source-oriented mask (white = keep away) of eyes with lashes, brows, nose wings and nostrils,
 * lips, and a band along the face outline (hairline, jaw shadow), from Face Mesh.
 * Used to stop auto blemish removal from "healing" facial features. Null when unavailable.
 */
export async function getFaceFeatureMask(
  srcKey: string,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  faces: DetectedFaceZone[]
): Promise<HTMLCanvasElement | null> {
  if (!srcKey || faces.length === 0 || srcW <= 0 || srcH <= 0) return null;
  const key = `${srcKey}|${faces
    .slice(0, MAX_FEATURE_FACES)
    .map((f) => `${Math.round(f.x * 1000)},${Math.round(f.y * 1000)}`)
    .join(';')}`;
  if (featureCache.has(key)) return featureCache.get(key) ?? null;
  const landmarker = await loadLandmarker();
  if (!landmarker) return null;

  const k = Math.min(1, FEATURE_MAX_EDGE / Math.max(srcW, srcH));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(srcW * k));
  canvas.height = Math.max(1, Math.round(srcH * k));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  ctx.lineJoin = 'round';
  let drawn = 0;
  for (const face of faces.slice(0, MAX_FEATURE_FACES)) {
    try {
      const hit = meshCrop(landmarker, source, srcW, srcH, face);
      if (!hit) continue;
      const pts = hit.points.map((p) => ({ x: (hit.left + p.x * hit.side) * k, y: (hit.top + p.y * hit.side) * k }));
      const faceW = Math.hypot(pts[454].x - pts[234].x, pts[454].y - pts[234].y);
      const trace = (poly: { x: number; y: number }[]) => {
        ctx.beginPath();
        poly.forEach((q, i) => (i === 0 ? ctx.moveTo(q.x, q.y) : ctx.lineTo(q.x, q.y)));
        ctx.closePath();
      };
      ctx.lineWidth = Math.max(2, faceW * 0.07); // lashes, brow hairs, nostril shadows, lip line
      for (const set of FEATURE_SETS) {
        trace(convexHull(set.map((i) => pts[i])));
        ctx.fill();
        ctx.stroke();
      }
      ctx.lineWidth = Math.max(2, faceW * 0.1); // hairline, jaw and ear shadows
      trace(FACE_OVAL.map((i) => pts[i]));
      ctx.stroke();
      drawn++;
    } catch (err) {
      console.warn('Face Mesh feature mask failed for a face:', err);
    }
  }
  const result = drawn > 0 ? canvas : null;
  if (!result) {
    canvas.width = 0;
    canvas.height = 0;
  }
  // Each mask is up to 2048px (~11 MB); keep a few for re-running auto spots on recent photos
  if (featureCache.size >= FEATURE_CACHE_MAX) featureCache.delete(featureCache.keys().next().value!);
  featureCache.set(key, result);
  return result;
}

function meshOneFace(
  landmarker: FaceLandmarker,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  face: DetectedFaceZone
): LipMask | null {
  const hit = meshCrop(landmarker, source, srcW, srcH, face);
  if (!hit) return null;
  const { points, left, top, side } = hit;

  const [maskCanvas, maskCtx] = newCanvas(MASK_SIZE);
  maskCtx.beginPath();
  for (const ring of [OUTER_LIP, INNER_LIP]) {
    ring.forEach((index, i) => {
      const x = points[index].x * MASK_SIZE;
      const y = points[index].y * MASK_SIZE;
      if (i === 0) maskCtx.moveTo(x, y);
      else maskCtx.lineTo(x, y);
    });
    maskCtx.closePath();
  }
  maskCtx.filter = 'blur(0.7px)';
  maskCtx.fillStyle = '#fff';
  maskCtx.fill('evenodd');

  const rgba = maskCtx.getImageData(0, 0, MASK_SIZE, MASK_SIZE).data;
  const data = new Uint8Array(MASK_SIZE * MASK_SIZE);
  for (let p = 0; p < data.length; p++) data[p] = rgba[p * 4 + 3];
  maskCanvas.width = 0;
  maskCanvas.height = 0;

  return {
    x0: left / srcW,
    y0: top / srcH,
    w: side / srcW,
    h: side / srcH,
    cols: MASK_SIZE,
    rows: MASK_SIZE,
    data,
  };
}

/** Returns the same faces with `lipMask` attached. Results are cached per image. */
export async function attachLipMasks(
  srcKey: string,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  faces: DetectedFaceZone[]
): Promise<DetectedFaceZone[]> {
  if (!srcKey || faces.length === 0 || srcW <= 0 || srcH <= 0) return faces;
  if (faces.every((f) => f.lipMask)) return faces;

  const key = `${srcKey}|${faces
    .slice(0, MAX_FACES)
    .map((f) => `${Math.round(f.x * 1000)},${Math.round(f.y * 1000)}`)
    .join(';')}`;
  let masks = maskCache.get(key);
  if (!masks) {
    const landmarker = await loadLandmarker();
    if (!landmarker) return faces;
    masks = faces.map((face, i) => {
      if (i >= MAX_FACES) return null;
      try {
        return meshOneFace(landmarker, source, srcW, srcH, face);
      } catch (err) {
        console.warn('Face Mesh failed for a face:', err);
        return null;
      }
    });
    if (maskCache.size >= CACHE_MAX) {
      maskCache.delete(maskCache.keys().next().value!);
    }
    maskCache.set(key, masks);
  }
  return faces.map((f, i) => (masks![i] ? { ...f, lipMask: masks![i]! } : f));
}
