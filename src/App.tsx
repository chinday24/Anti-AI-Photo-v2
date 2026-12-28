/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  Check,
  ClipboardCopy,
  ClipboardPaste,
  Clock,
  CloudUpload,
  FolderKanban,
  HardDriveDownload,
  KeyRound,
  Lock,
  Maximize2,
  Minus,
  Moon,
  Plus,
  SlidersHorizontal,
  Stamp,
  Sun,
} from 'lucide-react';
import { applyTheme, getStoredTheme, type ThemeMode } from './utils/theme';
import { CanvasStage } from './components/CanvasStage';
import { DriveManagerView } from './components/DriveManagerView';
import { ExportView } from './components/ExportView';
import { Filmstrip, type IncomingPhotoFile } from './components/Filmstrip';
import { OutputActionBar } from './components/OutputActionBar';
import { InspectorPanel } from './components/InspectorPanel';
import { LicenseKeyModal } from './components/LicenseKeyModal';
import { LocalSaveView } from './components/LocalSaveView';
import { PhotoEditorView } from './components/PhotoEditorView';
import {
  BUILTIN_PRESETS,
  DEFAULT_ALBUM,
  DEFAULT_PROTECTION,
  DEFAULT_WATERMARK,
  WATERMARK_STYLE_RESET,
} from './data/presets';
import { normalizeHex } from './utils/colorUtils';
import {
  clearCachedAccessToken,
  ensureDriveAccessToken,
  formatGoogleAuthError,
  getSavedGoogleAccounts,
  googleSignIn,
  hasGrantedDriveBefore,
  initAuth,
  logout,
  removeSavedGoogleAccount,
  saveGoogleAccount,
  trySilentDriveToken,
  type AuthNotice,
  type DriveUserProfile,
  type SavedGoogleAccount,
} from './services/googleAuth';
import {
  activateLicenseKey,
  bumpHighWaterMarkMs,
  clearCachedLicense,
  getCachedLicense,
  getCachedTrial,
  getHighWaterMarkMs,
  heartbeatTrial,
  initOrSyncTrial,
  revalidateCachedLicense,
  subscribeToLicenseKey,
  subscribeToTrial,
  type CachedLicenseState,
  type CachedTrialState,
  type LicenseVerifyOutcome,
} from './services/licenseService';
import {
  getCachedMachineIdentitySync,
  getMachineIdentity,
  type ResolvedMachineIdentity,
} from './services/machineId';
import {
  evaluateAccessStatus,
  formatCountdownMs,
  isLicenseCurrentlyValid,
} from './utils/licensingLogic';
import {
  createDriveSubfolder,
  DEFAULT_DRIVE_ROOT_FOLDER,
  deleteDriveFolder,
  DriveApiError,
  DriveAuthError,
  exportAlbumToDrive,
  extractDriveFolderId,
  fetchDriveStorageQuota,
  listDriveFolders,
  listExportedAlbums,
  organizeExistingAlbums,
  uploadBatchIntoExistingFolder,
  verifyDriveFolderById,
  type DriveAlbumItem,
  type DriveExportProgress,
  type DriveStorageQuota,
  type DriveTargetFolder,
} from './services/googleDrive';
import type {
  ActiveView,
  AlbumMeta,
  ColorAdjustments,
  PhotoEditConfig,
  PhotoItem,
  ProtectionConfig,
  RetouchBrushTool,
  WatermarkConfig,
  WatermarkPreset,
} from './types/studio';
import {
  autoAnalyzePhotoColor,
  autoDetectPhotoBorderCrop,
  autoDetectPhotoSpots,
} from './utils/photoEditEngine';
import type { ExportNamingConfig } from './utils/exportNaming';
import {
  countJob,
  createExportJob,
  matchItemsToPhotos,
  retryableItems,
  type ExportJob,
} from './utils/exportRetry';
import { useExportJob, type ExportJobController } from './utils/useExportJob';
import {
  clonePhotoEdit,
  hasActivePhotoEdit,
  isCropModified,
} from './utils/photoEditLogic';
import {
  clearPhotoLocalRefs,
  exportPhotosLocally,
  exportPhotosToZip,
  getLocalSourceInfo,
  pickLocalFolderForDirectSave,
  registerPhotoElectronMeta,
  registerPhotoFileHandle,
  removePhotoLocalRef,
  type LocalSaveProgress,
  type LocalSaveResult,
  type LocalSaveTarget,
} from './services/localSave';
import {
  clearFaceDetectionCache,
  detectFacesFromDrawable,
} from './services/faceDetector';
import {
  clearImageCaches,
  getOriginalPhotoCode,
  renderProtectedCanvas,
} from './utils/watermarkEngine';
import { CONCURRENCY_LEVELS } from './utils/autoConcurrency';
import { STORAGE_UI_PREFS_KEY } from './services/settingsPersist';
import { releasePhotoMemory } from './services/photoMemory';

const STORAGE_PRESETS_KEY = 'anban_custom_presets_v1';
const STORAGE_ALBUM_KEY = 'anban_album_meta_v1';
const STORAGE_DRIVE_ORG_KEY = 'anban_drive_org_v1';
const STORAGE_DRIVE_FOLDERS_KEY = 'antiai_drive_folder_by_account_v1';
const STORAGE_PROTECTION_KEY = 'antiai_protection_v1';
const STORAGE_WATERMARK_KEY = 'antiai_watermark_v1';
const STORAGE_EXPORT_PREFS_KEY = 'antiai_export_prefs_v1';

const VALID_RESIZE_MODES = new Set(['percent', 'exact']);
const VALID_EXPORT_FORMATS = new Set(['image/jpeg', 'image/webp', 'image/png']);
const VALID_ANTI_AI_LEVELS = new Set(['off', 'medium', 'strong', 'max', 'extreme']);
const VALID_CONTENT_MODES = new Set(['text', 'logo', 'both']);
const VALID_PATTERN_MODES = new Set(['tile', 'stagger', 'crosshatch', 'center_tile']);
const VALID_GRID_STYLES = new Set(['square', 'diagonal', 'lines']);
const VALID_FACE_PRESETS = new Set(['baby_seated', 'portrait_upper', 'center', 'custom']);
const VALID_FONT_FAMILIES = new Set([
  'jakarta',
  'arial',
  'tahoma',
  'segoe',
  'verdana',
  'trebuchet',
  'calibri',
  'cambria',
  'times',
  'georgia',
  'courier',
  'impact',
]);

