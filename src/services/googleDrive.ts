import type { PhotoItem, ProtectionConfig, WatermarkConfig } from '../types/studio';
import { buildExportFileName, clearImageCaches, exportPhotoBlob } from '../utils/watermarkEngine';
import {
  classifyExportError,
  diagnoseRenderError,
  isTransientKind,
  type ExportTracker,
} from '../utils/exportRetry';

import firebaseConfig from '../../firebase-applet-config.json';

export class DriveAuthError extends Error {
  constructor(message = 'Phiên đăng nhập Google Drive đã hết hạn. Vui lòng đăng nhập lại.') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

export class DriveApiError extends Error {
  status: number;
  reason?: string;
  actionUrl?: string;
  actionLabel?: string;

  constructor(
    message: string,
    options: {
      status: number;
      reason?: string;
      actionUrl?: string;
      actionLabel?: string;
    }
  ) {
    super(message);
    this.name = 'DriveApiError';
    this.status = options.status;
    this.reason = options.reason;
    this.actionUrl = options.actionUrl;
    this.actionLabel = options.actionLabel;
  }
}

export const DEFAULT_DRIVE_ROOT_FOLDER = 'Anti AI Photo - Ảnh Gửi Khách';

export interface DriveTargetFolder {
  id: string;
  name: string;
  webViewLink: string;
}

export function extractDriveFolderId(input: string): string | null {
  const trimmed = input.trim().replace(/^["']|["']$/g, '');
  if (!trimmed) return null;

  // Match /folders/ID patterns (including /drive/u/0/folders/ID, /mobile/folders/ID)
  const folderPathMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
  if (folderPathMatch?.[1]) {
    return folderPathMatch[1];
  }

  // Match ?id=ID or &id=ID patterns (open?id=..., folderview?id=...)
  const queryIdMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (queryIdMatch?.[1]) {
    return queryIdMatch[1];
  }

  // Raw Drive folder ID
  if (/^[a-zA-Z0-9_-]{15,}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

export interface DriveAlbumItem {
  id: string;
  name: string;
  webViewLink: string;
  createdTime?: string;
  shared?: boolean;
  fileCount?: number;
  monthKey?: string;
  locationPath?: string;
  isOrganized?: boolean;
  parents?: string[];
  failedCount?: number;
  failedFiles?: string[];
  cancelled?: boolean;
}

export interface DriveExportProgress {
  current: number;
  total: number;
  label: string;
  speedPerMin?: number;
  etaSeconds?: number;
  failedCount?: number;
}

interface GoogleApiErrorPayload {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    errors?: Array<{
      reason?: string;
      message?: string;
      domain?: string;
    }>;
  };
}

async function handleDriveResponse<T>(res: Response): Promise<T> {
  if (res.status === 401) {
    throw new DriveAuthError();
  }
  if (!res.ok) {
    let detail = '';
    let reason = '';
    try {
      const json = (await res.json()) as GoogleApiErrorPayload;
      detail = json?.error?.message ?? '';
      reason = json?.error?.errors?.[0]?.reason ?? json?.error?.status ?? '';
    } catch {
      detail = await res.text().catch(() => '');
    }

    const lowerDetail = detail.toLowerCase();
    if (
      res.status === 403 &&
      (reason === 'accessNotConfigured' ||
        lowerDetail.includes('has not been used in project') ||
        lowerDetail.includes('google drive api has not been enabled') ||
        lowerDetail.includes('is disabled'))
    ) {
      throw new DriveApiError(
        `Google Drive API chưa được bật trên Google Cloud project (${firebaseConfig.projectId}). Hãy bật Google Drive API rồi quay lại kết nối lại.`,
        {
          status: res.status,
          reason: reason || 'accessNotConfigured',
          actionUrl: `https://console.cloud.google.com/apis/library/drive.googleapis.com?project=${firebaseConfig.projectId}`,
          actionLabel: 'Bật Google Drive API',
        }
      );
    }

    if (
      res.status === 403 &&
      (reason === 'insufficientPermissions' ||
        reason === 'insufficientFilePermissions' ||
        reason === 'PERMISSION_DENIED' ||
        lowerDetail.includes('insufficient authentication scopes'))
    ) {
      throw new DriveAuthError(
        'Tài khoản chưa cấp quyền Google Drive cho ứng dụng. Vui lòng bấm Đăng nhập lại và đánh dấu đồng ý quyền truy cập Drive.'
      );
    }

    if (res.status === 403 && reason === 'storageQuotaExceeded') {
      throw new DriveApiError(
        'Bộ nhớ Google Drive của bạn đã đầy. Hãy giải phóng dung lượng rồi thử lại.',
        { status: res.status, reason }
      );
    }

    if (
      res.status === 403 &&
      (reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded')
    ) {
      throw new DriveApiError(
        'Google Drive đang giới hạn tần suất yêu cầu. Vui lòng chờ vài giây rồi thử lại.',
        { status: res.status, reason }
      );
    }

    throw new DriveApiError(detail || `Lỗi Google Drive (${res.status})`, {
      status: res.status,
      reason: reason || undefined,
    });
  }
  if (res.status === 204) {
    return {} as T;
  }
  return (await res.json()) as T;
}

export interface DriveStorageQuota {
  /** null = unlimited plan */
  limit: number | null;
  /** Everything counted by Google: Drive + Gmail + Photos */
  usage: number;
  trash: number;
}

export async function fetchDriveStorageQuota(accessToken: string): Promise<DriveStorageQuota> {
  const res = await fetch('https://www.googleapis.com/drive/v3/about?fields=storageQuota', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const { storageQuota: q } = await handleDriveResponse<{
    storageQuota?: { limit?: string; usage?: string; usageInDriveTrash?: string };
  }>(res);
  if (!q) throw new Error('Google Drive không trả về thông tin dung lượng.');
  return {
    limit: q.limit ? Number(q.limit) : null,
    usage: Number(q.usage) || 0,
    trash: Number(q.usageInDriveTrash) || 0,
  };
}

/**
 * Reserve file ids up front. Uploading twice with the same id cannot create a
 * second file: Drive answers 409 when the first upload did arrive.
 */
async function reserveDriveFileIds(
  getToken: () => Promise<string | null>,
  count: number,
  abortSignal?: AbortSignal
): Promise<string[]> {
  const ids: string[] = [];
  while (ids.length < count) {
    const size = Math.min(1000, count - ids.length);
    const chunk = await withDriveRetry(async () => {
      const token = await getToken();
      if (!token) throw new DriveAuthError();
      const res = await fetch(
        `https://www.googleapis.com/drive/v3/files/generateIds?count=${size}&space=drive`,
        { headers: { Authorization: `Bearer ${token}` }, signal: abortSignal }
      );
      return handleDriveResponse<{ ids?: string[] }>(res);
    }, abortSignal);
    if (!chunk.ids?.length) break;
    ids.push(...chunk.ids);
  }
  return ids;
}

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function getDateParts(date: Date): { monthKey: string; datePrefix: string } {
  const yyyy = String(date.getFullYear());
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return {
    monthKey: `${yyyy}-${mm}`,
    datePrefix: `${yyyy}-${mm}-${dd}`,
  };
}

function sanitizeFolderSegment(name: string, fallback: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned || fallback;
}

export async function verifyDriveFolderById(
  accessToken: string,
  folderId: string
): Promise<DriveTargetFolder> {
  const cleanId = extractDriveFolderId(folderId) ?? folderId.trim();
  if (!cleanId) {
    throw new DriveApiError('Link hoặc ID thư mục Google Drive không hợp lệ.', {
      status: 400,
    });
  }
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(cleanId)}?fields=id,name,mimeType,trashed,webViewLink,capabilities(canAddChildren)&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (res.status === 404) {
    throw new DriveApiError(
      'Không tìm thấy thư mục này hoặc tài khoản Google của bạn chưa có quyền truy cập.',
      { status: 404 }
    );
  }
  const meta = await handleDriveResponse<{
    id: string;
    name: string;
    mimeType?: string;
    trashed?: boolean;
    webViewLink?: string;
    capabilities?: { canAddChildren?: boolean };
  }>(res);

  if (meta.trashed) {
    throw new DriveApiError(
      'Thư mục này đang nằm trong Thùng rác Google Drive. Hãy khôi phục hoặc chọn thư mục khác.',
      { status: 400 }
    );
  }
  if (meta.mimeType !== 'application/vnd.google-apps.folder') {
    throw new DriveApiError(
      'Link bạn dán không phải là thư mục Google Drive. Hãy copy link của thư mục muốn lưu ảnh.',
      { status: 400 }
    );
  }
  if (meta.capabilities && meta.capabilities.canAddChildren === false) {
    throw new DriveApiError(
      'Tài khoản Google này chỉ có quyền xem thư mục, chưa có quyền tải ảnh lên (cần quyền Người chỉnh sửa).',
      { status: 403 }
    );
  }

  return {
    id: meta.id,
    name: meta.name,
    webViewLink:
      meta.webViewLink || `https://drive.google.com/drive/folders/${meta.id}`,
  };
}

export async function listDriveFolders(
  accessToken: string,
  parentId = 'root'
): Promise<DriveTargetFolder[]> {
  const escapedParent = escapeDriveQueryValue(parentId || 'root');
  const q = encodeURIComponent(
    `'${escapedParent}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`
  );
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=name&pageSize=100&fields=files(id,name,webViewLink)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const data = await handleDriveResponse<{
    files?: Array<{ id: string; name: string; webViewLink?: string }>;
  }>(res);
  return (data.files ?? []).map((f) => ({
    id: f.id,
    name: f.name,
    webViewLink:
      f.webViewLink || `https://drive.google.com/drive/folders/${f.id}`,
  }));
}

export async function createDriveSubfolder(
  accessToken: string,
  parentId: string,
  name: string
): Promise<DriveTargetFolder> {
  const cleanName = sanitizeFolderSegment(name, 'Thư mục mới');
  const body: Record<string, unknown> = {
    name: cleanName,
    mimeType: 'application/vnd.google-apps.folder',
    ...(parentId && parentId !== 'root' ? { parents: [parentId] } : {}),
  };
  const createRes = await fetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink&supportsAllDrives=true',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  );
  const created = await handleDriveResponse<{
    id: string;
    name: string;
    webViewLink?: string;
  }>(createRes);
  return {
    id: created.id,
    name: created.name,
    webViewLink:
      created.webViewLink ||
      `https://drive.google.com/drive/folders/${created.id}`,
  };
}

export async function ensureDriveRootFolder(
  accessToken: string,
  rootFolderName: string
): Promise<{ id: string; name: string }> {
  const cleanName = sanitizeFolderSegment(rootFolderName, DEFAULT_DRIVE_ROOT_FOLDER);
  const escaped = escapeDriveQueryValue(cleanName);
  const q = encodeURIComponent(
    `mimeType='application/vnd.google-apps.folder' and trashed=false and appProperties has { key='anban_root' and value='true' } and name='${escaped}'`
  );
  const listRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=1&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const listData = await handleDriveResponse<{
    files?: Array<{ id: string; name: string }>;
  }>(listRes);

  if (listData.files && listData.files.length > 0) {
    return listData.files[0];
  }

  const createRes = await fetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name&supportsAllDrives=true',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: cleanName,
        mimeType: 'application/vnd.google-apps.folder',
        appProperties: {
          anban_root: 'true',
        },
      }),
    }
  );
  return handleDriveResponse<{ id: string; name: string }>(createRes);
}

async function ensureMonthFolder(
  accessToken: string,
  rootFolderId: string,
  monthKey: string
): Promise<{ id: string; name: string }> {
  const escapedMonth = escapeDriveQueryValue(monthKey);
  const q = encodeURIComponent(
    `'${escapeDriveQueryValue(rootFolderId)}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false and (name='${escapedMonth}' or appProperties has { key='anban_month_key' and value='${escapedMonth}' })`
  );
  const listRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=1&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const listData = await handleDriveResponse<{
    files?: Array<{ id: string; name: string }>;
  }>(listRes);

  if (listData.files && listData.files.length > 0) {
    return listData.files[0];
  }

  const createRes = await fetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name&supportsAllDrives=true',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: monthKey,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [rootFolderId],
        appProperties: {
          anban_month: 'true',
          anban_month_key: monthKey,
        },
      }),
    }
  );
  return handleDriveResponse<{ id: string; name: string }>(createRes);
}

