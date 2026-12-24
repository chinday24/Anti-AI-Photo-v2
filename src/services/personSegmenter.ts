import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';

/**
 * Person / backdrop segmentation (MediaPipe selfie multiclass model), offline, GPU first.
 * Returns a mask in source orientation: red = person, green = clothes, blue = body skin.
 * Any failure returns null and backdrop smoothing works as it did without the model.
 */
const WASM_BASE_PATH = '/mediapipe/wasm';
const MODEL_ASSET_PATH = '/mediapipe/selfie_multiclass_256x256.tflite';
const INPUT_MAX_EDGE = 512;
const CACHE_MAX = 40;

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
    const scale = Math.min(1, INPUT_MAX_EDGE / Math.max(srcW, srcH));
    const input = document.createElement('canvas');
    input.width = Math.max(16, Math.round(srcW * scale));
    input.height = Math.max(16, Math.round(srcH * scale));
    input.getContext('2d')!.drawImage(source, 0, 0, input.width, input.height);

    const result = segmenter.segment(input);
    // Classes: 0 background, 1 hair, 2 body skin, 3 face skin, 4 clothes, 5 accessories
    const masks = result.confidenceMasks;
    const background = masks?.[0];
    if (masks && background) {
      const skin = masks[2]?.getAsFloat32Array();
      const clothes = masks[4]?.getAsFloat32Array();
      const values = background.getAsFloat32Array();
      const canvas = document.createElement('canvas');
      canvas.width = background.width;
      canvas.height = background.height;
      const ctx = canvas.getContext('2d')!;
      const image = ctx.createImageData(canvas.width, canvas.height);
      let person = 0;
      for (let p = 0; p < values.length; p++) {
        const v = Math.round((1 - values[p]) * 255);
        image.data.set(
          [v, Math.round((clothes?.[p] ?? 0) * 255), Math.round((skin?.[p] ?? 0) * 255), 255],
          p * 4
        );
        if (v > 150) person++;
      }
      ctx.putImageData(image, 0, 0);
      // Nobody found: better to ignore the model than to treat everyone as backdrop
      if (person > values.length * 0.01) mask = canvas;
    }
    result.close();
  } catch (err) {
    console.warn('Person segmentation failed:', err);
  }
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(srcKey, mask);
  return mask;
}