function clampNum(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function loadSavedProtection(): ProtectionConfig {
  try {
    const raw = localStorage.getItem(STORAGE_PROTECTION_KEY);
    if (!raw) return DEFAULT_PROTECTION;
    const parsed = JSON.parse(raw) as Partial<ProtectionConfig>;
    if (!parsed || typeof parsed !== 'object') return DEFAULT_PROTECTION;
    const merged: ProtectionConfig = { ...DEFAULT_PROTECTION, ...parsed };
    merged.resizeEnabled = typeof parsed.resizeEnabled === 'boolean' ? parsed.resizeEnabled : DEFAULT_PROTECTION.resizeEnabled;
    merged.compressEnabled = typeof parsed.compressEnabled === 'boolean' ? parsed.compressEnabled : DEFAULT_PROTECTION.compressEnabled;
    merged.resizeAllowUpscale = typeof parsed.resizeAllowUpscale === 'boolean' ? parsed.resizeAllowUpscale : DEFAULT_PROTECTION.resizeAllowUpscale;
    merged.resizeMode = VALID_RESIZE_MODES.has(merged.resizeMode) ? merged.resizeMode : DEFAULT_PROTECTION.resizeMode;
    merged.format = VALID_EXPORT_FORMATS.has(merged.format) ? merged.format : DEFAULT_PROTECTION.format;
    merged.antiAiLevel = VALID_ANTI_AI_LEVELS.has(merged.antiAiLevel) ? merged.antiAiLevel : DEFAULT_PROTECTION.antiAiLevel;
    // "Cạnh dài" mode was removed: settings saved with it fall back to the
    // default mode above, and the obsolete value is dropped from the config.
    delete (merged as unknown as { maxEdge?: unknown }).maxEdge;
    merged.resizeWidth = Math.round(clampNum(parsed.resizeWidth, DEFAULT_PROTECTION.resizeWidth, 0, 12000));
    merged.resizeHeight = Math.round(clampNum(parsed.resizeHeight, DEFAULT_PROTECTION.resizeHeight, 0, 12000));
    merged.resizePercent = Math.round(clampNum(parsed.resizePercent, DEFAULT_PROTECTION.resizePercent, 10, 100));
    merged.quality = clampNum(parsed.quality, DEFAULT_PROTECTION.quality, 0.4, 0.95);
    merged.antiAiNoiseIntensity = Math.round(clampNum(parsed.antiAiNoiseIntensity, DEFAULT_PROTECTION.antiAiNoiseIntensity, 0, 24));
    merged.antiInpaintIntensity = clampNum(parsed.antiInpaintIntensity, DEFAULT_PROTECTION.antiInpaintIntensity, 0.02, 0.22);
    merged.stripExif = true;
    return merged;
  } catch {
    return DEFAULT_PROTECTION;
  }
}

function loadSavedWatermark(): WatermarkConfig {
  try {
    const raw = localStorage.getItem(STORAGE_WATERMARK_KEY);
    if (!raw) return DEFAULT_WATERMARK;
    const parsed = JSON.parse(raw) as Partial<WatermarkConfig>;
    if (!parsed || typeof parsed !== 'object') return DEFAULT_WATERMARK;
    const merged: WatermarkConfig = { ...DEFAULT_WATERMARK, ...parsed };
    // Installs that still hold an old built-in brand text move to the new default
    if (/^© (STUDIO MINH ANH|HaHaHiHi STUDIO|HAHI STUDIO)$/.test(merged.text)) {
      merged.text = DEFAULT_WATERMARK.text;
    }
    if (/^© (Studio Minh Anh|HaHaHiHi STUDIO|HAHI STUDIO) · Chưa cấp phép in ấn$/.test(merged.cornerText)) {
      merged.cornerText = DEFAULT_WATERMARK.cornerText;
    }
    merged.contentMode = VALID_CONTENT_MODES.has(merged.contentMode) ? merged.contentMode : DEFAULT_WATERMARK.contentMode;
    merged.pattern = VALID_PATTERN_MODES.has(merged.pattern) ? merged.pattern : DEFAULT_WATERMARK.pattern;
    merged.gridStyle = VALID_GRID_STYLES.has(merged.gridStyle) ? merged.gridStyle : DEFAULT_WATERMARK.gridStyle;
    merged.avoidFacePreset = VALID_FACE_PRESETS.has(merged.avoidFacePreset) ? merged.avoidFacePreset : DEFAULT_WATERMARK.avoidFacePreset;
    merged.fontWeight = parsed.fontWeight === 'normal' || parsed.fontWeight === 'bold' ? parsed.fontWeight : DEFAULT_WATERMARK.fontWeight;
    merged.angle = clampNum(parsed.angle, DEFAULT_WATERMARK.angle, -60, 60);
    merged.opacity = clampNum(parsed.opacity, DEFAULT_WATERMARK.opacity, 0.05, 0.95);
    merged.fontSize = clampNum(parsed.fontSize, DEFAULT_WATERMARK.fontSize, 10, 96);
    merged.spacingX = clampNum(parsed.spacingX, DEFAULT_WATERMARK.spacingX, 0.8, 4);
    merged.spacingY = clampNum(parsed.spacingY, DEFAULT_WATERMARK.spacingY, 0.8, 4);
    merged.logoScale = clampNum(parsed.logoScale, DEFAULT_WATERMARK.logoScale, 0.3, 3);
    merged.letterSpacing = clampNum(parsed.letterSpacing, DEFAULT_WATERMARK.letterSpacing, 0, 12);
    merged.subFontScale = clampNum(parsed.subFontScale, 0.44, 0.2, 1.2);
    merged.trackingFontScale = clampNum(parsed.trackingFontScale, 0.44, 0.2, 1.2);
    merged.cornerFontSize = Math.round(clampNum(parsed.cornerFontSize, 13, 8, 48));
    merged.fontItalic = parsed.fontItalic === true;
    merged.fontFamily = VALID_FONT_FAMILIES.has(String(parsed.fontFamily))
      ? parsed.fontFamily
      : 'jakarta';
    // Optional text-style fields: keep valid values, drop anything unusable so
    // the engine falls back to the legacy look.
    const optNum = (v: unknown, min: number, max: number): number | undefined =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : undefined;
    const optHex = (v: unknown): string | undefined =>
      typeof v === 'string' ? (normalizeHex(v) ?? undefined) : undefined;
    merged.colorMode = parsed.colorMode === 'gradient' ? 'gradient' : undefined;
    merged.gradientColor = optHex(parsed.gradientColor);
    merged.gradientAngle = optNum(parsed.gradientAngle, 0, 360);
    merged.fontWeightValue = optNum(parsed.fontWeightValue, 100, 900);
    merged.subFontWeightValue = optNum(parsed.subFontWeightValue, 100, 900);
    merged.subColor = optHex(parsed.subColor);
    merged.showSubtext = parsed.showSubtext === false ? false : undefined;
    merged.subLetterSpacing = optNum(parsed.subLetterSpacing, 0, 12);
    merged.lineSpacing = optNum(parsed.lineSpacing, -0.5, 2);
    merged.strokeColor = optHex(parsed.strokeColor);
    merged.strokeWidth = optNum(parsed.strokeWidth, 0.5, 8);
    merged.shadowColor = optHex(parsed.shadowColor);
    merged.shadowBlur = optNum(parsed.shadowBlur, 0, 30);
    merged.shadowDistance = optNum(parsed.shadowDistance, 0, 24);
    merged.shadowAngle = optNum(parsed.shadowAngle, 0, 360);
    merged.photoCodeFontSize = optNum(parsed.photoCodeFontSize, 8, 48);
    if (merged.logoDataUrl !== null && typeof merged.logoDataUrl !== 'string') {
      merged.logoDataUrl = null;
    }
    return merged;
  } catch {
    return DEFAULT_WATERMARK;
  }
}

function loadSavedExportPrefs(): {
  exportIncludeWatermark: boolean;
  preserveDriveNames: boolean;
  sharePublic: boolean;
  lockViewerDownload: boolean;
} {
  const defaults = {
    exportIncludeWatermark: true,
    preserveDriveNames: true,
    sharePublic: true,
    lockViewerDownload: true,
  };
  try {
    const raw = localStorage.getItem(STORAGE_EXPORT_PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<typeof defaults>;
    if (!parsed || typeof parsed !== 'object') return defaults;
    return {
      exportIncludeWatermark: typeof parsed.exportIncludeWatermark === 'boolean' ? parsed.exportIncludeWatermark : defaults.exportIncludeWatermark,
      preserveDriveNames: typeof parsed.preserveDriveNames === 'boolean' ? parsed.preserveDriveNames : defaults.preserveDriveNames,
      sharePublic: typeof parsed.sharePublic === 'boolean' ? parsed.sharePublic : defaults.sharePublic,
      lockViewerDownload: typeof parsed.lockViewerDownload === 'boolean' ? parsed.lockViewerDownload : defaults.lockViewerDownload,
    };
  } catch {
    return defaults;
  }
}

const VALID_ACTIVE_VIEWS = new Set(['studio', 'edit', 'local', 'export', 'manager']);

function loadSavedUiPrefs(): { activeView: ActiveView; showFaceGuide: boolean } {
  const defaults = { activeView: 'studio' as ActiveView, showFaceGuide: true };
  try {
    const raw = localStorage.getItem(STORAGE_UI_PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as { activeView?: string; showFaceGuide?: boolean };
    return {
      activeView: VALID_ACTIVE_VIEWS.has(String(parsed.activeView))
        ? (parsed.activeView as ActiveView)
        : defaults.activeView,
      showFaceGuide:
        typeof parsed.showFaceGuide === 'boolean' ? parsed.showFaceGuide : defaults.showFaceGuide,
    };
  } catch {
    return defaults;
  }
}

type FileSystemEntryLike = {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (cb: (f: File) => void, err?: (e: unknown) => void) => void;
  createReader?: () => {
    readEntries: (
      cb: (entries: FileSystemEntryLike[]) => void,
      err?: (e: unknown) => void
    ) => void;
  };
};

async function readDirectoryEntriesAll(
  entry: FileSystemEntryLike
): Promise<FileSystemEntryLike[]> {
  const reader = entry.createReader?.();
  if (!reader) return [];
  const all: FileSystemEntryLike[] = [];
  while (true) {
    const chunk = await new Promise<FileSystemEntryLike[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (!chunk || chunk.length === 0) break;
    all.push(...chunk);
  }
  return all;
}

async function traverseEntry(
  entry: FileSystemEntryLike,
  rootFolderName?: string,
  currentSubPath = ''
): Promise<IncomingPhotoFile[]> {
  if (entry.isFile && entry.file) {
    try {
      const file = await new Promise<File>((resolve, reject) => {
        entry.file!(resolve, reject);
      });
      return [{ file, relativeFolder: currentSubPath, rootFolderName }];
    } catch {
      return [];
    }
  }
  if (entry.isDirectory) {
    const isTopDir = !rootFolderName;
    const nextRoot = isTopDir ? entry.name : rootFolderName;
    const nextSub = isTopDir
      ? ''
      : currentSubPath
        ? `${currentSubPath}/${entry.name}`
        : entry.name;
    const children = await readDirectoryEntriesAll(entry);
    const out: IncomingPhotoFile[] = [];
    for (const child of children) {
      const subItems = await traverseEntry(child, nextRoot, nextSub);
      out.push(...subItems);
    }
    return out;
  }
  return [];
}

async function collectDroppedFiles(
  dataTransfer: DataTransfer
): Promise<IncomingPhotoFile[]> {
  const items = Array.from(dataTransfer.items || []);
  const entries = items
    .map((item) => {
      const fn = (
        item as DataTransferItem & {
          webkitGetAsEntry?: () => FileSystemEntryLike | null;
        }
      ).webkitGetAsEntry;
      return typeof fn === 'function' ? fn.call(item) : null;
    })
    .filter((e): e is FileSystemEntryLike => Boolean(e));

  if (entries.length > 0) {
    const collected: IncomingPhotoFile[] = [];
    for (const entry of entries) {
      const res = await traverseEntry(entry);
      collected.push(...res);
    }
    return collected;
  }

  return Array.from(dataTransfer.files || []).map((file) => ({ file }));
}

export default function App() {
  // Google Auth / direct GIS Drive session state (optional on startup — required only for Google Drive upload)
  const [user, setUser] = useState<DriveUserProfile | null>(null);

  // Each Google account keeps its own destination folder, so one person's
  // uploads never go into the folder another person picked on the same PC.
  const [foldersByAccount, setFoldersByAccount] = useState<
    Record<string, DriveTargetFolder>
  >(() => {
    try {
      const saved = localStorage.getItem(STORAGE_DRIVE_FOLDERS_KEY);
      return saved ? (JSON.parse(saved) as Record<string, DriveTargetFolder>) : {};
    } catch {
      return {};
    }
  });
  const folderFor = (email?: string | null): DriveTargetFolder | null =>
    (email && foldersByAccount[email.toLowerCase()]) || null;
  const targetDriveFolder = folderFor(user?.email);
  const setTargetDriveFolder = (
    folder: DriveTargetFolder | null,
    email: string | null | undefined = user?.email
  ) => {
    if (!email) return;
    setFoldersByAccount((prev) => {
      const next = { ...prev };
      if (folder) next[email.toLowerCase()] = folder;
      else delete next[email.toLowerCase()];
      try {
        localStorage.setItem(STORAGE_DRIVE_FOLDERS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };
  const [theme, setTheme] = useState<ThemeMode>(getStoredTheme);
  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: ThemeMode = prev === 'light' ? 'dark' : 'light';
      applyTheme(next);
      return next;
    });
  }, []);
  const [driveConnected, setDriveConnected] = useState(false);
  const [driveReconnecting, setDriveReconnecting] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<AuthNotice | null>(null);
  const [savedAccounts, setSavedAccounts] = useState<SavedGoogleAccount[]>(() =>
    getSavedGoogleAccounts()
  );
  const skipNextAutoRefreshRef = useRef(false);

  // Workspace state
  const isDesktop =
    typeof window !== 'undefined' && Boolean(window.antiAiDesktop?.isElectron);
  const [desktopZoomPct, setDesktopZoomPct] = useState(100);
  const [activeView, setActiveView] = useState<ActiveView>(
    () => loadSavedUiPrefs().activeView
  );
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [activePhotoId, setActivePhotoId] = useState<string | null>(null);
  const [nextCodeNum, setNextCodeNum] = useState<number>(1);

  const [watermark, setWatermark] = useState<WatermarkConfig>(loadSavedWatermark);
  const [protection, setProtection] = useState<ProtectionConfig>(loadSavedProtection);
  const [exportIncludeWatermark, setExportIncludeWatermark] = useState<boolean>(
    () => loadSavedExportPrefs().exportIncludeWatermark
  );

  const [album, setAlbum] = useState<AlbumMeta>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_ALBUM_KEY);
      if (saved) {
        const album = { ...DEFAULT_ALBUM, ...JSON.parse(saved) };
        if (/^(Studio Minh Anh|HaHaHiHi STUDIO|HAHI STUDIO)$/.test(album.studioName)) {
          album.studioName = DEFAULT_ALBUM.studioName;
        }
        return album;
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_ALBUM;
  });

  const [customPresets, setCustomPresets] = useState<WatermarkPreset[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_PRESETS_KEY);
      if (saved) {
        // Saved presets may still carry an old built-in brand name
        return JSON.parse(
          saved.replace(
            /© (STUDIO MINH ANH|Studio Minh Anh|HaHaHiHi STUDIO|HAHI STUDIO)/g,
            DEFAULT_WATERMARK.text
          )
        );
      }
    } catch {
      // ignore storage errors
    }
    return [];
  });

  // Google Drive export & neat folder organization state
  const [driveRootName, setDriveRootName] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_DRIVE_ORG_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as { rootName?: string };
        if (parsed.rootName?.trim()) return parsed.rootName;
      }
    } catch {
      // ignore
    }
    return DEFAULT_DRIVE_ROOT_FOLDER;
  });
  const [groupByMonth, setGroupByMonth] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_DRIVE_ORG_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as { groupByMonth?: boolean };
        if (typeof parsed.groupByMonth === 'boolean') return parsed.groupByMonth;
      }
    } catch {
      // ignore
    }
    return true;
  });
  const [uploadConcurrency, setUploadConcurrency] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_DRIVE_ORG_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as { concurrency?: number; concurrencyAuto?: boolean };
        const n = parsed.concurrency;
        // 4 saved before Auto existed was the old default, not a choice
        const chosen = parsed.concurrencyAuto !== undefined || n !== 4;
        if (n !== undefined && chosen && [0, ...CONCURRENCY_LEVELS].includes(n)) {
          return n;
        }
      }
    } catch {
      // ignore
    }
    return 0;
  });
  const [folderLinkInput, setFolderLinkInput] = useState('');
  const [folderLinkBusy, setFolderLinkBusy] = useState(false);
  const [folderLinkError, setFolderLinkError] = useState<string | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const localAbortRef = useRef<AbortController | null>(null);
  const [preserveDriveNames, setPreserveDriveNames] = useState<boolean>(
    () => loadSavedExportPrefs().preserveDriveNames
  );
  const [sharePublic, setSharePublic] = useState<boolean>(
    () => loadSavedExportPrefs().sharePublic
  );
  const [lockViewerDownload, setLockViewerDownload] = useState<boolean>(
    () => loadSavedExportPrefs().lockViewerDownload
  );
  const [driveProgress, setDriveProgress] =
    useState<DriveExportProgress | null>(null);
  const [localProgress, setLocalProgress] =
    useState<LocalSaveProgress | null>(null);
  const [lastLocalResult, setLastLocalResult] =
    useState<LocalSaveResult | null>(null);
  const [latestDriveAlbum, setLatestDriveAlbum] =
    useState<DriveAlbumItem | null>(null);
  // Per-photo state of the last export in each menu (used to retry failed photos)
  const [localJob, localJobCtl] = useExportJob('local');
  const [driveJob, driveJobCtl] = useExportJob('drive');
  // Settings of that export kept in memory, so a retry gives identical output
  const localRunRef = useRef<{ watermark: WatermarkConfig; target?: LocalSaveTarget } | null>(null);
  const driveRunRef = useRef<{ watermark: WatermarkConfig } | null>(null);
  const [driveQuota, setDriveQuota] = useState<DriveStorageQuota | null>(null);
  const [driveQuotaLoading, setDriveQuotaLoading] = useState(false);
  const [driveQuotaError, setDriveQuotaError] = useState<string | null>(null);
  const quotaRequestRef = useRef(0);
  const [driveHistory, setDriveHistory] = useState<DriveAlbumItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const [copiedFeedback, setCopiedFeedback] = useState(false);
  const [showFaceGuide, setShowFaceGuide] = useState<boolean>(
    () => loadSavedUiPrefs().showFaceGuide
  );
  const [globalDragging, setGlobalDragging] = useState(false);

  const [toast, setToast] = useState<{
    message: string;
    kind: 'info' | 'success' | 'warn';
  } | null>(null);

  // Machine CPU ID, 1-hour trial & License Key state (NO Admin panel inside customer software)
  const [machineIdentity, setMachineIdentity] = useState<ResolvedMachineIdentity>(
    () => getCachedMachineIdentitySync()
  );
  const [trialState, setTrialState] = useState<CachedTrialState | null>(() =>
    getCachedTrial()
  );
  const [activeLicense, setActiveLicense] = useState<CachedLicenseState | null>(
    () => getCachedLicense()
  );
  const [clockTickMs, setClockTickMs] = useState<number>(() => Date.now());
  const [licenseModalOpen, setLicenseModalOpen] = useState(false);
  const [licenseVerifying, setLicenseVerifying] = useState(false);
  const [licenseError, setLicenseError] = useState<string | null>(null);
  const [trialSyncedOnce, setTrialSyncedOnce] = useState(false);

  const notify = useCallback(
    (message: string, kind: 'info' | 'success' | 'warn' = 'info') => {
      setToast({ message, kind });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Restore an existing Firebase Google session silently in the background (never blocks the studio)
  useEffect(() => {
    const unsubscribe = initAuth(
      (signedInUser) => {
        setUser(signedInUser);
        setSavedAccounts(saveGoogleAccount(signedInUser));
        setDriveConnected(true);
        setDriveReconnecting(false);
      },
      (rememberedUser) => {
        setUser(rememberedUser);
        setSavedAccounts(saveGoogleAccount(rememberedUser));

        if (hasGrantedDriveBefore(rememberedUser.email)) {
          setDriveReconnecting(true);
          void trySilentDriveToken(rememberedUser.email)
            .then((token) => {
              if (token) {
                setDriveConnected(true);
                setHistoryError(null);
              } else {
                setDriveConnected(false);
              }
            })
            .finally(() => {
              setDriveReconnecting(false);
            });
        } else {
          setDriveConnected(false);
        }
      },
      () => {
        setUser(null);
        setDriveConnected(false);
        setDriveReconnecting(false);
      }
    );
    return unsubscribe;
  }, []);

  // Resolve machine identity, sync trial state, then report presence every minute.
  // Presence writes only lastSeenAt/cpuLabel; it never extends a trial or changes its lock.
  useEffect(() => {
    let cancelled = false;
    let heartbeatId: number | undefined;
    void (async () => {
      const identity = await getMachineIdentity();
      if (cancelled) return;
      setMachineIdentity(identity);
      const { trial } = await initOrSyncTrial(identity);
      if (cancelled) return;
      setTrialState(trial);
      setClockTickMs(Date.now());
      setTrialSyncedOnce(true);
      heartbeatId = window.setInterval(() => {
        void heartbeatTrial(identity);
      }, 60_000);
    })();
    return () => {
      cancelled = true;
      if (heartbeatId !== undefined) window.clearInterval(heartbeatId);
    };
  }, []);

  // Live 1-second clock tick for accurate trial countdown and immediate output lock on expiration
  useEffect(() => {
    const id = window.setInterval(() => {
      const now = Date.now();
      bumpHighWaterMarkMs(now + (trialState?.serverOffsetMs ?? 0));
      setClockTickMs(now);
    }, 1000);
    return () => window.clearInterval(id);
  }, [trialState?.serverOffsetMs]);

  // Revalidate cached license key in the background on startup (one-time heartbeat)
  useEffect(() => {
    const cached = getCachedLicense();
    if (!cached) return;
    let cancelled = false;
    void revalidateCachedLicense().then((outcome) => {
      if (cancelled || !outcome) return;
      if (outcome.ok) {
        setActiveLicense(outcome.license);
        setLicenseError(null);
      } else if (outcome.reason === 'revoked') {
        setActiveLicense({
          ...cached,
          status: 'revoked',
          lastCheckedAtMs: Date.now(),
        });
        setLicenseError(outcome.message);
      } else if (outcome.reason === 'expired') {
        setLicenseError(outcome.message);
      } else if (outcome.reason !== 'offline') {
        setActiveLicense(null);
        setLicenseError(outcome.message);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const activeLicenseRef = useRef<CachedLicenseState | null>(activeLicense);
  useEffect(() => {
    activeLicenseRef.current = activeLicense;
  }, [activeLicense]);

  const prevLicenseStatusRef = useRef<CachedLicenseState['status'] | null>(
    activeLicense?.status ?? null
  );
  useEffect(() => {
    prevLicenseStatusRef.current = activeLicense?.status ?? null;
  }, [activeLicense?.status]);

  const prevTrialBlockedRef = useRef<boolean>(Boolean(trialState?.blocked));
  useEffect(() => {
    prevTrialBlockedRef.current = Boolean(trialState?.blocked);
  }, [trialState?.blocked]);

  const abortActiveOutputs = useCallback(() => {
    localAbortRef.current?.abort();
    exportAbortRef.current?.abort();
  }, []);

  // Realtime Firestore listener for active/revoked License Key changes from Admin
  const activeLicenseKey = activeLicense?.key ?? '';
  const activeLicenseDeviceId =
    activeLicense?.deviceId ?? machineIdentity.machineId;

  useEffect(() => {
    if (!activeLicenseKey) return;
    return subscribeToLicenseKey(
      activeLicenseKey,
      activeLicenseDeviceId,
      (event) => {
        const prevStatus = prevLicenseStatusRef.current;
        if (event.kind === 'revoked') {
          setActiveLicense(event.cached);
          setClockTickMs(Date.now());
          if (prevStatus !== 'revoked') {
            abortActiveOutputs();
            setLicenseError(event.message);
            setLicenseModalOpen(true);
            notify(event.message, 'warn');
          }
          return;
        }
        if (event.kind === 'deleted' || event.kind === 'device_removed') {
          abortActiveOutputs();
          setActiveLicense(null);
          setClockTickMs(Date.now());
          setLicenseError(event.message);
          setLicenseModalOpen(true);
          notify(event.message, 'warn');
          return;
        }
        if (event.kind === 'expired') {
          const prevLicense = activeLicenseRef.current;
          const wasValid = isLicenseCurrentlyValid(prevLicense, Date.now());
          setActiveLicense(event.cached);
          setClockTickMs(Date.now());
          if (wasValid) {
            abortActiveOutputs();
            setLicenseError(event.message);
            setLicenseModalOpen(true);
            notify(event.message, 'warn');
          }
          return;
        }
        // event.kind === 'active'
        setActiveLicense(event.cached);
        setClockTickMs(Date.now());
        if (prevStatus === 'revoked') {
          setLicenseError(null);
          notify('License Key đã được Admin mở khoá!', 'success');
        }
      },
      () => {
        // Non-fatal offline/network listener errors are logged inside licenseService
      }
    );
  }, [activeLicenseKey, activeLicenseDeviceId, abortActiveOutputs, notify]);

  // Realtime Firestore listener for per-machine Trial block / unblock / extend / reset from Admin
  const trialMachineId = trialSyncedOnce
    ? trialState?.machineId || machineIdentity.machineId
    : '';

  useEffect(() => {
    if (!trialMachineId) return;
    return subscribeToTrial(
      trialMachineId,
      (nextTrial) => {
        const wasBlocked = prevTrialBlockedRef.current;
        setTrialState(nextTrial);
        setClockTickMs(Date.now());

        if (!wasBlocked && nextTrial.blocked) {
          const hasValidLicense = isLicenseCurrentlyValid(
            activeLicenseRef.current,
            Date.now()
          );
          if (!hasValidLicense) {
            const msg =
              'Thiết bị này đã bị Admin tạm khoá dùng thử. Vui lòng nhập License Key hợp lệ để xuất ảnh.';
            abortActiveOutputs();
            setLicenseError(msg);
            setLicenseModalOpen(true);
            notify(msg, 'warn');
          }
        } else if (wasBlocked && !nextTrial.blocked) {
          setLicenseError(null);
          notify('Admin đã mở khoá dùng thử cho thiết bị này!', 'success');
        }
      },
      undefined,
      () => {
        // Non-fatal offline/network listener errors are logged inside licenseService
      }
    );
  }, [trialMachineId, abortActiveOutputs, notify]);

  const accessStatus = evaluateAccessStatus({
    license: activeLicense,
    trial: trialState,
    nowMs: clockTickMs,
    highWaterMarkMs: getHighWaterMarkMs(),
    serverOffsetMs: trialState?.serverOffsetMs ?? 0,
  });

  const ensureCanOutput = useCallback(
    (actionLabel: string): boolean => {
      if (!trialSyncedOnce && !activeLicense && !trialState) {
        notify('Đang kiểm tra trạng thái bản quyền & mã CPU máy, vui lòng thử lại sau 1 giây.', 'info');
        return false;
      }
      const latest = evaluateAccessStatus({
        license: activeLicense,
        trial: trialState,
        nowMs: Date.now(),
        highWaterMarkMs: getHighWaterMarkMs(),
        serverOffsetMs: trialState?.serverOffsetMs ?? 0,
      });
      if (latest.canOutput) return true;
      setLicenseError(latest.reasonMessage);
      setLicenseModalOpen(true);
      notify(`Đã khoá "${actionLabel}" — ${latest.reasonMessage}`, 'warn');
      return false;
    },
    [activeLicense, notify, trialState, trialSyncedOnce]
  );

  const handleActivateLicense = useCallback(
    async (rawKey: string): Promise<LicenseVerifyOutcome> => {
      setLicenseVerifying(true);
      setLicenseError(null);
      try {
        const outcome = await activateLicenseKey(rawKey);
        if (outcome.ok) {
          setActiveLicense(outcome.license);
          setLicenseModalOpen(false);
          notify('Đã kích hoạt License Key thành công!', 'success');
        } else {
          setLicenseError(outcome.message);
        }
        return outcome;
      } finally {
        setLicenseVerifying(false);
      }
    },
    [notify]
  );

  const handleRecheckLicense = useCallback(async () => {
    if (!activeLicense) return;
    setLicenseVerifying(true);
    setLicenseError(null);
    try {
      const outcome = await revalidateCachedLicense();
      if (!outcome) return;
      if (outcome.ok) {
        setActiveLicense(outcome.license);
        notify('License Key vẫn đang hoạt động hợp lệ.', 'success');
      } else {
        if (outcome.reason === 'revoked') {
          setActiveLicense({
            ...activeLicense,
            status: 'revoked',
            lastCheckedAtMs: Date.now(),
          });
        } else if (
          outcome.reason === 'not_found' ||
          outcome.reason === 'device_limit'
        ) {
          setActiveLicense(null);
        }
        setLicenseError(outcome.message);
        notify(outcome.message, 'warn');
      }
    } finally {
      setLicenseVerifying(false);
    }
  }, [activeLicense, notify]);

  const handleClearLicense = useCallback(() => {
    clearCachedLicense();
    setActiveLicense(null);
    setLicenseError(null);
    notify('Đã gỡ License Key khỏi thiết bị này.', 'info');
  }, [notify]);

  const refreshDriveHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const token = await ensureDriveAccessToken(user?.email);
      if (!token) {
        setDriveConnected(false);
        return;
      }
      setDriveConnected(true);
      const items = await listExportedAlbums(token);
      setDriveHistory(items);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearCachedAccessToken();
        setDriveConnected(false);
        setHistoryError(err.message);
      } else {
        setHistoryError(
          err instanceof Error
            ? err.message
            : 'Không thể tải danh sách thư mục Google Drive.'
        );
      }
    } finally {
      setHistoryLoading(false);
    }
  }, [user?.email]);

  const refreshDriveQuota = useCallback(async () => {
    const request = ++quotaRequestRef.current;
    const isLatest = () => request === quotaRequestRef.current;
    setDriveQuotaLoading(true);
    setDriveQuotaError(null);
    try {
      const token = await ensureDriveAccessToken(user?.email);
      if (!token) return;
      const quota = await fetchDriveStorageQuota(token);
      if (isLatest()) setDriveQuota(quota);
    } catch (err) {
      if (isLatest()) {
        setDriveQuotaError(
          err instanceof DriveAuthError || err instanceof DriveApiError
            ? err.message
            : 'Chưa xem được dung lượng Drive. Hãy kiểm tra mạng rồi bấm cập nhật.'
        );
      }
    } finally {
      if (isLatest()) setDriveQuotaLoading(false);
    }
  }, [user?.email]);

  // Never show the previous account's storage
  useEffect(() => {
    quotaRequestRef.current += 1;
    setDriveQuota(null);
    setDriveQuotaError(null);
    setDriveQuotaLoading(false);
    if (user?.email && driveConnected) void refreshDriveQuota();
  }, [user?.email, driveConnected, refreshDriveQuota]);

  // Load Drive history once Drive is connected (skip duplicate fetch right after handleLogin)
  useEffect(() => {
    if (user && driveConnected) {
      if (skipNextAutoRefreshRef.current) {
        skipNextAutoRefreshRef.current = false;
        return;
      }
      void refreshDriveHistory();
    }
  }, [user, driveConnected, refreshDriveHistory]);

  const handleLogin = async (options?: {
    forceConsent?: boolean;
    forceAccountPicker?: boolean;
    loginHint?: string;
    skipHistoryFetch?: boolean;
  }): Promise<{ user: DriveUserProfile; accessToken: string } | null> => {
    const targetEmail = options?.loginHint;
    const forceAccountPicker =
      options?.forceAccountPicker ?? (!targetEmail && !user?.email);
    const useForceConsent =
      options?.forceConsent ??
      (targetEmail ? !hasGrantedDriveBefore(targetEmail) : false);
    setIsSigningIn(true);
    setDriveReconnecting(true);
    setAuthNotice(null);
    try {
      const result = await googleSignIn({
        forceConsent: useForceConsent,
        forceAccountPicker,
        loginHint: forceAccountPicker ? undefined : (targetEmail ?? user?.email ?? undefined),
      });
      if (!result) return null;

      const switchedAccount =
        user?.email &&
        result.user.email &&
        user.email.toLowerCase() !== result.user.email.toLowerCase();

      if (switchedAccount) {
        setLatestDriveAlbum(null);
        setDriveHistory([]);
      }
      setHistoryError(null);
      setUser(result.user);
      setSavedAccounts(getSavedGoogleAccounts());
      setDriveConnected(true);

      if (options?.skipHistoryFetch) {
        // Fast upload path: start uploading immediately without blocking on history API fetch
        skipNextAutoRefreshRef.current = true;
      } else {
        // Load Drive history without invalidating a valid access token on non-auth transient errors
        try {
          const initialAlbums = await listExportedAlbums(result.accessToken);
          skipNextAutoRefreshRef.current = true;
          setDriveHistory(initialAlbums);
        } catch (histErr) {
          if (histErr instanceof DriveAuthError) {
            throw histErr;
          }
          setHistoryError(
            histErr instanceof Error
              ? histErr.message
              : 'Chưa thể tải lịch sử Drive lúc này.'
          );
        }
      }

      notify(
        switchedAccount
          ? `Đã chuyển sang tài khoản ${result.user.email}!`
          : `Đã kết nối Google Drive (${result.user.email || 'Google'}) thành công!`,
        'success'
      );
      return result;
    } catch (err) {
      console.error('Google Drive connection failed:', err);
      clearCachedAccessToken();
      setDriveConnected(false);
      if (err instanceof DriveAuthError) {
        setAuthNotice({
          message: err.message,
          code: 'drive/insufficient-permissions',
        });
        setHistoryError(err.message);
        notify(err.message, 'warn');
      } else if (err instanceof DriveApiError) {
        setAuthNotice({
          message: err.message,
          code: err.reason ? `drive/${err.reason}` : `drive/http-${err.status}`,
          actionUrl: err.actionUrl,
          actionLabel: err.actionLabel,
        });
        setHistoryError(err.message);
        notify(err.message, 'warn');
      } else {
        const formatted = formatGoogleAuthError(err);
        setAuthNotice(formatted);
        notify(formatted.message, 'warn');
      }
      return null;
    } finally {
      setIsSigningIn(false);
      setDriveReconnecting(false);
    }
  };

  const handleSwitchAccount = (targetEmail?: string) => {
    void handleLogin({
      forceAccountPicker: !targetEmail,
      loginHint: targetEmail,
      forceConsent: targetEmail ? !hasGrantedDriveBefore(targetEmail) : false,
    });
  };

  const handleRemoveSavedAccount = (email: string) => {
    setSavedAccounts(removeSavedGoogleAccount(email));
    notify(`Đã xoá ${email} khỏi danh sách tài khoản nhanh.`, 'info');
  };

  const handleSignOut = async () => {
    await logout();
    setUser(null);
    setDriveConnected(false);
    setDriveReconnecting(false);
    setDriveHistory([]);
    setLatestDriveAlbum(null);
    driveJobCtl.clear();
    setHistoryError(null);
    setAuthNotice(null);
    notify(
      'Đã đăng xuất Google Drive. Bạn vẫn có thể gắn Watermark và chép ảnh bình thường.',
      'info'
    );
  };

  // Persist album meta & custom presets locally
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_ALBUM_KEY, JSON.stringify(album));
    } catch {
      // ignore
    }
  }, [album]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PRESETS_KEY, JSON.stringify(customPresets));
    } catch {
      // ignore
    }
  }, [customPresets]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_DRIVE_ORG_KEY,
        JSON.stringify({
          rootName: driveRootName,
          groupByMonth,
          concurrency: uploadConcurrency,
          concurrencyAuto: uploadConcurrency === 0,
        })
      );
    } catch {
      // ignore
    }
  }, [driveRootName, groupByMonth, uploadConcurrency]);

  // Watermark / protection settings change many times per second while a slider
  // is dragged. Serialising them (watermark can embed a large base64 logo) and
  // writing localStorage synchronously on every tick blocked the main thread, so
  // writes are coalesced and flushed after a short pause, on tab hide and on
  // close — nothing is lost.
  const persistRef = useRef<{
    watermark: WatermarkConfig | null;
    protection: ProtectionConfig | null;
    timer: number | null;
  }>({ watermark: null, protection: null, timer: null });

  const flushPersist = useCallback(() => {
    const p = persistRef.current;
    if (p.timer !== null) {
      window.clearTimeout(p.timer);
      p.timer = null;
    }
    if (p.protection) {
      const prot = p.protection;
      p.protection = null;
      try {
        localStorage.setItem(STORAGE_PROTECTION_KEY, JSON.stringify(prot));
      } catch {
        // ignore storage errors
      }
    }
    if (p.watermark) {
      const wm = p.watermark;
      p.watermark = null;
      try {
        localStorage.setItem(STORAGE_WATERMARK_KEY, JSON.stringify(wm));
      } catch {
        // Quota fallback: save watermark settings without large embedded logo
        try {
          localStorage.setItem(
            STORAGE_WATERMARK_KEY,
            JSON.stringify({ ...wm, logoDataUrl: null })
          );
        } catch {
          // ignore storage errors
        }
      }
    }
  }, []);

  const schedulePersist = useCallback(() => {
    const p = persistRef.current;
    if (p.timer !== null) window.clearTimeout(p.timer);
    p.timer = window.setTimeout(flushPersist, 400);
  }, [flushPersist]);

  useEffect(() => {
    persistRef.current.protection = protection;
    schedulePersist();
  }, [protection, schedulePersist]);

  useEffect(() => {
    persistRef.current.watermark = watermark;
    schedulePersist();
  }, [watermark, schedulePersist]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') flushPersist();
    };
    window.addEventListener('pagehide', flushPersist);
    window.addEventListener('beforeunload', flushPersist);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', flushPersist);
      window.removeEventListener('beforeunload', flushPersist);
      document.removeEventListener('visibilitychange', onHide);
      flushPersist();
    };
  }, [flushPersist]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_EXPORT_PREFS_KEY,
        JSON.stringify({
          exportIncludeWatermark,
          preserveDriveNames,
          sharePublic,
          lockViewerDownload,
        })
      );
    } catch {
      // ignore storage errors
    }
  }, [exportIncludeWatermark, preserveDriveNames, sharePublic, lockViewerDownload]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_UI_PREFS_KEY,
        JSON.stringify({ activeView, showFaceGuide })
      );
    } catch {
      // ignore storage errors
    }
  }, [activeView, showFaceGuide]);

  // Browser build: warn before closing the tab while saving / uploading.
  // (The desktop .exe shows its own native "Thoát?" dialog from Electron.)
  const outputBusy = Boolean(localProgress || driveProgress);
  useEffect(() => {
    if (isDesktop || !outputBusy) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDesktop, outputBusy]);

  const activePhoto = photos.find((p) => p.id === activePhotoId) ?? null;
  const allPresets = [...BUILTIN_PRESETS, ...customPresets];

  const handleAddFiles = useCallback(
    async (inputList: FileList | File[] | IncomingPhotoFile[]) => {
      const rawItems: IncomingPhotoFile[] = Array.from(
        inputList as ArrayLike<File | IncomingPhotoFile>
      ).map((item) =>
        item instanceof File ? { file: item } : item
      );

      const expandedItems: IncomingPhotoFile[] = [];
      let detectedRootFolder: string | undefined;

      for (const item of rawItems) {
        if (item.rootFolderName && !detectedRootFolder) {
          detectedRootFolder = item.rootFolderName;
        }
        if (item.directUrl) {
          expandedItems.push(item);
          continue;
        }
        const file = item.file;
        if (!file) continue;
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.zip') || file.type === 'application/zip') {
          try {
            const zip = await JSZip.loadAsync(file);
            const entries = Object.values(zip.files).filter(
              (entry) =>
                !entry.dir &&
                /\.(jpe?g|png|webp)$/i.test(entry.name) &&
                !entry.name.startsWith('__MACOSX/')
            );
            for (const entry of entries) {
              const blob = await entry.async('blob');
              const ext = entry.name.split('.').pop()?.toLowerCase() || 'jpg';
              const mime =
                ext === 'png'
                  ? 'image/png'
                  : ext === 'webp'
                    ? 'image/webp'
                    : 'image/jpeg';
              const segs = entry.name.split('/').filter(Boolean);
              const baseName = segs[segs.length - 1] || entry.name;
              const relDir = segs.length > 1 ? segs.slice(0, -1).join('/') : '';
              expandedItems.push({
                file: new File([blob], baseName, { type: mime }),
                relativeFolder: relDir,
              });
            }
          } catch {
            notify(`Không thể giải nén file ${file.name}.`, 'warn');
          }
        } else if (
          file.type.startsWith('image/') ||
          /\.(jpe?g|png|webp)$/i.test(file.name)
        ) {
          expandedItems.push(item);
        }
      }

      if (expandedItems.length === 0) {
        notify(
          'Không tìm thấy ảnh hợp lệ (JPG, PNG, WebP) trong mục đã tải.',
          'warn'
        );
        return;
      }

      // Instant import for 500-1200 photos: avoid decoding all full-res images on load!
      const added: PhotoItem[] = [];
      let counter = nextCodeNum;
      const batchStamp = Date.now();

      for (let i = 0; i < expandedItems.length; i++) {
        const {
          file,
          directUrl,
          fileName,
          fileSize,
          relativeFolder,
          fileHandle,
          electronMeta,
        } = expandedItems[i];
        const srcUrl = directUrl ?? (file ? URL.createObjectURL(file) : '');
        if (!srcUrl) continue;
        const code = `AB-${String(counter).padStart(3, '0')}`;
        counter += 1;
        const rawName = fileName || file?.name || '';
        const fallbackName =
          rawName && rawName !== 'image.png'
            ? rawName
            : `anh-dan-${code.toLowerCase()}.png`;
        const id = `u-${batchStamp}-${i}-${Math.random().toString(36).slice(2, 6)}`;
        if (fileHandle) {
          registerPhotoFileHandle(id, fileHandle as never);
        }
        if (electronMeta) {
          registerPhotoElectronMeta(id, electronMeta);
        }
        added.push({
          id,
          code,
          name: fallbackName,
          relativeFolder: relativeFolder?.trim() || '',
          src: srcUrl,
          width: 0,
          height: 0,
          originalSizeBytes: fileSize ?? file?.size ?? 0,
          selectedForExport: true,
          clientPicked: false,
          clientNote: '',
        });
      }

      if (added.length > 0) {
        setNextCodeNum(counter);
        setPhotos((prev) => [...prev, ...added]);
        setActivePhotoId(added[0].id);
        setActiveView((prev) => (prev === 'edit' ? 'edit' : 'studio'));
        if (detectedRootFolder) {
          setAlbum((prev) => ({ ...prev, title: detectedRootFolder! }));
        }
        const subCount = new Set(
          added.map((a) => a.relativeFolder).filter(Boolean)
        ).size;
        notify(
          subCount > 0
            ? `Đã nạp nhanh ${added.length} ảnh từ ${subCount} thư mục con (giữ nguyên cấu trúc)!`
            : added.length === 1
              ? `Đã nạp ${added[0].code} và áp dụng Watermark + Anti-AI!`
              : `Đã nạp nhanh ${added.length} ảnh sẵn sàng xử lý ${uploadConcurrency || 'Auto'} luồng song song!`,
          'success'
        );
      }
    },
    [nextCodeNum, notify, uploadConcurrency]
  );

  const handleCopyActiveImage = useCallback(async () => {
    if (!ensureCanOutput('Chép gửi khách')) return;
    if (!activePhoto) {
      notify(
        'Chưa có ảnh nào để sao chép. Hãy dán (Ctrl+V) hoặc tải ảnh lên.',
        'warn'
      );
      return;
    }
    try {
      const canvas = document.createElement('canvas');
      const originalCode = getOriginalPhotoCode(activePhoto.name, activePhoto.code);
      // Same render settings as the "Xem trước" stage, which always shows the watermark.
      // Other tabs follow their own "Chèn Watermark" switch.
      const withWatermark = activeView === 'studio' || exportIncludeWatermark;
      await renderProtectedCanvas(canvas, activePhoto.src, {
        watermark,
        protection,
        photoCode: originalCode,
        targetMaxEdge: protection.resizeMode === 'exact' ? undefined : 1360,
        photoEdit: activePhoto.edit,
        skipWatermark: !withWatermark,
      });
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/png')
      );
      if (!blob) throw new Error('no blob');
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
        notify(
          'Trình duyệt không hỗ trợ chép ảnh trực tiếp. Hãy xuất ra link Drive.',
          'warn'
        );
        return;
      }
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': blob }),
      ]);
      setCopiedFeedback(true);
      window.setTimeout(() => setCopiedFeedback(false), 2000);
      notify(
        withWatermark
          ? `Đã chép ${originalCode} có Watermark! Dán thẳng (Ctrl+V) vào Zalo / Messenger.`
          : `Đã chép ${originalCode} (chỉ ảnh đã sửa, không chèn Watermark)!`,
        'success'
      );
    } catch {
      notify(
        'Trình duyệt chặn chép ảnh tự động. Bạn hãy bấm "Xuất Link Drive".',
        'warn'
      );
    }
  }, [
    activePhoto,
    activeView,
    watermark,
    protection,
    exportIncludeWatermark,
    notify,
    ensureCanOutput,
  ]);

  const handlePasteFromClipboardButton = useCallback(async () => {
    if (!navigator.clipboard?.read) {
      notify(
        'Hãy nhấn trực tiếp Ctrl+V (hoặc Cmd+V) để dán ảnh vào đây.',
        'info'
      );
      return;
    }
    try {
      const items = await navigator.clipboard.read();
      const imageFiles: File[] = [];
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          const ext = imgType.split('/')[1] || 'png';
          imageFiles.push(new File([blob], `anh-dan.${ext}`, { type: imgType }));
        }
      }
      if (imageFiles.length > 0) {
        await handleAddFiles(imageFiles);
      } else {
        notify('Trong clipboard chưa có ảnh. Hãy copy ảnh rồi thử lại.', 'warn');
      }
    } catch {
      notify(
        'Hãy nhấn Ctrl+V (hoặc Cmd+V) trực tiếp trên bàn phím để dán ảnh.',
        'info'
      );
    }
  }, [handleAddFiles, notify]);

  // Global Ctrl+V / Cmd+V paste and Ctrl+C quick copy
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const imageFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) imageFiles.push(file);
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        void handleAddFiles(imageFiles);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (isEditable) return;
      const hasSelection = Boolean(window.getSelection()?.toString());
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'c' &&
        !hasSelection &&
        activeView === 'studio' &&
        activePhoto
      ) {
        e.preventDefault();
        void handleCopyActiveImage();
      }
    };

    window.addEventListener('paste', onPaste);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    activeView,
    activePhoto,
    handleAddFiles,
    handleCopyActiveImage,
  ]);

  // Source photos must stay available until the running export / retry is done
  const blockRemoveWhileExporting = () => {
    if (!localAbortRef.current && !exportAbortRef.current) return false;
    notify('Đang xuất ảnh, hãy chờ xong hoặc bấm Dừng rồi mới xoá ảnh.', 'warn');
    return true;
  };

  const handleRemovePhoto = (id: string) => {
    if (blockRemoveWhileExporting()) return;
    removePhotoLocalRef(id);
    setPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) releasePhotoMemory(target.src);
      if (target && target.src.startsWith('blob:')) {
        URL.revokeObjectURL(target.src);
      }
      const next = prev.filter((p) => p.id !== id);
      if (activePhotoId === id) {
        setActivePhotoId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const handleRemoveSelectedPhotos = () => {
    if (blockRemoveWhileExporting()) return;
    setPhotos((prev) => {
      const toRemove = prev.filter((p) => p.selectedForExport);
      for (const p of toRemove) {
        removePhotoLocalRef(p.id);
        releasePhotoMemory(p.src);
        if (p.src.startsWith('blob:')) {
          URL.revokeObjectURL(p.src);
        }
      }
      const next = prev.filter((p) => !p.selectedForExport);
      if (next.length === 0) {
        clearPhotoLocalRefs();
        clearFaceDetectionCache();
      }
      if (activePhotoId && !next.some((p) => p.id === activePhotoId)) {
        setActivePhotoId(next[0]?.id ?? null);
      }
      if (toRemove.length >= 20) {
        clearImageCaches();
      }
      if (toRemove.length > 0) {
        notify(`Đã xoá ${toRemove.length} ảnh khỏi danh sách chờ.`, 'info');
      }
      return next;
    });
  };

  const handlePickFolderDirect = useCallback(async () => {
    try {
      const picked = await pickLocalFolderForDirectSave();
      if (!picked || picked.entries.length === 0) return;
      await handleAddFiles(
        picked.entries.map((entry) => ({
          file: entry.file,
          directUrl: entry.directUrl,
          fileName: entry.fileName,
          fileSize: entry.fileSize,
          relativeFolder: entry.relativeFolder,
          rootFolderName: entry.rootFolderName,
          fileHandle: entry.fileHandle,
          electronMeta: entry.electronMeta,
        }))
      );
      setLastLocalResult(null);
      notify(
        `Đã liên kết thư mục "${picked.rootName}" (${picked.entries.length} ảnh) — có thể lưu đè trực tiếp đúng file ảnh gốc!`,
        'success'
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      notify(
        err instanceof Error
          ? err.message
          : 'Không thể mở thư mục trực tiếp trên trình duyệt này.',
        'warn'
      );
    }
  }, [handleAddFiles, notify]);

  /** Photos of a job that failed and still have tries left. */
  const pickRetryPhotos = (job: ExportJob, ids?: string[]) => {
    const { matched, missing } = matchItemsToPhotos(retryableItems(job, ids), photos);
    if (matched.length === 0) {
      notify(
        missing.length > 0
          ? 'Ảnh lỗi không còn trong danh sách. Hãy thêm lại ảnh (đúng thư mục) rồi bấm Thử lại.'
          : 'Không còn ảnh nào có thể thử lại.',
        'warn'
      );
      return null;
    }
    if (
      job.restored &&
      !window.confirm(
        `Thử lại ${matched.length} ảnh từ lần mở trước?\n\n` +
          'Phần chỉnh sửa ảnh và watermark của lần đó không còn được giữ. ' +
          'Ảnh sẽ dùng chỉnh sửa và watermark đang đặt hiện tại.'
      )
    ) {
      return null;
    }
    if (missing.length > 0) {
      notify(`${missing.length} ảnh lỗi không còn trong danh sách nên được bỏ qua.`, 'warn');
    }
    return matched.map(({ item, photo }) => ({ itemId: item.id, photoId: photo.id, photo }));
  };

  /** First run ended by an exception: keep it only if some photo was handled. */
  const closeFailedRun = (ctl: ExportJobController) => {
    const job = ctl.current();
    if (job?.items.some((i) => i.attempts > 0 || i.status === 'success')) ctl.finish();
    else ctl.abandon();
  };

  const notifyRetryResult = (job: ExportJob | null, retried: string[]) => {
    if (!job) return;
    const ids = new Set(retried);
    const ok = job.items.filter((i) => ids.has(i.id) && i.status === 'success').length;
    const { failed } = countJob(job);
    notify(
      job.cancelled
        ? `Đã dừng thử lại: ${ok}/${retried.length} ảnh thành công.`
        : `Thử lại xong: ${ok}/${retried.length} ảnh thành công${failed > 0 ? `, còn ${failed} ảnh lỗi` : ''}.`,
      failed > 0 || job.cancelled ? 'warn' : 'success'
    );
  };

  const handleRetryLocal = async (ids?: string[]) => {
    const job = localJobCtl.current();
    if (!job || localAbortRef.current || !ensureCanOutput('Lưu ảnh về máy')) return;
    const picked = pickRetryPhotos(job, ids);
    if (!picked) return;

    const controller = new AbortController();
    localAbortRef.current = controller;
    localJobCtl.beginRetry(picked);
    const run = localRunRef.current;
    const { protection: jobProtection, ...opts } = job.options;
    const common = {
      photos: picked.map((p) => p.photo),
      watermark: run?.watermark ?? watermark,
      protection: jobProtection,
      preserveOriginalName: opts.preserveOriginalName,
      keepOriginalExt: opts.keepOriginalExt ?? true,
      naming: opts.naming,
      albumTitle: opts.albumTitle,
      skipWatermark: opts.skipWatermark,
      abortSignal: controller.signal,
      onProgress: (p: LocalSaveProgress) => setLocalProgress(p),
      tracker: localJobCtl.tracker,
    };
    try {
      window.antiAiDesktop?.setExportActive?.(true);
      const res =
        job.mode === 'zip'
          ? await exportPhotosToZip({
              ...common,
              rootFolderName: opts.zipRootName || 'anh-thu-lai',
              zipNameSuffix: `_thu-lai-${job.retryRuns + 1}`,
            })
          : await exportPhotosLocally({
              ...common,
              mode: job.mode === 'overwrite' ? 'overwrite' : 'copy_to_folder',
              concurrency: uploadConcurrency,
              target: run?.target,
            });
      localRunRef.current = { watermark: common.watermark, target: res.target };
      setLastLocalResult(res);
      const done = localJobCtl.finish({
        cancelled: res.cancelled,
        targetName: job.mode === 'zip' ? job.targetName : res.targetName,
      });
      notifyRetryResult(done, picked.map((p) => p.photoId));
    } catch (err) {
      localJobCtl.finish();
      if (err instanceof DOMException && err.name === 'AbortError') return;
      notify(err instanceof Error ? err.message : 'Không thể thử lại các ảnh lỗi.', 'warn');
    } finally {
      window.antiAiDesktop?.setExportActive?.(false);
      localAbortRef.current = null;
      setLocalProgress(null);
    }
  };

  const handleSaveLocal = async (options: {
    mode: 'overwrite' | 'copy_to_folder';
    preserveOriginalName: boolean;
    keepOriginalExt: boolean;
    naming?: ExportNamingConfig;
  }) => {
    if (!ensureCanOutput('Lưu ảnh về máy') || localAbortRef.current) return;
    const targets = photos.filter((p) => p.selectedForExport);
    if (targets.length === 0) {
      notify('Vui lòng chọn ít nhất 1 ảnh để lưu tại máy tính.', 'warn');
      return;
    }
    const controller = new AbortController();
    localAbortRef.current = controller;
    setLastLocalResult(null);
    localJobCtl.begin(
      createExportJob(
        {
          target: 'local',
          mode: options.mode,
          targetName: '',
          options: {
            protection,
            skipWatermark: !exportIncludeWatermark,
            preserveOriginalName: options.preserveOriginalName,
            keepOriginalExt: options.keepOriginalExt,
            naming: options.naming,
            albumTitle: album.title,
          },
        },
        targets
      )
    );

    try {
      window.antiAiDesktop?.setExportActive?.(true);
      const res = await exportPhotosLocally({
        tracker: localJobCtl.tracker,
        photos: targets,
        watermark,
        protection,
        mode: options.mode,
        preserveOriginalName: options.preserveOriginalName,
        keepOriginalExt: options.keepOriginalExt,
        naming: options.naming,
        albumTitle: album.title,
        skipWatermark: !exportIncludeWatermark,
        concurrency: uploadConcurrency,
        abortSignal: controller.signal,
        onProgress: (p) => setLocalProgress(p),
      });
      setLastLocalResult(res);
      localRunRef.current = { watermark, target: res.target };
      localJobCtl.finish({ cancelled: res.cancelled, targetName: res.targetName });
      notify(
        res.cancelled
          ? `Đã dừng lưu tại ${res.savedCount}/${targets.length} ảnh.`
          : res.mode === 'overwrite'
            ? `Đã lưu đè thành công ${res.savedCount}/${targets.length} ảnh tại "${res.targetName}"!`
            : `Đã lưu ${res.savedCount}/${targets.length} ảnh vào "${res.targetName}"!`,
        res.failedCount > 0 || res.skippedCount > 0 || res.cancelled
          ? 'warn'
          : 'success'
      );
    } catch (err) {
      closeFailedRun(localJobCtl);
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      notify(
        err instanceof Error
          ? err.message
          : 'Không thể lưu ảnh vào thư mục đã chọn.',
        'warn'
      );
    } finally {
      window.antiAiDesktop?.setExportActive?.(false);
      localAbortRef.current = null;
      setLocalProgress(null);
    }
  };

  const handleDownloadZipLocal = async (options: {
    preserveOriginalName: boolean;
    keepOriginalExt: boolean;
    naming?: ExportNamingConfig;
  }) => {
    if (!ensureCanOutput('Tải file ZIP') || localAbortRef.current) return;
    const targets = photos.filter((p) => p.selectedForExport);
    if (targets.length === 0) {
      notify('Vui lòng chọn ít nhất 1 ảnh để đóng gói ZIP.', 'warn');
      return;
    }
    const controller = new AbortController();
    localAbortRef.current = controller;
    setLastLocalResult(null);
    const zipRootName =
      album.title ||
      getLocalSourceInfo().savedRootName ||
      (exportIncludeWatermark ? 'anh-dong-dau' : 'anh-da-chinh-sua');
    localJobCtl.begin(
      createExportJob(
        {
          target: 'local',
          mode: 'zip',
          targetName: `${zipRootName}.zip`,
          options: {
            protection,
            skipWatermark: !exportIncludeWatermark,
            preserveOriginalName: options.preserveOriginalName,
            keepOriginalExt: options.keepOriginalExt,
            naming: options.naming,
            albumTitle: album.title,
            zipRootName,
          },
        },
        targets
      )
    );
    localRunRef.current = { watermark };
    try {
      window.antiAiDesktop?.setExportActive?.(true);
      const res = await exportPhotosToZip({
        tracker: localJobCtl.tracker,
        photos: targets,
        watermark,
        protection,
        rootFolderName: zipRootName,
        preserveOriginalName: options.preserveOriginalName,
        keepOriginalExt: options.keepOriginalExt,
        naming: options.naming,
        albumTitle: album.title,
        skipWatermark: !exportIncludeWatermark,
        abortSignal: controller.signal,
        onProgress: (p) => setLocalProgress(p),
      });
      setLastLocalResult(res);
      localJobCtl.finish({ cancelled: res.cancelled, targetName: res.targetName });
      notify(
        res.cancelled
          ? 'Đã huỷ đóng gói ZIP.'
          : res.savedCount === 0
            ? 'Tất cả ảnh đều lỗi nên không tạo file ZIP.'
            : `Đã tải file ZIP "${res.targetName}" (${res.savedCount} ảnh, giữ nguyên thư mục con)!`,
        res.cancelled || res.failedCount > 0 ? 'warn' : 'success'
      );
    } catch (err) {
      closeFailedRun(localJobCtl);
      notify(
        err instanceof Error ? err.message : 'Không thể tạo file ZIP.',
        'warn'
      );
    } finally {
      window.antiAiDesktop?.setExportActive?.(false);
      localAbortRef.current = null;
      setLocalProgress(null);
    }
  };

  const handleCancelLocalSave = () => {
    if (!localAbortRef.current) return;
    const ok = window.confirm(
      'Bạn có chắc muốn DỪNG lưu ảnh không?\n\n' +
        'Các ảnh chưa xử lý xong sẽ KHÔNG được lưu. Ảnh đã lưu xong vẫn giữ nguyên.'
    );
    if (!ok) return;
    localAbortRef.current?.abort();
    notify('Đang dừng lưu file tại máy tính...', 'info');
  };

  const handleToggleExport = (id: string) => {
    setPhotos((prev) =>
      prev.map((p) =>
        p.id === id ? { ...p, selectedForExport: !p.selectedForExport } : p
      )
    );
  };

  const handleSelectAllExport = (selected: boolean) => {
    setPhotos((prev) =>
      prev.map((p) => ({ ...p, selectedForExport: selected }))
    );
  };

  const handleApplyPreset = (preset: WatermarkPreset) => {
    setWatermark((prev) => ({
      // Keep the user's text style when a preset does not define it
      fontFamily: prev.fontFamily,
      fontItalic: prev.fontItalic,
      subFontScale: prev.subFontScale,
      trackingFontScale: prev.trackingFontScale,
      cornerFontSize: prev.cornerFontSize,
      ...WATERMARK_STYLE_RESET,
      ...preset.watermark,
      logoDataUrl: preset.watermark.logoDataUrl ?? prev.logoDataUrl,
    }));
    if (preset.protection) {
      // Custom presets saved before "Cạnh dài" was removed may still carry maxEdge.
      const { maxEdge: _legacyMaxEdge, ...presetProtection } =
        preset.protection as typeof preset.protection & { maxEdge?: unknown };
      void _legacyMaxEdge;
      setProtection((prev) => ({ ...prev, ...presetProtection }));
    }
    notify(`Đã áp dụng mẫu "${preset.name}".`, 'success');
  };

  const handleSavePreset = (name: string) => {
    const newPreset: WatermarkPreset = {
      id: `custom-${Date.now()}`,
      name,
      description: 'Mẫu Watermark tuỳ chỉnh',
      isCustom: true,
      watermark: { ...watermark },
      protection: {
        quality: protection.quality,
        antiInpaintGrid: protection.antiInpaintGrid,
        antiInpaintIntensity: protection.antiInpaintIntensity,
      },
    };
    setCustomPresets((prev) => [...prev, newPreset]);
    notify(`Đã lưu mẫu "${name}".`, 'success');
  };

  const handleDeletePreset = (id: string) => {
    setCustomPresets((prev) => prev.filter((p) => p.id !== id));
    notify('Đã xoá mẫu tuỳ chỉnh.', 'info');
  };

  const handleApplyFolderLink = async (raw?: string): Promise<void> => {
    const candidate = (raw ?? folderLinkInput).trim();
    if (!candidate) return;
    setFolderLinkError(null);

    const parsedId = extractDriveFolderId(candidate);
    if (!parsedId) {
      setFolderLinkError(
        'Link chưa đúng định dạng thư mục Google Drive (ví dụ: https://drive.google.com/drive/folders/...).'
      );
      return;
    }

    setFolderLinkBusy(true);
    try {
      let accountEmail = user?.email ?? null;
      let token = await ensureDriveAccessToken(accountEmail);
      if (!token) {
        const loginResult = await handleLogin({
          forceAccountPicker: !user?.email,
          loginHint: user?.email ?? undefined,
          skipHistoryFetch: true,
        });
        if (!loginResult) return;
        token = loginResult.accessToken;
        accountEmail = loginResult.user.email ?? accountEmail;
      }
      const verified = await verifyDriveFolderById(token, parsedId);
      setTargetDriveFolder(verified, accountEmail);
      setFolderLinkInput('');
      setFolderLinkError(null);
      notify(
        `Đã chọn thư mục đích "${verified.name}". Ảnh sẽ được xếp gọn riêng bên trong!`,
        'success'
      );
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearCachedAccessToken();
        setDriveConnected(false);
        setFolderLinkError(err.message);
        notify(err.message, 'warn');
      } else {
        const msg =
          err instanceof Error
            ? err.message
            : 'Không thể kiểm tra thư mục Google Drive này.';
        setFolderLinkError(msg);
        notify(msg, 'warn');
      }
    } finally {
      setFolderLinkBusy(false);
    }
  };

  const handleBrowseDriveFolders = async (
    parentId = 'root'
  ): Promise<DriveTargetFolder[]> => {
    let token = await ensureDriveAccessToken(user?.email);
    if (!token) {
      const loginResult = await handleLogin({
        forceAccountPicker: !user?.email,
        loginHint: user?.email ?? undefined,
        skipHistoryFetch: true,
      });
      if (!loginResult) {
        throw new Error('Vui lòng đăng nhập Google Drive để xem danh sách thư mục.');
      }
      token = loginResult.accessToken;
    }
    try {
      return await listDriveFolders(token, parentId);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearCachedAccessToken();
        setDriveConnected(false);
      }
      throw err;
    }
  };

  const handleCreateDriveFolder = async (
    parentId: string,
    name: string
  ): Promise<DriveTargetFolder | null> => {
    let token = await ensureDriveAccessToken(user?.email);
    if (!token) {
      const loginResult = await handleLogin({
        forceAccountPicker: !user?.email,
        loginHint: user?.email ?? undefined,
        skipHistoryFetch: true,
      });
      if (!loginResult) return null;
      token = loginResult.accessToken;
    }
    const created = await createDriveSubfolder(token, parentId, name);
    notify(`Đã tạo thư mục "${created.name}" trên Google Drive.`, 'success');
    return created;
  };

  /** Current Drive token, signing in first when needed. */
  const acquireDriveToken = async (): Promise<{ token: string; email: string | null } | null> => {
    const email = user?.email ?? null;
    const token = await ensureDriveAccessToken(email);
    if (token) return { token, email };
    const loginResult = await handleLogin({
      forceConsent: email ? !hasGrantedDriveBefore(email) : false,
      forceAccountPicker: !email,
      loginHint: email ?? undefined,
      skipHistoryFetch: true,
    });
    if (!loginResult) return null;
    return { token: loginResult.accessToken, email: loginResult.user.email ?? email };
  };

  /** The session ended during the run: uploaded photos are kept, ask to reconnect. */
  const handleDriveAuthLost = (job: ExportJob | null): boolean => {
    if (!job?.items.some((i) => i.status === 'failed' && i.errorKind === 'auth')) return false;
    clearCachedAccessToken();
    setDriveConnected(false);
    notify('Phiên đăng nhập Google hết hạn. Hãy kết nối lại rồi bấm Thử lại ảnh lỗi.', 'warn');
    return true;
  };

  const handleRetryDrive = async (ids?: string[]) => {
    const job = driveJobCtl.current();
    if (!job?.album || driveProgress || exportAbortRef.current) return;
    if (!ensureCanOutput('Xuất lên Google Drive')) return;
    const picked = pickRetryPhotos(job, ids);
    if (!picked) return;
    const target = job.album;
    const wrongAccount = (email?: string | null) =>
      Boolean(
        email &&
          job.options.accountEmail &&
          email.toLowerCase() !== job.options.accountEmail.toLowerCase()
      );
    const warnAccount = () =>
      notify(`Album này thuộc tài khoản ${job.options.accountEmail}. Hãy chuyển về tài khoản đó rồi thử lại.`, 'warn');
    if (wrongAccount(user?.email)) {
      warnAccount();
      return;
    }

    const controller = new AbortController();
    exportAbortRef.current = controller;
    try {
      const auth = await acquireDriveToken();
      if (!auth) return;
      setDriveConnected(true);
      if (wrongAccount(auth.email)) {
        warnAccount();
        return;
      }
      driveJobCtl.beginRetry(picked);
      window.antiAiDesktop?.setExportActive?.(true);
      await uploadBatchIntoExistingFolder({
        accessToken: auth.token,
        getToken: () => ensureDriveAccessToken(auth.email),
        folderId: target.id,
        photos: picked.map((p) => p.photo),
        watermark: driveRunRef.current?.watermark ?? watermark,
        protection: job.options.protection,
        lockViewerDownload: job.options.lockViewerDownload ?? true,
        concurrency: uploadConcurrency || 4,
        preserveOriginalNames: job.options.preserveOriginalName,
        skipWatermark: job.options.skipWatermark,
        abortSignal: controller.signal,
        onProgress: (p) => setDriveProgress(p),
        tracker: driveJobCtl.tracker,
      });
      const done = driveJobCtl.finish({ cancelled: controller.signal.aborted });
      if (done) {
        const { success, failed } = countJob(done);
        const update = (a: DriveAlbumItem): DriveAlbumItem =>
          a.id === target.id ? { ...a, fileCount: success, failedCount: failed } : a;
        setLatestDriveAlbum((prev) => (prev ? update(prev) : prev));
        setDriveHistory((prev) => prev.map(update));
      }
      if (!handleDriveAuthLost(done)) {
        notifyRetryResult(done, picked.map((p) => p.photoId));
      }
    } catch (err) {
      driveJobCtl.finish();
      notify(err instanceof Error ? err.message : 'Không thể thử lại các ảnh lỗi.', 'warn');
    } finally {
      window.antiAiDesktop?.setExportActive?.(false);
      exportAbortRef.current = null;
      setDriveProgress(null);
      void refreshDriveQuota();
    }
  };

  const handleExportToDrive = async () => {
    if (!ensureCanOutput('Xuất lên Google Drive') || exportAbortRef.current) return;
    const targets = photos.filter((p) => p.selectedForExport);
    if (targets.length === 0) {
      notify('Vui lòng chọn ít nhất 1 ảnh ở danh sách để tải lên Drive.', 'warn');
      return;
    }
    setActiveView('export');
    const auth = await acquireDriveToken();
    if (!auth) return;
    const { token, email: activeEmail } = auth;
    setDriveConnected(true);

    // If user pasted a Drive folder link in the input box without clicking "Chọn link", verify & lock it now
    let resolvedTargetFolder = folderFor(activeEmail);
    if (!resolvedTargetFolder && folderLinkInput.trim()) {
      const parsedId = extractDriveFolderId(folderLinkInput);
      if (!parsedId) {
        setFolderLinkError(
          'Link thư mục chưa đúng định dạng. Hãy kiểm tra lại hoặc xoá trống để dùng thư mục mặc định.'
        );
        notify('Link thư mục Google Drive chưa hợp lệ.', 'warn');
        return;
      }
      setFolderLinkBusy(true);
      setFolderLinkError(null);
      try {
        resolvedTargetFolder = await verifyDriveFolderById(token, parsedId);
        setTargetDriveFolder(resolvedTargetFolder, activeEmail);
        setFolderLinkInput('');
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Không thể truy cập thư mục Google Drive từ link đã dán.';
        setFolderLinkError(msg);
        notify(msg, 'warn');
        return;
      } finally {
        setFolderLinkBusy(false);
      }
    }

    const controller = new AbortController();
    exportAbortRef.current = controller;
    driveJobCtl.begin(
      createExportJob(
        {
          target: 'drive',
          mode: 'drive',
          targetName: album.title,
          options: {
            protection,
            skipWatermark: !exportIncludeWatermark,
            preserveOriginalName: preserveDriveNames,
            lockViewerDownload,
            accountEmail: activeEmail,
          },
        },
        targets
      )
    );
    driveRunRef.current = { watermark };

    try {
      window.antiAiDesktop?.setExportActive?.(true);
      const created = await exportAlbumToDrive({
        tracker: driveJobCtl.tracker,
        onAlbumReady: (folder) => driveJobCtl.patch({ album: folder }),
        accessToken: token,
        getToken: () => ensureDriveAccessToken(activeEmail),
        albumTitle: album.title,
        rootFolderName: driveRootName,
        targetRootFolder: resolvedTargetFolder,
        groupByMonth,
        photos: targets,
        watermark,
        protection,
        sharePublic,
        lockViewerDownload,
        concurrency: uploadConcurrency || 4,
        preserveOriginalNames: preserveDriveNames,
        skipWatermark: !exportIncludeWatermark,
        abortSignal: controller.signal,
        onProgress: (p) => setDriveProgress(p),
      });
      const finishedJob = driveJobCtl.finish({ cancelled: Boolean(created.cancelled) });
      setLatestDriveAlbum(created);
      setDriveHistory((prev) => [
        created,
        ...prev.filter((item) => item.id !== created.id),
      ]);

      // Automatically copy the generated Google Drive link for instant paste!
      try {
        await navigator.clipboard.writeText(created.webViewLink);
        notify(
          created.cancelled
            ? `Đã dừng tải ở ${created.fileCount ?? 0}/${targets.length} ảnh — link đã được copy.`
            : created.failedCount
              ? `Đã tải ${created.fileCount ?? 0}/${targets.length} ảnh (${created.failedCount} ảnh lỗi) và copy link!`
              : `Đã xếp gọn ${created.fileCount ?? targets.length} ảnh vào "${created.locationPath || resolvedTargetFolder?.name || driveRootName}" và copy link!`,
          created.failedCount || created.cancelled ? 'warn' : 'success'
        );
      } catch {
        notify(
          `Đã tạo link Google Drive chứa ${created.fileCount ?? targets.length} ảnh bảo vệ.`,
          'success'
        );
      }
      handleDriveAuthLost(finishedJob);
    } catch (err) {
      closeFailedRun(driveJobCtl);
      if (err instanceof DriveAuthError) {
        clearCachedAccessToken();
        setDriveConnected(false);
        setHistoryError(err.message);
        notify(err.message, 'warn');
      } else {
        notify(
          err instanceof Error
            ? err.message
            : 'Không thể tải ảnh lên Google Drive.',
          'warn'
        );
      }
    } finally {
      window.antiAiDesktop?.setExportActive?.(false);
      exportAbortRef.current = null;
      setDriveProgress(null);
      void refreshDriveQuota();
    }
  };

  const handleCancelExport = () => {
    if (!exportAbortRef.current) return;
    const ok = window.confirm(
      'Bạn có chắc muốn DỪNG tải ảnh lên Google Drive không?\n\n' +
        'Các ảnh chưa tải xong sẽ KHÔNG có trên Drive.'
    );
    if (!ok) return;
    exportAbortRef.current?.abort();
    notify('Đang dừng xuất ảnh sau khi hoàn tất các ảnh hiện tại...', 'info');
  };

  const handleDeleteDriveAlbum = async (targetAlbum: DriveAlbumItem) => {
    const token = await ensureDriveAccessToken(user?.email);
    if (!token) {
      setDriveConnected(false);
      notify('Vui lòng bấm Kết nối lại Drive (1 chạm) rồi thử xoá lại.', 'warn');
      return;
    }
    setDriveConnected(true);
    try {
      await deleteDriveFolder(token, targetAlbum.id);
      setDriveHistory((prev) => prev.filter((item) => item.id !== targetAlbum.id));
      if (latestDriveAlbum?.id === targetAlbum.id) {
        setLatestDriveAlbum(null);
      }
      if (driveJobCtl.current()?.album?.id === targetAlbum.id) driveJobCtl.clear();
      void refreshDriveQuota();
      notify(
        `Đã xoá vĩnh viễn "${targetAlbum.name}" khỏi Google Drive và lịch sử tạo.`,
        'info'
      );
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearCachedAccessToken();
        setDriveConnected(false);
        setHistoryError(err.message);
        notify(err.message, 'warn');
      } else {
        notify(
          err instanceof Error
            ? err.message
            : 'Không thể xoá vĩnh viễn thư mục Google Drive này.',
          'warn'
        );
      }
    }
  };

  const handleDeleteAllDriveAlbums = async () => {
    const token = await ensureDriveAccessToken(user?.email);
    if (!token) {
      setDriveConnected(false);
      notify('Vui lòng bấm Kết nối lại Drive (1 chạm) rồi thử lại.', 'warn');
      return;
    }
    setDriveConnected(true);
    const targets = [...driveHistory];
    if (targets.length === 0) return;

    try {
      for (let i = 0; i < targets.length; i++) {
        setDriveProgress({
          current: i + 1,
          total: targets.length,
          label: `Đang xoá vĩnh viễn "${targets[i].name}"...`,
        });
        await deleteDriveFolder(token, targets[i].id);
      }
      setDriveHistory([]);
      setLatestDriveAlbum(null);
      driveJobCtl.clear();
      void refreshDriveQuota();
      notify(
        `Đã xoá vĩnh viễn toàn bộ ${targets.length} thư mục và dọn sạch lịch sử tạo.`,
        'info'
      );
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearCachedAccessToken();
        setDriveConnected(false);
        setHistoryError(err.message);
        notify(err.message, 'warn');
      } else {
        notify(
          err instanceof Error
            ? err.message
            : 'Không thể xoá hết lịch sử Google Drive.',
          'warn'
        );
        void refreshDriveHistory();
      }
    } finally {
      setDriveProgress(null);
    }
  };

  const handleOrganizeLegacyAlbums = async () => {
    const token = await ensureDriveAccessToken(user?.email);
    if (!token) {
      setDriveConnected(false);
      notify('Vui lòng bấm Kết nối lại Drive (1 chạm) rồi thử lại.', 'warn');
      return;
    }
    setDriveConnected(true);
    try {
      const movedCount = await organizeExistingAlbums({
        accessToken: token,
        albums: driveHistory,
        rootFolderName: driveRootName,
        targetRootFolder: targetDriveFolder,
        groupByMonth,
        onProgress: (current, total) =>
          setDriveProgress({
            current,
            total,
            label: `Đang gom gọn bộ ảnh cũ (${current}/${total})...`,
          }),
      });
      await refreshDriveHistory();
      if (movedCount > 0) {
        notify(
          `Đã gom gọn ${movedCount} bộ ảnh cũ vào "${targetDriveFolder?.name || driveRootName}".`,
          'success'
        );
      }
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearCachedAccessToken();
        setDriveConnected(false);
        setHistoryError(err.message);
        notify(err.message, 'warn');
      } else {
        notify(
          err instanceof Error
            ? err.message
            : 'Không thể sắp xếp lại các thư mục cũ.',
          'warn'
        );
      }
    } finally {
      setDriveProgress(null);
    }
  };

  return (
    <div
      className="min-h-screen lg:h-screen flex flex-col bg-[#0B0B0C] text-[#F4F3EF] relative"
      onDragEnter={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setGlobalDragging(true);
        }
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) {
          setGlobalDragging(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setGlobalDragging(false);
        void collectDroppedFiles(e.dataTransfer).then((items) => {
          if (items.length > 0) {
            void handleAddFiles(items);
          }
        });
      }}
    >
      {/* Fullscreen drag-and-drop overlay */}
      {globalDragging && (
        <div
          onDragLeave={() => setGlobalDragging(false)}
          className="fixed inset-0 z-50 bg-[#0B0B0C]/85 backdrop-blur-sm border-2 border-dashed border-[#E5A93B] flex flex-col items-center justify-center gap-3 pointer-events-none"
        >
          <ClipboardPaste className="w-10 h-10 text-[#E5A93B]" />
          <div className="text-xl font-semibold text-[#F4F3EF]">
            Thả thư mục (gồm cả thư mục con) hoặc ảnh vào đây
          </div>
          <div className="text-sm text-[#A1A1AA]">
            Không cần nén ZIP — tự giữ nguyên cây thư mục khi tải lên Google Drive
          </div>
        </div>
      )}

      {/* Top Bar Contract: 3 clean zones with zero overflow/scrollbars */}
      <header className="h-[62px] shrink-0 overflow-hidden flex items-center justify-between gap-3 lg:gap-6 px-4 lg:px-6 border-b border-white/[0.08] bg-[#0E0E10]">
        {/* Zone 1: Brand wordmark */}
        <button
          type="button"
          onClick={() => setActiveView('studio')}
          className="inline-flex items-center gap-2 text-base lg:text-lg font-bold tracking-tight text-[#F4F3EF] whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span className="w-7 h-7 rounded-lg bg-[#E5A93B]/15 border border-[#E5A93B]/35 flex items-center justify-center shrink-0">
            <Stamp className="w-4 h-4 text-[#E5A93B]" />
          </span>
          <span>Anti AI Photo</span>
        </button>

        {/* Zone 2: Clean segmented navigation (no scrollbars, no negative offsets) */}
        <nav
          aria-label="Điều hướng chính"
          className="flex items-center gap-0.5 sm:gap-1 p-1 rounded-xl bg-[#09090B] border border-white/[0.08] shrink-0"
        >
          {(
            [
              { id: 'studio', label: 'Watermark', icon: Stamp },
              { id: 'edit', label: 'Chỉnh sửa', icon: SlidersHorizontal },
              { id: 'local', label: 'Lưu về máy', icon: HardDriveDownload },
              { id: 'export', label: 'Xuất Drive', icon: CloudUpload },
              { id: 'manager', label: 'Kho ảnh', icon: FolderKanban },
            ] as Array<{
              id: ActiveView;
              label: string;
              icon: typeof Stamp;
            }>
          ).map((nav) => {
            const isActive = activeView === nav.id;
            const Icon = nav.icon;
            return (
              <button
                key={nav.id}
                type="button"
                title={nav.label}
                aria-label={nav.label}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => setActiveView(nav.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 lg:px-3.5 py-2 rounded-lg text-xs lg:text-[13px] font-medium whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                  isActive
                    ? 'bg-[#1F1F25] text-[#F4F3EF] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.4)]'
                    : 'text-[#A1A1AA] hover:text-[#F4F3EF] hover:bg-white/[0.04]'
                }`}
              >
                <Icon
                  className={`w-3.5 h-3.5 shrink-0 transition-colors ${
                    isActive ? 'text-[#E5A93B]' : 'text-[#71717A]'
                  }`}
                />
                <span className="hidden md:inline">{nav.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Zone 3: License / 1-Hour Trial countdown badge + Primary action (NO Admin button) */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={toggleTheme}
            data-testid="theme-toggle"
            title={theme === 'light' ? 'Chuyển sang giao diện tối' : 'Chuyển sang giao diện sáng'}
            aria-label={theme === 'light' ? 'Chuyển sang giao diện tối' : 'Chuyển sang giao diện sáng'}
            className="w-9 h-9 rounded-xl inline-flex items-center justify-center shrink-0 border border-white/[0.12] bg-white/[0.06] hover:bg-white/[0.12] text-[#E4E4E7] transition-colors cursor-pointer"
          >
            {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
          </button>
          {(() => {
            const isCheckingInitial = !trialSyncedOnce && !activeLicense && !trialState;
            return (
              <button
                type="button"
                data-testid="license-status-badge"
                onClick={() => setLicenseModalOpen(true)}
                title="Mã CPU máy, trạng thái dùng thử & nhập License Key"
                className={`inline-flex items-center gap-1.5 px-2.5 lg:px-3 py-2 rounded-xl text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isCheckingInitial
                    ? 'bg-[#17171A] hover:bg-[#1E1E22] border-white/15 text-[#A1A1AA]'
                    : accessStatus.mode === 'licensed'
                      ? 'bg-[#121A14] hover:bg-[#17231A] border-[#22C55E]/30 text-[#86EFAC]'
                      : accessStatus.mode === 'trial_active'
                        ? 'bg-[#1E1910] hover:bg-[#2A2215] border-[#E5A93B]/35 text-[#F6D58E]'
                        : 'bg-red-500/12 hover:bg-red-500/20 border-red-500/35 text-red-200'
                }`}
              >
                {isCheckingInitial ? (
                  <Clock className="w-3.5 h-3.5 shrink-0 animate-pulse" />
                ) : accessStatus.mode === 'licensed' ? (
                  <KeyRound className="w-3.5 h-3.5 shrink-0" />
                ) : accessStatus.mode === 'trial_active' ? (
                  <Clock className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="font-mono tabular-nums">
                  {isCheckingInitial
                    ? 'Kiểm tra…'
                    : accessStatus.mode === 'licensed'
                      ? activeLicense?.isLifetime
                        ? 'VIP'
                        : accessStatus.remainingMs < 86_400_000
                          ? formatCountdownMs(accessStatus.remainingMs)
                          : `${Math.max(1, Math.ceil(((activeLicense?.expiresAtMs ?? 0) - clockTickMs) / 86_400_000))}n`
                      : accessStatus.mode === 'trial_active'
                        ? formatCountdownMs(accessStatus.remainingMs)
                        : accessStatus.mode === 'license_revoked' ||
                            accessStatus.mode === 'trial_blocked'
                          ? 'Đã khoá'
                          : 'Hết hạn'}
                </span>
                <span className="hidden xl:inline text-[11px] opacity-85">
                  {isCheckingInitial
                    ? ''
                    : accessStatus.mode === 'licensed'
                      ? ''
                      : accessStatus.mode === 'trial_active'
                        ? 'Dùng thử'
                        : accessStatus.mode === 'license_revoked' ||
                            accessStatus.mode === 'trial_blocked'
                          ? ''
                          : 'Nhập Key'}
                </span>
              </button>
            );
          })()}

          <button
            type="button"
            disabled={!activePhoto}
            onClick={handleCopyActiveImage}
            className={`copy-client-btn inline-flex items-center gap-2 px-3.5 lg:px-4 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
              copiedFeedback
                ? 'bg-[#22C55E] text-[#052E16]'
                : 'bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C]'
            }`}
          >
            {copiedFeedback ? (
              <Check className="w-3.5 h-3.5 stroke-[2.5]" />
            ) : (
              <ClipboardCopy className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">
              {copiedFeedback ? 'Đã chép! Dán Zalo' : 'Chép gửi khách'}
            </span>
            <span className="sm:hidden">
              {copiedFeedback ? 'Đã chép!' : 'Chép ảnh'}
            </span>
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        {activeView === 'edit' && (
          <PhotoEditorView
            photo={activePhoto}
            allPhotos={photos}
            includeWatermark={exportIncludeWatermark}
            exportBusy={Boolean(localProgress || driveProgress)}
            onChangeIncludeWatermark={setExportIncludeWatermark}
            onSelectPhoto={setActivePhotoId}
            onToggleSelectExport={handleToggleExport}
            onSelectAllExport={handleSelectAllExport}
            onUpdateEdit={(photoId, edit) => {
              setPhotos((prev) =>
                prev.map((p) => (p.id === photoId ? { ...p, edit } : p))
              );
            }}
            onBatchApplyColor={(color: ColorAdjustments, targetIds: string[]) => {
              const idSet = new Set(targetIds);
              setPhotos((prev) =>
                prev.map((p) => {
                  if (!idSet.has(p.id)) return p;
                  const next: PhotoEditConfig = {
                    ...clonePhotoEdit(p.edit),
                    color: { ...color },
                  };
                  return { ...p, edit: hasActivePhotoEdit(next) ? next : undefined };
                })
              );
              notify(`Đã áp dụng màu cho ${targetIds.length} ảnh đã chọn.`, 'success');
            }}
            onBatchApplyEditPatch={(patch, targetIds, message, strokeTools) => {
              const idSet = new Set(targetIds);
              const { strokes: sourceStrokes, ...fields } = patch;
              const toolSet = strokeTools ? new Set<RetouchBrushTool>(strokeTools) : null;
              setPhotos((prev) =>
                prev.map((p) => {
                  if (!idSet.has(p.id)) return p;
                  const base = clonePhotoEdit(p.edit);
                  const next: PhotoEditConfig = { ...base, ...fields };
                  if (toolSet) {
                    // Replace this photo's strokes of the copied tools (auto-detected
                    // spots are per photo, so they are kept).
                    const kept = base.strokes.filter(
                      (s) => !toolSet.has(s.tool) || s.id.startsWith('auto_spot_')
                    );
                    const copied = (sourceStrokes ?? []).map((s, i) => ({
                      ...s,
                      id: `${s.id}_c${p.id}_${i}`,
                      points: s.points.map((pt) => ({ ...pt })),
                    }));
                    next.strokes = [...kept, ...copied];
                  }
                  return { ...p, edit: hasActivePhotoEdit(next) ? next : undefined };
                })
              );
              notify(`${message} cho ${targetIds.length} ảnh đã chọn.`, 'success');
            }}
            onBatchAutoTrim={async (tolerance, marginPct, targetIds, onProgress) => {
              const targets = photos.filter((p) => targetIds.includes(p.id));
              let trimmedCount = 0;
              let done = 0;
              const updates = new Map<string, PhotoEditConfig>();
              for (const p of targets) {
                try {
                  const base = clonePhotoEdit(p.edit);
                  const detected = await autoDetectPhotoBorderCrop(
                    p.src,
                    tolerance,
                    marginPct,
                    base.rotation,
                    base.flipX
                  );
                  if (isCropModified(detected)) trimmedCount++;
                  updates.set(p.id, { ...base, crop: detected });
                } catch {
                  // skip failed photo safely
                }
                done++;
                onProgress?.(done, targets.length);
                await new Promise((r) => window.setTimeout(r, 0));
              }
              setPhotos((prev) =>
                prev.map((p) => {
                  const next = updates.get(p.id);
                  if (!next) return p;
                  return { ...p, edit: hasActivePhotoEdit(next) ? next : undefined };
                })
              );
              notify(
                `Auto-Cut hoàn tất: phát hiện & cắt viền ${trimmedCount}/${targets.length} ảnh.`,
                trimmedCount > 0 ? 'success' : 'info'
              );
            }}
            onBatchAutoColor={async (targetIds, onProgress) => {
              const targets = photos.filter((p) => targetIds.includes(p.id));
              let done = 0;
              const updates = new Map<string, PhotoEditConfig>();
              for (const p of targets) {
                try {
                  const base = clonePhotoEdit(p.edit);
                  const color = await autoAnalyzePhotoColor(
                    p.src,
                    base.crop,
                    base.rotation,
                    base.flipX
                  );
                  updates.set(p.id, { ...base, color });
                } catch {
                  // skip failed photo safely
                }
                done++;
                onProgress?.(done, targets.length);
                await new Promise((r) => window.setTimeout(r, 0));
              }
              setPhotos((prev) =>
                prev.map((p) => {
                  const next = updates.get(p.id);
                  if (!next) return p;
                  return { ...p, edit: hasActivePhotoEdit(next) ? next : undefined };
                })
              );
              notify(`Auto Đẹp màu hoàn tất cho ${updates.size}/${targets.length} ảnh!`, 'success');
            }}
            onBatchAutoEnhanceAll={async (tolerance, marginPct, targetIds, onProgress) => {
              const targets = photos.filter((p) => targetIds.includes(p.id));
              let trimmedCount = 0;
              let done = 0;
              const updates = new Map<string, PhotoEditConfig>();
              for (const p of targets) {
                try {
                  const base = clonePhotoEdit(p.edit);
                  const detected = await autoDetectPhotoBorderCrop(
                    p.src,
                    tolerance,
                    marginPct,
                    base.rotation,
                    base.flipX
                  );
                  if (isCropModified(detected)) trimmedCount++;
                  const color = await autoAnalyzePhotoColor(
                    p.src,
                    detected,
                    base.rotation,
                    base.flipX
                  );
                  updates.set(p.id, { ...base, crop: detected, color });
                } catch {
                  // skip failed photo safely
                }
                done++;
                onProgress?.(done, targets.length);
                await new Promise((r) => window.setTimeout(r, 0));
              }
              setPhotos((prev) =>
                prev.map((p) => {
                  const next = updates.get(p.id);
                  if (!next) return p;
                  return { ...p, edit: hasActivePhotoEdit(next) ? next : undefined };
                })
              );
              notify(
                `Auto hoàn tất ${updates.size} ảnh (cắt viền ${trimmedCount} ảnh + cân bằng sáng màu)!`,
                'success'
              );
            }}
            onBatchAutoSpots={async (sensitivity, includeBackdropDust, targetIds, onProgress) => {
              const targets = photos.filter((p) => targetIds.includes(p.id));
              let totalFound = 0;
              let done = 0;
              const updates = new Map<string, PhotoEditConfig>();
              for (const p of targets) {
                try {
                  const base = clonePhotoEdit(p.edit);
                  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
                    const el = new Image();
                    if (!p.src.startsWith('data:') && !p.src.startsWith('blob:')) {
                      el.crossOrigin = 'anonymous';
                    }
                    el.onload = () => resolve(el);
                    el.onerror = () => reject(new Error('load failed'));
                    el.src = p.src;
                  });
                  const faces = await detectFacesFromDrawable(
                    p.src,
                    img,
                    img.naturalWidth,
                    img.naturalHeight
                  ).catch(() => []);
                  const detected = await autoDetectPhotoSpots(p.src, base, faces, {
                    sensitivity,
                    includeBackdropDust,
                  });
                  totalFound += detected.length;
                  const manualStrokes = base.strokes.filter((s) => !s.id.startsWith('auto_spot_'));
                  updates.set(p.id, { ...base, strokes: [...manualStrokes, ...detected] });
                } catch {
                  // skip failed photo safely
                }
                done++;
                onProgress?.(done, targets.length);
                await new Promise((r) => window.setTimeout(r, 0));
              }
              setPhotos((prev) =>
                prev.map((p) => {
                  const next = updates.get(p.id);
                  if (!next) return p;
                  return { ...p, edit: hasActivePhotoEdit(next) ? next : undefined };
                })
              );
              notify(
                `Auto xoá vết hoàn tất ${updates.size}/${targets.length} ảnh (phát hiện ${totalFound} điểm mụn/bụi)!`,
                totalFound > 0 ? 'success' : 'info'
              );
            }}
            onBatchAutoWrinkle={async (strength, tolerance, targetIds, onProgress) => {
              const targets = photos.filter((p) => targetIds.includes(p.id));
              const idSet = new Set(targets.map((p) => p.id));
              setPhotos((prev) =>
                prev.map((p) => {
                  if (!idSet.has(p.id)) return p;
                  const next: PhotoEditConfig = {
                    ...clonePhotoEdit(p.edit),
                    autoBackdropSmooth: true,
                    autoBackdropStrength: strength,
                    autoBackdropTolerance: tolerance,
                  };
                  return { ...p, edit: hasActivePhotoEdit(next) ? next : undefined };
                })
              );
              onProgress?.(targets.length, targets.length);
              notify(`Đã bật Auto xoá nhăn phông cho ${targets.length} ảnh đã chọn!`, 'success');
            }}
            onBatchAutoClothes={async (strength, targetIds, onProgress) => {
              const targets = photos.filter((p) => targetIds.includes(p.id));
              const idSet = new Set(targets.map((p) => p.id));
              setPhotos((prev) =>
                prev.map((p) => {
                  if (!idSet.has(p.id)) return p;
                  const next: PhotoEditConfig = {
                    ...clonePhotoEdit(p.edit),
                    autoClothesSmooth: true,
                    autoClothesStrength: strength,
                  };
                  return { ...p, edit: hasActivePhotoEdit(next) ? next : undefined };
                })
              );
              onProgress?.(targets.length, targets.length);
              notify(`Đã bật Auto xoá nhăn áo cho ${targets.length} ảnh đã chọn!`, 'success');
            }}
            onBatchAutoLip={async (color, opacity, gloss, targetIds, onProgress) => {
              const targets = photos.filter((p) => targetIds.includes(p.id));
              const idSet = new Set(targets.map((p) => p.id));
              setPhotos((prev) =>
                prev.map((p) => {
                  if (!idSet.has(p.id)) return p;
                  const next: PhotoEditConfig = {
                    ...clonePhotoEdit(p.edit),
                    autoLipEnabled: true,
                    autoLipColor: color,
                    autoLipOpacity: opacity,
                    autoLipGloss: gloss,
                  };
                  return { ...p, edit: hasActivePhotoEdit(next) ? next : undefined };
                })
              );
              onProgress?.(targets.length, targets.length);
              notify(`Đã bật Auto tô môi cho ${targets.length} ảnh đã chọn!`, 'success');
            }}
            onOpenLocalSave={() => setActiveView('local')}
            onQuickDownloadZip={() =>
              void handleDownloadZipLocal({
                preserveOriginalName: true,
                keepOriginalExt: false,
              })
            }
            onQuickExportDrive={() => void handleExportToDrive()}
            onGoToWatermark={() => setActiveView('studio')}
            onAddFiles={handleAddFiles}
            onPickFolderDirect={
              getLocalSourceInfo().hasElectronBridge ||
              (getLocalSourceInfo().hasDirectoryPicker &&
                !getLocalSourceInfo().isIframe)
                ? () => void handlePickFolderDirect()
                : undefined
            }
            onNotify={notify}
          />
        )}

        {activeView === 'studio' && (
          <>
            <Filmstrip
              photos={photos}
              activeId={activePhotoId}
              onSelect={setActivePhotoId}
              onAddFiles={handleAddFiles}
              onPickFolderDirect={
                getLocalSourceInfo().hasElectronBridge ||
                (getLocalSourceInfo().hasDirectoryPicker &&
                  !getLocalSourceInfo().isIframe)
                  ? () => void handlePickFolderDirect()
                  : undefined
              }
              onPasteClick={handlePasteFromClipboardButton}
              onToggleExport={handleToggleExport}
              onRemove={handleRemovePhoto}
              onRemoveSelected={handleRemoveSelectedPhotos}
              onSelectAllExport={handleSelectAllExport}
            />
            <CanvasStage
              photo={activePhoto}
              watermark={watermark}
              protection={protection}
              showFaceGuide={showFaceGuide}
              onAddFiles={handleAddFiles}
              onPasteClick={handlePasteFromClipboardButton}
              onNotify={notify}
            />
            <InspectorPanel
              watermark={watermark}
              protection={protection}
              presets={allPresets}
              showFaceGuide={showFaceGuide}
              onToggleFaceGuide={setShowFaceGuide}
              onChangeWatermark={(patch) =>
                setWatermark((prev) => {
                  const next = { ...prev, ...patch };
                  // The photo code size used to inherit cornerFontSize when unset, so
                  // dragging "Cỡ chữ dòng bản quyền" also moved the photo code. Pin the
                  // code at its current size the moment the corner size changes so the
                  // two sliders stay independent (existing renders stay identical).
                  if (
                    'cornerFontSize' in patch &&
                    !('photoCodeFontSize' in patch) &&
                    prev.photoCodeFontSize === undefined
                  ) {
                    next.photoCodeFontSize = prev.cornerFontSize ?? 13;
                  }
                  return next;
                })
              }
              onChangeProtection={(patch) =>
                setProtection((prev) => ({ ...prev, ...patch }))
              }
              onApplyPreset={handleApplyPreset}
              onSavePreset={handleSavePreset}
              onDeletePreset={handleDeletePreset}
              samplePhoto={activePhoto ?? photos[0] ?? null}
              targetPhotos={photos.filter((p) => p.selectedForExport)}
              onOpenExportView={() => setActiveView('export')}
              onNotify={notify}
              footer={
                <OutputActionBar
                  selectedCount={photos.reduce((n, p) => n + (p.selectedForExport ? 1 : 0), 0)}
                  totalCount={photos.length}
                  busyKind={driveProgress ? 'drive' : localProgress ? 'local' : null}
                  progress={driveProgress ?? localProgress}
                  onSaveLocal={() => setActiveView('local')}
                  onExportDrive={() => void handleExportToDrive()}
                  onCancelJob={() => {
                    if (driveProgress) handleCancelExport();
                    else if (localProgress) handleCancelLocalSave();
                  }}
                  onClearSelection={() => handleSelectAllExport(false)}
                />
              }
            />
          </>
        )}

        {activeView === 'local' && (
          <LocalSaveView
            photos={photos}
            watermark={watermark}
            protection={protection}
            album={album}
            uploadConcurrency={uploadConcurrency}
            localProgress={localProgress}
            lastResult={lastLocalResult}
            onChangeProtection={(patch) =>
              setProtection((prev) => ({ ...prev, ...patch }))
            }
            onChangeUploadConcurrency={setUploadConcurrency}
            onPickFolderDirect={() => void handlePickFolderDirect()}
            onSaveLocal={(opts) => void handleSaveLocal(opts)}
            onDownloadZip={(opts) => void handleDownloadZipLocal(opts)}
            onCancelSave={handleCancelLocalSave}
            onBackToStudio={() => setActiveView('studio')}
            exportJob={localJob}
            onRetryFailed={(ids) => void handleRetryLocal(ids)}
            onDismissResult={() => {
              localJobCtl.clear();
              setLastLocalResult(null);
            }}
            outputLocked={trialSyncedOnce && !accessStatus.canOutput}
            lockReason={accessStatus.reasonMessage}
            onOpenLicenseModal={() => setLicenseModalOpen(true)}
            includeWatermark={exportIncludeWatermark}
            onChangeIncludeWatermark={setExportIncludeWatermark}
            preferredPreviewPhotoId={activePhotoId}
          />
        )}

        {activeView === 'export' && (
          <ExportView
            user={user}
            photos={photos}
            watermark={watermark}
            protection={protection}
            album={album}
            driveRootName={driveRootName}
            targetDriveFolder={targetDriveFolder}
            folderLinkInput={folderLinkInput}
            folderLinkBusy={folderLinkBusy}
            folderLinkError={folderLinkError}
            groupByMonth={groupByMonth}
            uploadConcurrency={uploadConcurrency || 4}
            preserveOriginalNames={preserveDriveNames}
            sharePublic={sharePublic}
            lockViewerDownload={lockViewerDownload}
            driveProgress={driveProgress}
            driveConnected={driveConnected}
            driveReconnecting={driveReconnecting}
            isSigningIn={isSigningIn}
            authNotice={authNotice}
            latestDriveAlbum={latestDriveAlbum}
            driveHistory={driveHistory}
            historyLoading={historyLoading}
            historyError={historyError}
            onChangeAlbum={(patch) =>
              setAlbum((prev) => ({ ...prev, ...patch }))
            }
            onChangeProtection={(patch) =>
              setProtection((prev) => ({ ...prev, ...patch }))
            }
            onChangeDriveRootName={setDriveRootName}
            onChangeFolderLinkInput={(val) => {
              setFolderLinkInput(val);
              if (folderLinkError) setFolderLinkError(null);
            }}
            onApplyFolderLink={handleApplyFolderLink}
            onSelectTargetFolder={(folder) => {
              setTargetDriveFolder(folder);
              setFolderLinkInput('');
              setFolderLinkError(null);
              notify(
                `Đã chọn thư mục đích "${folder.name}" trên Google Drive.`,
                'success'
              );
            }}
            onClearTargetFolder={() => {
              setTargetDriveFolder(null);
              setFolderLinkError(null);
              notify('Đã chuyển về thư mục gốc mặc định trên Drive.', 'info');
            }}
            onBrowseDriveFolders={handleBrowseDriveFolders}
            onCreateDriveFolder={handleCreateDriveFolder}
            onChangeGroupByMonth={setGroupByMonth}
            onChangeUploadConcurrency={setUploadConcurrency}
            onChangePreserveOriginalNames={setPreserveDriveNames}
            onChangeSharePublic={setSharePublic}
            onChangeLockViewerDownload={setLockViewerDownload}
            onExportToDrive={handleExportToDrive}
            onCancelExport={handleCancelExport}
            exportJob={driveJob}
            onRetryFailed={(ids) => void handleRetryDrive(ids)}
            onDismissResult={() => driveJobCtl.clear()}
            driveQuota={driveQuota}
            driveQuotaLoading={driveQuotaLoading}
            driveQuotaError={driveQuotaError}
            onRefreshQuota={() => void refreshDriveQuota()}
            onRefreshHistory={refreshDriveHistory}
            onDeleteAlbum={handleDeleteDriveAlbum}
            onDeleteAllAlbums={handleDeleteAllDriveAlbums}
            onOrganizeLegacyAlbums={handleOrganizeLegacyAlbums}
            onReconnectDrive={() =>
              void handleLogin({
                forceConsent: user?.email ? !hasGrantedDriveBefore(user.email) : true,
                forceAccountPicker: !user,
                loginHint: user?.email ?? undefined,
              })
            }
            savedAccounts={savedAccounts}
            onSwitchAccount={handleSwitchAccount}
            onRemoveSavedAccount={handleRemoveSavedAccount}
            onSignOut={handleSignOut}
            onNotify={notify}
            outputLocked={trialSyncedOnce && !accessStatus.canOutput}
            lockReason={accessStatus.reasonMessage}
            onOpenLicenseModal={() => setLicenseModalOpen(true)}
            includeWatermark={exportIncludeWatermark}
            onChangeIncludeWatermark={setExportIncludeWatermark}
            preferredPreviewPhotoId={activePhotoId}
          />
        )}

        {activeView === 'manager' && (
          <DriveManagerView
            folders={driveHistory}
            foldersLoading={historyLoading}
            foldersError={historyError}
            isSignedIn={Boolean(user)}
            isSigningIn={isSigningIn}
            driveConnected={driveConnected}
            driveReconnecting={driveReconnecting}
            studioPhotos={photos}
            watermark={watermark}
            protection={protection}
            lockViewerDownload={lockViewerDownload}
            onRefreshFolders={refreshDriveHistory}
            onDeleteFolder={handleDeleteDriveAlbum}
            onReconnectDrive={() =>
              void handleLogin({
                forceConsent: user?.email ? !hasGrantedDriveBefore(user.email) : true,
                forceAccountPicker: !user,
                loginHint: user?.email ?? undefined,
              })
            }
            onAuthExpired={(msg) => {
              clearCachedAccessToken();
              setDriveConnected(false);
              setHistoryError(msg);
            }}
            onNotify={notify}
          />
        )}

      </div>

      {/* Customer License / Trial Modal (no mandatory startup block; blocks output when expired) */}
      <LicenseKeyModal
        open={licenseModalOpen}
        machineIdentity={machineIdentity}
        trialState={trialState}
        activeLicense={activeLicense}
        accessStatus={accessStatus}
        verifying={licenseVerifying}
        errorMessage={licenseError}
        onClose={() => setLicenseModalOpen(false)}
        onActivateKey={handleActivateLicense}
        onRecheckLicense={handleRecheckLicense}
        onClearLicense={handleClearLicense}
      />

      {/* Software copyright bar */}
      <footer className="h-[26px] shrink-0 px-4 lg:px-6 border-t border-white/[0.06] bg-[#0B0B0C] flex items-center justify-between text-[11px] text-[#71717A]">
        <span className="truncate">
          Anti AI Photo — Bản quyền phần mềm thuộc về{' '}
          <strong className="text-[#A1A1AA] font-semibold">Chinh</strong>
        </span>
        <div className="flex items-center gap-3 shrink-0">
          {isDesktop && (
            <div className="flex items-center gap-1 text-[#A1A1AA]">
              <button
                type="button"
                onClick={async () => {
                  const factor = await window.antiAiDesktop?.zoomOut?.();
                  if (typeof factor === 'number')
                    setDesktopZoomPct(Math.round(factor * 100));
                }}
                title="Thu nhỏ giao diện (Ctrl -)"
                className="w-5 h-5 rounded hover:bg-white/10 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <Minus className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={async () => {
                  const factor = await window.antiAiDesktop?.resetZoom?.();
                  if (typeof factor === 'number')
                    setDesktopZoomPct(Math.round(factor * 100));
                }}
                title="Đưa tỷ lệ về 100% (Ctrl 0)"
                className="px-1.5 h-5 rounded hover:bg-white/10 hover:text-white font-mono text-[10px] leading-none flex items-center justify-center transition-colors cursor-pointer"
              >
                {desktopZoomPct}%
              </button>
              <button
                type="button"
                onClick={async () => {
                  const factor = await window.antiAiDesktop?.zoomIn?.();
                  if (typeof factor === 'number')
                    setDesktopZoomPct(Math.round(factor * 100));
                }}
                title="Phóng to giao diện (Ctrl +)"
                className="w-5 h-5 rounded hover:bg-white/10 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <Plus className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => void window.antiAiDesktop?.toggleFullscreen?.()}
                title="Toàn màn hình (F11)"
                className="w-5 h-5 rounded hover:bg-white/10 hover:text-white flex items-center justify-center transition-colors cursor-pointer ml-0.5"
              >
                <Maximize2 className="w-3 h-3" />
              </button>
            </div>
          )}
          <span className="font-mono shrink-0 hidden sm:inline">
            © 2026 Chinh
          </span>
        </div>
      </footer>

      {/* Toast notifications */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-lg text-xs font-medium shadow-2xl border max-w-[90vw] text-center ${
            toast.kind === 'warn'
              ? 'bg-[#211612] border-[#E5A93B]/60 text-[#F5E6C4]'
              : toast.kind === 'success'
                ? 'bg-[#141A15] border-[#4ADE80]/40 text-[#E4F7EA]'
                : 'bg-[#1C1C20] border-white/[0.16] text-[#F4F3EF]'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
