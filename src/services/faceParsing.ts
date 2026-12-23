import type { DetectedFaceZone, LipMask } from '../types/studio';

/**
 * BiSeNet (ResNet18, CelebAMask-HQ 19 classes) face parsing running fully offline via onnxruntime-web.
 * Used to get an exact upper/lower lip mask for the auto lip tint. Any failure falls back silently
 * to the chrominance heuristic, so editing never breaks if the model cannot load.
 */
const MODEL_URL = '/models/bisenet_resnet18.onnx';
const ORT_WASM_PATH = '/ort/';
const INPUT_SIZE = 512;
const MASK_SIZE = 256;
const MAX_FACES = 4;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];
// CelebAMask-HQ label ids
const LABEL_UPPER_LIP = 12;
const LABEL_LOWER_LIP = 13;
const CACHE_MAX = 400;

type OrtModule = typeof import('onnxruntime-web');
type OrtSession = import('onnxruntime-web').InferenceSession;

let sessionPromise: Promise<{ ort: OrtModule; session: OrtSession } | null> | null = null;
let parseQueue: Promise<unknown> = Promise.resolve();
let canvas: HTMLCanvasElement | null = null;
const maskCache = new Map<string, Array<LipMask | null>>();

function loadSession(): Promise<{ ort: OrtModule; session: OrtSession } | null> {
  if (sessionPromise) return sessionPromise;
  sessionPromise = (async () => {
    try {
      const ort = await import('onnxruntime-web');
      ort.env.wasm.wasmPaths = ORT_WASM_PATH;
      // Single thread: no SharedArrayBuffer / cross-origin isolation requirement
      ort.env.wasm.numThreads = 1;
      const session = await ort.InferenceSession.create(MODEL_URL, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
      return { ort, session };
    } catch (err) {
      console.warn('BiSeNet face parsing unavailable, using heuristic lip mask:', err);
      sessionPromise = null;
      return null;
    }
  })();
  return sessionPromise;
}

export function warmupFaceParsing(): void {
  void loadSession();
}

function getCanvas(): HTMLCanvasElement {
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = INPUT_SIZE;
    canvas.height = INPUT_SIZE;
  }
  return canvas;
}

