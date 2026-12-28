import { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  CloudUpload,
  Copy,
  ExternalLink,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderTree,
  HardDrive,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Link2,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  Search,
  ShieldCheck,
  Square,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  AuthNotice,
  DriveUserProfile,
  SavedGoogleAccount,
} from '../services/googleAuth';
import { ANTI_AI_LEVEL_CONFIG } from '../data/presets';
import { DriveStorageCard } from './DriveStorageCard';
import { ExportPreviewCard } from './ExportPreviewCard';
import { ExportResultPanel } from './ExportResultPanel';
import type { ExportJob } from '../utils/exportRetry';
import { ResizeControls } from './ResizeControls';
import {
  formatBytes,
  formatQualitySummary,
  formatResizeSummary,
} from '../utils/watermarkEngine';
import type {
  AlbumMeta,
  PhotoItem,
  ProtectionConfig,
  WatermarkConfig,
} from '../types/studio';
import type {
  DriveAlbumItem,
  DriveExportProgress,
  DriveStorageQuota,
  DriveTargetFolder,
} from '../services/googleDrive';

interface ExportViewProps {
  user: DriveUserProfile | null;
  photos: PhotoItem[];
  watermark: WatermarkConfig;
  protection: ProtectionConfig;
  album: AlbumMeta;
  driveRootName: string;
  targetDriveFolder: DriveTargetFolder | null;
  folderLinkInput: string;
  folderLinkBusy: boolean;
  folderLinkError: string | null;
  groupByMonth: boolean;
  uploadConcurrency: number;
  preserveOriginalNames?: boolean;
  sharePublic: boolean;
  lockViewerDownload: boolean;
  driveProgress: DriveExportProgress | null;
  driveConnected: boolean;
  driveReconnecting: boolean;
  isSigningIn?: boolean;
  authNotice?: AuthNotice | null;
  latestDriveAlbum: DriveAlbumItem | null;
  driveHistory: DriveAlbumItem[];
  historyLoading: boolean;
  historyError: string | null;
  onChangeAlbum: (patch: Partial<AlbumMeta>) => void;
  onChangeProtection: (patch: Partial<ProtectionConfig>) => void;
  onChangeDriveRootName: (value: string) => void;
  onChangeFolderLinkInput: (value: string) => void;
  onApplyFolderLink: (raw?: string) => Promise<void>;
  onSelectTargetFolder: (folder: DriveTargetFolder) => void;
  onClearTargetFolder: () => void;
  onBrowseDriveFolders: (parentId?: string) => Promise<DriveTargetFolder[]>;
  onCreateDriveFolder: (parentId: string, name: string) => Promise<DriveTargetFolder | null>;
  onChangeGroupByMonth: (value: boolean) => void;
  onChangeUploadConcurrency: (value: number) => void;
  onChangePreserveOriginalNames?: (value: boolean) => void;
  onChangeSharePublic: (value: boolean) => void;
  onChangeLockViewerDownload: (value: boolean) => void;
  onExportToDrive: () => void;
  onCancelExport: () => void;
  exportJob: ExportJob | null;
  onRetryFailed: (ids?: string[]) => void;
  onDismissResult: () => void;
  driveQuota: DriveStorageQuota | null;
  driveQuotaLoading: boolean;
  driveQuotaError: string | null;
  onRefreshQuota: () => void;
  onRefreshHistory: () => void;
  onDeleteAlbum: (album: DriveAlbumItem) => Promise<void>;
  onDeleteAllAlbums: () => Promise<void>;
  onOrganizeLegacyAlbums: () => Promise<void>;
  onReconnectDrive: () => void;
  savedAccounts?: SavedGoogleAccount[];
  onSwitchAccount?: (targetEmail?: string) => void;
  onRemoveSavedAccount?: (email: string) => void;
  onSignOut: () => void;
  onNotify: (msg: string, kind?: 'info' | 'success' | 'warn') => void;
  outputLocked?: boolean;
  lockReason?: string;
  onOpenLicenseModal?: () => void;
  includeWatermark?: boolean;
  onChangeIncludeWatermark?: (value: boolean) => void;
  preferredPreviewPhotoId?: string | null;
}

type ExportConfirmModal =
  | { kind: 'single'; album: DriveAlbumItem }
  | { kind: 'all'; count: number }
  | { kind: 'organize'; count: number }
  | null;

