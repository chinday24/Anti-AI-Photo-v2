import type { InferenceSession, Tensor } from 'onnxruntime-web';
import type { PhotoEditConfig, RetouchStroke } from '../types/studio';
import {
  type AiInpaintPatch,
  type AiPatchTile,
  aiPatchGeometryKey,
  isAiInpaintStroke,
  renderInpaintBase,
} from '../utils/photoEditEngine';
import { alphaRadius, featherOf, holeRadius, type PlanStroke, planInpaintWindows } from '../utils/inpaintPlan';

/**
 * LaMa inpainting (big-lama, int4/int8 weights, 37 MB), offline on the GPU through WebGPU.
 * Model: public/models/lama_int4_int8_r4.onnx, installed by `npm run setup:models`.
 * Without WebGPU (or if anything fails) this returns null and the classic healing brush is used.
 */
const MODEL_FILE = 'models/lama_int4_int8_r4.onnx';
const SIZE = 512;
const WORK_MAX_EDGE = 3072;
// Each patch holds several 512px tiles; keep only the photos edited recently
const CACHE_MAX = 16;

export type AiInpaintState = 'idle' | 'loading' | 'running' | 'ready' | 'unavailable';

type Ort = typeof import('onnxruntime-web');
interface Loaded {
  ort: Ort;
  session: InferenceSession;
}

let loadPromise: Promise<Loaded | null> | null = null;
let state: AiInpaintState = 'idle';
const listeners = new Set<(s: AiInpaintState) => void>();
const cache = new Map<string, AiInpaintPatch>();
let queue: Promise<unknown> = Promise.resolve();

function setState(next: AiInpaintState) {
  if (state === next) return;
  state = next;
  for (const fn of listeners) fn(next);
}

export const getAiInpaintState = () => state;

export function subscribeAiInpaintState(fn: (s: AiInpaintState) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

interface GpuNavigator {
  gpu?: { requestAdapter: (opts?: { powerPreference?: string }) => Promise<unknown | null> };
}

function loadModel(): Promise<Loaded | null> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    setState('loading');
    try {
      const gpu = (navigator as GpuNavigator).gpu;
      const adapter = gpu ? await gpu.requestAdapter() : null;
      if (!adapter) throw new Error('WebGPU is not available on this computer');

      const ort = (await import('onnxruntime-web/webgpu')) as unknown as Ort;
      ort.env.logLevel = 'error';
      const res = await fetch(new URL(MODEL_FILE, document.baseURI).href);
      if (!res.ok) throw new Error(`LaMa model missing (HTTP ${res.status})`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const session = await ort.InferenceSession.create(bytes, {
        executionProviders: ['webgpu'],
        graphOptimizationLevel: 'all',
        // Folds the int4/int8 weights to fp32 once at load time (required by this model)
        extra: { session: { disable_quant_qdq: '1' } },
      });
      setState('ready');
      return { ort, session };
    } catch (err) {
      console.warn('AI inpainting unavailable, using the classic healing brush:', err);
      setState('unavailable');
      return null;
    }
  })();
  return loadPromise;
}

/** Starts loading the model in the background (first use takes a few seconds). */
export function preloadAiInpainter(): void {
  void loadModel();
}

export function getCachedAiPatch(src: string): AiInpaintPatch | null {
  return cache.get(src) ?? null;
}

const strengthOf = (s: RetouchStroke) =>
  s.tool === 'ai_erase' ? 1 : Math.max(0.1, Math.min(1, (s.strength || 0.92) * 1.08));

function newCanvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function traceStroke(ctx: CanvasRenderingContext2D, s: PlanStroke, ox: number, oy: number, kx: number, ky: number) {
  ctx.beginPath();
  const p0 = s.points[0];
  ctx.moveTo((p0.x - ox) * kx, (p0.y - oy) * ky);
  if (s.points.length === 1) ctx.lineTo((p0.x - ox) * kx + 0.01, (p0.y - oy) * ky);
  for (let i = 1; i < s.points.length; i++) ctx.lineTo((s.points[i].x - ox) * kx, (s.points[i].y - oy) * ky);
  ctx.stroke();
}

