import JSZip from 'jszip';
import type { PhotoItem, ProtectionConfig, WatermarkConfig } from '../types/studio';
import {
  buildExportFileName,
  clearImageCaches,
  exportPhotoBlob,
  inferFormatFromFileName,
} from '../utils/watermarkEngine';
import { planExportPaths, resolveFolderName, type ExportNamingConfig } from '../utils/exportNaming';

interface WritableStreamLike {
  write: (data: Blob | Uint8Array | ArrayBuffer) => Promise<void>;
  close: () => Promise<void>;
}

interface FileHandleLike {
  kind: 'file';
  name: string;
  getFile: () => Promise<File>;
  createWritable: () => Promise<WritableStreamLike>;
  queryPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>;
}

interface DirHandleLike {
  kind: 'directory';
  name: string;
  values: () => AsyncIterable<FileHandleLike | DirHandleLike>;
  getDirectoryHandle: (
    name: string,
    options?: { create?: boolean }
  ) => Promise<DirHandleLike>;
  getFileHandle: (
    name: string,
    options?: { create?: boolean }
  ) => Promise<FileHandleLike>;
  queryPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>;
}

interface ElectronPhotoMeta {
  rootDir: string;
  relativeFolder: string;
  name: string;
}

export interface LocalSaveProgress {
  current: number;
  total: number;
  label: string;
  speedPerMin?: number;
  etaSeconds?: number;
  failedCount: number;
  skippedCount: number;
}

export interface LocalSaveResult {
  savedCount: number;
  failedCount: number;
  skippedCount: number;
  failedFiles: string[];
  failedIds: string[];
  skippedFiles: string[];
  cancelled: boolean;
  targetName: string;
  targetPath?: string;
  durationSec: number;
  mode: 'overwrite' | 'copy_to_folder' | 'zip';
}

export interface PickedFolderEntry {
  file?: File;
  directUrl?: string;
  fileName: string;
  fileSize: number;
  relativeFolder: string;
  rootFolderName: string;
  fileHandle?: FileHandleLike;
  electronMeta?: ElectronPhotoMeta;
}

// Lightweight module-level caches (kept out of React state)
const fileHandleMap = new Map<string, FileHandleLike>();
const electronMetaMap = new Map<string, ElectronPhotoMeta>();
let lastRootDirHandle: DirHandleLike | null = null;
let lastElectronRootDir: string | null = null;
let lastRootFolderName: string | null = null;

export function registerPhotoFileHandle(photoId: string, handle: FileHandleLike): void {
  fileHandleMap.set(photoId, handle);
}

export function registerPhotoElectronMeta(photoId: string, meta: ElectronPhotoMeta): void {
  electronMetaMap.set(photoId, meta);
}

export function removePhotoLocalRef(photoId: string): void {
  fileHandleMap.delete(photoId);
  electronMetaMap.delete(photoId);
}

export function clearPhotoLocalRefs(): void {
  fileHandleMap.clear();
  electronMetaMap.clear();
  lastRootDirHandle = null;
  lastElectronRootDir = null;
  lastRootFolderName = null;
}

export function getLocalSourceInfo(): {
  hasElectronBridge: boolean;
  hasDirectoryPicker: boolean;
  isIframe: boolean;
  savedRootName: string | null;
  linkedHandleCount: number;
  electronRootDir: string | null;
} {
  const hasElectronBridge =
    typeof window !== 'undefined' &&
    Boolean(window.antiAiDesktop?.selectLocalFolder && window.antiAiDesktop?.writeLocalImage);
  const hasDirectoryPicker =
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
  const isIframe =
    typeof window !== 'undefined' && window.self !== window.top;

  return {
    hasElectronBridge,
    hasDirectoryPicker,
    isIframe,
    savedRootName: lastRootFolderName,
    linkedHandleCount: fileHandleMap.size + electronMetaMap.size,
    electronRootDir: lastElectronRootDir,
  };
}

export function countLinkedPhotos(photos: PhotoItem[]): number {
  let count = 0;
  for (const p of photos) {
    if (fileHandleMap.has(p.id) || electronMetaMap.has(p.id)) count += 1;
  }
  return count;
}

