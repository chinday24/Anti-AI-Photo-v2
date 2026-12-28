import type { PerfMode, SystemInfo } from '../utils/concurrency';

const PERF_MODE_KEY = 'antiai_perf_mode';

export function getPerfMode(): PerfMode {
  try {
    const v = localStorage.getItem(PERF_MODE_KEY);
    return v === 'saver' || v === 'performance' ? v : 'balanced';
  } catch {
    return 'balanced';
  }
}

export function setPerfMode(mode: PerfMode): void {
  try {
    localStorage.setItem(PERF_MODE_KEY, mode);
  } catch {
    // only a preference
  }
}

/** The desktop app reports real cores and memory; a browser only gives a rough idea. */
export async function readSystemInfo(): Promise<SystemInfo> {
  const info = await window.antiAiDesktop?.getSystemInfo?.().catch(() => null);
  if (info) return info;
  const total = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
  return { threads: navigator.hardwareConcurrency || 4, totalMemGB: total, freeMemGB: total * 0.6 };
}