export async function createProtectedFolder(
  accessToken: string,
  folderName: string,
  sharePublic: boolean,
  options?: {
    parentId?: string;
    monthKey?: string;
    locationPath?: string;
  }
): Promise<{ id: string; webViewLink: string; name: string }> {
  const body: Record<string, unknown> = {
    name: sanitizeFolderSegment(folderName, 'Bộ ảnh xem trước'),
    mimeType: 'application/vnd.google-apps.folder',
    appProperties: {
      anban_album: 'true',
      ...(options?.monthKey ? { anban_month_key: options.monthKey } : {}),
      ...(options?.locationPath ? { anban_location: options.locationPath } : {}),
    },
  };
  if (options?.parentId) {
    body.parents = [options.parentId];
  }

  const createRes = await fetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink&supportsAllDrives=true',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  );
  const folder = await handleDriveResponse<{
    id: string;
    name: string;
    webViewLink?: string;
  }>(createRes);

  if (sharePublic) {
    try {
      await setFolderPublicShare(accessToken, folder.id);
    } catch {
      // Shared Drives or workspace policies may restrict anyone-with-link sharing; keep upload working
    }
  }

  return {
    id: folder.id,
    name: folder.name,
    webViewLink:
      folder.webViewLink || `https://drive.google.com/drive/folders/${folder.id}`,
  };
}