export async function openLocalFolderOnDesktop(folderPath?: string): Promise<boolean> {
  if (typeof window === 'undefined' || !window.antiAiDesktop?.openLocalFolder) {
    return false;
  }
  const target = folderPath || lastElectronRootDir;
  if (!target) return false;
  return window.antiAiDesktop.openLocalFolder(target);
}

function getExtMime(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

async function ensureDirPermission(
  handle: DirHandleLike,
  mode: 'read' | 'readwrite'
): Promise<boolean> {
  try {
    if (handle.queryPermission) {
      const current = await handle.queryPermission({ mode });
      if (current === 'granted') return true;
    }
    if (handle.requestPermission) {
      const next = await handle.requestPermission({ mode });
      return next === 'granted';
    }
    return true;
  } catch {
    return false;
  }
}

async function traverseDirHandle(
  dir: DirHandleLike,
  rootFolderName: string,
  currentSubPath: string,
  out: PickedFolderEntry[]
): Promise<void> {
  for await (const entry of dir.values()) {
    if (entry.name.startsWith('.') || entry.name === '__MACOSX') continue;
    if (entry.kind === 'directory') {
      const nextSub = currentSubPath
        ? `${currentSubPath}/${entry.name}`
        : entry.name;
      await traverseDirHandle(entry, rootFolderName, nextSub, out);
    } else if (entry.kind === 'file') {
      if (!/\.(jpe?g|png|webp)$/i.test(entry.name)) continue;
      try {
        const file = await entry.getFile();
        out.push({
          file,
          fileName: file.name,
          fileSize: file.size,
          relativeFolder: currentSubPath,
          rootFolderName,
          fileHandle: entry,
        });
      } catch {
        // skip unreadable file
      }
    }
  }
}

export async function pickLocalFolderForDirectSave(): Promise<{
  entries: PickedFolderEntry[];
  rootName: string;
} | null> {
  // 1. Native Electron desktop picker (zero browser permission prompts, zero RAM bloat, atomic overwrite)
  if (
    typeof window !== 'undefined' &&
    window.antiAiDesktop?.selectLocalFolder &&
    window.antiAiDesktop?.scanLocalFolder
  ) {
    const rootDir = await window.antiAiDesktop.selectLocalFolder();
    if (!rootDir) return null;
    const scan = await window.antiAiDesktop.scanLocalFolder(rootDir);
    if (!scan) return null;

    lastElectronRootDir = scan.rootDir;
    lastRootFolderName = scan.rootName;

    const entries: PickedFolderEntry[] = [];
    for (const item of scan.files) {
      if (item.previewUrl) {
        // Stream straight from disk over localhost — instant load for 1,200+ photos!
        entries.push({
          directUrl: item.previewUrl,
          fileName: item.name,
          fileSize: item.size,
          relativeFolder: item.relativeFolder,
          rootFolderName: scan.rootName,
          electronMeta: {
            rootDir: scan.rootDir,
            relativeFolder: item.relativeFolder,
            name: item.name,
          },
        });
        continue;
      }

      if (!window.antiAiDesktop.readLocalFile) continue;
      const bytes = await window.antiAiDesktop.readLocalFile(
        scan.rootDir,
        item.relativePath
      );
      if (!bytes) continue;
      const arrayBuf = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength
      ) as ArrayBuffer;
      const file = new File([arrayBuf], item.name, { type: getExtMime(item.name) });
      entries.push({
        file,
        fileName: item.name,
        fileSize: item.size,
        relativeFolder: item.relativeFolder,
        rootFolderName: scan.rootName,
        electronMeta: {
          rootDir: scan.rootDir,
          relativeFolder: item.relativeFolder,
          name: item.name,
        },
      });
    }
    return { entries, rootName: scan.rootName };
  }

  // 2. Chrome / Edge File System Access API
  const picker = (
    window as unknown as {
      showDirectoryPicker?: (opts?: {
        id?: string;
        mode?: 'read' | 'readwrite';
      }) => Promise<DirHandleLike>;
    }
  ).showDirectoryPicker;
  if (typeof picker !== 'function') {
    throw new Error(
      'Trình duyệt này chưa hỗ trợ ghi đè trực tiếp thư mục. Hãy dùng Chrome/Edge (mở ở tab mới), phần mềm .exe hoặc tải file ZIP giữ nguyên cấu trúc thư mục.'
    );
  }

  const rootHandle = await picker({
    id: 'antiai-photo-source',
    mode: 'readwrite',
  });
  lastRootDirHandle = rootHandle;
  lastRootFolderName = rootHandle.name;

  const entries: PickedFolderEntry[] = [];
  await traverseDirHandle(rootHandle, rootHandle.name, '', entries);
  return { entries, rootName: rootHandle.name };
}

