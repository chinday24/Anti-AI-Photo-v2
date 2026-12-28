import { applyAntiAiNoise, type AntiAiNoiseParams } from '../utils/antiAiNoise';

/** A small, reused pool of workers so pixel loops never run on the UI thread. */
const POOL_MAX = Math.max(1, Math.min(8, Math.floor((navigator.hardwareConcurrency || 4) / 2)));
const idle: Worker[] = [];
const waiting: Array<(w: Worker | null) => void> = [];
let alive = 0;
let broken = false;

function acquire(): Promise<Worker | null> {
  if (broken) return Promise.resolve(null);
  const free = idle.pop();
  if (free) return Promise.resolve(free);
  if (alive < POOL_MAX) {
    try {
      const w = new Worker(new URL('../workers/antiAi.worker.ts', import.meta.url), { type: 'module' });
      alive += 1;
      return Promise.resolve(w);
    } catch {
      broken = true;
      return Promise.resolve(null);
    }
  }
  return new Promise((resolve) => waiting.push(resolve));
}

function release(w: Worker) {
  const next = waiting.shift();
  if (next) next(w);
  else idle.push(w);
}

/** Apply the noise to a region of the canvas. Protection is never skipped: any
 *  worker problem falls back to the same loop on this thread. */
export async function applyAntiAiToCanvas(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  params: AntiAiNoiseParams
): Promise<void> {
  const worker = await acquire();
  if (worker) {
    try {
      const { buffer } = ctx.getImageData(x, y, width, height).data;
      const done = await new Promise<ArrayBuffer>((resolve, reject) => {
        worker.onmessage = (e: MessageEvent<ArrayBuffer>) => resolve(e.data);
        worker.onerror = () => reject(new Error('Anti-AI worker failed'));
        worker.postMessage({ buffer, width, height, params }, [buffer]);
      });
      ctx.putImageData(new ImageData(new Uint8ClampedArray(done), width, height), x, y);
      release(worker);
      return;
    } catch (err) {
      console.warn('Anti-AI worker unavailable, using main thread:', err);
      broken = true;
      worker.terminate();
      alive -= 1;
      for (const w of waiting.splice(0)) w(null);
    }
  }
  const image = ctx.getImageData(x, y, width, height);
  applyAntiAiNoise(image.data, width, height, params);
  ctx.putImageData(image, x, y);
}
