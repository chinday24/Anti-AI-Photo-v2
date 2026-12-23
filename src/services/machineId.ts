import {
  formatMachineCodeFromHex,
  isValidMachineId,
  normalizeMachineId,
  type MachineIdSource,
} from '../utils/licensingLogic';

const FALLBACK_MACHINE_KEY = 'antiai_machine_id_v2';

export interface ResolvedMachineIdentity {
  machineId: string;
  rawCpuTag?: string;
  cpuLabel: string;
  source: MachineIdSource;
  /** false = hardware read was degraded; this ID may differ from the stable one. Never bind it to a key. */
  verified?: boolean;
}

let cachedIdentity: ResolvedMachineIdentity | null = null;
let inflightPromise: Promise<ResolvedMachineIdentity> | null = null;

function fallbackHashHex(input: string): string {
  // Deterministic 64-bit-ish FNV/mix hex fallback when SubtleCrypto is unavailable
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
  const p3 = ((h1 ^ h2) >>> 0).toString(16).padStart(8, '0');
  const p4 = ((h1 + h2) >>> 0).toString(16).padStart(8, '0');
  return (p1 + p2 + p3 + p4).toUpperCase();
}

async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
    try {
      const encoded = new TextEncoder().encode(input);
      const buffer = await crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase();
    } catch {
      return fallbackHashHex(input);
    }
  }
  return fallbackHashHex(input);
}

function readBrowserHardwareTraits(): { seed: string; cpuLabel: string } {
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  const scr = typeof screen !== 'undefined' ? screen : null;
  const cores = nav?.hardwareConcurrency || 0;
  const platform = nav?.platform || 'Web';
  const screenSig = scr ? `${scr.width}x${scr.height}x${scr.colorDepth || 24}` : '0x0';
  const tz =
    typeof Intl !== 'undefined'
      ? Intl.DateTimeFormat().resolvedOptions().timeZone || ''
      : '';

  let webglRenderer = '';
  try {
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      const gl =
        canvas.getContext('webgl') ||
        (canvas.getContext('experimental-webgl') as WebGLRenderingContext | null);
      if (gl) {
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        if (ext) {
          webglRenderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
        }
      }
    }
  } catch {
    webglRenderer = '';
  }

  const seed = [
    `plat:${platform}`,
    `cores:${cores}`,
    `scr:${screenSig}`,
    `tz:${tz}`,
    `gpu:${webglRenderer.slice(0, 80)}`,
  ]
    .filter(Boolean)
    .join('|');

  const labelParts = [
    platform,
    cores > 0 ? `${cores} luồng CPU` : '',
  ].filter(Boolean);

  return {
    seed,
    cpuLabel: labelParts.join(' · ').slice(0, 80) || 'Trình duyệt web',
  };
}

export function getCachedMachineIdentitySync(): ResolvedMachineIdentity {
  if (cachedIdentity) return cachedIdentity;
  try {
    const raw = localStorage.getItem(FALLBACK_MACHINE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ResolvedMachineIdentity>;
      if (parsed.machineId && isValidMachineId(normalizeMachineId(parsed.machineId))) {
        return {
          machineId: normalizeMachineId(parsed.machineId),
          rawCpuTag: typeof parsed.rawCpuTag === 'string' ? parsed.rawCpuTag : '',
          cpuLabel: typeof parsed.cpuLabel === 'string' ? parsed.cpuLabel : 'Máy tính',
          source: parsed.source === 'hardware_cpu' ? 'hardware_cpu' : 'browser_fallback',
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return {
    machineId: 'WEB-0000-0000-0000-0000',
    cpuLabel: 'Đang đọc mã máy...',
    source: 'browser_fallback',
  };
}

export async function getMachineIdentity(): Promise<ResolvedMachineIdentity> {
  if (cachedIdentity) return cachedIdentity;
  if (inflightPromise) return inflightPromise;

  inflightPromise = (async () => {
    // 1. Electron desktop (.exe): read real physical CPU ProcessorId & MachineGuid
    const isElectronApp = Boolean(window.antiAiDesktop?.isElectron);
    const bridgeFn = window.antiAiDesktop?.getMachineIdentity;

    if (typeof bridgeFn === 'function') {
      let lastUnverified: ResolvedMachineIdentity | null = null;

      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const hw = await bridgeFn();
          if (hw && typeof hw.machineId === 'string') {
            const cleanId = normalizeMachineId(hw.machineId);
            if (isValidMachineId(cleanId)) {
              const resolved: ResolvedMachineIdentity = {
                machineId: cleanId,
                rawCpuTag: typeof hw.rawCpuTag === 'string' ? hw.rawCpuTag : '',
                cpuLabel: (hw.cpuLabel || 'Windows PC').slice(0, 120),
                source: 'hardware_cpu',
                verified: hw.verified !== false,
              };
              const isVerified = hw.verified !== false;
              if (isVerified) {
                cachedIdentity = resolved;
                try {
                  localStorage.setItem(FALLBACK_MACHINE_KEY, JSON.stringify(resolved));
                } catch {
                  // ignore
                }
                return resolved;
              }
              lastUnverified = resolved;
            }
          }
        } catch {
          // retry once after short delay
        }
        if (attempt === 0) {
          await new Promise((r) => window.setTimeout(r, 400));
        }
      }

      // If hardware read was degraded/failed inside Electron, keep any previously saved CPU ID
      // instead of creating a brand-new WEB-XXXX trial ID on the same PC.
      if (isElectronApp) {
        const prev = getCachedMachineIdentitySync();
        if (prev.source === 'hardware_cpu' && isValidMachineId(prev.machineId)) {
          return prev;
        }
        if (lastUnverified) {
          // Do NOT persist: a degraded ID must never be remembered as this PC's stable ID.
          return lastUnverified;
        }
      }
    }

    // 2. Web browser fallback: deterministic hardware trait hash (browsers block raw CPU serials)
    const { seed, cpuLabel } = readBrowserHardwareTraits();
    const hex = await sha256Hex(seed);
    const computedId = formatMachineCodeFromHex('WEB', hex);
    const resolved: ResolvedMachineIdentity = {
      machineId: computedId,
      cpuLabel,
      source: 'browser_fallback',
    };
    cachedIdentity = resolved;
    try {
      localStorage.setItem(FALLBACK_MACHINE_KEY, JSON.stringify(resolved));
    } catch {
      // ignore
    }
    return resolved;
  })().finally(() => {
    inflightPromise = null;
  });

  return inflightPromise;
}
