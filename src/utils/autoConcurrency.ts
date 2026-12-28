/** "Auto" parallelism: start moderately, add a task only while photos/minute really improves. */
export interface SystemInfo {
  threads: number;
  totalRamGB: number;
  freeRamGB?: number;
}

export const CONCURRENCY_LEVELS = [2, 4, 6, 8, 12, 16];
const MIN_GAIN = 1.07;

export function maxConcurrency({ threads, totalRamGB }: SystemInfo): number {
  // Keep resources free for Windows / Photoshop; a large photo costs about 0.5-1 GB in flight
  return Math.max(2, Math.min(16, Math.floor(threads / 2), Math.floor(totalRamGB / 2)));
}

export function availableLevels(info: SystemInfo): number[] {
  const max = Math.max(4, maxConcurrency(info));
  return CONCURRENCY_LEVELS.filter((n) => n <= max);
}

export function createAutoController(info: SystemInfo, now = () => Date.now()) {
  const max = maxConcurrency(info);
  let limit = Math.max(2, Math.min(4, max));
  let settled = false;
  let previousRate = 0;
  let count = 0;
  let windowStart = now();
  return {
    max,
    get limit() {
      return limit;
    },
    photoDone(freeRamGB?: number) {
      count += 1;
      if (count < Math.max(12, limit * 3)) return;
      const rate = count / Math.max(1, now() - windowStart);
      count = 0;
      windowStart = now();
      if (freeRamGB !== undefined && freeRamGB < Math.max(1.5, info.totalRamGB * 0.1)) {
        limit = Math.max(1, limit - 1);
        settled = true;
      } else if (!settled) {
        if (previousRate && rate < previousRate * MIN_GAIN) {
          limit = Math.max(2, limit - 1);
          settled = true;
        } else if (limit < max) {
          limit += 1;
        }
        previousRate = rate;
      }
    },
  };
}
