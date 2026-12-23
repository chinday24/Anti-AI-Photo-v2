/**
 * Per-photo export state, error classification, attempt limits and the error
 * report. Shared by "Lưu về máy" and "Xuất Drive". Holds plain data only: never
 * image bytes, so a failed photo costs a few hundred bytes of RAM.
 */
import type { ExportNamingConfig, PlannedExportPath } from './exportNaming';
import type { ProtectionConfig } from '../types/studio';

export type ExportItemStatus = 'pending' | 'processing' | 'success' | 'failed' | 'retrying';

export type ExportErrorKind =
  | 'network'
  | 'busy'
  | 'server'
  | 'locked'
  | 'memory'
  | 'corrupt'
  | 'unsupported'
  | 'source_missing'
  | 'target_missing'
  | 'logo'
  | 'quota'
  | 'disk_full'
  | 'permission'
  | 'auth'
  | 'unknown';

/** Total tries per photo, first run included. */
export const MAX_EXPORT_ATTEMPTS = 3;
/** Tries allowed inside one run: the try itself + 1 automatic retry. */
const MAX_ATTEMPTS_PER_RUN = 2;

const TRANSIENT = new Set<ExportErrorKind>(['network', 'busy', 'server', 'locked', 'memory']);

export const ERROR_KIND_LABEL: Record<ExportErrorKind, string> = {
  network: 'Kết nối bị gián đoạn',
  busy: 'Google Drive đang giới hạn tần suất',
  server: 'Máy chủ Google Drive tạm lỗi',
  locked: 'File đang bị khoá hoặc không cho ghi',
  memory: 'Thiếu bộ nhớ khi xử lý ảnh',
  corrupt: 'File ảnh bị hỏng',
  unsupported: 'Định dạng không được hỗ trợ',
  source_missing: 'Không tìm thấy file ảnh gốc',
  target_missing: 'Không tìm thấy thư mục đích',
  logo: 'Không tải được logo watermark',
  quota: 'Google Drive đã đầy',
  disk_full: 'Ổ đĩa đã đầy',
  permission: 'Không có quyền ghi',
  auth: 'Phiên đăng nhập Google hết hạn',
  unknown: 'Lỗi xử lý file',
};

export class ExportFailure extends Error {
  kind: ExportErrorKind;
  constructor(kind: ExportErrorKind, message = ERROR_KIND_LABEL[kind]) {
    super(message);
    this.name = 'ExportFailure';
    this.kind = kind;
  }
}

export function isTransientKind(kind: ExportErrorKind): boolean {
  return TRANSIENT.has(kind);
}

