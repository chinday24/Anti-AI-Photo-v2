/** Average time per export stage, so bottlenecks are measured instead of guessed. */
const LABELS = {
  decode: 'Giải mã',
  faces: 'Nhận diện',
  antiAi: 'Anti AI',
  render: 'Dựng ảnh (tổng)',
  encode: 'Nén',
  write: 'Ghi file',
} as const;
export type PerfStage = keyof typeof LABELS;
const totals = new Map<PerfStage, { ms: number; n: number }>();

export function resetPerf(): void {
  totals.clear();
}

export async function timed<T>(stage: PerfStage, task: () => Promise<T>): Promise<T> {
  const start = performance.now();
  try {
    return await task();
  } finally {
    const t = totals.get(stage) ?? { ms: 0, n: 0 };
    t.ms += performance.now() - start;
    t.n += 1;
    totals.set(stage, t);
  }
}

export function perfSummary(): string {
  return (Object.keys(LABELS) as PerfStage[])
    .filter((k) => totals.has(k))
    .map((k) => `${LABELS[k]} ${Math.round(totals.get(k)!.ms / totals.get(k)!.n)}ms`)
    .join(' · ');
}
