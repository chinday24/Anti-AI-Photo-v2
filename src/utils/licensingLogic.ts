export const TRIAL_DURATION_MS = 60 * 60 * 1000; // 1 hour
export const MACHINE_ID_REGEX = /^[A-Z0-9_-]{8,64}$/;
export const LICENSE_KEY_REGEX = /^[A-Z0-9_-]{6,40}$/;

export type MachineIdSource = 'hardware_cpu' | 'browser_fallback';

export type AccessMode =
  | 'licensed'
  | 'trial_active'
  | 'trial_expired'
  | 'license_expired'
  | 'license_revoked'
  | 'trial_blocked'
  | 'no_access';

export interface MinimalLicenseState {
  key: string;
  status: 'active' | 'revoked';
  isLifetime: boolean;
  expiresAtMs: number | null;
}

export interface MinimalTrialState {
  machineId: string;
  startedAtMs: number;
  expiresAtMs: number;
  blocked: boolean;
  lastServerMs?: number | null;
}

export interface AccessEvaluation {
  canOutput: boolean;
  mode: AccessMode;
  remainingMs: number;
  expiresAtMs: number | null;
  reasonMessage: string;
}

export function normalizeMachineId(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
}

export function isValidMachineId(id: string): boolean {
  return MACHINE_ID_REGEX.test(id);
}

export function formatMachineCodeFromHex(
  prefix: 'CPU' | 'WEB',
  hexDigest: string
): string {
  const cleanHex = hexDigest.replace(/[^a-fA-F0-9]/g, '').toUpperCase().padEnd(16, '0');
  const g1 = cleanHex.slice(0, 4);
  const g2 = cleanHex.slice(4, 8);
  const g3 = cleanHex.slice(8, 12);
  const g4 = cleanHex.slice(12, 16);
  return `${prefix}-${g1}-${g2}-${g3}-${g4}`;
}

export function isLicenseCurrentlyValid(
  license: MinimalLicenseState | null | undefined,
  nowMs: number
): boolean {
  if (!license) return false;
  if (license.status !== 'active') return false;
  if (license.isLifetime) return true;
  if (typeof license.expiresAtMs !== 'number' || !Number.isFinite(license.expiresAtMs)) {
    return false;
  }
  return license.expiresAtMs > nowMs;
}

/**
 * Guards against rolling back the local PC clock to extend an expired trial or key.
 */
export function computeSafeNowMs(
  localNowMs: number,
  highWaterMarkMs: number | null | undefined,
  serverOffsetMs = 0
): number {
  const serverAdjusted = localNowMs + (Number.isFinite(serverOffsetMs) ? serverOffsetMs : 0);
  const mark =
    typeof highWaterMarkMs === 'number' && Number.isFinite(highWaterMarkMs)
      ? highWaterMarkMs
      : 0;
  return Math.max(serverAdjusted, mark);
}

export function evaluateAccessStatus(input: {
  license: MinimalLicenseState | null;
  trial: MinimalTrialState | null;
  nowMs: number;
  highWaterMarkMs?: number | null;
  serverOffsetMs?: number;
}): AccessEvaluation {
  const effectiveNow = computeSafeNowMs(
    input.nowMs,
    input.highWaterMarkMs,
    input.serverOffsetMs ?? 0
  );

  const { license, trial } = input;

  // 1. Valid active license always unlocks output
  if (license && isLicenseCurrentlyValid(license, effectiveNow)) {
    const remainingMs = license.isLifetime
      ? Number.POSITIVE_INFINITY
      : Math.max(0, (license.expiresAtMs ?? effectiveNow) - effectiveNow);
    return {
      canOutput: true,
      mode: 'licensed',
      remainingMs,
      expiresAtMs: license.isLifetime ? null : license.expiresAtMs,
      reasonMessage: license.isLifetime
        ? 'Bản quyền Vĩnh viễn đang hoạt động.'
        : 'Bản quyền đang hoạt động.',
    };
  }

  if (license && license.status === 'revoked') {
    return {
      canOutput: false,
      mode: 'license_revoked',
      remainingMs: 0,
      expiresAtMs: license.expiresAtMs,
      reasonMessage:
        'License Key này đã bị Admin khoá. Vui lòng nhập key khác hoặc liên hệ Admin để mở khoá.',
    };
  }

  // 2. If user has a revoked or expired license entered, surface that explicitly
  //    (unless a fresh extended trial granted by admin is still active for expired keys)
  const trialActive =
    Boolean(trial) &&
    !trial!.blocked &&
    typeof trial!.expiresAtMs === 'number' &&
    trial!.expiresAtMs > effectiveNow;

  if (trial?.blocked) {
    return {
      canOutput: false,
      mode: 'trial_blocked',
      remainingMs: 0,
      expiresAtMs: trial.expiresAtMs,
      reasonMessage:
        'Thiết bị này đã bị tạm khoá dùng thử. Vui lòng nhập License Key hợp lệ để xuất ảnh.',
    };
  }

  if (trialActive && trial) {
    return {
      canOutput: true,
      mode: 'trial_active',
      remainingMs: Math.max(0, trial.expiresAtMs - effectiveNow),
      expiresAtMs: trial.expiresAtMs,
      reasonMessage: 'Đang trong thời gian dùng thử miễn phí.',
    };
  }

  if (license && !license.isLifetime && (license.expiresAtMs ?? 0) <= effectiveNow) {
    return {
      canOutput: false,
      mode: 'license_expired',
      remainingMs: 0,
      expiresAtMs: license.expiresAtMs,
      reasonMessage:
        'License Key đã hết hạn. Vui lòng nhập thêm key mới hoặc đổi key để tiếp tục xuất ảnh.',
    };
  }

  if (trial && trial.expiresAtMs <= effectiveNow) {
    return {
      canOutput: false,
      mode: 'trial_expired',
      remainingMs: 0,
      expiresAtMs: trial.expiresAtMs,
      reasonMessage:
        'Đã hết 1 giờ dùng thử miễn phí trên máy này. Vui lòng nhập License Key để tiếp tục xuất ảnh.',
    };
  }

  return {
    canOutput: false,
    mode: 'no_access',
    remainingMs: 0,
    expiresAtMs: null,
    reasonMessage:
      'Chưa có quyền xuất ảnh. Vui lòng nhập License Key hoặc kết nối mạng để kích hoạt 1 giờ dùng thử.',
  };
}

export function formatCountdownMs(remainingMs: number): string {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
    return '00:00';
  }
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}
