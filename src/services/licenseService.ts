import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import {
  db,
  getSecondaryAuth,
  handleFirestoreError,
  licensingAuth,
  OperationType,
  type FirestoreErrorInfo,
} from './firebase';
import { getMachineIdentity, type ResolvedMachineIdentity } from './machineId';
import {
  computeSafeNowMs,
  isValidMachineId,
  normalizeMachineId,
  TRIAL_DURATION_MS,
  type MachineIdSource,
} from '../utils/licensingLogic';

export const SUPER_ADMIN_EMAIL = 'chinhmanh29@gmail.com';
export const SUPER_ADMIN_EMAILS = ['chinhmanh29@gmail.com', 'baebechinh@gmail.com'] as const;
const LICENSES_COLLECTION = 'licenses';
const ADMINS_COLLECTION = 'admins';
const TRIALS_COLLECTION = 'trials';
const CACHED_LICENSE_STORAGE_KEY = 'antiai_active_license_v1';
const CACHED_TRIAL_STORAGE_KEY = 'antiai_trial_state_v2';
const HIGH_WATER_MARK_KEY = 'antiai_clock_hwm_v2';

const KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const KEY_ID_REGEX = /^[A-Z0-9_-]{6,40}$/;

export type LicenseStatus = 'active' | 'revoked';
export type LicenseHealth =
  | 'lifetime'
  | 'active'
  | 'expiring_soon'
  | 'expired'
  | 'revoked';

export interface LicenseRecord {
  key: string;
  label: string;
  packageName: string;
  status: LicenseStatus;
  isLifetime: boolean;
  expiresAtMs: number | null;
  durationDays: number;
  maxDevices: number;
  boundDevices: string[];
  activatedAtMs: number | null;
  lastUsedAtMs: number | null;
  createdBy: string;
  createdAtMs: number | null;
  updatedAtMs: number | null;
}

export interface AdminUserRecord {
  uid: string;
  email: string;
  role: 'superadmin' | 'admin';
  addedBy: string;
  createdAtMs: number | null;
}

export interface TrialRecord {
  machineId: string;
  cpuLabel: string;
  source: MachineIdSource;
  startedAtMs: number;
  expiresAtMs: number;
  lastSeenAtMs: number;
  blocked: boolean;
  updatedAtMs: number;
}

export interface CachedTrialState {
  machineId: string;
  cpuLabel: string;
  source: MachineIdSource;
  startedAtMs: number;
  expiresAtMs: number;
  blocked: boolean;
  lastServerMs: number;
  serverOffsetMs: number;
}

export interface CachedLicenseState {
  key: string;
  label: string;
  packageName: string;
  durationDays: number;
  status: LicenseStatus;
  isLifetime: boolean;
  expiresAtMs: number | null;
  maxDevices: number;
  boundCount: number;
  lastCheckedAtMs: number;
  deviceId: string;
}

export type LicenseVerifyOutcome =
  | { ok: true; license: CachedLicenseState; alreadyBound: boolean }
  | {
      ok: false;
      reason:
        | 'invalid_format'
        | 'not_found'
        | 'revoked'
        | 'expired'
        | 'device_limit'
        | 'offline'
        | 'error';
      message: string;
    };

export type LicenseRealtimeEvent =
  | { kind: 'active'; record: LicenseRecord; cached: CachedLicenseState }
  | {
      kind: 'revoked';
      record: LicenseRecord;
      cached: CachedLicenseState;
      message: string;
    }
  | {
      kind: 'expired';
      record: LicenseRecord;
      cached: CachedLicenseState;
      message: string;
    }
  | { kind: 'deleted'; message: string }
  | { kind: 'device_removed'; message: string };

function logFirestoreListenerError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): void {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: licensingAuth.currentUser?.uid,
      email: licensingAuth.currentUser?.email,
      emailVerified: licensingAuth.currentUser?.emailVerified,
      isAnonymous: licensingAuth.currentUser?.isAnonymous,
      tenantId: licensingAuth.currentUser?.tenantId,
      providerInfo:
        licensingAuth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
}

function toMillis(val: unknown): number | null {
  if (!val) return null;
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'object' && val !== null && 'toMillis' in val) {
    const fn = (val as { toMillis?: unknown }).toMillis;
    if (typeof fn === 'function') {
      try {
        return (fn as () => number).call(val);
      } catch {
        return null;
      }
    }
  }
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return null;
}

function mapDocToLicense(data: Record<string, unknown>, id: string): LicenseRecord {
  return {
    key: typeof data.key === 'string' ? data.key : id,
    label: typeof data.label === 'string' ? data.label : '',
    packageName:
      typeof data.packageName === 'string' && data.packageName.trim()
        ? data.packageName.trim()
        : Boolean(data.isLifetime)
          ? 'Vĩnh viễn'
          : typeof data.durationDays === 'number' && Number.isFinite(data.durationDays) && data.durationDays > 0
            ? `Gói ${Math.round(data.durationDays)} ngày`
            : 'Gói theo giờ',
    status: data.status === 'revoked' ? 'revoked' : 'active',
    isLifetime: Boolean(data.isLifetime),
    expiresAtMs: toMillis(data.expiresAt),
    durationDays:
      typeof data.durationDays === 'number' && Number.isFinite(data.durationDays)
        ? Math.max(0, Math.round(data.durationDays))
        : 0,
    maxDevices:
      typeof data.maxDevices === 'number' && Number.isFinite(data.maxDevices)
        ? Math.min(20, Math.max(1, Math.round(data.maxDevices)))
        : 1,
    boundDevices: Array.isArray(data.boundDevices)
      ? data.boundDevices.filter((x): x is string => typeof x === 'string')
      : [],
    activatedAtMs: toMillis(data.activatedAt),
    lastUsedAtMs: toMillis(data.lastUsedAt),
    createdBy: typeof data.createdBy === 'string' ? data.createdBy : '',
    createdAtMs: toMillis(data.createdAt),
    updatedAtMs: toMillis(data.updatedAt),
  };
}