async function runWindow(
  m: Loaded,
  work: HTMLCanvasElement,
  win: { x: number; y: number; w: number; h: number; strokes: PlanStroke[] },
  strengths: Map<string, number>
): Promise<HTMLCanvasElement> {
  const { x, y, w, h } = win;
  const kx = SIZE / w;
  const ky = SIZE / h;

  // Model input: the window resized to 512 x 512
  const input = newCanvas(SIZE, SIZE);
  const ictx = input.getContext('2d', { willReadFrequently: true })!;
  ictx.imageSmoothingQuality = 'high';
  ictx.drawImage(work, x, y, w, h, 0, 0, SIZE, SIZE);
  const rgba = ictx.getImageData(0, 0, SIZE, SIZE).data;

  // Hole mask: every pixel the soft blend touches must be repainted, or a ghost is left
  const maskCanvas = newCanvas(SIZE, SIZE);
  const mctx = maskCanvas.getContext('2d', { willReadFrequently: true })!;
  mctx.strokeStyle = '#fff';
  mctx.lineCap = 'round';
  mctx.lineJoin = 'round';
  for (const s of win.strokes) {
    mctx.lineWidth = holeRadius(s.r) * 2 * Math.max(kx, ky);
    traceStroke(mctx, s, x, y, kx, ky);
  }
  const maskPx = mctx.getImageData(0, 0, SIZE, SIZE).data;

  const plane = SIZE * SIZE;
  const img = new Float32Array(plane * 3);
  const mask = new Float32Array(plane);
  for (let i = 0; i < plane; i++) {
    img[i] = rgba[i * 4] / 255;
    img[plane + i] = rgba[i * 4 + 1] / 255;
    img[plane * 2 + i] = rgba[i * 4 + 2] / 255;
    mask[i] = maskPx[i * 4 + 3] > 0 ? 1 : 0;
  }

  const names = m.session.inputNames;
  const imageName = names.find((n) => n === 'image') ?? names[0];
  const maskName = names.find((n) => n === 'mask') ?? names[1];
  const feeds: Record<string, Tensor> = {
    [imageName]: new m.ort.Tensor('float32', img, [1, 3, SIZE, SIZE]),
    [maskName]: new m.ort.Tensor('float32', mask, [1, 1, SIZE, SIZE]),
  };
  const results = await m.session.run(feeds);
  const outTensor = results.output ?? results[m.session.outputNames[0]];
  const out = (await outTensor.getData()) as Float32Array;
  // Output is documented as 0..255; tolerate a 0..1 export too
  let peak = 0;
  for (let i = 0; i < out.length; i += 97) peak = Math.max(peak, out[i]);
  const scale = peak <= 1.5 ? 255 : 1;

  const outCanvas = newCanvas(SIZE, SIZE);
  const octx = outCanvas.getContext('2d')!;
  const outImg = octx.createImageData(SIZE, SIZE);
  const d = outImg.data;
  for (let i = 0; i < plane; i++) {
    const keep = mask[i] === 0;
    d[i * 4] = keep ? rgba[i * 4] : out[i] * scale;
    d[i * 4 + 1] = keep ? rgba[i * 4 + 1] : out[plane + i] * scale;
    d[i * 4 + 2] = keep ? rgba[i * 4 + 2] : out[plane * 2 + i] * scale;
    d[i * 4 + 3] = 255;
  }
  octx.putImageData(outImg, 0, 0);
  for (const t of Object.values(feeds)) t.dispose();
  for (const t of Object.values(results)) t.dispose();

  // Tile at window size: repaired pixels, feathered alpha along each stroke
  const tile = newCanvas(w, h);
  const tctx = tile.getContext('2d')!;
  tctx.lineCap = 'round';
  tctx.lineJoin = 'round';
  tctx.strokeStyle = '#000';
  for (const s of win.strokes) {
    tctx.globalAlpha = strengths.get(s.id) ?? 1;
    tctx.filter = `blur(${featherOf(s.r).toFixed(2)}px)`;
    tctx.lineWidth = alphaRadius(s.r) * 2;
    traceStroke(tctx, s, x, y, 1, 1);
  }
  tctx.filter = 'none';
  tctx.globalAlpha = 1;
  tctx.globalCompositeOperation = 'source-in';
  tctx.imageSmoothingQuality = 'high';
  tctx.drawImage(outCanvas, 0, 0, w, h);
  tctx.globalCompositeOperation = 'source-over';
  return tile;
}

