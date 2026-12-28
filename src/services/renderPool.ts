/**
 * Worker pool for batch export. Workers are created on demand, keep their model
 * and caches between photos, and are shut down when the batch ends.
 */
import { hasActivePhotoEdit } from '../utils/photoEditLogic';
import type { RenderOptions } from '../utils/watermarkEngine';
import type { StageTimings } from '../utils/concurrency';

export interface WorkerRender {
  blob: Blob;
  width: number;
  height: number;
  timings: StageTimings;
}

interface Job {
  resolve: (r: WorkerRender) => void;
  reject: (e: Error) => void;
}

interface Slot {
  worker: Worker;
  job: Job | null;
  /** Set the moment a caller takes the slot, before its job is attached */
  busy: boolean;
}

// A photo that takes this long means the worker is stuck
const JOB_TIMEOUT_MS = 180_000;

const slots: Slot[] = [];
const waiting: Array<(s: Slot) => void> = [];
let maxWorkers = 4;
let nextId = 0;
let disabled = false;

export function setRenderPoolSize(size: number): void {
  maxWorkers = Math.max(1, Math.min(32, Math.round(size)));
}

/** Edited photos use page-only AI tools, so they stay on the page. */
export function canRenderInWorker(options: RenderOptions): boolean {
  return (
    !disabled &&
    typeof Worker !== 'undefined' &&
    typeof OffscreenCanvas !== 'undefined' &&
    !(options.photoEdit && hasActivePhotoEdit(options.photoEdit))
  );
}

function createSlot(): Slot {
  const worker = new Worker(new URL('./render.worker.ts', import.meta.url), { type: 'module' });
  const slot: Slot = { worker, job: null, busy: true };
  worker.onmessage = (e) => {
    const job = slot.job;
    slot.job = null;
    if (e.data.ok) job?.resolve(e.data);
    else job?.reject(new Error(e.data.error));
    release(slot);
  };
  worker.onerror = (e) => {
    // Crashed or failed to start
    if (!e.filename && slots.length === 1) disabled = true;
    drop(slot, e.message || 'Render worker stopped');
  };
  slots.push(slot);
  return slot;
}

/** Remove a broken worker and let a waiting photo use a fresh one. */
function drop(slot: Slot, reason: string): void {
  const at = slots.indexOf(slot);
  if (at < 0) return;
  slots.splice(at, 1);
  slot.worker.terminate();
  const job = slot.job;
  slot.job = null;
  job?.reject(new Error(reason));
  const next = waiting.shift();
  if (next) next(createSlot());
}

function release(slot: Slot): void {
  const next = waiting.shift();
  if (next) next(slot);
  else slot.busy = false;
}

function acquire(): Promise<Slot> {
  const idle = slots.find((s) => !s.busy);
  if (idle) {
    idle.busy = true;
    return Promise.resolve(idle);
  }
  if (slots.length < maxWorkers) return Promise.resolve(createSlot());
  return new Promise((resolve) => waiting.push(resolve));
}

export async function renderInWorker(
  src: string,
  options: RenderOptions,
  format: string,
  quality: number | undefined
): Promise<WorkerRender> {
  const slot = await acquire();
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => drop(slot, 'Worker không phản hồi'), JOB_TIMEOUT_MS);
    slot.job = {
      resolve: (r) => {
        window.clearTimeout(timer);
        resolve(r);
      },
      reject: (e) => {
        window.clearTimeout(timer);
        reject(e);
      },
    };
    slot.worker.postMessage({
      id: ++nextId,
      baseUrl: document.baseURI,
      src,
      options,
      format,
      quality,
    });
  });
}

/** Free the memory held by workers once a batch is over. */
export function disposeRenderPool(): void {
  for (let i = slots.length - 1; i >= 0; i--) {
    if (!slots[i].busy) {
      slots[i].worker.terminate();
      slots.splice(i, 1);
    }
  }
}