async function parseOneFace(
  ort: OrtModule,
  session: OrtSession,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  face: DetectedFaceZone
): Promise<LipMask | null> {
  const cvs = getCanvas();
  const ctx = cvs.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  // Square crop around the face (generous so the whole face + chin is visible to the parser)
  const side = Math.max(64, 2 * Math.max(face.rx * srcW, face.ry * srcH) * 1.1);
  const cx0 = face.x * srcW - side / 2;
  const cy0 = face.y * srcH - side / 2;

  // Visible part of the crop inside the image, mapped onto the 512 canvas
  const ix0 = Math.max(0, cx0);
  const iy0 = Math.max(0, cy0);
  const ix1 = Math.min(srcW, cx0 + side);
  const iy1 = Math.min(srcH, cy0 + side);
  if (ix1 - ix0 < 8 || iy1 - iy0 < 8) return null;
  const k = INPUT_SIZE / side;

  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, INPUT_SIZE, INPUT_SIZE);
  ctx.drawImage(
    source,
    ix0,
    iy0,
    ix1 - ix0,
    iy1 - iy0,
    (ix0 - cx0) * k,
    (iy0 - cy0) * k,
    (ix1 - ix0) * k,
    (iy1 - iy0) * k
  );

  const px = ctx.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data;
  const plane = INPUT_SIZE * INPUT_SIZE;
  const input = new Float32Array(3 * plane);
  for (let p = 0, i = 0; p < plane; p++, i += 4) {
    input[p] = (px[i] / 255 - MEAN[0]) / STD[0];
    input[plane + p] = (px[i + 1] / 255 - MEAN[1]) / STD[1];
    input[2 * plane + p] = (px[i + 2] / 255 - MEAN[2]) / STD[2];
  }

  const feeds: Record<string, import('onnxruntime-web').Tensor> = {
    [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, INPUT_SIZE, INPUT_SIZE]),
  };
  // Only fetch the main logits (the model also exposes 2 auxiliary heads we don't need)
  const results = await session.run(feeds, [session.outputNames[0]]);
  const out = results[session.outputNames[0]];
  const dims = out.dims;
  const classes = dims[1];
  const oh = dims[2];
  const ow = dims[3];
  if (!classes || classes <= LABEL_LOWER_LIP || oh !== INPUT_SIZE || ow !== INPUT_SIZE) return null;
  const logits = out.data as Float32Array;

  // argmax per pixel -> lip flag; then 2x2 average to a soft 256x256 mask
  const lip = new Uint8Array(plane);
  let lipPixels = 0;
  for (let p = 0; p < plane; p++) {
    let best = -Infinity;
    let bestC = 0;
    for (let c = 0; c < classes; c++) {
      const v = logits[c * plane + p];
      if (v > best) {
        best = v;
        bestC = c;
      }
    }
    if (bestC === LABEL_UPPER_LIP || bestC === LABEL_LOWER_LIP) {
      lip[p] = 1;
      lipPixels++;
    }
  }
  // Too few lip pixels -> parser did not see a mouth (profile / occluded): let heuristic handle it
  if (lipPixels < 24) return null;

  const data = new Uint8Array(MASK_SIZE * MASK_SIZE);
  const ratio = INPUT_SIZE / MASK_SIZE;
  for (let y = 0; y < MASK_SIZE; y++) {
    for (let x = 0; x < MASK_SIZE; x++) {
      let sum = 0;
      for (let dy = 0; dy < ratio; dy++) {
        const row = (y * ratio + dy) * INPUT_SIZE + x * ratio;
        for (let dx = 0; dx < ratio; dx++) sum += lip[row + dx];
      }
      data[y * MASK_SIZE + x] = Math.round((sum / (ratio * ratio)) * 255);
    }
  }

  return {
    x0: cx0 / srcW,
    y0: cy0 / srcH,
    w: side / srcW,
    h: side / srcH,
    cols: MASK_SIZE,
    rows: MASK_SIZE,
    data,
  };
}

/**
 * Returns the same faces with `lipMask` attached (BiSeNet). Faces that cannot be parsed are returned unchanged.
 * Results are cached per image key.
 */
export async function attachLipParsing(
  srcKey: string,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  faces: DetectedFaceZone[]
): Promise<DetectedFaceZone[]> {
  if (!srcKey || faces.length === 0 || srcW <= 0 || srcH <= 0) return faces;
  if (faces.every((f) => f.lipMask)) return faces;

  const cacheKey = `${srcKey}|${faces
    .slice(0, MAX_FACES)
    .map((f) => `${Math.round(f.x * 1000)},${Math.round(f.y * 1000)}`)
    .join(';')}`;
  const hit = maskCache.get(cacheKey);
  if (hit) return faces.map((f, i) => (hit[i] ? { ...f, lipMask: hit[i]! } : f));

  const task = async (): Promise<DetectedFaceZone[]> => {
    const again = maskCache.get(cacheKey);
    if (again) return faces.map((f, i) => (again[i] ? { ...f, lipMask: again[i]! } : f));

    const loaded = await loadSession();
    if (!loaded) return faces;

    const masks: Array<LipMask | null> = [];
    for (let i = 0; i < faces.length; i++) {
      if (i >= MAX_FACES) {
        masks.push(null);
        continue;
      }
      try {
        masks.push(await parseOneFace(loaded.ort, loaded.session, source, srcW, srcH, faces[i]));
      } catch (err) {
        console.warn('BiSeNet parse failed for a face:', err);
        masks.push(null);
      }
    }
    if (maskCache.size >= CACHE_MAX) {
      const oldest = maskCache.keys().next().value;
      if (oldest !== undefined) maskCache.delete(oldest);
    }
    maskCache.set(cacheKey, masks);
    return faces.map((f, i) => (masks[i] ? { ...f, lipMask: masks[i]! } : f));
  };

  const next = parseQueue.then(task, task);
  parseQueue = next.catch(() => {});
  return next;
}