export async function setFolderPublicShare(
  accessToken: string,
  folderId: string
): Promise<void> {
  const permRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}/permissions?supportsAllDrives=true`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        role: 'reader',
        type: 'anyone',
        allowFileDiscovery: false,
      }),
    }
  );
  await handleDriveResponse(permRes);
}

// Drive limits each appProperties entry (key + value) to 124 bytes of UTF-8.
// Trim by bytes without splitting a character; optionally keep the extension.
function truncateUtf8(value: string, maxBytes: number, keepExt = false): string {
  const enc = new TextEncoder();
  if (enc.encode(value).length <= maxBytes) return value;
  const extMatch = keepExt ? value.match(/\.[A-Za-z0-9]{1,5}$/) : null;
  const ext = extMatch ? extMatch[0] : '';
  const stem = ext ? value.slice(0, -ext.length) : value;
  const budget = maxBytes - enc.encode(ext).length;
  let out = '';
  let used = 0;
  for (const ch of stem) {
    const size = enc.encode(ch).length;
    if (used + size > budget) break;
    out += ch;
    used += size;
  }
  return out + ext;
}

export async function uploadProtectedImage(
  accessToken: string,
  folderId: string,
  fileName: string,
  blob: Blob,
  lockDownloadAndPrint: boolean,
  origin?: { code?: string; originalName?: string },
  fileId?: string
): Promise<{ id: string; name: string; webViewLink?: string }> {
  // Remember the internal code + the real original file name on the Drive file
  // itself so the gallery can show them after reload / folder switch, even when
  // the uploaded file name had to be sanitized.
  const appProperties: Record<string, string> = {};
  if (origin?.code) {
    appProperties.anban_code = truncateUtf8(origin.code, 60);
  }
  if (origin?.originalName) {
    appProperties.anban_original_name = truncateUtf8(origin.originalName, 100, true);
  }
  const metadata: Record<string, unknown> = {
    name: fileName,
    parents: [folderId],
    copyRequiresWriterPermission: lockDownloadAndPrint,
  };
  if (Object.keys(appProperties).length > 0) {
    metadata.appProperties = appProperties;
  }
  if (fileId) {
    metadata.id = fileId;
  }

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  form.append('file', blob, fileName);

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink&supportsAllDrives=true',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      body: form,
    }
  );

  return handleDriveResponse<{ id: string; name: string; webViewLink?: string }>(res);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableDriveError(err: unknown): boolean {
  if (err instanceof DriveAuthError) return false;
  if (err instanceof DriveApiError) {
    if (err.status === 429 || err.status >= 500) return true;
    if (
      err.reason === 'rateLimitExceeded' ||
      err.reason === 'userRateLimitExceeded'
    ) {
      return true;
    }
    return false;
  }
  return err instanceof TypeError;
}

async function withDriveRetry<T>(
  task: () => Promise<T>,
  abortSignal?: AbortSignal,
  maxRetries = 4,
  onRetry?: () => void
): Promise<T> {
  let attempt = 0;
  while (true) {
    if (abortSignal?.aborted) {
      throw new DOMException('Export cancelled', 'AbortError');
    }
    try {
      return await task();
    } catch (err) {
      if (abortSignal?.aborted || !isRetryableDriveError(err) || attempt >= maxRetries) {
        throw err;
      }
      const delayMs = Math.min(8000, 500 * Math.pow(2, attempt)) + Math.random() * 250;
      await sleep(delayMs);
      attempt += 1;
      onRetry?.();
    }
  }
}

async function ensureSubfolderPath(
  getToken: () => Promise<string | null>,
  rootFolderId: string,
  relativeFolder: string,
  promiseCache: Map<string, Promise<string>>,
  abortSignal?: AbortSignal
): Promise<string> {
  const clean = relativeFolder
    .split('/')
    .map((seg) => seg.trim())
    .filter(Boolean);
  if (clean.length === 0) return rootFolderId;

  let parentId = rootFolderId;
  let currentPath = '';

  for (const segment of clean) {
    currentPath = currentPath ? `${currentPath}/${segment}` : segment;
    let folderPromise = promiseCache.get(currentPath);
    if (!folderPromise) {
      const capturedParentId = parentId;
      const capturedSegment = segment;
      folderPromise = withDriveRetry(async () => {
        const token = await getToken();
        if (!token) throw new DriveAuthError();
        const escapedName = escapeDriveQueryValue(capturedSegment);
        const q = encodeURIComponent(
          `'${capturedParentId}' in parents and name='${escapedName}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
        );
        const listRes = await fetch(
          `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=1&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
          {
            headers: { Authorization: `Bearer ${token}` },
            signal: abortSignal,
          }
        );
        const listData = await handleDriveResponse<{
          files?: Array<{ id: string; name: string }>;
        }>(listRes);

        if (listData.files && listData.files.length > 0) {
          return listData.files[0].id;
        }

        const createRes = await fetch(
          'https://www.googleapis.com/drive/v3/files?fields=id,name&supportsAllDrives=true',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              name: capturedSegment,
              mimeType: 'application/vnd.google-apps.folder',
              parents: [capturedParentId],
              appProperties: {
                anban_subfolder: 'true',
              },
            }),
            signal: abortSignal,
          }
        );
        const created = await handleDriveResponse<{ id: string; name: string }>(
          createRes
        );
        return created.id;
      }, abortSignal);

      // Remove failed promise so later retries can recover
      folderPromise.catch(() => {
        promiseCache.delete(currentPath);
      });
      promiseCache.set(currentPath, folderPromise);
    }

    parentId = await folderPromise;
  }

  return parentId;
}

async function runConcurrentBatchUpload(options: {
  initialToken: string;
  getToken?: () => Promise<string | null>;
  rootFolderId: string;
  photos: PhotoItem[];
  watermark: WatermarkConfig;
  protection: ProtectionConfig;
  lockViewerDownload: boolean;
  concurrency?: number;
  preserveOriginalNames?: boolean;
  skipWatermark?: boolean;
  abortSignal?: AbortSignal;
  onProgress?: (progress: DriveExportProgress) => void;
  tracker?: ExportTracker;
}): Promise<{
  uploadedCount: number;
  failedCount: number;
  failedFiles: string[];
  cancelled: boolean;
}> {
  const {
    initialToken,
    getToken,
    rootFolderId,
    photos,
    watermark,
    protection,
    lockViewerDownload,
    concurrency = 4,
    preserveOriginalNames = false,
    skipWatermark = false,
    abortSignal,
    onProgress,
    tracker,
  } = options;

  const resolveToken = async () => {
    if (getToken) {
      const fresh = await getToken();
      if (fresh) return fresh;
    }
    return initialToken;
  };

  const workerCount = Math.max(1, Math.min(6, concurrency, photos.length || 1));
  const subfolderPromises = new Map<string, Promise<string>>();
  const failedFiles: string[] = [];
  let nextIndex = 0;
  let completed = 0;
  let uploadedCount = 0;
  let authFatalError: DriveAuthError | null = null;
  // Tracked runs also stop early when Drive is full: every next photo would fail too
  let fatalError: unknown = null;
  const settled = new Set<string>();
  const failPhoto = (photo: PhotoItem, err: unknown) => {
    settled.add(photo.id);
    failedFiles.push(`${photo.code} (${photo.name})`);
    tracker?.emit({ id: photo.id, type: 'failed', ...classifyExportError(err) });
  };
  let lastReportTs = 0;
  const startedAt = Date.now();

  const report = (label: string, force = false) => {
    if (!onProgress) return;
    const now = Date.now();
    if (!force && now - lastReportTs < 120 && completed < photos.length) {
      return;
    }
    lastReportTs = now;
    const elapsedSec = Math.max(0.5, (now - startedAt) / 1000);
    const speedPerMin = completed > 0 ? Math.round((completed / elapsedSec) * 60) : undefined;
    const remaining = Math.max(0, photos.length - completed);
    const etaSeconds =
      speedPerMin && speedPerMin > 0
        ? Math.ceil((remaining / speedPerMin) * 60)
        : undefined;
    onProgress({
      current: completed,
      total: photos.length,
      label,
      speedPerMin,
      etaSeconds,
      failedCount: failedFiles.length,
    });
  };

  if (tracker) {
    const need = photos.filter((p) => !tracker.item(p.id)?.driveFileId);
    try {
      const ids = await reserveDriveFileIds(resolveToken, need.length, abortSignal);
      need.forEach((p, i) => {
        if (ids[i]) tracker.emit({ id: p.id, type: 'meta', driveFileId: ids[i] });
      });
    } catch (err) {
      // Nothing was uploaded yet, so stopping here is safe. If Drive only refuses
      // to reserve ids, go on without them (and without automatic re-sending).
      const refused = err instanceof DriveApiError && !isTransientKind(classifyExportError(err).kind);
      if (!refused && !abortSignal?.aborted) fatalError = err;
    }
  }

  const worker = async () => {
    while (true) {
      if (abortSignal?.aborted || authFatalError || fatalError) return;
      const idx = nextIndex++;
      if (idx >= photos.length) return;

      const photo = photos[idx];
      const subPath = photo.relativeFolder?.trim() || '';
      const budget = tracker ? Math.max(1, tracker.budget(photo.id)) : 1;
      let used = 1;
      const countRetry = () => {
        used += 1;
        tracker?.emit({ id: photo.id, type: 'attempt' });
      };

      try {
        tracker?.emit({ id: photo.id, type: 'attempt' });
        const targetFolderId = subPath
          ? await ensureSubfolderPath(
              resolveToken,
              rootFolderId,
              subPath,
              subfolderPromises,
              abortSignal
            )
          : rootFolderId;

        if (abortSignal?.aborted || authFatalError || fatalError) {
          tracker?.emit({ id: photo.id, type: 'released' });
          return;
        }

        const render = () =>
          exportPhotoBlob(photo, watermark, protection, { skipWatermark, fastFaces: true }).catch(async (err) => {
            throw await diagnoseRenderError(photo.src, err);
          });
        const { blob, ext } = await render().catch((err) => {
          if (used >= budget || !isTransientKind(classifyExportError(err).kind)) throw err;
          countRetry();
          return render();
        });
        const fileName = buildExportFileName(photo, ext, {
          preserveOriginalName: preserveOriginalNames,
        });

        const fileId = tracker?.item(photo.id)?.driveFileId;
        const maxRetries = tracker ? (fileId ? budget - used : 0) : undefined;
        await withDriveRetry(async () => {
          const token = await resolveToken();
          if (!token) throw new DriveAuthError();
          try {
            await uploadProtectedImage(
              token,
              targetFolderId,
              fileName,
              blob,
              lockViewerDownload,
              { code: photo.code, originalName: photo.name },
              fileId
            );
          } catch (err) {
            // This id already exists: an earlier try did reach Drive
            if (fileId && err instanceof DriveApiError && err.status === 409) return;
            throw err;
          }
        }, abortSignal, maxRetries, countRetry);

        uploadedCount += 1;
        settled.add(photo.id);
        tracker?.emit({ id: photo.id, type: 'success' });
      } catch (err) {
        if (abortSignal?.aborted) {
          tracker?.emit({ id: photo.id, type: 'released' });
          return;
        }
        if (err instanceof DriveAuthError) {
          authFatalError = err;
          if (tracker) failPhoto(photo, err);
          return;
        }
        failPhoto(photo, err);
        if (tracker && classifyExportError(err).kind === 'quota') fatalError = err;
      } finally {
        completed += 1;
        report(
          subPath
            ? `Đang xử lý ${photo.code} → /${subPath}`
            : `Đang xử lý ${photo.code} (${workerCount} luồng song song)`
        );
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  if (tracker) {
    // Keep what was uploaded; photos never reached can be retried later
    const stopError = authFatalError ?? fatalError;
    if (stopError) {
      for (const photo of photos) {
        if (!settled.has(photo.id)) failPhoto(photo, stopError);
      }
    }
    clearImageCaches();
  } else if (authFatalError) {
    throw authFatalError;
  }

  report(
    abortSignal?.aborted
      ? `Đã dừng ở ${completed}/${photos.length} ảnh`
      : `Hoàn tất ${uploadedCount}/${photos.length} ảnh`,
    true
  );

  return {
    uploadedCount,
    failedCount: failedFiles.length,
    failedFiles,
    cancelled: Boolean(abortSignal?.aborted),
  };
}

export async function exportAlbumToDrive(options: {
  accessToken: string;
  getToken?: () => Promise<string | null>;
  albumTitle: string;
  rootFolderName?: string;
  targetRootFolder?: DriveTargetFolder | null;
  groupByMonth?: boolean;
  photos: PhotoItem[];
  watermark: WatermarkConfig;
  protection: ProtectionConfig;
  sharePublic: boolean;
  lockViewerDownload: boolean;
  concurrency?: number;
  preserveOriginalNames?: boolean;
  skipWatermark?: boolean;
  abortSignal?: AbortSignal;
  onProgress?: (progress: DriveExportProgress) => void;
  tracker?: ExportTracker;
  onAlbumReady?: (album: DriveTargetFolder) => void;
}): Promise<DriveAlbumItem> {
  const {
    accessToken,
    getToken,
    albumTitle,
    rootFolderName = DEFAULT_DRIVE_ROOT_FOLDER,
    targetRootFolder = null,
    groupByMonth = true,
    photos,
    watermark,
    protection,
    sharePublic,
    lockViewerDownload,
    concurrency = 4,
    preserveOriginalNames = false,
    skipWatermark = false,
    abortSignal,
    onProgress,
  } = options;

  const now = new Date();
  const { monthKey, datePrefix } = getDateParts(now);
  const cleanRootName = targetRootFolder?.name?.trim()
    ? targetRootFolder.name.trim()
    : sanitizeFolderSegment(rootFolderName, DEFAULT_DRIVE_ROOT_FOLDER);

  onProgress?.({
    current: 0,
    total: photos.length,
    label: groupByMonth
      ? `Đang chuẩn bị ${cleanRootName} / ${monthKey}...`
      : `Đang chuẩn bị thư mục ${cleanRootName}...`,
  });

  const rootFolder = targetRootFolder
    ? { id: targetRootFolder.id, name: targetRootFolder.name }
    : await ensureDriveRootFolder(accessToken, cleanRootName);
  let targetParentId = rootFolder.id;
  let locationPath = rootFolder.name;

  if (groupByMonth) {
    const monthFolder = await ensureMonthFolder(
      accessToken,
      rootFolder.id,
      monthKey
    );
    targetParentId = monthFolder.id;
    locationPath = `${rootFolder.name} / ${monthFolder.name}`;
  }

  const cleanAlbumTitle = sanitizeFolderSegment(albumTitle, 'Bộ ảnh xem trước');
  const folderName = `${datePrefix} · ${cleanAlbumTitle}`;

  onProgress?.({
    current: 0,
    total: photos.length,
    label: `Đang tạo thư mục "${folderName}"...`,
  });

  const folder = await createProtectedFolder(
    accessToken,
    folderName,
    sharePublic,
    {
      parentId: targetParentId,
      monthKey,
      locationPath,
    }
  );
  options.onAlbumReady?.({
    id: folder.id,
    name: folder.name,
    webViewLink: folder.webViewLink,
  });

  const batchResult = await runConcurrentBatchUpload({
    tracker: options.tracker,
    initialToken: accessToken,
    getToken,
    rootFolderId: folder.id,
    photos,
    watermark,
    protection,
    lockViewerDownload,
    concurrency,
    preserveOriginalNames,
    skipWatermark,
    abortSignal,
    onProgress,
  });

  return {
    id: folder.id,
    name: folder.name,
    webViewLink: folder.webViewLink,
    createdTime: now.toISOString(),
    shared: sharePublic,
    fileCount: batchResult.uploadedCount,
    monthKey,
    locationPath,
    isOrganized: true,
    parents: [targetParentId],
    failedCount: batchResult.failedCount,
    failedFiles: batchResult.failedFiles,
    cancelled: batchResult.cancelled,
  };
}

export async function listExportedAlbums(
  accessToken: string
): Promise<DriveAlbumItem[]> {
  const q = encodeURIComponent(
    "mimeType='application/vnd.google-apps.folder' and appProperties has { key='anban_album' and value='true' } and trashed=false"
  );
  const fields = encodeURIComponent(
    'nextPageToken,files(id,name,webViewLink,createdTime,shared,parents,appProperties)'
  );
  const allFolders: Array<{
    id: string;
    name: string;
    webViewLink?: string;
    createdTime?: string;
    shared?: boolean;
    parents?: string[];
    appProperties?: Record<string, string>;
  }> = [];
  let pageToken: string | undefined;
  let pages = 0;
  do {
    const tokenParam = pageToken
      ? `&pageToken=${encodeURIComponent(pageToken)}`
      : '';
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=createdTime%20desc&pageSize=100&fields=${fields}${tokenParam}`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    const data = await handleDriveResponse<{
      nextPageToken?: string;
      files?: typeof allFolders;
    }>(res);
    allFolders.push(...(data.files ?? []));
    pageToken = data.nextPageToken;
    pages += 1;
  } while (pageToken && pages < 100);

  return allFolders.map((f) => {
    const locationPath = f.appProperties?.anban_location;
    const monthKey =
      f.appProperties?.anban_month_key ||
      (f.createdTime ? f.createdTime.slice(0, 7) : undefined);
    return {
      id: f.id,
      name: f.name,
      webViewLink:
        f.webViewLink || `https://drive.google.com/drive/folders/${f.id}`,
      createdTime: f.createdTime,
      shared: Boolean(f.shared),
      monthKey,
      locationPath,
      isOrganized: Boolean(locationPath),
      parents: f.parents,
    };
  });
}