async function resolveDirPath(
  root: DirHandleLike,
  relativeFolder: string,
  create: boolean
): Promise<DirHandleLike | null> {
  const parts = relativeFolder
    .split(/[\\/]+/)
    .map((s) => s.trim())
    .filter((s) => s && s !== '.' && s !== '..');
  let current = root;
  for (const part of parts) {
    try {
      current = await current.getDirectoryHandle(part, { create });
    } catch {
      return null;
    }
  }
  return current;
}

async function uniqueNameOnDisk(dir: DirHandleLike, fileName: string): Promise<string> {
  const m = fileName.match(/^(.*?)(\.[^.]+)?$/);
  const base = m?.[1] ?? fileName;
  const ext = m?.[2] ?? '';
  let candidate = fileName;
  for (let n = 2; n < 1000; n++) {
    try {
      await dir.getFileHandle(candidate, { create: false });
    } catch {
      return candidate; // not found -> free to use
    }
    candidate = `${base}_${n}${ext}`;
  }
  return candidate;
}

export async function exportPhotosLocally(options: {
  photos: PhotoItem[];
  watermark: WatermarkConfig;
  protection: ProtectionConfig;
  mode: 'overwrite' | 'copy_to_folder';
  preserveOriginalName: boolean;
  keepOriginalExt: boolean;
  skipWatermark?: boolean;
  concurrency?: number;
  naming?: ExportNamingConfig;
  albumTitle?: string;
  abortSignal?: AbortSignal;
  onProgress?: (progress: LocalSaveProgress) => void;
}): Promise<LocalSaveResult> {
  const {
    photos,
    watermark,
    protection,
    mode,
    preserveOriginalName,
    keepOriginalExt,
    skipWatermark = false,
    concurrency = 4,
    abortSignal,
    onProgress,
  } = options;

  const isOverwrite = mode === 'overwrite';
  // Custom naming only applies when copying; overwrite must keep exact original files.
  const naming = !isOverwrite && options.naming?.enabled ? options.naming : null;
  const plan = naming
    ? planExportPaths(photos, naming, { albumTitle: options.albumTitle })
    : null;
  const effectivePreserveName = isOverwrite ? true : preserveOriginalName;
  const effectiveKeepExt = isOverwrite ? true : keepOriginalExt;

  const hasElectronWrite =
    typeof window !== 'undefined' &&
    Boolean(window.antiAiDesktop?.selectLocalFolder && window.antiAiDesktop?.writeLocalImage);

  let electronTargetRoot: string | null = null;
  let browserTargetRoot: DirHandleLike | null = null;
  let targetName = 'Thư mục máy tính';

  const firstLinkedElectronRoot =
    photos.map((p) => electronMetaMap.get(p.id)?.rootDir).find(Boolean) ?? null;

  if (hasElectronWrite) {
    if (isOverwrite && (lastElectronRootDir || firstLinkedElectronRoot)) {
      // Overwrite = write straight back into the folder that was opened, keeping
      // its exact sub-folder structure. Never ask for another folder here.
      electronTargetRoot = lastElectronRootDir ?? firstLinkedElectronRoot;
      targetName =
        lastRootFolderName ||
        electronTargetRoot?.split(/[\\/]/).filter(Boolean).pop() ||
        targetName;
    } else {
      const picked = await window.antiAiDesktop!.selectLocalFolder!();
      if (!picked) {
        throw new DOMException('User cancelled folder picker', 'AbortError');
      }
      electronTargetRoot = picked;
      targetName = picked.split(/[\\/]/).filter(Boolean).pop() || picked;
      if (isOverwrite) {
        // Remember this folder so the next overwrite goes straight back into it
        lastElectronRootDir = picked;
        lastRootFolderName = targetName;
      }
    }
  } else {
    if (isOverwrite && lastRootDirHandle) {
      const granted = await ensureDirPermission(lastRootDirHandle, 'readwrite');
      if (!granted) {
        throw new Error('Bạn chưa cấp quyền ghi đè vào thư mục gốc đã chọn.');
      }
      browserTargetRoot = lastRootDirHandle;
      targetName = lastRootDirHandle.name;
    } else {
      const picker = (
        window as unknown as {
          showDirectoryPicker?: (opts?: {
            id?: string;
            mode?: 'read' | 'readwrite';
          }) => Promise<DirHandleLike>;
        }
      ).showDirectoryPicker;
      if (typeof picker !== 'function') {
        throw new Error(
          'Trình duyệt hiện tại không hỗ trợ lưu đè trực tiếp thư mục. Hãy mở bằng Chrome/Edge (tab mới), dùng bản .exe hoặc bấm "Tải file ZIP giữ nguyên thư mục".'
        );
      }
      const picked = await picker({
        id: isOverwrite ? 'antiai-photo-source' : 'antiai-photo-output',
        mode: 'readwrite',
      });
      const granted = await ensureDirPermission(picked, 'readwrite');
      if (!granted) {
        throw new Error('Không có quyền ghi vào thư mục đã chọn.');
      }
      browserTargetRoot = picked;
      targetName = picked.name;
      if (isOverwrite) {
        lastRootDirHandle = picked;
        lastRootFolderName = picked.name;
      }
    }
  }

  const workerCount = Math.max(1, Math.min(8, concurrency, photos.length || 1));
  const failedFiles: string[] = [];
  const failedIds: string[] = [];
  const skippedFiles: string[] = [];
  // Cache directory handle lookups so 1,200 photos across 40 folders never re-traverse from root
  const dirPromiseCache = new Map<string, Promise<DirHandleLike | null>>();
  const getCachedDir = (
    root: DirHandleLike,
    relFolder: string,
    create: boolean
  ): Promise<DirHandleLike | null> => {
    const key = `${create ? 'c' : 'r'}:${relFolder}`;
    const existing = dirPromiseCache.get(key);
    if (existing) return existing;
    const promise = resolveDirPath(root, relFolder, create);
    dirPromiseCache.set(key, promise);
    return promise;
  };

  let nextIndex = 0;
  let completed = 0;
  let savedCount = 0;
  let lastReportTs = 0;
  const startedAt = Date.now();

  const report = (label: string, force = false) => {
    if (!onProgress) return;
    const now = Date.now();
    if (!force && now - lastReportTs < 120 && completed < photos.length) return;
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
      skippedCount: skippedFiles.length,
    });
  };

  report('Đang chuẩn bị lưu file tại máy tính...', true);

  const worker = async () => {
    while (true) {
      if (abortSignal?.aborted) return;
      const idx = nextIndex++;
      if (idx >= photos.length) return;

      const photo = photos[idx];
      const planned = plan ? plan[idx] : null;
      const subPath = planned ? planned.folder : photo.relativeFolder?.trim() || '';
      const overrideFormat = effectiveKeepExt
        ? inferFormatFromFileName(photo.name)
        : undefined;

      try {
        const { blob, ext } = await exportPhotoBlob(photo, watermark, protection, {
          overrideFormat,
          skipWatermark,
        });
        let fileName = buildExportFileName(photo, ext, {
          preserveOriginalName: effectivePreserveName,
          keepOriginalExt: effectiveKeepExt,
        });
        if (planned) {
          const outExt = fileName.match(/\.([^.\\/]+)$/)?.[1] ?? ext;
          fileName = `${planned.baseName}.${outExt}`;
        }

        if (abortSignal?.aborted) return;

        if (hasElectronWrite && window.antiAiDesktop?.writeLocalImage) {
          const meta = electronMetaMap.get(photo.id);
          const rootDir =
            isOverwrite && meta ? meta.rootDir : electronTargetRoot!;
          const relFolder = isOverwrite && meta ? meta.relativeFolder : subPath;
          const outName = isOverwrite && meta ? meta.name : fileName;
          const ab = await blob.arrayBuffer();
          const res = await window.antiAiDesktop.writeLocalImage({
            rootDir,
            relativeFolder: relFolder,
            fileName: outName,
            bytes: new Uint8Array(ab),
            // Linked photo: must replace its exact original file.
            // Photo added another way: write into the opened folder, same sub-folders.
            overwriteOnly: isOverwrite && Boolean(meta),
            noReplace: Boolean(planned),
          });
          if (res.ok) {
            savedCount += 1;
          } else if (res.skipped) {
            skippedFiles.push(subPath ? `${subPath}/${outName}` : outName);
          } else {
            failedFiles.push(subPath ? `${subPath}/${outName}` : outName);
            failedIds.push(photo.id);
          }
        } else {
          // Chrome / Edge File System Access API
          let handle: FileHandleLike | null = null;
          if (isOverwrite && fileHandleMap.has(photo.id)) {
            handle = fileHandleMap.get(photo.id) ?? null;
          } else if (browserTargetRoot) {
            // Write into the opened folder, re-creating the same sub-folders
            const targetDir = await getCachedDir(browserTargetRoot, subPath, true);
            if (!targetDir) {
              skippedFiles.push(subPath ? `${subPath}/${fileName}` : fileName);
            } else {
              try {
                if (planned) {
                  // Custom naming: never overwrite a file that already exists on disk
                  fileName = await uniqueNameOnDisk(targetDir, fileName);
                }
                handle = await targetDir.getFileHandle(fileName, {
                  create: true,
                });
              } catch {
                skippedFiles.push(subPath ? `${subPath}/${fileName}` : fileName);
              }
            }
          }

          if (handle) {
            const writable = await handle.createWritable();
            await writable.write(blob);
            await writable.close();
            savedCount += 1;
          }
        }
      } catch (err) {
        if (abortSignal?.aborted) return;
        console.error('Local save failed for', photo.name, err);
        failedFiles.push(subPath ? `${subPath}/${photo.name}` : photo.name);
        failedIds.push(photo.id);
      } finally {
        completed += 1;
        report(
          subPath
            ? `${subPath}/${photo.name}`
            : photo.name
        );
      }
    }
  };

  try {
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  } finally {
    dirPromiseCache.clear();
    if (photos.length >= 40) {
      clearImageCaches();
    }
  }

  const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));

  report(
    abortSignal?.aborted
      ? `Đã dừng ở ${completed}/${photos.length} ảnh`
      : `Hoàn tất lưu ${savedCount}/${photos.length} ảnh`,
    true
  );

  return {
    savedCount,
    failedCount: failedFiles.length,
    skippedCount: skippedFiles.length,
    failedFiles,
    failedIds,
    skippedFiles,
    cancelled: Boolean(abortSignal?.aborted),
    targetName,
    targetPath: electronTargetRoot ?? undefined,
    durationSec,
    mode,
  };
}

