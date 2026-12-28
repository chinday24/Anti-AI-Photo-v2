/** How many photos to process at once: limits from the hardware, then tuned by measured speed. */
export type PerfMode = 'saver' | 'balanced' | 'performance';

export interface StageTimings {
  decode?: number;
  draw?: number;
  detect?: number;
  antiAi?: number;
  watermark?: number;
  encode?: number;
  write?: number;
}

export const STAGE_LABELS: Record<keyof StageTimings, string> = {
  decode: 'giải mã',
  draw: 'resize',
  detect: 'nhận diện',
  antiAi: 'Anti AI',
  watermark: 'watermark',
  encode: 'nén',
  write: 'ghi',
};

export interface SystemInfo {
  threads: number;
  totalMemGB: number;
  freeMemGB: number;
  cpuModel?: string;
}

const PER_PHOTO_GB = 0.45; // one 24 MP photo in flight, with its canvases and model

export function concurrencyLimits(info: SystemInfo, mode: PerfMode): { start: number; max: number } {
  const threads = Math.max(2, info.threads || 4);
  const reserve = mode === 'performance' ? 2 : mode === 'saver' ? 5 : 3; // for Windows / Photoshop
  const byMemory = Math.max(1, Math.floor((info.freeMemGB - reserve) / PER_PHOTO_GB));
  const byCpu =
    mode === 'saver'
      ? Math.min(6, Math.floor(threads / 4))
      : mode === 'performance'
        ? threads - 2
        : Math.floor(threads / 2);
  const max = Math.max(1, Math.min(32, byCpu, byMemory));
  const start = Math.max(1, Math.min(max, mode === 'saver' ? 2 : mode === 'performance' ? 8 : 6));
  return { start, max };
}

/**
 * Hill climbing on photos per minute: add workers while throughput improves by
 * more than 5%, step back when it does not, and back off when memory runs low.
 */
export class AdaptiveConcurrency {
  limit: number;
  private done = 0;
  private windowStart: number | null = null;
  private best: { limit: number; speed: number } | null = null;
  private hold = 0;

  constructor(
    start: number,
    readonly max: number
  ) {
    this.limit = start;
  }

  record(now: number, freeMemGB?: number): void {
    if (freeMemGB !== undefined && freeMemGB < 1.5 && this.limit > 1) {
      this.limit = Math.max(1, this.limit - 2);
      this.best = null;
      this.hold = 4;
      this.windowStart = null;
      this.done = 0;
      return;
    }
    if (this.windowStart === null) {
      // the first finished photo includes model loading: start the clock after it
      this.windowStart = now;
      return;
    }
    if (++this.done < Math.max(8, this.limit * 2)) return;
    const speed = this.done / Math.max(1, now - this.windowStart);
    this.windowStart = now;
    this.done = 0;
    if (this.hold > 0) {
      this.hold -= 1;
      return;
    }
    if (!this.best || speed > this.best.speed * 1.05) {
      this.best = { limit: this.limit, speed };
      this.limit = Math.min(this.max, this.limit + 2);
    } else {
      this.limit = this.best.limit;
      this.best = null; // measure again later
      this.hold = 6;
    }
  }
}

export function formatStageAverages(total: StageTimings, count: number): string {
  if (!count) return '';
  return (Object.keys(STAGE_LABELS) as Array<keyof StageTimings>)
    .filter((k) => total[k])
    .map((k) => `${STAGE_LABELS[k]} ${Math.round(total[k]! / count)} ms`)
    .join(' · ');
}