export async function organizeExistingAlbums(options: {
  accessToken: string;
  albums: DriveAlbumItem[];
  rootFolderName?: string;
  targetRootFolder?: DriveTargetFolder | null;
  groupByMonth?: boolean;
  onProgress?: (current: number, total: number) => void;
}): Promise<number> {
  const {
    accessToken,
    albums,
    rootFolderName = DEFAULT_DRIVE_ROOT_FOLDER,
    targetRootFolder = null,
    groupByMonth = true,
    onProgress,
  } = options;

  const targets = albums.filter((a) => !a.isOrganized);
  if (targets.length === 0) return 0;

  const rootFolder = targetRootFolder
    ? { id: targetRootFolder.id, name: targetRootFolder.name }
    : await ensureDriveRootFolder(accessToken, rootFolderName);
  const monthCache = new Map<string, { id: string; name: string }>();

  for (let i = 0; i < targets.length; i++) {
    const album = targets[i];
    onProgress?.(i + 1, targets.length);

    const createdDate = album.createdTime ? new Date(album.createdTime) : new Date();
    const { monthKey } = getDateParts(createdDate);

    let destParentId = rootFolder.id;
    let locationPath = rootFolder.name;

    if (groupByMonth) {
      let monthFolder = monthCache.get(monthKey);
      if (!monthFolder) {
        monthFolder = await ensureMonthFolder(
          accessToken,
          rootFolder.id,
          monthKey
        );
        monthCache.set(monthKey, monthFolder);
      }
      destParentId = monthFolder.id;
      locationPath = `${rootFolder.name} / ${monthFolder.name}`;
    }

    const removeParents = (album.parents ?? [])
      .filter((pid) => pid && pid !== destParentId)
      .join(',');
    const params = new URLSearchParams({
      addParents: destParentId,
      fields: 'id,parents',
    });
    if (removeParents) {
      params.set('removeParents', removeParents);
    }

    const moveRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(album.id)}?${params.toString()}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          appProperties: {
            anban_album: 'true',
            anban_month_key: monthKey,
            anban_location: locationPath,
          },
        }),
      }
    );
    await handleDriveResponse(moveRes);
  }

  return targets.length;
}