export function ExportView({
  user,
  photos,
  watermark,
  protection,
  album,
  driveRootName,
  targetDriveFolder,
  folderLinkInput,
  folderLinkBusy,
  folderLinkError,
  groupByMonth,
  uploadConcurrency,
  preserveOriginalNames = true,
  sharePublic,
  lockViewerDownload,
  driveProgress,
  driveConnected,
  driveReconnecting,
  isSigningIn = false,
  authNotice = null,
  latestDriveAlbum,
  driveHistory,
  historyLoading,
  historyError,
  onChangeAlbum,
  onChangeProtection,
  onChangeDriveRootName,
  onChangeFolderLinkInput,
  onApplyFolderLink,
  onSelectTargetFolder,
  onClearTargetFolder,
  onBrowseDriveFolders,
  onCreateDriveFolder,
  onChangeGroupByMonth,
  onChangeUploadConcurrency,
  onChangePreserveOriginalNames,
  onChangeSharePublic,
  onChangeLockViewerDownload,
  onExportToDrive,
  onCancelExport,
  exportJob,
  onRetryFailed,
  onDismissResult,
  driveQuota,
  driveQuotaLoading,
  driveQuotaError,
  onRefreshQuota,
  onRefreshHistory,
  onDeleteAlbum,
  onDeleteAllAlbums,
  onOrganizeLegacyAlbums,
  includeWatermark = true,
  onChangeIncludeWatermark,
  onReconnectDrive,
  savedAccounts = [],
  onSwitchAccount,
  onRemoveSavedAccount,
  onSignOut,
  onNotify,
  outputLocked = false,
  lockReason,
  onOpenLicenseModal,
  preferredPreviewPhotoId = null,
}: ExportViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmModal, setConfirmModal] = useState<ExportConfirmModal>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [collapsedHistoryGroups, setCollapsedHistoryGroups] = useState<
    Record<string, boolean>
  >({});

  // Drive Folder Picker Modal state
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [pickerFolders, setPickerFolders] = useState<DriveTargetFolder[]>([]);
  const [pickerTrail, setPickerTrail] = useState<DriveTargetFolder[]>([
    { id: 'root', name: 'Drive của tôi', webViewLink: 'https://drive.google.com/drive/my-drive' },
  ]);
  const [pickerSearch, setPickerSearch] = useState('');
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  const selectedPhotos = useMemo(
    () => photos.filter((p) => p.selectedForExport),
    [photos]
  );
  const selectedSubfolderCount = useMemo(
    () =>
      new Set(
        selectedPhotos
          .map((p) => p.relativeFolder?.trim())
          .filter((s): s is string => Boolean(s))
      ).size,
    [selectedPhotos]
  );
  const totalOriginalBytes = useMemo(
    () => selectedPhotos.reduce((sum, p) => sum + (p.originalSizeBytes || 0), 0),
    [selectedPhotos]
  );
  const isBusy = Boolean(driveProgress);
  const progressPct = driveProgress
    ? Math.min(
        100,
        Math.round(
          (driveProgress.current / Math.max(1, driveProgress.total)) * 100
        )
      )
    : 0;
  const formatEta = (sec: number) => {
    const s = Math.max(0, Math.round(sec));
    if (s < 60) return `${s} giây`;
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return rem > 0 ? `${m} phút ${rem} giây` : `${m} phút`;
  };

  const unorganizedCount = driveHistory.filter((item) => !item.isOrganized).length;

  const now = new Date();
  const yyyy = String(now.getFullYear());
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const monthKey = `${yyyy}-${mm}`;
  const previewRoot = targetDriveFolder
    ? targetDriveFolder.name
    : driveRootName.trim() || 'Anti AI Photo - Ảnh Gửi Khách';
  const previewAlbum = `${yyyy}-${mm}-${dd} · ${album.title.trim() || 'Bộ ảnh xem trước'}`;
  const previewPath = groupByMonth
    ? `${previewRoot} / ${monthKey} / ${previewAlbum}`
    : `${previewRoot} / ${previewAlbum}`;

  const currentPickerNode = pickerTrail[pickerTrail.length - 1];
  const filteredPickerFolders = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return pickerFolders;
    return pickerFolders.filter((f) => f.name.toLowerCase().includes(q));
  }, [pickerFolders, pickerSearch]);

  const loadPickerLevel = async (parentId: string) => {
    setPickerLoading(true);
    setPickerError(null);
    try {
      const list = await onBrowseDriveFolders(parentId);
      setPickerFolders(list);
    } catch (err) {
      setPickerFolders([]);
      setPickerError(
        err instanceof Error
          ? err.message
          : 'Không thể tải danh sách thư mục trên Google Drive.'
      );
    } finally {
      setPickerLoading(false);
    }
  };

  const handleOpenFolderPicker = async () => {
    setPickerOpen(true);
    setPickerSearch('');
    setNewFolderName('');
    setPickerTrail([
      {
        id: 'root',
        name: 'Drive của tôi',
        webViewLink: 'https://drive.google.com/drive/my-drive',
      },
    ]);
    await loadPickerLevel('root');
  };

  const handleEnterPickerFolder = async (folder: DriveTargetFolder) => {
    setPickerSearch('');
    setPickerTrail((prev) => [...prev, folder]);
    await loadPickerLevel(folder.id);
  };

  const handleJumpBreadcrumb = async (index: number) => {
    const node = pickerTrail[index];
    if (!node) return;
    setPickerSearch('');
    setPickerTrail((prev) => prev.slice(0, index + 1));
    await loadPickerLevel(node.id);
  };

  const handleCreateFolderInsidePicker = async () => {
    const clean = newFolderName.trim();
    if (!clean || creatingFolder) return;
    setCreatingFolder(true);
    setPickerError(null);
    try {
      const created = await onCreateDriveFolder(currentPickerNode.id, clean);
      if (created) {
        setNewFolderName('');
        setPickerFolders((prev) =>
          [...prev, created].sort((a, b) => a.name.localeCompare(b.name, 'vi'))
        );
      }
    } catch (err) {
      setPickerError(
        err instanceof Error ? err.message : 'Không thể tạo thư mục mới.'
      );
    } finally {
      setCreatingFolder(false);
    }
  };

  const groupedHistory = useMemo(() => {
    const groups = new Map<string, DriveAlbumItem[]>();
    for (const item of driveHistory) {
      const key = item.isOrganized
        ? item.monthKey || 'Khác'
        : 'Chưa phân nhóm (gốc Drive)';
      const bucket = groups.get(key) ?? [];
      bucket.push(item);
      groups.set(key, bucket);
    }
    return Array.from(groups.entries());
  }, [driveHistory]);

  const antiAiActiveLayers = [
    protection.antiAiNoise &&
      `Nhiễu đối kháng RGB (${protection.antiAiNoiseIntensity})`,
    protection.antiInpaintGrid && 'Lưới sóng chéo',
    protection.antiAiMicroDots && 'Chấm tần số cao',
    protection.antiAiDualPolarity && 'Chữ 2 cực sáng/tối',
  ].filter(Boolean) as string[];

  const handleCopyLink = async (id: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 2000);
      onNotify('Đã sao chép link Google Drive! Dán gửi khách ngay.', 'success');
    } catch {
      onNotify('Không thể sao chép tự động, vui lòng bôi đen copy link.', 'warn');
    }
  };

  const handleExecuteModal = async () => {
    if (!confirmModal) return;
    setModalBusy(true);
    try {
      if (confirmModal.kind === 'single') {
        await onDeleteAlbum(confirmModal.album);
      } else if (confirmModal.kind === 'all') {
        await onDeleteAllAlbums();
      } else if (confirmModal.kind === 'organize') {
        await onOrganizeLegacyAlbums();
      }
      setConfirmModal(null);
    } finally {
      setModalBusy(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto studio-scroll bg-[#0B0B0C]">
      <div className="max-w-[1160px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 pb-20 space-y-6">
        {/* Heading + Connected Google account */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-5">
          <div className="space-y-1 min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#F4F3EF]">
              Xuất hàng loạt lên Google Drive
            </h1>
            <p className="text-xs sm:text-sm text-[#A1A1AA] max-w-2xl leading-relaxed">
              Tự gắn Watermark, resize, gom gọn theo tháng và tạo link chia sẻ gửi khách hàng ngay.
            </p>
          </div>

          <div className="relative flex items-center gap-3 text-xs">
            {user ? (
              <>
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || 'Google'}
                    referrerPolicy="no-referrer"
                    className="w-7 h-7 rounded-full object-cover border border-white/15"
                  />
                ) : (
                  <div className="w-7 h-7 rounded-full bg-[#E5A93B]/20 text-[#E5A93B] flex items-center justify-center font-semibold">
                    {(user.displayName || user.email || 'G')[0].toUpperCase()}
                  </div>
                )}
                <div className="text-left">
                  <div className="font-medium text-[#F4F3EF] leading-tight">
                    {user.displayName || 'Tài khoản Google'}
                  </div>
                  <div className="text-[11px] text-[#71717A]">{user.email}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setAccountMenuOpen((open) => !open)}
                  className="ml-1 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#19191D] hover:bg-[#24242B] text-[#D4D4D8] hover:text-[#F4F3EF] transition-colors cursor-pointer"
                >
                  <span>Đổi tài khoản</span>
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              </>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isSigningIn}
                  onClick={onReconnectDrive}
                  className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-white hover:bg-[#F3F4F6] disabled:opacity-60 text-[#1F1F1F] font-semibold text-xs shadow-sm transition-colors cursor-pointer"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 48 48"
                    className="w-4 h-4 shrink-0"
                  >
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                  </svg>
                  <span>
                    {isSigningIn ? 'Đang đăng nhập...' : 'Đăng nhập Google Drive'}
                  </span>
                </button>
                {savedAccounts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setAccountMenuOpen((open) => !open)}
                    className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg bg-[#19191D] hover:bg-[#24242B] text-[#D4D4D8] hover:text-[#F4F3EF] transition-colors cursor-pointer"
                  >
                    <span>Tài khoản đã lưu</span>
                    <ChevronDown className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {accountMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setAccountMenuOpen(false)}
                />
                <div className="absolute right-0 top-full mt-2 z-40 w-[290px] rounded-xl bg-[#141418] border border-white/[0.12] shadow-2xl p-2 space-y-1">
                  <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-[#71717A]">
                    Tài khoản Google
                  </div>

                  {savedAccounts.map((acc) => {
                    const isCurrent = Boolean(
                      user?.email &&
                        acc.email.toLowerCase() === user.email.toLowerCase()
                    );
                    return (
                      <div
                        key={acc.email}
                        className={`flex items-center gap-2 px-2 py-1.5 rounded-lg transition-colors ${
                          isCurrent
                            ? 'bg-[#E5A93B]/10 border border-[#E5A93B]/25'
                            : 'hover:bg-white/[0.06]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            if (!isCurrent) onSwitchAccount?.(acc.email);
                          }}
                          className="flex-1 flex items-center gap-2 min-w-0 text-left cursor-pointer"
                        >
                          {acc.photoURL ? (
                            <img
                              src={acc.photoURL}
                              alt={acc.displayName}
                              referrerPolicy="no-referrer"
                              className="w-6 h-6 rounded-full object-cover border border-white/15 shrink-0"
                            />
                          ) : (
                            <div className="w-6 h-6 rounded-full bg-[#E5A93B]/20 text-[#E5A93B] flex items-center justify-center font-semibold text-[11px] shrink-0">
                              {(acc.displayName || acc.email)[0].toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium text-[#F4F3EF] truncate">
                              {acc.displayName}
                            </div>
                            <div className="text-[10px] text-[#A1A1AA] truncate">
                              {acc.email}
                            </div>
                          </div>
                          {isCurrent && (
                            <Check className="w-3.5 h-3.5 text-[#E5A93B] shrink-0" />
                          )}
                        </button>
                        {!isCurrent && onRemoveSavedAccount && (
                          <button
                            type="button"
                            onClick={() => onRemoveSavedAccount(acc.email)}
                            title="Xoá khỏi danh sách nhanh"
                            className="p-1 rounded text-[#71717A] hover:text-red-300 hover:bg-red-500/10 cursor-pointer shrink-0"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    );
                  })}

                  <div className="my-1 border-t border-white/[0.08]" />

                  <button
                    type="button"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onSwitchAccount?.(undefined);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-[#E5A93B] hover:bg-[#E5A93B]/10 transition-colors cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5 shrink-0" />
                    <span>Thêm / đăng nhập tài khoản khác</span>
                  </button>

                  {user && (
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        onSignOut();
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-[#A1A1AA] hover:text-red-300 hover:bg-red-500/10 transition-colors cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5 shrink-0" />
                      <span>Đăng xuất tài khoản hiện tại</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {/* 4-Metric Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl bg-[#111114] border border-white/[0.08] px-4 py-3 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#A1A1AA]">
              <ImageIcon className="w-3.5 h-3.5 text-[#E5A93B]" />
              <span>Ảnh sẽ xuất</span>
            </div>
            <div className="flex items-baseline gap-1.5 font-mono tabular-nums">
              <span className="text-xl font-bold text-[#F4F3EF]">
                {selectedPhotos.length.toLocaleString('vi-VN')}
              </span>
              {photos.length > selectedPhotos.length && (
                <span className="text-[11px] text-[#71717A]">
                  / {photos.length.toLocaleString('vi-VN')}
                </span>
              )}
            </div>
          </div>

          <div className="rounded-xl bg-[#111114] border border-white/[0.08] px-4 py-3 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#A1A1AA]">
              <Layers className="w-3.5 h-3.5 text-[#E5A93B]" />
              <span>Cấu trúc thư mục</span>
            </div>
            <div className="flex items-baseline gap-1.5 font-mono tabular-nums">
              <span className="text-xl font-bold text-[#F4F3EF]">
                {selectedSubfolderCount > 0 ? selectedSubfolderCount : 1}
              </span>
              <span className="text-[11px] text-[#71717A]">
                {selectedSubfolderCount > 0 ? 'nhánh con' : 'album gọn'}
              </span>
            </div>
          </div>

          <div className="rounded-xl bg-[#111114] border border-white/[0.08] px-4 py-3 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#A1A1AA]">
              <HardDrive className="w-3.5 h-3.5 text-[#E5A93B]" />
              <span>Dung lượng gốc</span>
            </div>
            <div className="text-xl font-bold font-mono tabular-nums text-[#F4F3EF]">
              {formatBytes(totalOriginalBytes)}
            </div>
          </div>

          <div className="rounded-xl bg-[#111114] border border-white/[0.08] px-4 py-3 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#A1A1AA]">
              <CloudUpload className="w-3.5 h-3.5 text-[#E5A93B]" />
              <span>Kết nối Drive</span>
            </div>
            <div
              className={`text-sm sm:text-base font-semibold truncate pt-0.5 ${
                driveConnected
                  ? 'text-[#4ADE80]'
                  : user
                    ? 'text-[#F5E6C4]'
                    : 'text-[#A1A1AA]'
              }`}
            >
              {driveConnected
                ? 'Sẵn sàng tải lên'
                : isSigningIn || driveReconnecting
                  ? 'Đang kết nối...'
                  : user
                    ? 'Cần cấp quyền'
                    : 'Chưa đăng nhập'}
            </div>
          </div>
        </div>

        {/* Main 2-column Drive Export Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Folder Setup, Options & Resize */}
          <div className="lg:col-span-7 space-y-5">
            <section className="rounded-xl bg-[#111114] border border-white/[0.08] p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#F4F3EF]">
                  Thư mục &amp; tuỳ chọn trên Google Drive
                </h2>
                <span className="text-[11px] text-[#71717A] hidden sm:inline">
                  Tự gom gọn, dễ tìm lại
                </span>
              </div>

              {/* Target Drive Folder: paste link or browse existing folder */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-[11px] font-medium text-[#A1A1AA]">
                    Chọn nơi lưu trên Google Drive (dán link hoặc duyệt thư mục)
                  </label>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleOpenFolderPicker()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#19191E] hover:bg-[#24242C] border border-white/[0.1] text-[11px] font-medium text-[#F4F3EF] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-[#E5A93B]" />
                    <span>{targetDriveFolder ? 'Đổi thư mục' : 'Duyệt Drive'}</span>
                  </button>
                </div>

                {targetDriveFolder ? (
                  <div className="px-3 py-2.5 rounded-lg bg-[#111A14] border border-[#22C55E]/35 flex items-center justify-between gap-2.5 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <Folder className="w-4 h-4 text-[#4ADE80] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#E4F7EA] truncate">
                          {targetDriveFolder.name}
                        </div>
                        <div className="text-[10px] text-[#86EFAC]/80 truncate">
                          Ảnh sẽ tự tạo thư mục riêng bên trong, không bị lẫn lộn
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <a
                        href={targetDriveFolder.webViewLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[#E4F7EA]"
                        title="Mở thư mục này trên Google Drive"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={onClearTargetFolder}
                        title="Bỏ chọn để dùng thư mục mặc định"
                        className="p-1.5 rounded-md bg-white/[0.06] hover:bg-red-500/20 text-[#A1A1AA] hover:text-red-200 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <div className="relative flex-1 min-w-0">
                        <Link2 className="w-3.5 h-3.5 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={folderLinkInput}
                          onChange={(e) => onChangeFolderLinkInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && folderLinkInput.trim()) {
                              e.preventDefault();
                              void onApplyFolderLink();
                            }
                          }}
                          placeholder="Dán link thư mục Google Drive (tuỳ chọn)..."
                          className="w-full pl-8 pr-3 py-2 rounded-lg bg-[#0B0B0D] border border-white/[0.1] focus:border-[#E5A93B]/60 focus:outline-none text-xs text-[#F4F3EF]"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={folderLinkBusy || !folderLinkInput.trim() || isBusy}
                        onClick={() => void onApplyFolderLink()}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] disabled:opacity-45 text-[#0B0B0C] text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {folderLinkBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                        <span>{folderLinkBusy ? 'Đang kiểm tra...' : 'Chọn link'}</span>
                      </button>
                    </div>
                    {folderLinkError && (
                      <p className="text-[11px] text-red-300 leading-snug">
                        {folderLinkError}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className={`grid grid-cols-1 ${targetDriveFolder ? '' : 'sm:grid-cols-2'} gap-3`}>
                {!targetDriveFolder && (
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-[#A1A1AA]">
                      Tên thư mục gốc mặc định
                    </label>
                    <input
                      type="text"
                      value={driveRootName}
                      onChange={(e) => onChangeDriveRootName(e.target.value)}
                      placeholder="Anti AI Photo - Ảnh Gửi Khách"
                      className="w-full px-3 py-2 rounded-lg bg-[#0B0B0D] border border-white/[0.1] focus:border-[#E5A93B]/60 focus:outline-none text-xs sm:text-sm text-[#F4F3EF]"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[#A1A1AA]">
                    Tên bộ ảnh (album con tách riêng)
                  </label>
                  <input
                    type="text"
                    value={album.title}
                    onChange={(e) => onChangeAlbum({ title: e.target.value })}
                    placeholder="Ví dụ: Bộ ảnh cưới Minh - Lan"
                    className="w-full px-3 py-2 rounded-lg bg-[#0B0B0D] border border-white/[0.1] focus:border-[#E5A93B]/60 focus:outline-none text-xs sm:text-sm text-[#F4F3EF]"
                  />
                </div>
              </div>

              {/* Clean live path preview */}
              <div className="px-3 py-2.5 rounded-lg bg-[#0B0B0D] border border-white/[0.06] flex items-center gap-2.5 min-w-0">
                <FolderTree className="w-3.5 h-3.5 text-[#E5A93B] shrink-0" />
                <div className="font-mono text-[11px] text-[#E4E4E7] truncate">
                  {previewPath}
                  {selectedSubfolderCount > 0
                    ? ` / [${selectedSubfolderCount} thư mục con]`
                    : ''}
                </div>
              </div>

              {/* Watermark Include / Exclude Switch */}
              {onChangeIncludeWatermark && (
                <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#0B0B0D] border border-white/[0.08]">
                  <button
                    type="button"
                    data-testid="drive-wm-on"
                    disabled={isBusy}
                    onClick={() => onChangeIncludeWatermark(true)}
                    className={`py-2 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                      includeWatermark
                        ? 'bg-[#E5A93B]/15 border border-[#E5A93B]/55 text-[#F6D58E]'
                        : 'border border-transparent text-[#A1A1AA] hover:text-[#F4F3EF]'
                    }`}
                  >
                    Chèn Watermark &amp; Anti-AI
                  </button>
                  <button
                    type="button"
                    data-testid="drive-wm-off"
                    disabled={isBusy}
                    onClick={() => onChangeIncludeWatermark(false)}
                    className={`py-2 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                      !includeWatermark
                        ? 'bg-[#E5A93B]/15 border border-[#E5A93B]/55 text-[#F6D58E]'
                        : 'border border-transparent text-[#A1A1AA] hover:text-[#F4F3EF]'
                    }`}
                  >
                    Không chèn (Chỉ ảnh đã sửa)
                  </button>
                </div>
              )}

              {/* Compact 2x2 Options Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[#16161A] border border-white/[0.06] hover:border-white/[0.14] cursor-pointer transition-colors">
                  <input
                    type="checkbox"
                    checked={groupByMonth}
                    onChange={(e) => onChangeGroupByMonth(e.target.checked)}
                    className="mt-0.5 accent-[#E5A93B]"
                  />
                  <div className="space-y-0.5 text-xs min-w-0">
                    <div className="font-medium text-[#F4F3EF]">
                      Gom theo tháng ({monthKey})
                    </div>
                    <div className="text-[11px] text-[#71717A] leading-snug">
                      Tránh rối khi xuất nhiều bộ.
                    </div>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[#16161A] border border-white/[0.06] hover:border-white/[0.14] cursor-pointer transition-colors">
                  <input
                    type="checkbox"
                    checked={sharePublic}
                    onChange={(e) => onChangeSharePublic(e.target.checked)}
                    className="mt-0.5 accent-[#E5A93B]"
                  />
                  <div className="space-y-0.5 text-xs min-w-0">
                    <div className="font-medium text-[#F4F3EF]">
                      Mở xem qua link
                    </div>
                    <div className="text-[11px] text-[#71717A] leading-snug">
                      Khách bấm link xem ngay.
                    </div>
                  </div>
                </label>

                {onChangePreserveOriginalNames && (
                  <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[#16161A] border border-white/[0.06] hover:border-white/[0.14] cursor-pointer transition-colors">
                    <input
                      type="checkbox"
                      checked={preserveOriginalNames}
                      onChange={(e) =>
                        onChangePreserveOriginalNames(e.target.checked)
                      }
                      className="mt-0.5 accent-[#E5A93B]"
                    />
                    <div className="space-y-0.5 text-xs min-w-0">
                      <div className="font-medium text-[#F4F3EF]">
                        Giữ tên file gốc
                      </div>
                      <div className="text-[11px] text-[#71717A] leading-snug">
                        Không chèn tiền tố AB-001_.
                      </div>
                    </div>
                  </label>
                )}

                <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[#16161A] border border-white/[0.06] hover:border-white/[0.14] cursor-pointer transition-colors">
                  <input
                    type="checkbox"
                    checked={lockViewerDownload}
                    onChange={(e) =>
                      onChangeLockViewerDownload(e.target.checked)
                    }
                    className="mt-0.5 accent-[#E5A93B]"
                  />
                  <div className="space-y-0.5 text-xs min-w-0">
                    <div className="font-medium text-[#F4F3EF] flex items-center gap-1">
                      <Lock className="w-3 h-3 text-[#E5A93B] shrink-0" />
                      <span>Khoá tải &amp; in ấn</span>
                    </div>
                    <div className="text-[11px] text-[#71717A] leading-snug">
                      Ẩn nút tải xuống trên Drive.
                    </div>
                  </div>
                </label>
              </div>
            </section>

            {/* Resize & Live File Size Prediction + Concise Protection Strip */}
            <section className="rounded-xl bg-[#111114] border border-white/[0.08] p-4 sm:p-5 space-y-4">
              <ResizeControls
                protection={protection}
                onChangeProtection={onChangeProtection}
                watermark={watermark}
                samplePhoto={selectedPhotos[0] ?? null}
                targetPhotos={selectedPhotos}
              />
              <div className="pt-3 border-t border-white/[0.07] flex items-start gap-2 text-[11px] text-[#A1A1AA] leading-relaxed">
                <ShieldCheck className="w-3.5 h-3.5 text-[#E5A93B] shrink-0 mt-0.5" />
                <span>
                  Tự áp dụng: Watermark góc {watermark.angle}° ({Math.round(watermark.opacity * 100)}%) · Anti-AI{' '}
                  {ANTI_AI_LEVEL_CONFIG[protection.antiAiLevel].label}
                  {antiAiActiveLayers.length > 0
                    ? ` (${antiAiActiveLayers.length} lớp)`
                    : ''}{' '}
                  · Xoá EXIF/GPS · {lockViewerDownload ? 'Khoá tải Drive' : 'Mở tải Drive'}
                </span>
              </div>
            </section>
          </div>

          {/* Right: Live Export Preview + Sticky Export Action & Generated Link Result */}
          <div className="lg:col-span-5 lg:sticky lg:top-6 space-y-4">
            <ExportPreviewCard
              photos={selectedPhotos.length > 0 ? selectedPhotos : photos}
              watermark={watermark}
              protection={protection}
              includeWatermark={includeWatermark}
              preferredPhotoId={preferredPreviewPhotoId}
              title="Xem trước ảnh xuất Drive"
            />
            <div className="rounded-xl bg-[#141416] border border-[#E5A93B]/45 p-5 sm:p-6 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <h3 className="text-base sm:text-lg font-semibold text-[#F4F3EF]">
                    Xuất file hàng loạt lên Drive
                  </h3>
                  <p className="text-xs font-mono text-[#A1A1AA] tabular-nums">
                    {selectedPhotos.length.toLocaleString('vi-VN')} ảnh ·{' '}
                    {formatResizeSummary(protection)} ·{' '}
                    {formatQualitySummary(protection)}
                  </p>
                </div>
                <CloudUpload className="w-5 h-5 text-[#E5A93B] shrink-0 mt-0.5" />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#A1A1AA]">Tốc độ tải lên song song</span>
                  <span className="font-mono text-[#E5A93B] font-medium tabular-nums">
                    {Math.min(6, uploadConcurrency || 4)} luồng
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { value: 2, label: '2 luồng (Nhẹ)' },
                    { value: 4, label: '4 luồng (Chuẩn)' },
                    { value: 6, label: '6 luồng (Nhanh)' },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={isBusy}
                      onClick={() => onChangeUploadConcurrency(opt.value)}
                      className={`py-2 px-2 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer disabled:opacity-50 ${
                        Math.min(6, uploadConcurrency || 4) === opt.value
                          ? 'bg-[#E5A93B]/20 border-[#E5A93B]/70 text-[#F5E6C4]'
                          : 'bg-[#0D0D10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F4F3EF] hover:border-white/[0.16]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-[#71717A]">
                  Mạng ổn định chọn 4–6 luồng để xuất nhanh 500–1.200 ảnh.
                </p>
              </div>

              {driveConnected && (
                <DriveStorageCard
                  quota={driveQuota}
                  loading={driveQuotaLoading}
                  error={driveQuotaError}
                  selectedBytes={totalOriginalBytes}
                  onRefresh={onRefreshQuota}
                />
              )}

              {driveProgress && (
                <div className="rounded-lg bg-[#0D0D10] border border-[#E5A93B]/30 p-3.5 space-y-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-lg font-bold font-mono tabular-nums text-[#E5A93B]">
                      {progressPct}%
                    </span>
                    <span className="text-xs font-mono tabular-nums text-[#F4F3EF]">
                      {driveProgress.current.toLocaleString('vi-VN')} /{' '}
                      {driveProgress.total.toLocaleString('vi-VN')} ảnh
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-[#E5A93B] transition-all duration-150"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  <div className="text-[11px] font-mono text-[#A1A1AA] truncate">
                    {driveProgress.label}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#D4D4D8] tabular-nums">
                    <span>
                      {driveProgress.speedPerMin
                        ? `${driveProgress.speedPerMin} ảnh/phút`
                        : 'Đang khởi động...'}
                      {driveProgress.failedCount
                        ? ` · ${driveProgress.failedCount} lỗi`
                        : ''}
                    </span>
                    {driveProgress.etaSeconds !== undefined &&
                      driveProgress.etaSeconds > 0 && (
                        <span className="text-[#A1A1AA] inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          Còn ~{formatEta(driveProgress.etaSeconds)}
                        </span>
                      )}
                  </div>
                </div>
              )}

              {!driveConnected && (
                <div className="p-3 rounded-lg bg-[#211C10] border border-[#E5A93B]/30 text-xs text-[#F5E6C4] space-y-2">
                  <p className="leading-relaxed">
                    {isSigningIn || driveReconnecting
                      ? 'Đang kết nối Google Drive...'
                      : user
                        ? 'Bấm nút bên dưới để cấp nhanh quyền Drive hoặc đổi sang tài khoản Google khác.'
                        : 'Đăng nhập Google khi bạn muốn tải ảnh lên Drive (hỗ trợ Gmail / Workspace).'}
                  </p>
                  {authNotice && (
                    <div className="p-2.5 rounded-md bg-red-500/10 border border-red-500/30 text-[11px] text-red-200 space-y-1.5">
                      <p>{authNotice.message}</p>
                      {(authNotice.actionUrl || authNotice.showOpenInNewTab) && (
                        <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
                          {(authNotice.code === 'gis/origin-mismatch' ||
                            authNotice.code === 'auth/unauthorized-domain') &&
                            typeof window !== 'undefined' &&
                            window.location.origin.startsWith('http') && (
                              <button
                                type="button"
                                onClick={() => {
                                  const origin = window.location.origin;
                                  void navigator.clipboard
                                    ?.writeText(origin)
                                    .then(() =>
                                      onNotify(
                                        `Đã chép địa chỉ ${origin} — dán vào Authorized JavaScript origins.`,
                                        'success'
                                      )
                                    )
                                    .catch(() =>
                                      onNotify(
                                        `Hãy chép thủ công: ${origin}`,
                                        'warn'
                                      )
                                    );
                                }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[#F4F3EF] cursor-pointer"
                              >
                                <Copy className="w-3 h-3" />
                                <span>Chép {window.location.origin}</span>
                              </button>
                            )}
                          {authNotice.actionUrl && (
                            <a
                              href={authNotice.actionUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 underline text-[#F4F3EF]"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>{authNotice.actionLabel || 'Hướng dẫn khắc phục'}</span>
                            </a>
                          )}
                          {authNotice.showOpenInNewTab && typeof window !== 'undefined' && (
                            <a
                              href={window.location.href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 underline text-[#E5A93B]"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>Mở ở tab mới</span>
                            </a>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                  {!isSigningIn && !driveReconnecting && user && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={onReconnectDrive}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] font-semibold cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Kết nối lại</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onSwitchAccount?.(undefined)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white/10 hover:bg-white/15 text-[#F4F3EF] font-medium cursor-pointer"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>Đổi tài khoản</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {outputLocked && (
                <div className="rounded-lg bg-red-500/10 border border-red-500/35 p-3 space-y-2 text-xs text-red-200">
                  <div className="flex items-start gap-2 leading-relaxed">
                    <Lock className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <span>
                      {lockReason ||
                        'Đã hết 1 giờ dùng thử trên máy này. Vui lòng nhập License Key để xuất lên Google Drive.'}
                    </span>
                  </div>
                  {onOpenLicenseModal && (
                    <button
                      type="button"
                      onClick={onOpenLicenseModal}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-red-500/20 hover:bg-red-500/30 border border-red-400/40 text-xs font-semibold text-red-100 cursor-pointer"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Nhập / Đổi License Key</span>
                    </button>
                  )}
                </div>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isBusy || driveReconnecting || isSigningIn || selectedPhotos.length === 0}
                  onClick={onExportToDrive}
                  className={`flex-1 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-lg disabled:opacity-50 text-sm font-semibold transition-colors cursor-pointer ${
                    outputLocked
                      ? 'bg-[#2A1A1A] hover:bg-[#3A2222] border border-red-500/40 text-red-200'
                      : 'bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C]'
                  }`}
                >
                  {outputLocked ? (
                    <Lock className="w-4 h-4 shrink-0" />
                  ) : (
                    <CloudUpload className="w-4 h-4 shrink-0" />
                  )}
                  <span className="truncate">
                    {outputLocked
                      ? 'Nhập Key để mở khoá xuất Drive'
                      : isBusy
                        ? 'Đang tải lên Drive...'
                        : isSigningIn || driveReconnecting
                          ? 'Đang kết nối Drive...'
                          : driveConnected
                            ? `Xuất Drive (${selectedPhotos.length.toLocaleString('vi-VN')} ảnh)`
                            : !user
                              ? `Đăng nhập & Xuất Drive (${selectedPhotos.length.toLocaleString('vi-VN')})`
                              : `Kết nối & Xuất Drive (${selectedPhotos.length.toLocaleString('vi-VN')})`}
                  </span>
                </button>
                {isBusy && (
                  <button
                    type="button"
                    onClick={onCancelExport}
                    className="inline-flex items-center gap-1.5 py-3 px-3.5 rounded-lg bg-red-600/20 hover:bg-red-600/35 border border-red-500/40 text-xs font-semibold text-red-200 cursor-pointer whitespace-nowrap"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    <span>Dừng</span>
                  </button>
                )}
              </div>
            </div>

            {exportJob && (!exportJob.running || exportJob.retryRuns > 0) && (
              <ExportResultPanel
                job={exportJob}
                disabled={isBusy}
                onRetry={onRetryFailed}
                onDismiss={onDismissResult}
              />
            )}

            {/* Latest created Drive Link Card */}
            {latestDriveAlbum && (
              <div className="rounded-xl bg-[#111914] border border-[#22C55E]/40 p-5 space-y-3">
                <div className="text-xs font-semibold text-[#4ADE80]">
                  {latestDriveAlbum.cancelled
                    ? `Đã dừng sớm — đã tải ${latestDriveAlbum.fileCount ?? 0} ảnh`
                    : latestDriveAlbum.failedCount
                      ? `Đã tải ${latestDriveAlbum.fileCount ?? 0} ảnh (${latestDriveAlbum.failedCount} ảnh lỗi)`
                      : 'Đã tạo link Google Drive thành công'}
                </div>
                <div className="space-y-0.5">
                  <div className="text-sm font-semibold text-[#F4F3EF] truncate">
                    {latestDriveAlbum.name}
                  </div>
                  {latestDriveAlbum.locationPath && (
                    <div className="text-[11px] font-mono text-[#86EFAC]/80 truncate">
                      {latestDriveAlbum.locationPath}
                    </div>
                  )}
                </div>
                <div className="p-2.5 rounded-lg bg-[#0B0B0C] border border-white/[0.1] font-mono text-[11px] text-[#D4D4D8] break-all select-all">
                  {latestDriveAlbum.webViewLink}
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyLink(
                        latestDriveAlbum.id,
                        latestDriveAlbum.webViewLink
                      )
                    }
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      copiedId === latestDriveAlbum.id
                        ? 'bg-[#22C55E] text-[#052E16]'
                        : 'bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C]'
                    }`}
                  >
                    {copiedId === latestDriveAlbum.id ? (
                      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {copiedId === latestDriveAlbum.id
                        ? 'Đã chép link!'
                        : 'Copy link gửi khách'}
                    </span>
                  </button>
                  <a
                    href={latestDriveAlbum.webViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-[#1E1E24] hover:bg-[#2A2A32] text-xs font-medium text-[#F4F3EF] transition-colors whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Mở Drive</span>
                  </a>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Live Google Drive Exported History */}
        <section className="space-y-4 pt-6 border-t border-white/[0.08]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#F4F3EF]">
                Lịch sử bộ ảnh đã tạo trên Drive ({driveHistory.length})
              </h2>
              <p className="text-xs text-[#71717A] mt-0.5">
                Khi xoá, thư mục sẽ bị xoá vĩnh viễn khỏi Google Drive (không đưa vào Thùng rác) và biến mất khỏi lịch sử tạo.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {unorganizedCount > 0 && (
                <button
                  type="button"
                  disabled={historyLoading || isBusy}
                  onClick={() =>
                    setConfirmModal({ kind: 'organize', count: unorganizedCount })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#211C10] hover:bg-[#2E2614] border border-[#E5A93B]/40 text-xs font-medium text-[#E5A93B] cursor-pointer disabled:opacity-50"
                >
                  <FolderTree className="w-3.5 h-3.5" />
                  <span>Gom gọn {unorganizedCount} bộ cũ</span>
                </button>
              )}

              {driveHistory.length > 0 && (
                <button
                  type="button"
                  disabled={historyLoading || isBusy}
                  onClick={() =>
                    setConfirmModal({ kind: 'all', count: driveHistory.length })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#231414] hover:bg-[#311A1A] border border-red-500/35 text-xs font-medium text-red-300 cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Xoá vĩnh viễn tất cả</span>
                </button>
              )}

              {user && (
                <button
                  type="button"
                  onClick={onRefreshHistory}
                  disabled={historyLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#19191D] hover:bg-[#24242B] text-xs font-medium text-[#D4D4D8] cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${historyLoading ? 'animate-spin' : ''}`}
                  />
                  <span>Làm mới</span>
                </button>
              )}
            </div>
          </div>

          {historyError && user && (
            <div className="p-3.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex flex-wrap items-center justify-between gap-3">
              <span className="flex-1 min-w-[200px]">{historyError}</span>
              <div className="flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={onReconnectDrive}
                  className="text-[#E5A93B] hover:underline font-medium cursor-pointer whitespace-nowrap"
                >
                  Cấp lại quyền Drive
                </button>
                <button
                  type="button"
                  onClick={onRefreshHistory}
                  className="underline font-medium cursor-pointer whitespace-nowrap"
                >
                  Thử lại
                </button>
              </div>
            </div>
          )}

          {!user ? (
            <div className="py-10 px-4 text-center rounded-xl bg-[#141416] border border-white/[0.06] space-y-3">
              <p className="text-sm text-[#A1A1AA]">
                Đăng nhập Google khi bạn muốn xem lịch sử thư mục đã tạo trên Drive.
              </p>
              <button
                type="button"
                disabled={isSigningIn}
                onClick={onReconnectDrive}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1E1E24] hover:bg-[#2A2A32] border border-white/[0.1] text-xs font-semibold text-[#F4F3EF] cursor-pointer disabled:opacity-60"
              >
                <HardDrive className="w-3.5 h-3.5 text-[#E5A93B]" />
                <span>{isSigningIn ? 'Đang đăng nhập...' : 'Kết nối Google Drive'}</span>
              </button>
            </div>
          ) : historyLoading ? (
            <div className="space-y-2.5">
              {[1, 2, 3].map((k) => (
                <div
                  key={k}
                  className="h-14 rounded-lg bg-[#141416] border border-white/[0.06] animate-pulse"
                />
              ))}
            </div>
          ) : driveHistory.length === 0 ? (
            <div className="py-10 px-4 text-center rounded-xl bg-[#141416] border border-white/[0.06] text-sm text-[#71717A]">
              Chưa có bộ ảnh nào trong lịch sử Google Drive. Bấm{' '}
              <strong className="text-[#D4D4D8]">Xuất ra Link Drive</strong> ở trên để tạo liên kết đầu tiên.
            </div>
          ) : (
            <div className="space-y-3">
              {groupedHistory.map(([groupLabel, items], idx) => {
                const isOpen =
                  collapsedHistoryGroups[groupLabel] !== undefined
                    ? !collapsedHistoryGroups[groupLabel]
                    : idx === 0;
                return (
                  <div
                    key={groupLabel}
                    className="border border-white/[0.08] rounded-xl bg-[#141416] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedHistoryGroups((prev) => ({
                          ...prev,
                          [groupLabel]: isOpen,
                        }))
                      }
                      className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.03] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ChevronRight
                          className={`w-4 h-4 text-[#A1A1AA] shrink-0 transition-transform duration-150 ${
                            isOpen ? 'rotate-90 text-[#E5A93B]' : ''
                          }`}
                        />
                        <Folder className="w-4 h-4 text-[#E5A93B] shrink-0" />
                        <span className="font-mono text-xs font-semibold text-[#F4F3EF] truncate">
                          {groupLabel}
                        </span>
                      </div>
                      <span className="text-xs font-mono text-[#A1A1AA] tabular-nums shrink-0">
                        {items.length} bộ
                      </span>
                    </button>
                    {isOpen && (
                      <div className="divide-y divide-white/[0.07] border-t border-white/[0.07]">
                        {items.map((item) => (
                          <div
                            key={item.id}
                            className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-[#19191E] transition-colors"
                          >
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium text-[#F4F3EF] truncate">
                            {item.name}
                          </div>
                          <div className="text-xs text-[#71717A] mt-0.5 tabular-nums truncate">
                            {item.locationPath
                              ? `${item.locationPath} · `
                              : 'Ngoài thư mục gốc · '}
                            {item.createdTime
                              ? new Date(item.createdTime).toLocaleString('vi-VN')
                              : 'Vừa tạo'}{' '}
                            · {item.shared ? 'Ai có link đều xem được' : 'Riêng tư'}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              handleCopyLink(item.id, item.webViewLink)
                            }
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                              copiedId === item.id
                                ? 'bg-[#22C55E] text-[#052E16]'
                                : 'bg-[#24242C] hover:bg-[#2F2F38] text-[#F4F3EF]'
                            }`}
                          >
                            {copiedId === item.id ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {copiedId === item.id ? 'Đã chép' : 'Copy link'}
                            </span>
                          </button>
                          <a
                            href={item.webViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#1C1C22] hover:bg-[#26262E] text-xs text-[#D4D4D8]"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Mở</span>
                          </a>
                          <button
                            type="button"
                            aria-label={`Xoá vĩnh viễn ${item.name}`}
                            title="Xoá vĩnh viễn khỏi Drive và lịch sử"
                            onClick={() =>
                              setConfirmModal({ kind: 'single', album: item })
                            }
                            className="p-1.5 rounded-md text-[#71717A] hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Explicit Confirmation Dialog for Destructive / Mutating Drive Operations */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl bg-[#161619] border border-white/[0.12] p-6 space-y-4">
            <h3 className="text-lg font-semibold text-[#F4F3EF]">
              {confirmModal.kind === 'single'
                ? 'Xoá vĩnh viễn thư mục & lịch sử tạo?'
                : confirmModal.kind === 'all'
                  ? `Xoá vĩnh viễn toàn bộ ${confirmModal.count} bộ ảnh?`
                  : `Gom gọn ${confirmModal.count} bộ ảnh cũ vào thư mục gốc?`}
            </h3>
            <p className="text-sm text-[#A1A1AA] leading-relaxed">
              {confirmModal.kind === 'single' && (
                <>
                  Thư mục{' '}
                  <strong className="text-[#F4F3EF]">
                    {confirmModal.album.name}
                  </strong>{' '}
                  cùng toàn bộ ảnh bên trong sẽ bị{' '}
                  <strong className="text-red-300">
                    xoá vĩnh viễn khỏi Google Drive (không đưa vào Thùng rác)
                  </strong>{' '}
                  và xoá khỏi lịch sử tạo. Thao tác này không thể hoàn tác.
                </>
              )}
              {confirmModal.kind === 'all' && (
                <>
                  Toàn bộ{' '}
                  <strong className="text-[#F4F3EF]">
                    {confirmModal.count} thư mục bộ ảnh
                  </strong>{' '}
                  do Anti AI Photo tạo và tất cả ảnh bên trong sẽ bị{' '}
                  <strong className="text-red-300">
                    xoá vĩnh viễn khỏi Google Drive (không đưa vào Thùng rác)
                  </strong>{' '}
                  và dọn sạch lịch sử tạo. Thao tác này không thể hoàn tác.
                </>
              )}
              {confirmModal.kind === 'organize' && (
                <>
                  Hệ thống sẽ di chuyển{' '}
                  <strong className="text-[#F4F3EF]">
                    {confirmModal.count} bộ ảnh cũ
                  </strong>{' '}
                  vào trong thư mục{' '}
                  <strong className="text-[#F4F3EF]">{previewRoot}</strong>
                  {groupByMonth ? ' (tự phân nhóm theo tháng)' : ''}. Đường link chia sẻ cũ của khách hàng vẫn hoạt động bình thường.
                </>
              )}
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={modalBusy}
                onClick={() => setConfirmModal(null)}
                className="px-4 py-2 rounded-lg bg-[#24242B] hover:bg-[#2F2F38] text-xs font-medium text-[#F4F3EF] cursor-pointer"
              >
                Huỷ bỏ
              </button>
              <button
                type="button"
                disabled={modalBusy}
                onClick={handleExecuteModal}
                className={`px-4 py-2 rounded-lg disabled:opacity-60 text-xs font-semibold cursor-pointer ${
                  confirmModal.kind === 'organize'
                    ? 'bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C]'
                    : 'bg-red-600 hover:bg-red-500 text-white'
                }`}
              >
                {modalBusy
                  ? 'Đang xử lý...'
                  : confirmModal.kind === 'organize'
                    ? 'Xác nhận gom gọn'
                    : 'Xoá vĩnh viễn'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Drive Folder Browser Modal */}
      {pickerOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[#141418] border border-white/[0.12] shadow-2xl overflow-hidden flex flex-col max-h-[82vh]">
            <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <h3 className="text-base font-semibold text-[#F4F3EF]">
                  Chọn thư mục lưu trên Google Drive
                </h3>
                <p className="text-[11px] text-[#A1A1AA]">
                  Bấm vào thư mục để mở sâu hơn, hoặc chọn thư mục hiện tại để lưu gọn bên trong.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="p-1.5 rounded-lg text-[#A1A1AA] hover:text-[#F4F3EF] hover:bg-white/[0.08] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Breadcrumbs */}
            <div className="px-5 py-2.5 bg-[#0E0E12] border-b border-white/[0.06] flex items-center gap-1 overflow-x-auto text-xs">
              {pickerTrail.map((node, idx) => (
                <div key={node.id} className="flex items-center gap-1 shrink-0">
                  {idx > 0 && (
                    <ChevronRight className="w-3.5 h-3.5 text-[#52525B]" />
                  )}
                  <button
                    type="button"
                    onClick={() => void handleJumpBreadcrumb(idx)}
                    className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                      idx === pickerTrail.length - 1
                        ? 'bg-[#E5A93B]/15 text-[#F5E6C4] font-semibold'
                        : 'text-[#A1A1AA] hover:text-[#F4F3EF] hover:bg-white/[0.06]'
                    }`}
                  >
                    {node.name}
                  </button>
                </div>
              ))}
            </div>

            {/* Search & Create folder bar */}
            <div className="px-5 py-3 border-b border-white/[0.06] space-y-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  placeholder="Tìm nhanh thư mục trong mục này..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#0B0B0D] border border-white/[0.09] focus:border-[#E5A93B]/60 focus:outline-none text-xs text-[#F4F3EF]"
                />
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && newFolderName.trim()) {
                      e.preventDefault();
                      void handleCreateFolderInsidePicker();
                    }
                  }}
                  placeholder={`Tạo thư mục mới trong "${currentPickerNode.name}"...`}
                  className="flex-1 px-3 py-1.5 rounded-lg bg-[#0B0B0D] border border-white/[0.09] focus:border-[#E5A93B]/60 focus:outline-none text-xs text-[#F4F3EF]"
                />
                <button
                  type="button"
                  disabled={creatingFolder || !newFolderName.trim() || pickerLoading}
                  onClick={() => void handleCreateFolderInsidePicker()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1F1F26] hover:bg-[#2A2A34] border border-white/[0.1] disabled:opacity-45 text-xs font-medium text-[#F4F3EF] cursor-pointer shrink-0"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-[#E5A93B]" />
                  <span>{creatingFolder ? 'Đang tạo...' : 'Tạo'}</span>
                </button>
              </div>
            </div>

            {/* Folder list */}
            <div className="flex-1 overflow-y-auto studio-scroll px-3 py-2 min-h-[200px]">
              {pickerError ? (
                <div className="m-2 p-3.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-200 space-y-2">
                  <p>{pickerError}</p>
                  <button
                    type="button"
                    onClick={() => void loadPickerLevel(currentPickerNode.id)}
                    className="inline-flex items-center gap-1 underline text-[#F4F3EF] cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Thử lại</span>
                  </button>
                </div>
              ) : pickerLoading ? (
                <div className="space-y-1.5 p-2">
                  {[1, 2, 3, 4].map((i) => (
                    <div
                      key={i}
                      className="h-10 rounded-lg bg-white/[0.04] animate-pulse"
                    />
                  ))}
                </div>
              ) : filteredPickerFolders.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs text-[#71717A] space-y-1">
                  <Folder className="w-6 h-6 mx-auto text-[#52525B]" />
                  <p>
                    {pickerSearch.trim()
                      ? 'Không có thư mục nào khớp từ khoá tìm kiếm.'
                      : 'Thư mục này chưa có thư mục con. Bạn có thể chọn lưu trực tiếp vào đây hoặc tạo mới.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  {filteredPickerFolders.map((folder) => (
                    <div
                      key={folder.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg hover:bg-white/[0.06] transition-colors group"
                    >
                      <button
                        type="button"
                        onClick={() => void handleEnterPickerFolder(folder)}
                        className="flex-1 flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                      >
                        <Folder className="w-4 h-4 text-[#E5A93B] shrink-0" />
                        <span className="text-xs font-medium text-[#F4F3EF] truncate">
                          {folder.name}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectTargetFolder(folder);
                          setPickerOpen(false);
                        }}
                        className="px-2.5 py-1 rounded-md bg-[#E5A93B]/15 hover:bg-[#E5A93B] text-[#F5E6C4] hover:text-[#0B0B0C] text-[11px] font-semibold transition-colors cursor-pointer shrink-0"
                      >
                        Chọn
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-5 py-3.5 bg-[#0E0E12] border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-[#A1A1AA] truncate max-w-[260px]">
                Vị trí hiện tại: <strong className="text-[#F4F3EF]">{currentPickerNode.name}</strong>
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPickerOpen(false)}
                  className="px-3.5 py-2 rounded-lg bg-[#24242B] hover:bg-[#2F2F38] text-xs font-medium text-[#F4F3EF] cursor-pointer"
                >
                  Đóng
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSelectTargetFolder(currentPickerNode);
                    setPickerOpen(false);
                  }}
                  className="px-4 py-2 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] text-xs font-semibold cursor-pointer"
                >
                  Chọn thư mục này
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
