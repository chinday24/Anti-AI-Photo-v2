import type { SystemInfo } from '../utils/autoConcurrency';

/** Real figures from the desktop app; a browser only exposes rough ones. */
export async function readSystemInfo(): Promise<SystemInfo> {
  const fallback = {
    threads: navigator.hardwareConcurrency || 4,
    totalRamGB: (navigator as Navigator & { deviceMemory?: number }).deviceMemory || 8,
  };
  try {
    return (await window.antiAiDesktop?.getSystemInfo?.()) ?? fallback;
  } catch {
    return fallback;
  }
}
