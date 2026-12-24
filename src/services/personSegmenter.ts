import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';

/**
 * Person / backdrop segmentation (MediaPipe selfie multiclass model), offline, GPU first.
 * Returns a mask in source orientation: red = person, green = clothes, blue = body skin.
 * Any failure returns null and backdrop smoothing works as it did without the model.
 */
const WASM_BASE_PATH = '/mediapipe/wasm';
const MODEL_ASSET_PATH = '/mediapipe/selfie_multiclass_256x256.tflite';
const INPUT_MAX_EDGE = 512;
const MASK_MAX_EDGE = 1024;
// Each entry is two ~1024px canvases (~5.6 MB); enough for flipping back and forth
const CACHE_MAX = 10;
const hairMasks = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();

let segmenterPromise: Promise<ImageSegmenter | null> | null = null;
const cache = new Map<string, HTMLCanvasElement | null>();

function loadSegmenter(): Promise<ImageSegmenter | null> {
  if (segmenterPromise) return segmenterPromise;
  segmenterPromise = (async () => {
    try {
      const vision = await FilesetResolver.forVisionTasks(WASM_BASE_PATH);
      const create = (delegate: 'GPU' | 'CPU') =>
        ImageSegmenter.createFromOptions(vision, {
          baseOptions: { modelAssetPath: MODEL_ASSET_PATH, delegate },
          runningMode: 'IMAGE',
          outputConfidenceMasks: true,
          outputCategoryMask: false,
        });
      return await create('GPU').catch(() => create('CPU'));
    } catch (err) {
      console.warn('Person segmentation unavailable:', err);
      segmenterPromise = null;
      return null;
    }
  })();
  return segmenterPromise;
}

function newCanvas(w: number, h: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(16, w);
  canvas.height = Math.max(16, h);
  return canvas;
}

/**
 * Segments one region and writes it into the full-size masks.
 * Returns the person's bounding box in source pixels, or null when nobody is found.
 */
function segmentInto(
  segmenter: ImageSegmenter,
  source: CanvasImageSource,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  out: HTMLCanvasElement,
  hairOut: HTMLCanvasElement,
  outScale: number
): { x0: number; y0: number; x1: number; y1: number } | null {
  const k = Math.min(1, INPUT_MAX_EDGE / Math.max(sw, sh));
  const input = newCanvas(Math.round(sw * k), Math.round(sh * k));
  input.getContext('2d')!.drawImage(source, sx, sy, sw, sh, 0, 0, input.width, input.height);

  const result = segmenter.segment(input);
  freeCanvas(input);
  let main: HTMLCanvasElement | null = null;
  let hair: HTMLCanvasElement | null = null;
  try {
    // Classes: 0 background, 1 hair, 2 body skin, 3 face skin, 4 clothes, 5 accessories
    const masks = result.confidenceMasks;
    const background = masks?.[0];
    if (!masks || !background) return null;
    const bg = background.getAsFloat32Array();
    const hairP = masks[1]?.getAsFloat32Array();
    const skin = masks[2]?.getAsFloat32Array();
    const faceSkin = masks[3]?.getAsFloat32Array();
    const clothes = masks[4]?.getAsFloat32Array();

    const w = background.width;
    const h = background.height;
    main = newCanvas(w, h);
    hair = newCanvas(w, h);
    const mainCtx = main.getContext('2d')!;
    const hairCtx = hair.getContext('2d')!;
    const image = mainCtx.createImageData(w, h);
    const hairImage = hairCtx.createImageData(w, h);
    let x0 = w, y0 = h, x1 = -1, y1 = -1, count = 0;
    const md = image.data;
    const hd = hairImage.data;
    for (let p = 0, o = 0; p < bg.length; p++, o += 4) {
      // Same values as before, written in place (no per-pixel temporary arrays)
      const v = Math.round((1 - bg[p]) * 255);
      md[o] = v;
      md[o + 1] = clothes ? Math.round(clothes[p] * 255) : 0;
      md[o + 2] = skin ? Math.round(skin[p] * 255) : 0;
      md[o + 3] = 255;
      hd[o] = hairP ? Math.round(hairP[p] * 255) : 0;
      hd[o + 1] = faceSkin ? Math.round(faceSkin[p] * 255) : 0;
      hd[o + 3] = 255;
      if (v > 150) {
        const x = p % w;
        const y = (p - x) / w;
        count++;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
    }
    // Nobody found: better to ignore the model than to treat everyone as backdrop
    if (count <= bg.length * 0.01) return null;
    mainCtx.putImageData(image, 0, 0);
    hairCtx.putImageData(hairImage, 0, 0);
    for (const [target, part] of [[out, main], [hairOut, hair]] as const) {
      target
        .getContext('2d')!
        .drawImage(part, sx * outScale, sy * outScale, sw * outScale, sh * outScale);
    }
    return {
      x0: sx + (x0 / w) * sw,
      y0: sy + (y0 / h) * sh,
      x1: sx + ((x1 + 1) / w) * sw,
      y1: sy + ((y1 + 1) / h) * sh,
    };
  } finally {
    result.close();
    if (main) freeCanvas(main);
    if (hair) freeCanvas(hair);
  }
}

/** Drop a temporary canvas' pixel buffer right away instead of waiting for GC. */
function freeCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

/** Forget the cached mask of a photo that was removed. */
export function releasePersonMask(srcKey: string): void {
  cache.delete(srcKey);
}

/** Red = hair, green = face skin, for a mask returned by getPersonMask(). */
export function getHairMask(mask: HTMLCanvasElement): HTMLCanvasElement | null {
  return hairMasks.get(mask) ?? null;
}

export async function getPersonMask(
  srcKey: string,
  source: CanvasImageSource,
  srcW: number,
  srcH: number
): Promise<HTMLCanvasElement | null> {
  if (!srcKey || srcW <= 0 || srcH <= 0) return null;
  const hit = cache.get(srcKey);
  if (hit !== undefined) return hit;
  const segmenter = await loadSegmenter();
  if (!segmenter) return null;

  let mask: HTMLCanvasElement | null = null;
  try {
    const scale = Math.min(1, MASK_MAX_EDGE / Math.max(srcW, srcH));
    const out = newCanvas(Math.round(srcW * scale), Math.round(srcH * scale));
    const hair = newCanvas(out.width, out.height);

    // Pass 1: whole photo
    const box = segmentInto(segmenter, source, 0, 0, srcW, srcH, out, hair, scale);
    if (box) {
      // Pass 2: zoom on the person. A small subject gets far more model pixels,
      // so hair, hands, feet and garment edges come out much more precisely.
      const bw = box.x1 - box.x0;
      const bh = box.y1 - box.y0;
      const side = Math.max(bw, bh) * 1.2;
      const cx = (box.x0 + box.x1) / 2;
      const cy = (box.y0 + box.y1) / 2;
      const x0 = Math.max(0, cx - side / 2);
      const y0 = Math.max(0, cy - side / 2);
      const x1 = Math.min(srcW, cx + side / 2);
      const y1 = Math.min(srcH, cy + side / 2);
      if ((x1 - x0) * (y1 - y0) < srcW * srcH * 0.7) {
        segmentInto(segmenter, source, x0, y0, x1 - x0, y1 - y0, out, hair, scale);
      }
      hairMasks.set(out, hair);
      mask = out;
    }
  } catch (err) {
    console.warn('Person segmentation failed:', err);
  }
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(srcKey, mask);
  return mask;
}