/** Remove URLs (they may hold a local access token or a whole data: image). */
function cleanMessage(raw: string): string {
  return raw
    .replace(/(?:data|blob|https?):\S+/gi, '…')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

export function classifyExportError(err: unknown): { kind: ExportErrorKind; message: string } {
  const e = (err ?? {}) as { name?: string; message?: string; status?: number; reason?: string; kind?: ExportErrorKind };
  const name = e.name ?? '';
  const raw = typeof err === 'string' ? err : e.message ?? '';
  const of = (kind: ExportErrorKind) => ({ kind, message: ERROR_KIND_LABEL[kind] });

  if (name === 'ExportFailure' && e.kind) return { kind: e.kind, message: raw };
  if (name === 'DriveAuthError') return of('auth');
  if (name === 'DriveApiError') {
    const status = e.status ?? 0;
    if (e.reason === 'storageQuotaExceeded') return of('quota');
    if (status === 429 || e.reason === 'rateLimitExceeded' || e.reason === 'userRateLimitExceeded') return of('busy');
    if (status >= 500) return of('server');
    if (status === 404) return of('target_missing');
    if (status === 403) return of('permission');
  }

  if (/ENOSPC/.test(raw) || name === 'QuotaExceededError') return of('disk_full');
  if (/EBUSY|EPERM|EACCES/.test(raw)) return of('locked');
  if (/ENOENT/.test(raw)) return of('target_missing');
  if (/chưa được cấp phép/i.test(raw) || name === 'NotAllowedError' || name === 'SecurityError') return of('permission');
  if (/Định dạng không được hỗ trợ/i.test(raw)) return of('unsupported');
  if (/Không tìm thấy file ảnh gốc/i.test(raw)) return of('source_missing');
  if (name === 'NotFoundError') return of('target_missing');
  if (name === 'NoModificationAllowedError' || name === 'NotReadableError' || name === 'InvalidStateError') return of('locked');
  if (/failed to fetch|network|load failed/i.test(raw)) return of('network');

  const detail = cleanMessage(raw);
  return {
    kind: 'unknown',
    message: detail ? `${ERROR_KIND_LABEL.unknown}: ${detail}` : ERROR_KIND_LABEL.unknown,
  };
}

/** Identify a file by its first bytes; the extension can lie. */
export function sniffImageType(head: Uint8Array): 'jpeg' | 'png' | 'webp' | 'other' {
  const ascii = (from: number, to: number) => String.fromCharCode(...head.slice(from, to));
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpeg';
  if (head[0] === 0x89 && ascii(1, 4) === 'PNG') return 'png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  return 'other';
}

/**
 * The image engine reports every load problem the same way. Look at the source
 * once more to tell a missing, empty, unsupported or damaged file apart.
 */
export async function diagnoseRenderError(src: string, err: unknown): Promise<ExportFailure> {
  if (err instanceof ExportFailure) return err;
  const raw = err instanceof Error ? err.message : String(err ?? '');
  if (/canvas/i.test(raw) || (err instanceof Error && err.name === 'RangeError')) {
    return new ExportFailure('memory');
  }
  if (!raw.startsWith('Không thể tải ảnh')) {
    const c = classifyExportError(err);
    return new ExportFailure(c.kind, c.message);
  }
  if (!raw.includes(src)) return new ExportFailure('logo');
  try {
    const res = await fetch(src);
    if (!res.ok) return new ExportFailure('source_missing');
    const blob = await res.blob();
    if (blob.size === 0) return new ExportFailure('corrupt', 'File ảnh rỗng (0 byte)');
    const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
    if (sniffImageType(head) === 'other') {
      return new ExportFailure('unsupported', 'Định dạng không được hỗ trợ (chỉ nhận JPG, PNG, WebP)');
    }
    try {
      (await createImageBitmap(blob)).close();
      return new ExportFailure('memory');
    } catch {
      return new ExportFailure('corrupt');
    }
  } catch {
    return new ExportFailure('source_missing');
  }
}

// ---- Job state -----------------------------------------------------------

export interface ExportItem {
  id: string;
  name: string;
  folder: string;
  size: number;
  status: ExportItemStatus;
  attempts: number;
  /** Last error; kept after a successful retry so the report can show it. */
  errorKind?: ExportErrorKind;
  error?: string;
  /** Folder + name fixed by the first run, so a retry never renumbers files. */
  plan?: PlannedExportPath;
  outPath?: string;
  /** Drive id reserved before the first upload: re-sending cannot duplicate. */
  driveFileId?: string;
}

export interface ExportJobOptions {
  protection: ProtectionConfig;
  skipWatermark: boolean;
  preserveOriginalName: boolean;
  keepOriginalExt?: boolean;
  naming?: ExportNamingConfig;
  albumTitle?: string;
  zipRootName?: string;
  lockViewerDownload?: boolean;
  accountEmail?: string | null;
}

export interface ExportJob {
  target: 'local' | 'drive';
  mode: 'overwrite' | 'copy_to_folder' | 'zip' | 'drive';
  targetName: string;
  album?: { id: string; name: string; webViewLink: string };
  createdAt: number;
  total: number;
  items: ExportItem[];
  /** Successes from before a reload, whose items are no longer kept. */
  priorSuccess: number;
  running: boolean;
  retryRuns: number;
  cancelled: boolean;
  restored: boolean;
  options: ExportJobOptions;
}

interface PhotoLike {
  id: string;
  name: string;
  relativeFolder?: string;
  originalSizeBytes?: number;
}

export function createExportJob(
  init: Pick<ExportJob, 'target' | 'mode' | 'targetName' | 'options'>,
  photos: PhotoLike[]
): ExportJob {
  return {
    ...init,
    createdAt: Date.now(),
    total: photos.length,
    items: photos.map((p) => ({
      id: p.id,
      name: p.name,
      folder: p.relativeFolder?.trim() || '',
      size: p.originalSizeBytes ?? 0,
      status: 'pending',
      attempts: 0,
    })),
    priorSuccess: 0,
    running: true,
    retryRuns: 0,
    cancelled: false,
    restored: false,
  };
}

export type ExportItemEvent =
  | { id: string; type: 'attempt' }
  | { id: string; type: 'success'; outPath?: string }
  | { id: string; type: 'failed'; kind: ExportErrorKind; message: string }
  | { id: string; type: 'released' } // stopped by the user: that try does not count
  | { id: string; type: 'meta'; plan?: PlannedExportPath; driveFileId?: string };

export interface ExportTracker {
  budget: (id: string) => number;
  emit: (event: ExportItemEvent) => void;
  item: (id: string) => ExportItem | undefined;
  /** True when a retry must not write over this path. */
  isProtectedPath: (path: string) => boolean;
}

export function applyExportEvent(item: ExportItem, e: ExportItemEvent): ExportItem {
  // A finished photo is final: nothing may downgrade or re-run it.
  if (item.status === 'success') return item;
  switch (e.type) {
    case 'attempt':
      return { ...item, attempts: item.attempts + 1, status: item.attempts > 0 || item.error ? 'retrying' : 'processing' };
    case 'success':
      return { ...item, status: 'success', outPath: e.outPath };
    case 'failed':
      return { ...item, status: 'failed', errorKind: e.kind, error: e.message };
    case 'released':
      return settleItem({ ...item, attempts: Math.max(0, item.attempts - 1) });
    case 'meta':
      return { ...item, plan: e.plan ?? item.plan, driveFileId: e.driveFileId ?? item.driveFileId };
  }
}

/** Nothing is running any more: resolve half-done states. */
export function settleItem(item: ExportItem): ExportItem {
  if (item.status !== 'processing' && item.status !== 'retrying') return item;
  return { ...item, status: item.error ? 'failed' : 'pending' };
}

export function runBudget(item: ExportItem | undefined): number {
  if (!item) return 1;
  return Math.max(0, Math.min(MAX_ATTEMPTS_PER_RUN, MAX_EXPORT_ATTEMPTS - item.attempts));
}

export function canRetryItem(item: ExportItem): boolean {
  return item.status === 'failed' && item.attempts < MAX_EXPORT_ATTEMPTS;
}

export function retryableItems(job: ExportJob, ids?: string[]): ExportItem[] {
  const only = ids ? new Set(ids) : null;
  return job.items.filter((i) => canRetryItem(i) && (!only || only.has(i.id)));
}

export function countJob(job: ExportJob): { total: number; success: number; failed: number; waiting: number } {
  let success = job.priorSuccess;
  let failed = 0;
  for (const i of job.items) {
    if (i.status === 'success') success += 1;
    // A photo being retried still counts as failed until it succeeds
    else if (i.status === 'failed' || (i.status === 'retrying' && i.error)) failed += 1;
  }
  return { total: job.total, success, failed, waiting: Math.max(0, job.total - success - failed) };
}

/** Find the photo of each item; after a reload, match re-added photos by file. */
export function matchItemsToPhotos<T extends PhotoLike>(
  items: ExportItem[],
  photos: T[]
): { matched: Array<{ item: ExportItem; photo: T }>; missing: ExportItem[] } {
  const byId = new Map(photos.map((p) => [p.id, p]));
  const key = (folder: string, name: string, size: number) => `${folder}|${name}|${size}`.toLowerCase();
  const byFile = new Map<string, T[]>();
  for (const p of photos) {
    const k = key(p.relativeFolder?.trim() || '', p.name, p.originalSizeBytes ?? 0);
    byFile.set(k, [...(byFile.get(k) ?? []), p]);
  }
  const used = new Set<string>();
  const matched: Array<{ item: ExportItem; photo: T }> = [];
  const missing: ExportItem[] = [];
  for (const item of items) {
    const photo =
      byId.get(item.id) ??
      byFile.get(key(item.folder, item.name, item.size))?.find((p) => !used.has(p.id));
    if (photo && !used.has(photo.id)) {
      used.add(photo.id);
      matched.push({ item, photo });
    } else {
      missing.push(item);
    }
  }
  return { matched, missing };
}

// ---- Save / restore ------------------------------------------------------

/** Only unfinished photos are stored; finished ones become a number. */
export function serializeExportJob(job: ExportJob): string {
  return JSON.stringify({
    ...job,
    priorSuccess: countJob(job).success,
    items: job.items.filter((i) => i.status !== 'success'),
  });
}

export function parseExportJob(raw: string | null, target: ExportJob['target']): ExportJob | null {
  if (!raw) return null;
  try {
    const job = JSON.parse(raw) as ExportJob;
    if (!job || job.target !== target || !Array.isArray(job.items) || !job.options?.protection) return null;
    const items = job.items
      .filter((i) => i && typeof i.id === 'string' && typeof i.name === 'string')
      .map((i) => settleItem({ ...i, folder: i.folder || '', size: Number(i.size) || 0, attempts: Number(i.attempts) || 0 }));
    return {
      ...job,
      items,
      total: Number(job.total) || items.length,
      priorSuccess: Number(job.priorSuccess) || 0,
      retryRuns: Number(job.retryRuns) || 0,
      running: false,
      restored: true,
    };
  } catch {
    return null;
  }
}

// ---- Report --------------------------------------------------------------

function csvCell(value: string | number): string {
  let s = String(value);
  // A file name such as "=1+1.jpg" must not run as a formula in Excel
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export function buildErrorReportCsv(job: ExportJob): string {
  const rows = job.items.filter((i) => i.error);
  const lines = [
    ['STT', 'Tên file', 'Thư mục', 'Trạng thái', 'Số lần thử', 'Nhóm lỗi', 'Nguyên nhân'],
    ...rows.map((i, n) => [
      n + 1,
      i.name,
      i.folder,
      i.status === 'success' ? 'Thành công sau khi thử lại' : 'Thất bại',
      i.attempts,
      i.errorKind && isTransientKind(i.errorKind) ? 'Tạm thời' : 'Cần xử lý',
      i.error ?? '',
    ]),
  ];
  return '\uFEFF' + lines.map((l) => l.map(csvCell).join(',')).join('\r\n');
}