export function normalizeLicenseKeyInput(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function isValidLicenseKeyFormat(key: string): boolean {
  return KEY_ID_REGEX.test(key);
}

export function generateRandomLicenseKey(prefix = 'AAP'): string {
  const cleanPrefix =
    prefix
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 8) || 'AAP';

  const segment = (len = 4) => {
    const bytes = new Uint8Array(len);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < len; i++) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    let out = '';
    for (let i = 0; i < len; i++) {
      out += KEY_ALPHABET[bytes[i] % KEY_ALPHABET.length];
    }
    return out;
  };

  return `${cleanPrefix}-${segment(4)}-${segment(4)}-${segment(4)}`;
}

export function getHighWaterMarkMs(): number {
  try {
    const raw = localStorage.getItem(HIGH_WATER_MARK_KEY);
    const num = raw ? Number(raw) : 0;
    return Number.isFinite(num) && num > 0 ? num : 0;
  } catch {
    return 0;
  }
}

export function bumpHighWaterMarkMs(candidateMs: number): number {
  if (!Number.isFinite(candidateMs) || candidateMs <= 0) return getHighWaterMarkMs();
  const prev = getHighWaterMarkMs();
  const next = Math.max(prev, candidateMs);
  if (next > prev) {
    try {
      localStorage.setItem(HIGH_WATER_MARK_KEY, String(next));
    } catch {
      // ignore storage errors
    }
  }
  return next;
}

export function getCachedTrial(): CachedTrialState | null {
  try {
    const raw = localStorage.getItem(CACHED_TRIAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedTrialState>;
    if (!parsed || typeof parsed.machineId !== 'string' || !parsed.machineId.trim()) {
      return null;
    }
    if (
      typeof parsed.startedAtMs !== 'number' ||
      typeof parsed.expiresAtMs !== 'number' ||
      !Number.isFinite(parsed.expiresAtMs)
    ) {
      return null;
    }
    return {
      machineId: normalizeMachineId(parsed.machineId),
      cpuLabel: typeof parsed.cpuLabel === 'string' ? parsed.cpuLabel : '',
      source: parsed.source === 'hardware_cpu' ? 'hardware_cpu' : 'browser_fallback',
      startedAtMs: parsed.startedAtMs,
      expiresAtMs: parsed.expiresAtMs,
      blocked: Boolean(parsed.blocked),
      lastServerMs:
        typeof parsed.lastServerMs === 'number' && Number.isFinite(parsed.lastServerMs)
          ? parsed.lastServerMs
          : Date.now(),
      serverOffsetMs:
        typeof parsed.serverOffsetMs === 'number' && Number.isFinite(parsed.serverOffsetMs)
          ? parsed.serverOffsetMs
          : 0,
    };
  } catch {
    return null;
  }
}

export function saveCachedTrial(state: CachedTrialState): void {
  try {
    localStorage.setItem(CACHED_TRIAL_STORAGE_KEY, JSON.stringify(state));
    bumpHighWaterMarkMs(state.lastServerMs);
  } catch {
    // ignore storage errors
  }
}

export function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem('antiai_machine_id_v2');
    if (existing) {
      const parsed = JSON.parse(existing) as { machineId?: string };
      if (parsed.machineId && isValidMachineId(normalizeMachineId(parsed.machineId))) {
        return normalizeMachineId(parsed.machineId);
      }
    }
  } catch {
    // ignore
  }
  return 'WEB-0000-0000-0000';
}

