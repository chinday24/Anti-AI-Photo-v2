import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  Folder,
  FolderOpen,
  Image as ImageIcon,
  Lock,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { ensureDriveAccessToken } from '../services/googleAuth';
import {
  deleteDriveFile,
  deleteDriveFilesBatch,
  DriveAuthError,
  listFilesInFolder,
  uploadBatchIntoExistingFolder,
  type DriveAlbumItem,
  type DriveFileItem,
} from '../services/googleDrive';
import type { PhotoItem, ProtectionConfig, WatermarkConfig } from '../types/studio';
import { formatBytes } from '../utils/watermarkEngine';

interface DriveManagerViewProps {
  folders: DriveAlbumItem[];
  foldersLoading: boolean;
  foldersError: string | null;
  isSignedIn?: boolean;
  isSigningIn?: boolean;
  driveConnected: boolean;
  driveReconnecting: boolean;
  studioPhotos: PhotoItem[];
  watermark: WatermarkConfig;
  protection: ProtectionConfig;
  lockViewerDownload: boolean;
  onRefreshFolders: () => void;
  onDeleteFolder: (folder: DriveAlbumItem) => Promise<void>;
  onReconnectDrive: () => void;
  onAuthExpired: (message: string) => void;
  onNotify: (message: string, kind?: 'info' | 'success' | 'warn') => void;
}

type ConfirmState =
  | { kind: 'folder'; folder: DriveAlbumItem }
  | { kind: 'subfolder'; item: DriveFileItem }
  | { kind: 'file'; file: DriveFileItem }
  | { kind: 'batch_files'; fileIds: string[]; folderName: string }
  | null;

interface BreadcrumbNode {
  id: string;
  name: string;
  webViewLink: string;
}

const FOLDER_MIME = 'application/vnd.google-apps.folder';

// Last known contents per Drive folder. Lets the gallery paint instantly when a
// folder (or the whole Kho ảnh tab) is reopened, while a single background
// refresh brings it up to date. Memory only: Drive stays the source of truth.
const folderEntriesCache = new Map<string, DriveFileItem[]>();

// thumbnailLink is intentionally excluded: Drive returns a freshly signed URL on
// every request, which would make identical content look "changed" and re-render
// (flicker) all thumbnails.
function entriesSignature(items: DriveFileItem[]): string {
  return items
    .map(
      (f) =>
        `${f.id}|${f.name}|${f.sizeBytes}|${f.code ?? ''}|${f.originalName ?? ''}|${f.copyRequiresWriterPermission ? 1 : 0}`
    )
    .join('\n');
}