async function cleanupEmptyMonthFolder(
  accessToken: string,
  parentId: string
): Promise<void> {
  try {
    const metaRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(parentId)}?fields=id,mimeType,appProperties`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!metaRes.ok) return;
    const meta = (await metaRes.json()) as {
      id: string;
      mimeType?: string;
      appProperties?: Record<string, string>;
    };
    if (
      meta.mimeType !== 'application/vnd.google-apps.folder' ||
      meta.appProperties?.anban_month !== 'true'
    ) {
      return;
    }

    const q = encodeURIComponent(`'${parentId}' in parents and trashed=false`);
    const childrenRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=1&fields=files(id)`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!childrenRes.ok) return;
    const children = (await childrenRes.json()) as {
      files?: Array<{ id: string }>;
    };
    if (!children.files || children.files.length === 0) {
      await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(parentId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
    }
  } catch {
    // Non-critical housekeeping
  }
}

export async function deleteDriveFolder(
  accessToken: string,
  folderId: string
): Promise<void> {
  // Fetch parent before deleting so we can remove empty month folder afterward
  let parentIds: string[] = [];
  try {
    const metaRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}?fields=parents`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (metaRes.status === 404) {
      // Already deleted manually in Drive — treat as removed from history
      return;
    }
    if (metaRes.ok) {
      const meta = (await metaRes.json()) as { parents?: string[] };
      parentIds = meta.parents ?? [];
    }
  } catch {
    // Proceed with permanent delete regardless
  }

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (res.status === 404) {
    return;
  }
  await handleDriveResponse(res);

  for (const pid of parentIds) {
    await cleanupEmptyMonthFolder(accessToken, pid);
  }
}

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  createdTime?: string;
  thumbnailLink?: string;
  webViewLink: string;
  copyRequiresWriterPermission: boolean;
  /** Internal code (e.g. AB-2608). */
  code?: string;
  /** Original file name before upload (e.g. DSC_0001.jpg). */
  originalName?: string;
}

// Files uploaded before original names were stored in appProperties are named
// `<CODE>_<sanitized-original>.<ext>`; recover what we can from that pattern.
function deriveCodeAndOriginal(
  driveName: string
): { code?: string; originalName?: string } {
  const m = driveName.match(/^([A-Za-z]+-\d+)_(.+)$/);
  if (!m) return {};
  return { code: m[1], originalName: m[2] };
}

export async function listFilesInFolder(
  accessToken: string,
  folderId: string
): Promise<DriveFileItem[]> {
  const q = encodeURIComponent(
    `'${folderId}' in parents and trashed=false`
  );
  const fields = encodeURIComponent(
    'nextPageToken,files(id,name,mimeType,size,createdTime,thumbnailLink,webViewLink,copyRequiresWriterPermission,appProperties)'
  );
  const allFiles: Array<{
    id: string;
    name: string;
    mimeType: string;
    size?: string;
    createdTime?: string;
    thumbnailLink?: string;
    webViewLink?: string;
    copyRequiresWriterPermission?: boolean;
    appProperties?: Record<string, string>;
  }> = [];
  let pageToken: string | undefined;
  let pages = 0;
  do {
    const tokenParam = pageToken
      ? `&pageToken=${encodeURIComponent(pageToken)}`
      : '';
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=createdTime%20desc&pageSize=100&fields=${fields}${tokenParam}`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    const data = await handleDriveResponse<{
      nextPageToken?: string;
      files?: typeof allFiles;
    }>(res);
    allFiles.push(...(data.files ?? []));
    pageToken = data.nextPageToken;
    pages += 1;
  } while (pageToken && pages < 100);

  return allFiles.map((f) => {
    const derived =
      f.mimeType === 'application/vnd.google-apps.folder'
        ? {}
        : deriveCodeAndOriginal(f.name);
    const storedCode = f.appProperties?.anban_code;
    const storedOriginal = f.appProperties?.anban_original_name;
    return {
      id: f.id,
      name: f.name,
      mimeType: f.mimeType,
      sizeBytes: f.size ? parseInt(f.size, 10) || 0 : 0,
      createdTime: f.createdTime,
      thumbnailLink: f.thumbnailLink,
      webViewLink:
        f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`,
      copyRequiresWriterPermission: Boolean(f.copyRequiresWriterPermission),
      code: storedCode || derived.code,
      originalName: storedOriginal || derived.originalName,
    };
  });
}

export async function deleteDriveFile(
  accessToken: string,
  fileId: string
): Promise<void> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  await handleDriveResponse(res);
}

export async function deleteDriveFilesBatch(
  accessToken: string,
  fileIds: string[],
  onProgress?: (current: number, total: number) => void
): Promise<void> {
  for (let i = 0; i < fileIds.length; i++) {
    onProgress?.(i + 1, fileIds.length);
    await deleteDriveFile(accessToken, fileIds[i]);
  }
}

export async function uploadBatchIntoExistingFolder(options: {
  accessToken: string;
  getToken?: () => Promise<string | null>;
  folderId: string;
  photos: PhotoItem[];
  watermark: WatermarkConfig;
  protection: ProtectionConfig;
  lockViewerDownload: boolean;
  concurrency?: number;
  preserveOriginalNames?: boolean;
  skipWatermark?: boolean;
  abortSignal?: AbortSignal;
  onProgress?: (progress: DriveExportProgress) => void;
  tracker?: ExportTracker;
}): Promise<number> {
  const result = await runConcurrentBatchUpload({
    tracker: options.tracker,
    skipWatermark: options.skipWatermark,
    initialToken: options.accessToken,
    getToken: options.getToken,
    rootFolderId: options.folderId,
    photos: options.photos,
    watermark: options.watermark,
    protection: options.protection,
    lockViewerDownload: options.lockViewerDownload,
    concurrency: options.concurrency ?? 4,
    preserveOriginalNames: options.preserveOriginalNames ?? false,
    abortSignal: options.abortSignal,
    onProgress: options.onProgress,
  });
  return result.uploadedCount;
}
