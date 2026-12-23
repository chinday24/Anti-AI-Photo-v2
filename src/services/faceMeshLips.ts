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
const maskCache = new Map<string, Array<LipMask | null>>();

function loadLandmarker(): Promise<FaceLandmarker | null> {
  if (landmarkerPromise) return landmarkerPromise;
  landmarkerPromise = (async () => {
    try {
      const vision = await FilesetResolver.forVisionTasks(WASM_BASE_PATH);
      const create = (delegate: 'GPU' | 'CPU') =>
        FaceLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: MODEL_ASSET_PATH, delegate },
          runningMode: 'IMAGE',
          numFaces: 1,
          minFaceDetectionConfidence: 0.3,
          minFacePresenceConfidence: 0.3,
        });
      return await create('GPU').catch(() => create('CPU'));
    } catch (err) {
      console.warn('Face Mesh unavailable, using colour-based lip mask:', err);
      landmarkerPromise = null;
      return null;
    }
  })();
  return landmarkerPromise;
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
  face: DetectedFaceZone
) {
  // Square crop around the face, so small faces in big photos still get enough pixels
  const side = Math.max(64, 2 * Math.max(face.rx * srcW, face.ry * srcH) * 1.25);
  const left = face.x * srcW - side / 2;
  const top = face.y * srcH - side / 2;
  const ix0 = Math.max(0, left);
  const iy0 = Math.max(0, top);
  const ix1 = Math.min(srcW, left + side);
  const iy1 = Math.min(srcH, top + side);
  if (ix1 - ix0 < 8 || iy1 - iy0 < 8) return null;
  const k = INPUT_SIZE / side;

  const [input, inputCtx] = newCanvas(INPUT_SIZE);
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
  faces: DetectedFaceZone[]
): Promise<Array<{ x: number; y: number }[] | null> | null> {
  const landmarker = await loadLandmarker();
  if (!landmarker) return null;
  return faces.map((face) => {
    try {
      const hit = meshCrop(landmarker, source, srcW, srcH, face);
      return hit
        ? hit.points.map((p) => ({ x: hit.left + p.x * hit.side, y: hit.top + p.y * hit.side }))
        : null;
    } catch (err) {
      console.warn('Face Mesh check failed:', err);
      return null;
    }
  });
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

  const [, maskCtx] = newCanvas(MASK_SIZE);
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