export function DriveManagerView({
  folders,
  foldersLoading,
  foldersError,
  isSignedIn = true,
  isSigningIn = false,
  driveConnected,
  driveReconnecting,
  studioPhotos,
  watermark,
  protection,
  lockViewerDownload,
  onRefreshFolders,
  onDeleteFolder,
  onReconnectDrive,
  onAuthExpired,
  onNotify,
}: DriveManagerViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRootId, setSelectedRootId] = useState<string | null>(null);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbNode[]>([]);

  const [entries, setEntries] = useState<DriveFileItem[]>([]);
  const [entriesFolderId, setEntriesFolderId] = useState<string | null>(null);
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [selectedFileIds, setSelectedFileIds] = useState<string[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState>(null);
  const [busyDelete, setBusyDelete] = useState(false);
  const [appendProgress, setAppendProgress] = useState<{
    current: number;
    total: number;
    label: string;
  } | null>(null);

  const [collapsedGroups, setCollapsedGroups] = useState<
    Record<string, boolean>
  >({});

  const filteredFolders = folders.filter((f) =>
    f.name.toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

  const groupedFolders = useMemo(() => {
    const groups = new Map<string, DriveAlbumItem[]>();
    for (const f of filteredFolders) {
      const key = f.isOrganized
        ? f.monthKey || 'Đã phân nhóm'
        : 'Chưa phân nhóm (gốc Drive)';
      const bucket = groups.get(key) ?? [];
      bucket.push(f);
      groups.set(key, bucket);
    }
    return Array.from(groups.entries());
  }, [filteredFolders]);

  // Auto-select first root folder when list loads
  useEffect(() => {
    if (folders.length === 0) {
      setSelectedRootId(null);
      setBreadcrumbs([]);
      setEntries([]);
      setSelectedFileIds([]);
      return;
    }
    const found = folders.find((f) => f.id === selectedRootId);
    if (!found) {
      const first = folders[0];
      setSelectedRootId(first.id);
      setBreadcrumbs([
        { id: first.id, name: first.name, webViewLink: first.webViewLink },
      ]);
    }
  }, [folders, selectedRootId]);

  const activeRootFolder =
    folders.find((f) => f.id === selectedRootId) ?? null;
  const currentNode =
    breadcrumbs.length > 0 ? breadcrumbs[breadcrumbs.length - 1] : null;

  // Only show entries that belong to the folder currently being viewed.
  const visibleEntries = useMemo(
    () => (entriesFolderId === currentNode?.id ? entries : []),
    [entries, entriesFolderId, currentNode?.id]
  );
  const showSkeleton = filesLoading && entriesFolderId !== currentNode?.id;
  const subfolders = useMemo(
    () => visibleEntries.filter((item) => item.mimeType === FOLDER_MIME),
    [visibleEntries]
  );
  const imageFiles = useMemo(
    () => visibleEntries.filter((item) => item.mimeType !== FOLDER_MIME),
    [visibleEntries]
  );

  // Keep the per-folder cache in sync with local edits (e.g. deletions).
  useEffect(() => {
    if (entriesFolderId) folderEntriesCache.set(entriesFolderId, entries);
  }, [entries, entriesFolderId]);

  // Callbacks from the parent are created inline on every App render. Keep the
  // latest ones in refs so the loader below has a stable identity and the
  // folder-loading effect only re-runs when the folder actually changes.
  const onAuthExpiredRef = useRef(onAuthExpired);
  onAuthExpiredRef.current = onAuthExpired;
  const loadSeqRef = useRef(0);

  const loadFolderContents = useCallback(async (folderId: string) => {
    const seq = ++loadSeqRef.current;
    const token = await ensureDriveAccessToken();
    if (seq !== loadSeqRef.current) return;
    if (!token) {
      onAuthExpiredRef.current(
        'Phiên kết nối Drive cần làm mới. Bấm Kết nối lại Drive (1 chạm) để tiếp tục.'
      );
      return;
    }
    setFilesLoading(true);
    setFilesError(null);
    try {
      const items = await listFilesInFolder(token, folderId);
      if (seq !== loadSeqRef.current) return; // a newer request superseded this one
      folderEntriesCache.set(folderId, items);
      setEntries((prev) =>
        entriesSignature(prev) === entriesSignature(items) ? prev : items
      );
      setEntriesFolderId(folderId);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      if (err instanceof DriveAuthError) {
        onAuthExpiredRef.current(err.message);
      } else {
        setFilesError(
          err instanceof Error
            ? err.message
            : 'Không thể tải danh sách file trong thư mục.'
        );
      }
    } finally {
      if (seq === loadSeqRef.current) setFilesLoading(false);
    }
  }, []);

  const currentNodeId = currentNode?.id ?? null;
  useEffect(() => {
    if (!currentNodeId) return;
    // Folder changed: drop selection, show cached content immediately (no blank
    // grid) and refresh it once in the background.
    setSelectedFileIds([]);
    const cached = folderEntriesCache.get(currentNodeId);
    if (cached) {
      setEntries(cached);
      setEntriesFolderId(currentNodeId);
    }
    void loadFolderContents(currentNodeId);
  }, [currentNodeId, loadFolderContents]);

  const handleSelectRoot = (folder: DriveAlbumItem) => {
    setSelectedRootId(folder.id);
    setBreadcrumbs([
      { id: folder.id, name: folder.name, webViewLink: folder.webViewLink },
    ]);
  };

  const handleOpenSubfolder = (item: DriveFileItem) => {
    setBreadcrumbs((prev) => [
      ...prev,
      { id: item.id, name: item.name, webViewLink: item.webViewLink },
    ]);
  };

  const handleBreadcrumbClick = (index: number) => {
    setBreadcrumbs((prev) => prev.slice(0, index + 1));
  };

  const handleCopyLink = async (id: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 2000);
      onNotify('Đã sao chép link Google Drive!', 'success');
    } catch {
      onNotify('Không thể sao chép tự động.', 'warn');
    }
  };

  const toggleFileSelect = (fileId: string) => {
    setSelectedFileIds((prev) =>
      prev.includes(fileId)
        ? prev.filter((id) => id !== fileId)
        : [...prev, fileId]
    );
  };

  const toggleSelectAllFiles = () => {
    if (selectedFileIds.length === imageFiles.length && imageFiles.length > 0) {
      setSelectedFileIds([]);
    } else {
      setSelectedFileIds(imageFiles.map((f) => f.id));
    }
  };

  const handleExecuteConfirm = async () => {
    if (!confirmState) return;
    const token = await ensureDriveAccessToken();
    if (!token) {
      onAuthExpired('Phiên kết nối Drive cần làm mới. Bấm Kết nối lại Drive (1 chạm) để tiếp tục.');
      setConfirmState(null);
      return;
    }

    setBusyDelete(true);
    try {
      if (confirmState.kind === 'folder') {
        await onDeleteFolder(confirmState.folder);
        setConfirmState(null);
      } else if (confirmState.kind === 'subfolder') {
        await deleteDriveFile(token, confirmState.item.id);
        setEntries((prev) => prev.filter((f) => f.id !== confirmState.item.id));
        onNotify(`Đã xoá thư mục con "${confirmState.item.name}".`, 'info');
        setConfirmState(null);
      } else if (confirmState.kind === 'file') {
        await deleteDriveFile(token, confirmState.file.id);
        setEntries((prev) => prev.filter((f) => f.id !== confirmState.file.id));
        setSelectedFileIds((prev) =>
          prev.filter((id) => id !== confirmState.file.id)
        );
        onNotify(`Đã xoá file "${confirmState.file.name}".`, 'info');
        setConfirmState(null);
      } else if (confirmState.kind === 'batch_files') {
        await deleteDriveFilesBatch(token, confirmState.fileIds);
        const removedSet = new Set(confirmState.fileIds);
        setEntries((prev) => prev.filter((f) => !removedSet.has(f.id)));
        setSelectedFileIds([]);
        onNotify(
          `Đã xoá ${confirmState.fileIds.length} file khỏi "${confirmState.folderName}".`,
          'info'
        );
        setConfirmState(null);
      }
    } catch (err) {
      if (err instanceof DriveAuthError) {
        onAuthExpired(err.message);
      } else {
        onNotify(
          err instanceof Error ? err.message : 'Không thể xoá mục đã chọn.',
          'warn'
        );
      }
    } finally {
      setBusyDelete(false);
    }
  };

  const handleAppendSelectedPhotos = async () => {
    if (!currentNode) return;
    const targets = studioPhotos.filter((p) => p.selectedForExport);
    if (targets.length === 0) {
      onNotify('Chưa có ảnh nào được chọn ở mục 1. Nguồn ảnh.', 'warn');
      return;
    }
    const token = await ensureDriveAccessToken();
    if (!token) {
      onAuthExpired('Phiên kết nối Drive cần làm mới. Bấm Kết nối lại Drive (1 chạm) để tiếp tục.');
      return;
    }
    try {
      const count = await uploadBatchIntoExistingFolder({
        accessToken: token,
        folderId: currentNode.id,
        photos: targets,
        watermark,
        protection,
        lockViewerDownload,
        onProgress: (p) => setAppendProgress(p),
      });
      onNotify(
        `Đã tải thêm ${count} ảnh bảo vệ (giữ nguyên thư mục con) vào "${currentNode.name}".`,
        'success'
      );
      await loadFolderContents(currentNode.id);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        onAuthExpired(err.message);
      } else {
        onNotify(
          err instanceof Error
            ? err.message
            : 'Không thể tải thêm ảnh vào thư mục.',
          'warn'
        );
      }
    } finally {
      setAppendProgress(null);
    }
  };

  const studioSelectedCount = studioPhotos.filter(
    (p) => p.selectedForExport
  ).length;
  const allFilesSelected =
    imageFiles.length > 0 && selectedFileIds.length === imageFiles.length;

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden bg-[#0B0B0C]">
      {/* Left Sidebar: Root folders uploaded to Google Drive */}
      <aside className="flex flex-col shrink-0 lg:w-[310px] border-b lg:border-b-0 lg:border-r border-white/[0.08] bg-[#111113] overflow-hidden max-h-[42vh] lg:max-h-none">
        <div className="p-4 border-b border-white/[0.08] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-[#F4F3EF]">
              Thư mục đã up ({folders.length})
            </span>
            {isSignedIn && (
              <button
                type="button"
                onClick={onRefreshFolders}
                disabled={foldersLoading}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#1C1C20] hover:bg-[#26262C] text-xs text-[#D4D4D8] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${foldersLoading ? 'animate-spin' : ''}`}
                />
                <span>Làm mới</span>
              </button>
            )}
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm theo tên thư mục..."
              className="w-full pl-8 pr-3 py-2 rounded-lg bg-[#0B0B0C] border border-white/[0.1] text-xs text-[#F4F3EF] placeholder:text-[#71717A]"
            />
          </div>
        </div>

        {!driveConnected && (
          <div className="m-3 p-3 rounded-lg bg-[#211C10] border border-[#E5A93B]/35 text-xs text-[#F5E6C4] space-y-2">
            <div>
              {isSigningIn || driveReconnecting
                ? 'Đang kết nối Google Drive...'
                : isSignedIn
                  ? 'Tài khoản Google vẫn được ghi nhớ. Bấm để mở lại quyền Drive.'
                  : 'Chỉ cần đăng nhập Google khi bạn muốn quản lý hoặc tải ảnh lên Drive.'}
            </div>
            {!isSigningIn && !driveReconnecting && (
              <button
                type="button"
                onClick={onReconnectDrive}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] font-semibold cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{isSignedIn ? 'Kết nối lại (1 chạm)' : 'Đăng nhập Google Drive'}</span>
              </button>
            )}
          </div>
        )}

        {foldersError && (
          <div className="m-3 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300 space-y-2">
            <div>{foldersError}</div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onReconnectDrive}
                className="text-[#E5A93B] hover:underline font-medium cursor-pointer"
              >
                Cấp lại quyền Drive
              </button>
              <button
                type="button"
                onClick={onRefreshFolders}
                className="underline font-medium cursor-pointer"
              >
                Thử lại
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto studio-scroll p-2.5 space-y-1.5">
          {foldersLoading && folders.length === 0 ? (
            <div className="space-y-2 p-1">
              {[1, 2, 3, 4].map((k) => (
                <div
                  key={k}
                  className="h-14 rounded-lg bg-[#19191D] animate-pulse"
                />
              ))}
            </div>
          ) : filteredFolders.length === 0 ? (
            <div className="py-10 px-4 text-center text-xs text-[#71717A] leading-relaxed">
              {!isSignedIn
                ? 'Chưa đăng nhập Google Drive.'
                : searchQuery.trim()
                  ? 'Không tìm thấy thư mục nào khớp từ khoá.'
                  : 'Chưa có thư mục nào được xuất lên Google Drive.'}
            </div>
          ) : (
            <div className="space-y-2">
              {groupedFolders.map(([groupLabel, groupItems], idx) => {
                const isOpen =
                  searchQuery.trim().length > 0
                    ? true
                    : collapsedGroups[groupLabel] !== undefined
                      ? !collapsedGroups[groupLabel]
                      : idx === 0;
                return (
                  <div
                    key={groupLabel}
                    className="rounded-lg bg-[#141416] border border-white/[0.08] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedGroups((prev) => ({
                          ...prev,
                          [groupLabel]: isOpen,
                        }))
                      }
                      className="w-full px-2.5 py-2 flex items-center justify-between gap-2 hover:bg-white/[0.04] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <ChevronRight
                          className={`w-3.5 h-3.5 text-[#A1A1AA] shrink-0 transition-transform duration-150 ${
                            isOpen ? 'rotate-90 text-[#E5A93B]' : ''
                          }`}
                        />
                        <Folder className="w-3.5 h-3.5 text-[#E5A93B] shrink-0" />
                        <span className="font-mono text-[11px] font-semibold text-[#F4F3EF] truncate">
                          {groupLabel}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono text-[#A1A1AA] tabular-nums shrink-0">
                        {groupItems.length}
                      </span>
                    </button>
                    {isOpen && (
                      <div className="p-1.5 pt-1 border-t border-white/[0.06] space-y-1.5">
                        {groupItems.map((folder) => {
                          const isSelected = folder.id === selectedRootId;
                          return (
                            <div
                              key={folder.id}
                              onClick={() => handleSelectRoot(folder)}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  handleSelectRoot(folder);
                                }
                              }}
                              className={`group flex items-start gap-2.5 p-2.5 rounded-md border transition-colors cursor-pointer ${
                                isSelected
                                  ? 'bg-[#1D1A12] border-[#E5A93B]/60'
                                  : 'bg-[#161619] border-white/[0.06] hover:border-white/[0.16]'
                              }`}
                            >
                              {isSelected ? (
                                <FolderOpen className="w-4 h-4 text-[#E5A93B] mt-0.5 shrink-0" />
                              ) : (
                                <Folder className="w-4 h-4 text-[#A1A1AA] mt-0.5 shrink-0" />
                              )}

                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-semibold text-[#F4F3EF] truncate">
                                  {folder.name}
                                </div>
                                <div className="text-[11px] text-[#71717A] mt-0.5 tabular-nums truncate">
                                  {folder.shared ? 'Có link xem' : 'Riêng tư'}
                                </div>
                              </div>

                              <button
                                type="button"
                                aria-label={`Xoá thư mục ${folder.name}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirmState({ kind: 'folder', folder });
                                }}
                                className="p-1.5 rounded-md text-[#71717A] hover:text-red-400 hover:bg-red-500/10 opacity-70 group-hover:opacity-100 transition-opacity cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>

      {/* Right Main Area: Subfolders + Files inside current folder */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden bg-[#0B0B0C]">
        {!activeRootFolder || !currentNode ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <Folder className="w-9 h-9 text-[#52525B]" />
            <h2 className="text-base font-semibold text-[#F4F3EF]">
              {!isSignedIn
                ? 'Đăng nhập Google khi cần quản lý thư mục Drive'
                : 'Chọn một thư mục để quản lý file'}
            </h2>
            <p className="text-xs text-[#71717A] max-w-sm">
              {!isSignedIn
                ? 'Bạn có thể gắn Watermark, xem trước và chép ảnh không cần đăng nhập. Chỉ khi quản lý hoặc tải lên Google Drive mới cần kết nối tài khoản.'
                : 'Khi bạn tải cả thư mục có thư mục con lên Drive, cấu trúc bên trong sẽ hiển thị đầy đủ tại đây.'}
            </p>
            {!isSignedIn && (
              <button
                type="button"
                disabled={isSigningIn}
                onClick={onReconnectDrive}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] disabled:opacity-60 text-[#0B0B0C] text-xs font-semibold cursor-pointer"
              >
                <span>{isSigningIn ? 'Đang đăng nhập...' : 'Đăng nhập Google Drive'}</span>
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Active Folder Header with Breadcrumbs */}
            <div className="px-5 lg:px-7 py-4 border-b border-white/[0.08] bg-[#101012] flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <nav className="flex items-center flex-wrap gap-1 text-sm font-semibold text-[#F4F3EF]">
                  {breadcrumbs.map((crumb, idx) => {
                    const isLast = idx === breadcrumbs.length - 1;
                    return (
                      <span key={crumb.id} className="inline-flex items-center gap-1">
                        {idx > 0 && (
                          <ChevronRight className="w-4 h-4 text-[#71717A] shrink-0" />
                        )}
                        <button
                          type="button"
                          onClick={() => handleBreadcrumbClick(idx)}
                          className={`truncate max-w-[220px] cursor-pointer ${
                            isLast
                              ? 'text-[#F4F3EF]'
                              : 'text-[#A1A1AA] hover:text-[#E5A93B]'
                          }`}
                        >
                          {crumb.name}
                        </button>
                      </span>
                    );
                  })}
                </nav>
                <div className="text-xs text-[#A1A1AA] tabular-nums">
                  {showSkeleton
                    ? 'Đang tải nội dung...'
                    : `${subfolders.length} thư mục con · ${imageFiles.length} file ảnh`}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    handleCopyLink(currentNode.id, currentNode.webViewLink)
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    copiedId === currentNode.id
                      ? 'bg-[#22C55E] text-[#052E16]'
                      : 'bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C]'
                  }`}
                >
                  {copiedId === currentNode.id ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {copiedId === currentNode.id ? 'Đã chép link!' : 'Copy link'}
                  </span>
                </button>

                <a
                  href={currentNode.webViewLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1C1C22] hover:bg-[#26262E] text-xs font-medium text-[#F4F3EF] whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Mở Drive</span>
                </a>

                <button
                  type="button"
                  disabled={Boolean(appendProgress) || studioSelectedCount === 0}
                  onClick={handleAppendSelectedPhotos}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1C1C22] hover:bg-[#26262E] disabled:opacity-45 text-xs font-medium text-[#E4E4E7] cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5 text-[#E5A93B]" />
                  <span>
                    {appendProgress
                      ? `Đang thêm ${appendProgress.current}/${appendProgress.total}`
                      : `Thêm ${studioSelectedCount} ảnh vào đây`}
                  </span>
                </button>

                {breadcrumbs.length === 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmState({
                        kind: 'folder',
                        folder: activeRootFolder,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-xs font-medium text-red-300 cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Xoá thư mục</span>
                  </button>
                )}
              </div>
            </div>

            {/* Batch selection bar */}
            <div className="px-5 lg:px-7 py-2.5 border-b border-white/[0.06] bg-[#0E0E10] flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 text-[#D4D4D8] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allFilesSelected}
                    onChange={toggleSelectAllFiles}
                    disabled={imageFiles.length === 0}
                    className="accent-[#E5A93B]"
                  />
                  <span>
                    {allFilesSelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả file ảnh'}
                  </span>
                </label>
                {selectedFileIds.length > 0 && (
                  <span className="font-mono text-[#E5A93B] tabular-nums">
                    Đã chọn {selectedFileIds.length} file
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {selectedFileIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmState({
                        kind: 'batch_files',
                        fileIds: selectedFileIds,
                        folderName: currentNode.name,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-red-600 hover:bg-red-500 text-xs font-semibold text-white cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Xoá {selectedFileIds.length} file đã chọn</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void loadFolderContents(currentNode.id)}
                  disabled={filesLoading}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#19191D] hover:bg-[#24242B] text-[#A1A1AA] hover:text-[#F4F3EF] cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${filesLoading ? 'animate-spin' : ''}`}
                  />
                  <span>Tải lại</span>
                </button>
              </div>
            </div>

            {/* Contents: Subfolders + Image Files */}
            <div className="flex-1 overflow-y-auto studio-scroll p-5 lg:p-7 space-y-7">
              {filesError && (
                <div className="p-3.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-center justify-between">
                  <span>{filesError}</span>
                  <button
                    type="button"
                    onClick={() => void loadFolderContents(currentNode.id)}
                    className="underline cursor-pointer"
                  >
                    Thử lại
                  </button>
                </div>
              )}

              {showSkeleton ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                  {[1, 2, 3, 4].map((k) => (
                    <div
                      key={k}
                      className="h-44 rounded-xl bg-[#141416] border border-white/[0.06] animate-pulse"
                    />
                  ))}
                </div>
              ) : subfolders.length === 0 && imageFiles.length === 0 ? (
                <div className="py-16 text-center text-sm text-[#71717A]">
                  Thư mục này chưa có thư mục con hay file ảnh nào.
                </div>
              ) : (
                <>
                  {/* Subfolders section */}
                  {subfolders.length > 0 && (
                    <section className="space-y-3">
                      <h2 className="text-xs font-semibold text-[#A1A1AA]">
                        Thư mục con ({subfolders.length})
                      </h2>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                        {subfolders.map((sub) => (
                          <div
                            key={sub.id}
                            onClick={() => handleOpenSubfolder(sub)}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleOpenSubfolder(sub);
                              }
                            }}
                            className="group flex items-center gap-3 p-3.5 rounded-xl bg-[#141416] hover:bg-[#1C1C22] border border-white/[0.08] hover:border-[#E5A93B]/50 transition-colors cursor-pointer"
                          >
                            <Folder className="w-5 h-5 text-[#E5A93B] shrink-0" />
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold text-[#F4F3EF] truncate">
                                {sub.name}
                              </div>
                              <div className="text-[11px] text-[#71717A]">
                                Mở thư mục con
                              </div>
                            </div>
                            <button
                              type="button"
                              aria-label={`Xoá thư mục con ${sub.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmState({ kind: 'subfolder', item: sub });
                              }}
                              className="p-1.5 rounded-md text-[#71717A] hover:text-red-400 hover:bg-red-500/10 cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Image files section */}
                  {imageFiles.length > 0 && (
                    <section className="space-y-3">
                      <h2 className="text-xs font-semibold text-[#A1A1AA]">
                        File ảnh ({imageFiles.length})
                      </h2>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                        {imageFiles.map((file) => {
                          const isChecked = selectedFileIds.includes(file.id);
                          return (
                            <div
                              key={file.id}
                              className={`group rounded-xl bg-[#141416] border overflow-hidden transition-colors ${
                                isChecked
                                  ? 'border-[#E5A93B]'
                                  : 'border-white/[0.08] hover:border-white/[0.18]'
                              }`}
                            >
                              <div className="relative aspect-[4/3] bg-[#09090A] overflow-hidden flex items-center justify-center">
                                {file.thumbnailLink ? (
                                  <img
                                    src={file.thumbnailLink}
                                    alt={file.name}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <ImageIcon className="w-8 h-8 text-[#52525B]" />
                                )}

                                <button
                                  type="button"
                                  aria-label={`Chọn file ${file.name}`}
                                  onClick={() => toggleFileSelect(file.id)}
                                  className={`absolute top-2.5 left-2.5 w-5 h-5 rounded flex items-center justify-center border transition-colors cursor-pointer ${
                                    isChecked
                                      ? 'bg-[#E5A93B] border-[#E5A93B] text-[#0B0B0C]'
                                      : 'bg-black/65 border-white/35 text-transparent hover:border-white'
                                  }`}
                                >
                                  <Check className="w-3.5 h-3.5 stroke-[2.6]" />
                                </button>

                                {file.copyRequiresWriterPermission && (
                                  <div
                                    title="Đã khoá tải xuống / in trên Drive"
                                    className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/75 text-[#E5A93B] flex items-center gap-1 text-[10px] font-medium"
                                  >
                                    <Lock className="w-2.5 h-2.5" />
                                    <span>Khoá tải</span>
                                  </div>
                                )}
                              </div>

                              <div className="p-3 space-y-2.5">
                                <div className="min-w-0">
                                  <div
                                    className="text-xs font-medium text-[#F4F3EF] truncate"
                                    title={
                                      file.code && file.originalName
                                        ? `${file.code} | ${file.originalName}`
                                        : file.name
                                    }
                                  >
                                    {file.code && file.originalName ? (
                                      <>
                                        <span className="font-mono text-[#E5A93B]">
                                          {file.code}
                                        </span>
                                        <span className="text-[#71717A]"> | </span>
                                        <span>{file.originalName}</span>
                                      </>
                                    ) : (
                                      file.name
                                    )}
                                  </div>
                                  <div className="text-[11px] font-mono text-[#71717A] tabular-nums mt-0.5">
                                    {formatBytes(file.sizeBytes)}
                                    {file.createdTime
                                      ? ` · ${new Date(file.createdTime).toLocaleDateString('vi-VN')}`
                                      : ''}
                                  </div>
                                </div>

                                <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.06]">
                                  <a
                                    href={file.webViewLink}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-xs text-[#D4D4D8] hover:text-[#E5A93B]"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                    <span>Xem trên Drive</span>
                                  </a>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmState({ kind: 'file', file })
                                    }
                                    className="inline-flex items-center gap-1 text-xs text-[#A1A1AA] hover:text-red-400 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>Xoá</span>
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </main>

      {/* Explicit Confirmation Modal for ALL Destructive Drive Actions */}
      {confirmState && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl bg-[#161619] border border-white/[0.12] p-6 space-y-4">
            <h3 className="text-lg font-semibold text-[#F4F3EF]">
              {confirmState.kind === 'folder'
                ? 'Xoá toàn bộ thư mục trên Drive?'
                : confirmState.kind === 'subfolder'
                  ? 'Xoá thư mục con trên Drive?'
                  : confirmState.kind === 'file'
                    ? 'Xoá file khỏi Google Drive?'
                    : `Xoá ${confirmState.fileIds.length} file đã chọn?`}
            </h3>
            <p className="text-sm text-[#A1A1AA] leading-relaxed">
              {confirmState.kind === 'folder' && (
                <>
                  Thư mục{' '}
                  <strong className="text-[#F4F3EF]">
                    {confirmState.folder.name}
                  </strong>{' '}
                  và toàn bộ thư mục con, ảnh bên trong sẽ bị{' '}
                  <strong className="text-red-300">
                    xoá vĩnh viễn khỏi Google Drive (không đưa vào Thùng rác)
                  </strong>{' '}
                  và xoá luôn khỏi lịch sử tạo. Thao tác này không thể hoàn tác.
                </>
              )}
              {confirmState.kind === 'subfolder' && (
                <>
                  Thư mục con{' '}
                  <strong className="text-[#F4F3EF]">
                    {confirmState.item.name}
                  </strong>{' '}
                  và toàn bộ ảnh bên trong sẽ bị xoá vĩnh viễn khỏi Google Drive.
                </>
              )}
              {confirmState.kind === 'file' && (
                <>
                  File{' '}
                  <strong className="text-[#F4F3EF]">
                    {confirmState.file.name}
                  </strong>{' '}
                  sẽ bị xoá vĩnh viễn khỏi thư mục trên Google Drive. Thao tác này không thể hoàn tác.
                </>
              )}
              {confirmState.kind === 'batch_files' && (
                <>
                  Bạn chắc chắn muốn xoá vĩnh viễn{' '}
                  <strong className="text-[#F4F3EF]">
                    {confirmState.fileIds.length} file ảnh
                  </strong>{' '}
                  trong{' '}
                  <strong className="text-[#F4F3EF]">
                    {confirmState.folderName}
                  </strong>
                  ?
                </>
              )}
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={busyDelete}
                onClick={() => setConfirmState(null)}
                className="px-4 py-2 rounded-lg bg-[#24242B] hover:bg-[#2F2F38] text-xs font-medium text-[#F4F3EF] cursor-pointer"
              >
                Huỷ bỏ
              </button>
              <button
                type="button"
                disabled={busyDelete}
                onClick={() => void handleExecuteConfirm()}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-60 text-xs font-semibold text-white cursor-pointer"
              >
                {busyDelete ? 'Đang xoá...' : 'Xác nhận xoá'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