export function getCachedLicense(): CachedLicenseState | null {
  try {
    const raw = localStorage.getItem(CACHED_LICENSE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedLicenseState>;
    if (!parsed || typeof parsed.key !== 'string' || !parsed.key.trim()) {
      return null;
    }
    return {
      key: normalizeLicenseKeyInput(parsed.key),
      label: typeof parsed.label === 'string' ? parsed.label : '',
      packageName:
        typeof parsed.packageName === 'string' && parsed.packageName.trim()
          ? parsed.packageName.trim()
          : Boolean(parsed.isLifetime)
            ? 'Vĩnh viễn'
            : typeof parsed.durationDays === 'number' && Number.isFinite(parsed.durationDays) && parsed.durationDays > 0
              ? `Gói ${Math.round(parsed.durationDays)} ngày`
              : 'Gói theo giờ',
      durationDays:
        typeof parsed.durationDays === 'number' && Number.isFinite(parsed.durationDays)
          ? Math.max(0, Math.round(parsed.durationDays))
          : 0,
      status: parsed.status === 'revoked' ? 'revoked' : 'active',
      isLifetime: Boolean(parsed.isLifetime),
      expiresAtMs:
        typeof parsed.expiresAtMs === 'number' && Number.isFinite(parsed.expiresAtMs)
          ? parsed.expiresAtMs
          : null,
      maxDevices:
        typeof parsed.maxDevices === 'number' && Number.isFinite(parsed.maxDevices)
          ? parsed.maxDevices
          : 1,
      boundCount:
        typeof parsed.boundCount === 'number' && Number.isFinite(parsed.boundCount)
          ? parsed.boundCount
          : 1,
      lastCheckedAtMs:
        typeof parsed.lastCheckedAtMs === 'number'
          ? parsed.lastCheckedAtMs
          : Date.now(),
      deviceId:
        typeof parsed.deviceId === 'string'
          ? parsed.deviceId
          : getOrCreateDeviceId(),
    };
  } catch {
    return null;
  }
}

export function saveCachedLicense(state: CachedLicenseState): void {
  try {
    localStorage.setItem(CACHED_LICENSE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

export function clearCachedLicense(): void {
  try {
    localStorage.removeItem(CACHED_LICENSE_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function isCachedLicenseValid(
  state: CachedLicenseState | null,
  nowMs = Date.now()
): boolean {
  if (!state) return false;
  if (state.status !== 'active') return false;
  if (state.isLifetime) return true;
  if (typeof state.expiresAtMs !== 'number') return false;
  return state.expiresAtMs > nowMs;
}

export function getLicenseHealth(
  record: Pick<LicenseRecord, 'status' | 'isLifetime' | 'expiresAtMs'>,
  nowMs = Date.now()
): LicenseHealth {
  if (record.status === 'revoked') return 'revoked';
  if (record.isLifetime) return 'lifetime';
  if (!record.expiresAtMs || record.expiresAtMs <= nowMs) return 'expired';
  const daysLeft = (record.expiresAtMs - nowMs) / (24 * 60 * 60 * 1000);
  if (daysLeft <= 7) return 'expiring_soon';
  return 'active';
}

export function formatRemainingTime(
  record: Pick<LicenseRecord, 'status' | 'isLifetime' | 'expiresAtMs'>,
  nowMs = Date.now()
): string {
  if (record.status === 'revoked') return 'Đã khoá';
  if (record.isLifetime) return 'Vĩnh viễn';
  if (!record.expiresAtMs) return 'Không rõ hạn';
  const diffMs = record.expiresAtMs - nowMs;
  if (diffMs <= 0) return 'Đã hết hạn';
  const totalMinutes = Math.ceil(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  if (days >= 365) {
    const years = Math.floor(days / 365);
    const remDays = days % 365;
    return remDays > 0 ? `Còn ${years} năm ${remDays} ngày` : `Còn ${years} năm`;
  }
  if (days >= 1) {
    return hours > 0 ? `Còn ${days} ngày ${hours} giờ` : `Còn ${days} ngày`;
  }
  if (hours >= 1) {
    const mins = totalMinutes % 60;
    return `Còn ${hours} giờ ${mins} phút`;
  }
  return `Còn ${Math.max(1, totalMinutes)} phút`;
}

export function formatDateTimeVi(ms: number | null): string {
  if (!ms) return '—';
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleString('vi-VN');
  }
}

export function isSuperAdminUser(user: User | null | undefined): boolean {
  if (!user || !user.emailVerified || !user.email) return false;
  const email = user.email.trim().toLowerCase();
  return (SUPER_ADMIN_EMAILS as readonly string[]).includes(email);
}

export async function checkIsAdminUser(
  user: User | null | undefined
): Promise<{ isAdmin: boolean; isSuperAdmin: boolean }> {
  if (!user || !user.emailVerified) {
    return { isAdmin: false, isSuperAdmin: false };
  }
  if (isSuperAdminUser(user)) {
    return { isAdmin: true, isSuperAdmin: true };
  }
  try {
    const snap = await getDoc(doc(db, ADMINS_COLLECTION, user.uid));
    return { isAdmin: snap.exists(), isSuperAdmin: false };
  } catch (err) {
    // Non-admins get permission denied or missing doc; treat safely as non-admin
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('permission')) {
      return { isAdmin: false, isSuperAdmin: false };
    }
    return { isAdmin: false, isSuperAdmin: false };
  }
}

export async function signInForAdmin(): Promise<User> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(licensingAuth, provider);
  return result.user;
}

export async function signInForAdminWithPassword(
  email: string,
  password: string
): Promise<User> {
  const result = await signInWithEmailAndPassword(
    licensingAuth,
    email.trim().toLowerCase(),
    password
  );
  return result.user;
}

export async function sendAdminPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(licensingAuth, email.trim().toLowerCase());
}

export async function resendAdminVerificationEmail(): Promise<void> {
  const user = licensingAuth.currentUser;
  if (!user) throw new Error('Chưa đăng nhập.');
  await sendEmailVerification(user);
}

export function isValidAdminPassword(password: string): boolean {
  return password.length >= 8 && password.length <= 128;
}

// ===============================================================
// Customer License Verification & Device Binding
// ===============================================================
export async function activateLicenseKey(
  rawKey: string
): Promise<LicenseVerifyOutcome> {
  const key = normalizeLicenseKeyInput(rawKey);
  if (!isValidLicenseKeyFormat(key)) {
    return {
      ok: false,
      reason: 'invalid_format',
      message:
        'Định dạng key không hợp lệ (cần 6–40 ký tự gồm chữ hoa, số, dấu gạch ngang, ví dụ: AAP-XXXX-XXXX-XXXX).',
    };
  }

  const identity = await getMachineIdentity();
  const deviceId = identity.machineId;
  const path = `${LICENSES_COLLECTION}/${key}`;

  try {
    const ref = doc(db, LICENSES_COLLECTION, key);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      return {
        ok: false,
        reason: 'not_found',
        message: 'License Key không tồn tại hoặc đã bị xoá.',
      };
    }

    const record = mapDocToLicense(snap.data() as Record<string, unknown>, snap.id);
    if (record.status === 'revoked') {
      return {
        ok: false,
        reason: 'revoked',
        message: 'License Key này đã bị Admin khoá tạm thời.',
      };
    }

    const nowMs = Date.now();
    if (!record.isLifetime && (!record.expiresAtMs || record.expiresAtMs <= nowMs)) {
      return {
        ok: false,
        reason: 'expired',
        message: 'License Key đã hết hạn sử dụng. Vui lòng liên hệ Admin để gia hạn.',
      };
    }

    const alreadyBound = record.boundDevices.includes(deviceId);
    if (!alreadyBound && identity.verified === false) {
      // Hardware read was degraded: binding this temporary ID would later count the
      // same PC as a second device. Ask the user to retry instead.
      return {
        ok: false,
        reason: 'error',
        message:
          'Chưa đọc được mã CPU của máy này (Windows đang bận). Vui lòng đợi vài giây rồi bấm kích hoạt lại.',
      };
    }
    if (!alreadyBound && record.boundDevices.length >= record.maxDevices) {
      return {
        ok: false,
        reason: 'device_limit',
        message: `Key đã kích hoạt đủ ${record.maxDevices}/${record.maxDevices} thiết bị. Nhờ Admin đặt lại thiết bị để chuyển máy.`,
      };
    }

    const nextDevices = alreadyBound
      ? record.boundDevices
      : [...record.boundDevices, deviceId];

    // Record activation / heartbeat atomically (respects strict Firestore update allowlist)
    try {
      await updateDoc(ref, {
        boundDevices: nextDevices,
        // Send the stored value back untouched: rules require it to be identical
        activatedAt: snap.data().activatedAt ?? serverTimestamp(),
        lastUsedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // If device binding heartbeat fails due to clock skew or concurrent bind, re-read safely
      // Do not fail already-bound valid keys on transient write errors
      if (!alreadyBound) {
        return {
          ok: false,
          reason: 'error',
          message: 'Không thể đăng ký thiết bị với máy chủ. Vui lòng thử lại.',
        };
      }
    }

    const cached: CachedLicenseState = {
      key: record.key,
      label: record.label,
      packageName: record.packageName,
      durationDays: record.durationDays,
      status: record.status,
      isLifetime: record.isLifetime,
      expiresAtMs: record.expiresAtMs,
      maxDevices: record.maxDevices,
      boundCount: nextDevices.length,
      lastCheckedAtMs: Date.now(),
      deviceId,
    };
    saveCachedLicense(cached);
    return { ok: true, license: cached, alreadyBound };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (
      msg.toLowerCase().includes('offline') ||
      msg.toLowerCase().includes('unavailable') ||
      msg.toLowerCase().includes('network')
    ) {
      return {
        ok: false,
        reason: 'offline',
        message:
          'Không kết nối được cơ sở dữ liệu kiểm tra key. Vui lòng kiểm tra Internet rồi thử lại.',
      };
    }
    return {
      ok: false,
      reason: 'error',
      message: `Lỗi kiểm tra License Key (${path}): ${msg}`,
    };
  }
}

export async function revalidateCachedLicense(): Promise<LicenseVerifyOutcome | null> {
  const cached = getCachedLicense();
  if (!cached) return null;
  const result = await activateLicenseKey(cached.key);
  if (!result.ok) {
    if (result.reason === 'revoked') {
      saveCachedLicense({
        ...cached,
        status: 'revoked',
        lastCheckedAtMs: Date.now(),
      });
    } else if (result.reason === 'not_found' || result.reason === 'device_limit') {
      clearCachedLicense();
    } else if (result.reason === 'expired') {
      saveCachedLicense({
        ...cached,
        lastCheckedAtMs: Date.now(),
      });
    }
  }
  return result;
}

/**
 * Realtime listener for the currently active/cached License Key.
 * Never writes back to Firestore inside the snapshot callback.
 */
export function subscribeToLicenseKey(
  rawKey: string,
  deviceIdInput: string,
  onEvent: (event: LicenseRealtimeEvent) => void,
  onError?: (error: Error) => void
): () => void {
  const key = normalizeLicenseKeyInput(rawKey);
  if (!isValidLicenseKeyFormat(key)) {
    return () => {};
  }

  const deviceId = normalizeMachineId(deviceIdInput || '');
  const path = `${LICENSES_COLLECTION}/${key}`;
  const ref = doc(db, LICENSES_COLLECTION, key);

  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        clearCachedLicense();
        onEvent({
          kind: 'deleted',
          message: 'License Key không tồn tại hoặc đã bị Admin xoá.',
        });
        return;
      }

      const record = mapDocToLicense(snap.data() as Record<string, unknown>, snap.id);
      const cached: CachedLicenseState = {
        key: record.key,
        label: record.label,
        packageName: record.packageName,
        durationDays: record.durationDays,
        status: record.status,
        isLifetime: record.isLifetime,
        expiresAtMs: record.expiresAtMs,
        maxDevices: record.maxDevices,
        boundCount: record.boundDevices.length,
        lastCheckedAtMs: Date.now(),
        deviceId: deviceId || getOrCreateDeviceId(),
      };

      if (record.status === 'revoked') {
        saveCachedLicense(cached);
        onEvent({
          kind: 'revoked',
          record,
          cached,
          message: 'License Key này đã bị Admin khoá tạm thời.',
        });
        return;
      }

      // Only kick this device on server-confirmed snapshots to avoid false kicks from stale offline cache
      if (
        isValidMachineId(deviceId) &&
        !snap.metadata.fromCache &&
        !snap.metadata.hasPendingWrites &&
        !record.boundDevices.includes(deviceId)
      ) {
        clearCachedLicense();
        onEvent({
          kind: 'device_removed',
          message:
            'Thiết bị này đã bị Admin gỡ khỏi License Key. Vui lòng kích hoạt lại hoặc liên hệ Admin.',
        });
        return;
      }

      const effectiveNow = computeSafeNowMs(Date.now(), getHighWaterMarkMs(), 0);
      if (
        !record.isLifetime &&
        (!record.expiresAtMs || record.expiresAtMs <= effectiveNow)
      ) {
        saveCachedLicense(cached);
        onEvent({
          kind: 'expired',
          record,
          cached,
          message:
            'License Key đã hết hạn sử dụng. Vui lòng liên hệ Admin để gia hạn.',
        });
        return;
      }

      saveCachedLicense(cached);
      onEvent({ kind: 'active', record, cached });
    },
    (err) => {
      logFirestoreListenerError(err, OperationType.GET, path);
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  );
}

// ===============================================================
// Admin License Key Management (requires verified Admin in Auth)
// ===============================================================
export async function listAllLicenses(maxCount = 200): Promise<LicenseRecord[]> {
  const path = LICENSES_COLLECTION;
  try {
    const q = query(
      collection(db, path),
      orderBy('createdAt', 'desc'),
      limit(Math.min(500, Math.max(1, maxCount)))
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) =>
      mapDocToLicense(d.data() as Record<string, unknown>, d.id)
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export interface CreateLicenseParams {
  customKey?: string;
  prefix?: string;
  quantity: number;
  label: string;
  isLifetime: boolean;
  durationDays: number;
  durationHours?: number;
  maxDevices: number;
  preboundMachineId?: string;
}

export async function createLicenseKeys(
  params: CreateLicenseParams
): Promise<LicenseRecord[]> {
  const adminUid = licensingAuth.currentUser?.uid;
  if (!adminUid) {
    throw new Error('Bạn cần đăng nhập tài khoản Admin để tạo key.');
  }

  const label = params.label.trim().slice(0, 120);
  const maxDevices = Math.min(20, Math.max(1, Math.round(params.maxDevices || 1)));
  const isLifetime = Boolean(params.isLifetime);
  const hasCustomHours =
    typeof params.durationHours === 'number' &&
    Number.isFinite(params.durationHours) &&
    params.durationHours > 0;
  const durationHours = hasCustomHours ? Math.min(87600, Math.round(params.durationHours!)) : 0;
  const durationDays = isLifetime
    ? 0
    : hasCustomHours
      ? Math.min(36500, Math.max(0, Math.floor(durationHours / 24)))
      : Math.min(36500, Math.max(1, Math.round(params.durationDays || 30)));
  const durationMs = isLifetime
    ? 0
    : hasCustomHours
      ? durationHours * 60 * 60 * 1000
      : durationDays * 24 * 60 * 60 * 1000;
  const cleanPrebound = params.preboundMachineId
    ? normalizeMachineId(params.preboundMachineId)
    : '';
  if (cleanPrebound && !isValidMachineId(cleanPrebound)) {
    throw new Error('Mã CPU/máy gắn sẵn không hợp lệ (chỉ gồm chữ hoa, số, "-", "_").');
  }
  const initialBoundDevices = cleanPrebound ? [cleanPrebound] : [];

  const qty = params.customKey?.trim()
    ? 1
    : Math.min(20, Math.max(1, Math.round(params.quantity || 1)));

  const created: LicenseRecord[] = [];
  const usedKeys = new Set<string>();

  for (let i = 0; i < qty; i++) {
    let keyCode = '';
    if (params.customKey?.trim()) {
      keyCode = normalizeLicenseKeyInput(params.customKey);
      if (!isValidLicenseKeyFormat(keyCode)) {
        throw new Error(
          'Mã key tuỳ chỉnh chỉ gồm chữ hoa, số, dấu "-" hoặc "_" (độ dài 6–40 ký tự).'
        );
      }
      const existingSnap = await getDoc(doc(db, LICENSES_COLLECTION, keyCode));
      if (existingSnap.exists()) {
        throw new Error(`Mã key "${keyCode}" đã tồn tại. Hãy chọn mã khác.`);
      }
    } else {
      for (let attempt = 0; attempt < 10; attempt++) {
        const candidate = generateRandomLicenseKey(params.prefix || 'AAP');
        if (usedKeys.has(candidate)) continue;
        const existingSnap = await getDoc(doc(db, LICENSES_COLLECTION, candidate));
        if (!existingSnap.exists()) {
          keyCode = candidate;
          break;
        }
      }
      if (!keyCode) {
        throw new Error('Không thể sinh mã key duy nhất. Vui lòng thử lại.');
      }
    }

    usedKeys.add(keyCode);
    const nowMs = Date.now();
    const expiresAtMs = isLifetime ? null : nowMs + durationMs;
    const path = `${LICENSES_COLLECTION}/${keyCode}`;

    try {
      await setDoc(doc(db, LICENSES_COLLECTION, keyCode), {
        key: keyCode,
        label,
        status: 'active',
        isLifetime,
        expiresAt: expiresAtMs ? Timestamp.fromMillis(expiresAtMs) : null,
        durationDays,
        maxDevices,
        boundDevices: initialBoundDevices,
        activatedAt: null,
        lastUsedAt: null,
        createdBy: adminUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }

    created.push({
      key: keyCode,
      label,
      status: 'active',
      isLifetime,
      expiresAtMs,
      durationDays,
      maxDevices,
      boundDevices: initialBoundDevices,
      activatedAtMs: null,
      lastUsedAtMs: null,
      createdBy: adminUid,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    });
  }

  return created;
}

export async function extendLicenseKey(
  record: LicenseRecord,
  addDays: number
): Promise<LicenseRecord> {
  const days = Math.round(addDays);
  if (!Number.isFinite(days) || days === 0) return record;
  if (record.isLifetime) {
    throw new Error('Key vĩnh viễn không cần gia hạn. Hãy bấm biểu tượng ∞ nếu muốn chuyển về có thời hạn.');
  }
  const nowMs = Date.now();
  const hasFutureExpiry = Boolean(record.expiresAtMs && record.expiresAtMs > nowMs);
  if (days < 0 && !hasFutureExpiry) {
    throw new Error('Key đã hết hạn hoặc không rõ hạn, không thể trừ thêm thời gian.');
  }
  const baseMs = hasFutureExpiry ? (record.expiresAtMs as number) : nowMs;
  // Subtracting never moves the expiry before "now"; it just expires the key immediately.
  const nextExpiresAtMs = Math.max(nowMs, baseMs + days * 24 * 60 * 60 * 1000);
  const nextDurationDays = Math.min(
    36500,
    Math.max(0, (record.isLifetime ? 0 : record.durationDays) + days)
  );
  const path = `${LICENSES_COLLECTION}/${record.key}`;

  try {
    await updateDoc(doc(db, LICENSES_COLLECTION, record.key), {
      isLifetime: false,
      expiresAt: Timestamp.fromMillis(nextExpiresAtMs),
      durationDays: nextDurationDays,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }

  return {
    ...record,
    isLifetime: false,
    expiresAtMs: nextExpiresAtMs,
    durationDays: nextDurationDays,
    updatedAtMs: Date.now(),
  };
}

export async function setLicenseLifetime(
  record: LicenseRecord,
  isLifetime: boolean,
  fallbackDays = 30
): Promise<LicenseRecord> {
  const path = `${LICENSES_COLLECTION}/${record.key}`;
  const expiresAtMs = isLifetime
    ? null
    : Date.now() + Math.max(1, Math.round(fallbackDays)) * 24 * 60 * 60 * 1000;
  const durationDays = isLifetime ? 0 : Math.max(1, Math.round(fallbackDays));

  try {
    await updateDoc(doc(db, LICENSES_COLLECTION, record.key), {
      isLifetime,
      expiresAt: expiresAtMs ? Timestamp.fromMillis(expiresAtMs) : null,
      durationDays,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }

  return {
    ...record,
    isLifetime,
    expiresAtMs,
    durationDays,
    updatedAtMs: Date.now(),
  };
}

export async function setLicenseStatus(
  record: LicenseRecord,
  status: LicenseStatus
): Promise<LicenseRecord> {
  const path = `${LICENSES_COLLECTION}/${record.key}`;
  try {
    await updateDoc(doc(db, LICENSES_COLLECTION, record.key), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
  return { ...record, status, updatedAtMs: Date.now() };
}

export async function resetLicenseDevices(
  record: LicenseRecord
): Promise<LicenseRecord> {
  const path = `${LICENSES_COLLECTION}/${record.key}`;
  try {
    await updateDoc(doc(db, LICENSES_COLLECTION, record.key), {
      boundDevices: [],
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
  return { ...record, boundDevices: [], updatedAtMs: Date.now() };
}

export async function updateLicenseMeta(
  record: LicenseRecord,
  patch: { label?: string; maxDevices?: number }
): Promise<LicenseRecord> {
  const nextLabel =
    patch.label !== undefined ? patch.label.trim().slice(0, 120) : record.label;
  const nextMaxDevices =
    patch.maxDevices !== undefined
      ? Math.min(20, Math.max(record.boundDevices.length, Math.max(1, Math.round(patch.maxDevices))))
      : record.maxDevices;
  const path = `${LICENSES_COLLECTION}/${record.key}`;
  try {
    await updateDoc(doc(db, LICENSES_COLLECTION, record.key), {
      label: nextLabel,
      maxDevices: nextMaxDevices,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
  return {
    ...record,
    label: nextLabel,
    maxDevices: nextMaxDevices,
    updatedAtMs: Date.now(),
  };
}

export async function deleteLicenseKey(key: string): Promise<void> {
  const path = `${LICENSES_COLLECTION}/${key}`;
  try {
    await deleteDoc(doc(db, LICENSES_COLLECTION, key));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ===============================================================
// Super Admin Management (/admins/{uid})
// ===============================================================
export async function listAdminUsers(): Promise<AdminUserRecord[]> {
  const path = ADMINS_COLLECTION;
  try {
    const q = query(collection(db, path), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        uid: d.id,
        email: typeof data.email === 'string' ? data.email : '',
        role: data.role === 'superadmin' ? 'superadmin' : 'admin',
        addedBy: typeof data.addedBy === 'string' ? data.addedBy : '',
        createdAtMs: toMillis(data.createdAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function addAdminUser(
  uid: string,
  email: string
): Promise<AdminUserRecord> {
  const addedBy = licensingAuth.currentUser?.uid;
  if (!addedBy) throw new Error('Cần đăng nhập Super Admin.');
  const cleanUid = uid.trim();
  const cleanEmail = email.trim().toLowerCase();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanUid)) {
    throw new Error('UID không hợp lệ.');
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
    throw new Error('Email không hợp lệ.');
  }
  const path = `${ADMINS_COLLECTION}/${cleanUid}`;
  try {
    await setDoc(doc(db, ADMINS_COLLECTION, cleanUid), {
      email: cleanEmail,
      role: 'admin',
      addedBy,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
  return {
    uid: cleanUid,
    email: cleanEmail,
    role: 'admin',
    addedBy,
    createdAtMs: Date.now(),
  };
}

export async function createAdminAccountWithPassword(
  email: string,
  password: string
): Promise<{ admin: AdminUserRecord; verificationSent: boolean }> {
  if (!licensingAuth.currentUser) throw new Error('Cần đăng nhập Super Admin.');
  const cleanEmail = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
    throw new Error('Email không hợp lệ.');
  }
  if (!isValidAdminPassword(password)) {
    throw new Error('Mật khẩu phải có từ 8 đến 128 ký tự.');
  }

  const secondaryAuth = getSecondaryAuth();
  let uid: string;
  let verificationSent = false;
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, password);
    uid = cred.user.uid;
    try {
      await sendEmailVerification(cred.user);
      verificationSent = true;
    } catch {
      // The Super Admin can ask the new admin to use "resend verification" on login.
    }
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
    if (code === 'auth/email-already-in-use') {
      throw new Error(
        'Email này đã có tài khoản. Hãy dùng ô "Thêm bằng UID" hoặc gửi email đặt lại mật khẩu.'
      );
    }
    if (code === 'auth/operation-not-allowed') {
      throw new Error(
        'Chưa bật đăng nhập Email/Password trong Firebase Console (Authentication → Sign-in method).'
      );
    }
    if (code === 'auth/weak-password') {
      throw new Error('Mật khẩu quá yếu, hãy dùng mật khẩu dài và khó đoán hơn.');
    }
    throw err instanceof Error ? err : new Error('Không thể tạo tài khoản.');
  } finally {
    try {
      await secondaryAuth.signOut();
    } catch {
      // ignore
    }
  }

  const admin = await addAdminUser(uid, cleanEmail);
  return { admin, verificationSent };
}

export async function removeAdminUser(uid: string): Promise<void> {
  const path = `${ADMINS_COLLECTION}/${uid}`;
  try {
    await deleteDoc(doc(db, ADMINS_COLLECTION, uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ===============================================================
// 1-Hour Per-Machine Trial Tracking (/trials/{machineId})
// ===============================================================
function mapDocToTrial(data: Record<string, unknown>, id: string): TrialRecord {
  const startedAtMs = toMillis(data.startedAt) ?? Date.now();
  const expiresAtMs = toMillis(data.expiresAt) ?? startedAtMs + TRIAL_DURATION_MS;
  return {
    machineId: typeof data.machineId === 'string' ? data.machineId : id,
    cpuLabel: typeof data.cpuLabel === 'string' ? data.cpuLabel : '',
    source: data.source === 'hardware_cpu' ? 'hardware_cpu' : 'browser_fallback',
    startedAtMs,
    expiresAtMs,
    lastSeenAtMs: toMillis(data.lastSeenAt) ?? startedAtMs,
    blocked: Boolean(data.blocked),
    updatedAtMs: toMillis(data.updatedAt) ?? startedAtMs,
  };
}

/** Sends a lightweight presence heartbeat without changing the trial duration or lock state. */
export async function heartbeatTrial(identityInput?: ResolvedMachineIdentity): Promise<void> {
  try {
    const identity = identityInput ?? (await getMachineIdentity());
    const machineId = normalizeMachineId(identity.machineId);
    const ref = doc(db, TRIALS_COLLECTION, machineId);
    await updateDoc(ref, {
      cpuLabel: (identity.cpuLabel || '').slice(0, 120),
      lastSeenAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Presence is best-effort; never interrupt photo editing or export.
  }
}

export async function initOrSyncTrial(
  identityInput?: ResolvedMachineIdentity
): Promise<{ trial: CachedTrialState; online: boolean; identity: ResolvedMachineIdentity }> {
  const identity = identityInput ?? (await getMachineIdentity());
  const machineId = normalizeMachineId(identity.machineId);
  const cpuLabel = (identity.cpuLabel || '').slice(0, 120);
  const ref = doc(db, TRIALS_COLLECTION, machineId);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const record = mapDocToTrial(snap.data() as Record<string, unknown>, snap.id);
      // Heartbeat lastSeenAt (rules block any change to expiresAt/startedAt/blocked)
      let syncedLastSeen = record.lastSeenAtMs;
      try {
        await updateDoc(ref, {
          cpuLabel,
          lastSeenAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        const refreshed = await getDoc(ref);
        if (refreshed.exists()) {
          const freshRec = mapDocToTrial(
            refreshed.data() as Record<string, unknown>,
            refreshed.id
          );
          syncedLastSeen = freshRec.lastSeenAtMs;
        }
      } catch {
        // Ignore non-fatal heartbeat failures
      }
      const serverOffsetMs = syncedLastSeen - Date.now();
      const cached: CachedTrialState = {
        machineId: record.machineId,
        cpuLabel: cpuLabel || record.cpuLabel,
        source: record.source,
        startedAtMs: record.startedAtMs,
        expiresAtMs: record.expiresAtMs,
        blocked: record.blocked,
        lastServerMs: Math.max(syncedLastSeen, Date.now()),
        serverOffsetMs,
      };
      saveCachedTrial(cached);
      return { trial: cached, online: true, identity };
    }

    // Check if local cache already recorded an earlier trial for this exact CPU ID
    // (prevents accidental offline reset if doc was somehow removed while online)
    const nowLocal = Date.now();
    await setDoc(ref, {
      machineId,
      cpuLabel,
      source: identity.source,
      startedAt: serverTimestamp(),
      expiresAt: Timestamp.fromMillis(nowLocal + TRIAL_DURATION_MS),
      lastSeenAt: serverTimestamp(),
      blocked: false,
      updatedAt: serverTimestamp(),
    });

    const createdSnap = await getDoc(ref);
    if (createdSnap.exists()) {
      const record = mapDocToTrial(
        createdSnap.data() as Record<string, unknown>,
        createdSnap.id
      );
      const cached: CachedTrialState = {
        machineId: record.machineId,
        cpuLabel: record.cpuLabel,
        source: record.source,
        startedAtMs: record.startedAtMs,
        expiresAtMs: record.expiresAtMs,
        blocked: record.blocked,
        lastServerMs: record.lastSeenAtMs,
        serverOffsetMs: record.lastSeenAtMs - Date.now(),
      };
      saveCachedTrial(cached);
      return { trial: cached, online: true, identity };
    }
  } catch {
    // Offline fallback: reuse existing cached trial for this exact machineId if present
    const existing = getCachedTrial();
    if (existing && existing.machineId === machineId) {
      bumpHighWaterMarkMs(Date.now());
      return { trial: existing, online: false, identity };
    }
    const localStart = Math.max(Date.now(), getHighWaterMarkMs());
    const localTrial: CachedTrialState = {
      machineId,
      cpuLabel,
      source: identity.source,
      startedAtMs: localStart,
      expiresAtMs: localStart + TRIAL_DURATION_MS,
      blocked: false,
      lastServerMs: localStart,
      serverOffsetMs: 0,
    };
    saveCachedTrial(localTrial);
    return { trial: localTrial, online: false, identity };
  }

  const fallbackStart = Math.max(Date.now(), getHighWaterMarkMs());
  const fallback: CachedTrialState = {
    machineId,
    cpuLabel,
    source: identity.source,
    startedAtMs: fallbackStart,
    expiresAtMs: fallbackStart + TRIAL_DURATION_MS,
    blocked: false,
    lastServerMs: fallbackStart,
    serverOffsetMs: 0,
  };
  saveCachedTrial(fallback);
  return { trial: fallback, online: false, identity };
}

/**
 * Realtime listener for the current machine's trial record (/trials/{machineId}).
 * Updates immediately when Admin blocks, unblocks, extends, or resets the device trial.
 * Never writes back to Firestore inside the snapshot callback.
 */
export function subscribeToTrial(
  machineIdInput: string,
  onUpdate: (trial: CachedTrialState) => void,
  onDeleted?: () => void,
  onError?: (error: Error) => void
): () => void {
  const machineId = normalizeMachineId(machineIdInput);
  if (!isValidMachineId(machineId)) {
    return () => {};
  }

  const path = `${TRIALS_COLLECTION}/${machineId}`;
  const ref = doc(db, TRIALS_COLLECTION, machineId);

  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onDeleted?.();
        return;
      }

      const record = mapDocToTrial(snap.data() as Record<string, unknown>, snap.id);
      const prev = getCachedTrial();
      const sameMachine = prev && prev.machineId === record.machineId;
      const serverOffsetMs = sameMachine ? prev.serverOffsetMs : 0;
      const lastServerMs = Math.max(
        sameMachine ? prev.lastServerMs : 0,
        record.lastSeenAtMs
      );

      const nextCached: CachedTrialState = {
        machineId: record.machineId,
        cpuLabel: record.cpuLabel || (sameMachine ? prev.cpuLabel : ''),
        source: record.source,
        startedAtMs: record.startedAtMs,
        expiresAtMs: record.expiresAtMs,
        blocked: record.blocked,
        lastServerMs,
        serverOffsetMs,
      };
      saveCachedTrial(nextCached);
      onUpdate(nextCached);
    },
    (err) => {
      logFirestoreListenerError(err, OperationType.GET, path);
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  );
}

export async function listAllTrials(maxCount = 200): Promise<TrialRecord[]> {
  const path = TRIALS_COLLECTION;
  try {
    const q = query(
      collection(db, path),
      orderBy('updatedAt', 'desc'),
      limit(Math.min(500, Math.max(1, maxCount)))
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) =>
      mapDocToTrial(d.data() as Record<string, unknown>, d.id)
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function extendTrialHours(
  record: TrialRecord,
  addHours: number
): Promise<TrialRecord> {
  const hours = Math.round(addHours);
  if (!Number.isFinite(hours) || hours === 0) return record;
  const nowMs = Date.now();
  if (hours < 0 && record.expiresAtMs <= nowMs) {
    throw new Error('Thời gian dùng thử của máy này đã hết, không thể trừ thêm.');
  }
  const baseMs = record.expiresAtMs > nowMs ? record.expiresAtMs : nowMs;
  // Subtracting never moves the expiry before "now"; it just ends the trial immediately.
  const nextExpiresAtMs = Math.max(nowMs, baseMs + hours * 60 * 60 * 1000);
  // Adding time unblocks the machine; subtracting leaves the block state untouched.
  const nextBlocked = hours > 0 ? false : record.blocked;
  const path = `${TRIALS_COLLECTION}/${record.machineId}`;
  try {
    await updateDoc(doc(db, TRIALS_COLLECTION, record.machineId), {
      expiresAt: Timestamp.fromMillis(nextExpiresAtMs),
      blocked: nextBlocked,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
  return {
    ...record,
    expiresAtMs: nextExpiresAtMs,
    blocked: nextBlocked,
    updatedAtMs: nowMs,
  };
}

export async function resetTrialOneHour(
  record: TrialRecord
): Promise<TrialRecord> {
  const nowMs = Date.now();
  const nextExpiresAtMs = nowMs + TRIAL_DURATION_MS;
  const path = `${TRIALS_COLLECTION}/${record.machineId}`;
  try {
    await updateDoc(doc(db, TRIALS_COLLECTION, record.machineId), {
      expiresAt: Timestamp.fromMillis(nextExpiresAtMs),
      blocked: false,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
  return {
    ...record,
    expiresAtMs: nextExpiresAtMs,
    blocked: false,
    updatedAtMs: nowMs,
  };
}

export async function setTrialBlocked(
  record: TrialRecord,
  blocked: boolean
): Promise<TrialRecord> {
  const path = `${TRIALS_COLLECTION}/${record.machineId}`;
  try {
    await updateDoc(doc(db, TRIALS_COLLECTION, record.machineId), {
      blocked,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
  return {
    ...record,
    blocked,
    updatedAtMs: Date.now(),
  };
}

export async function deleteTrialRecord(machineId: string): Promise<void> {
  const path = `${TRIALS_COLLECTION}/${machineId}`;
  try {
    await deleteDoc(doc(db, TRIALS_COLLECTION, machineId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