async function buildPatch(
  src: string,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  edit: PhotoEditConfig
): Promise<AiInpaintPatch | null> {
  const strokes = edit.strokes.filter((s) => isAiInpaintStroke(s) && s.points.length > 0);
  if (strokes.length === 0) return null;
  const key = aiPatchGeometryKey(edit);
  const ids = new Set(strokes.map((s) => s.id));

  // Reuse earlier repairs when strokes were only added
  const prev = cache.get(src);
  const reusable =
    prev && prev.geometryKey === key && [...prev.strokeIds].every((id) => ids.has(id)) ? prev : null;
  const todo = reusable ? strokes.filter((s) => !reusable.strokeIds.has(s.id)) : strokes;
  if (reusable && todo.length === 0) return reusable;

  const m = await loadModel();
  if (!m) return null;
  setState('running');
  try {
    const work = renderInpaintBase(source, srcW, srcH, edit, WORK_MAX_EDGE);
    const W = work.width;
    const H = work.height;
    const wctx = work.getContext('2d')!;
    const tiles: AiPatchTile[] = reusable ? [...reusable.tiles] : [];
    for (const t of tiles) wctx.drawImage(t.canvas, t.x * W, t.y * H, t.w * W, t.h * H);

    const maxDim = Math.max(W, H);
    const plan: PlanStroke[] = todo.map((s) => ({
      id: s.id,
      points: s.points.map((p) => ({ x: p.x * W, y: p.y * H })),
      r: Math.max(3, s.radius * maxDim),
    }));
    const strengths = new Map(todo.map((s) => [s.id, strengthOf(s)]));
    const done = new Set(reusable?.strokeIds ?? []);

    for (const win of planInpaintWindows(plan, W, H)) {
      const tile = await runWindow(m, work, win, strengths);
      wctx.drawImage(tile, win.x, win.y);
      tiles.push({ x: win.x / W, y: win.y / H, w: win.w / W, h: win.h / H, canvas: tile });
      for (const s of win.strokes) done.add(s.id);
    }

    // The work canvas can be ~38 MB; free its backing store now instead of at GC time
    work.width = 0;
    work.height = 0;
    const patch: AiInpaintPatch = { geometryKey: key, strokeIds: done, tiles };
    cache.delete(src);
    cache.set(src, patch);
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
    return patch;
  } finally {
    setState('ready');
  }
}

/**
 * Repairs all spot / AI-erase strokes of one photo with LaMa (one run at a time, results cached per photo).
 * Returns null when the AI is unavailable; the renderer then heals those strokes the classic way.
 */
export function ensureAiPatch(
  src: string,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  edit: PhotoEditConfig
): Promise<AiInpaintPatch | null> {
  const run = queue.then(() => buildPatch(src, source, srcW, srcH, edit));
  queue = run.catch(() => undefined);
  return run.catch((err) => {
    console.warn('AI inpainting failed:', err);
    return null;
  });
}

/** Forget the AI repairs of a photo that was removed. */
export function releaseAiPatch(src: string): void {
  cache.delete(src);
}

export const editHasAiStrokes = (edit: PhotoEditConfig | undefined) =>
  !!edit && edit.strokes.some(isAiInpaintStroke);