export async function exportPhotosToZip(options: {
  photos: PhotoItem[];
  watermark: WatermarkConfig;
  protection: ProtectionConfig;
  rootFolderName: string;
  preserveOriginalName: boolean;
  keepOriginalExt: boolean;
  skipWatermark?: boolean;
  naming?: ExportNamingConfig;
  albumTitle?: string;
  abortSignal?: AbortSignal;
  onProgress?: (progress: LocalSaveProgress) => void;
}): Promise<LocalSaveResult> {
  const {
    photos,
    watermark,
    protection,
    rootFolderName,
    preserveOriginalName,
    keepOriginalExt,
    skipWatermark = false,
    abortSignal,
    onProgress,
  } = options;

  const naming = options.naming?.enabled ? options.naming : null;
  const plan = naming
    ? planExportPaths(photos, naming, { albumTitle: options.albumTitle })
    : null;
  // A user typed folder name already lives inside plan[i].folder, so no extra root then.
  const namedRoot = naming ? resolveFolderName(naming.folderName, { albumTitle: options.albumTitle }) : '';

  const zip = new JSZip();
  const cleanRoot = namedRoot
    ? namedRoot
    : rootFolderName
        .replace(/[\\/:*?"<>|]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

  const failedFiles: string[] = [];
  const failedIds: string[] = [];
  let savedCount = 0;
  const startedAt = Date.now();
  let lastReportTs = 0;

  try {
    for (let i = 0; i < photos.length; i++) {
      if (abortSignal?.aborted) break;
      const photo = photos[i];
      const planned = plan ? plan[i] : null;
      const subPath = planned
        ? planned.folder
        : (photo.relativeFolder || '')
            .split(/[\\/]+/)
            .map((s) => s.trim())
            .filter(Boolean)
            .join('/');

      try {
        const overrideFormat = keepOriginalExt
          ? inferFormatFromFileName(photo.name)
          : undefined;
        const { blob, ext } = await exportPhotoBlob(photo, watermark, protection, {
          overrideFormat,
          skipWatermark,
        });
        let fileName = buildExportFileName(photo, ext, {
          preserveOriginalName,
          keepOriginalExt,
        });
        if (planned) {
          const outExt = fileName.match(/\.([^.\\/]+)$/)?.[1] ?? ext;
          fileName = `${planned.baseName}.${outExt}`;
        }
        const zipPath = [namedRoot ? '' : cleanRoot, subPath, fileName].filter(Boolean).join('/');
        zip.file(zipPath, blob);
        savedCount += 1;
      } catch {
        failedFiles.push(subPath ? `${subPath}/${photo.name}` : photo.name);
        failedIds.push(photo.id);
      }

      // Periodically yield to keep UI & Cancel button silky smooth on 500-1,200 photo ZIPs
      if (i > 0 && i % 8 === 0) {
        await new Promise<void>((r) => window.setTimeout(r, 0));
      }

      const now = Date.now();
      if (onProgress && (now - lastReportTs > 120 || i === photos.length - 1)) {
        lastReportTs = now;
        const done = i + 1;
        const elapsedSec = Math.max(0.5, (now - startedAt) / 1000);
        const speedPerMin = Math.round((done / elapsedSec) * 60);
        const remaining = Math.max(0, photos.length - done);
        onProgress({
          current: done,
          total: photos.length,
          label: subPath ? `${subPath}/${photo.name}` : photo.name,
          speedPerMin,
          etaSeconds: speedPerMin > 0 ? Math.ceil((remaining / speedPerMin) * 60) : undefined,
          failedCount: failedFiles.length,
          skippedCount: 0,
        });
      }
    }

    if (abortSignal?.aborted) {
      return {
        savedCount,
        failedCount: failedFiles.length,
        skippedCount: 0,
        failedFiles,
        failedIds,
        skippedFiles: [],
        cancelled: true,
        targetName: `${cleanRoot || 'anh-dong-dau'}.zip`,
        durationSec: Math.max(1, Math.round((Date.now() - startedAt) / 1000)),
        mode: 'zip',
      };
    }

    onProgress?.({
      current: photos.length,
      total: photos.length,
      label: 'Đang nén thành file ZIP giữ nguyên cây thư mục...',
      failedCount: failedFiles.length,
      skippedCount: 0,
    });

    const zipBlob = await zip.generateAsync({
      type: 'blob',
      compression: 'STORE',
      streamFiles: true,
    });
    const defaultZipName = skipWatermark ? 'anh-da-chinh-sua' : 'anh-dong-dau';
    const zipName = `${cleanRoot || defaultZipName}.zip`;
    const url = URL.createObjectURL(zipBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = zipName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);

    return {
      savedCount,
      failedCount: failedFiles.length,
      skippedCount: 0,
      failedFiles,
      failedIds,
      skippedFiles: [],
      cancelled: false,
      targetName: zipName,
      durationSec: Math.max(1, Math.round((Date.now() - startedAt) / 1000)),
      mode: 'zip',
    };
  } finally {
    if (photos.length >= 40) {
      clearImageCaches();
    }
  }
}
