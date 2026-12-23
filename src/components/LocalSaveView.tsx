import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  Folder,
  FolderOpen,
  FolderOutput,
  HardDriveDownload,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Lock,
  RotateCcw,
  Search,
  ShieldCheck,
  Square,
  X,
} from 'lucide-react';
import { ANTI_AI_LEVEL_CONFIG } from '../data/presets';
import { ExportPreviewCard } from './ExportPreviewCard';
import { ResizeControls } from './ResizeControls';
import { ExportNamingPanel } from './ExportNamingPanel';
import { DEFAULT_EXPORT_NAMING, type ExportNamingConfig } from '../utils/exportNaming';
import {
  countLinkedPhotos,
  getLocalSourceInfo,
  openLocalFolderOnDesktop,
  type LocalSaveProgress,
  type LocalSaveResult,
} from '../services/localSave';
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

interface LocalSaveViewProps {
  photos: PhotoItem[];
  watermark: WatermarkConfig;
  protection: ProtectionConfig;
  album: AlbumMeta;
  uploadConcurrency: number;
  localProgress: LocalSaveProgress | null;
  lastResult: LocalSaveResult | null;
  onChangeProtection: (patch: Partial<ProtectionConfig>) => void;
  onChangeUploadConcurrency: (value: number) => void;
  onPickFolderDirect: () => void;
  onSaveLocal: (options: {
    mode: 'overwrite' | 'copy_to_folder';
    preserveOriginalName: boolean;
    keepOriginalExt: boolean;
    naming?: ExportNamingConfig;
  }) => void;
  onDownloadZip: (options: {
    preserveOriginalName: boolean;
    keepOriginalExt: boolean;
    naming?: ExportNamingConfig;
  }) => void;
  onCancelSave: () => void;
  onBackToStudio?: () => void;
  onRetryFailed?: (failedIds: string[], mode: 'overwrite' | 'copy_to_folder') => void;
  outputLocked?: boolean;
  lockReason?: string;
  onOpenLicenseModal?: () => void;
  includeWatermark?: boolean;
  onChangeIncludeWatermark?: (value: boolean) => void;
  preferredPreviewPhotoId?: string | null;
}

interface FolderGroup {
  name: string;
  totalPhotos: number;
  totalBytes: number;
  children: Array<{
    fullPath: string;
    leafLabel: string;
    count: number;
    bytes: number;
  }>;
}

const INITIAL_GROUP_LIMIT = 30;
const INITIAL_CHILD_LIMIT = 25;

function formatDurationVi(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} giây`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem > 0 ? `${m} phút ${rem} giây` : `${m} phút`;
}

export function LocalSaveView({
  photos,
  watermark,
  protection,
  album,
  uploadConcurrency,
  localProgress,
  lastResult,
  onChangeProtection,
  onChangeUploadConcurrency,
  onPickFolderDirect,
  onSaveLocal,
  onDownloadZip,
  onCancelSave,
  onBackToStudio,
  onRetryFailed,
  outputLocked = false,
  lockReason,
  onOpenLicenseModal,
  includeWatermark = true,
  onChangeIncludeWatermark,
  preferredPreviewPhotoId = null,
}: LocalSaveViewProps) {
  const [mode, setMode] = useState<'overwrite' | 'copy_to_folder'>(() => {
    try {
      const raw = localStorage.getItem('antiai_local_save_prefs_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as { mode?: string };
        if (parsed.mode === 'overwrite' || parsed.mode === 'copy_to_folder') {
          return parsed.mode;
        }
      }
    } catch {
      // ignore
    }
    return 'overwrite';
  });
  const [preserveOriginalName, setPreserveOriginalName] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem('antiai_local_save_prefs_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as { preserveOriginalName?: boolean };
        if (typeof parsed.preserveOriginalName === 'boolean') {
          return parsed.preserveOriginalName;
        }
      }
    } catch {
      // ignore
    }
    return true;
  });
  const [keepOriginalExt, setKeepOriginalExt] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem('antiai_local_save_prefs_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as { keepOriginalExt?: boolean };
        if (typeof parsed.keepOriginalExt === 'boolean') {
          return parsed.keepOriginalExt;
        }
      }
    } catch {
      // ignore
    }
    return true;
  });
  const [confirmOverwriteOpen, setConfirmOverwriteOpen] = useState(false);
  const [naming, setNaming] = useState<ExportNamingConfig>(() => {
    try {
      const raw = localStorage.getItem('antiai_export_naming_v1');
      if (raw) return { ...DEFAULT_EXPORT_NAMING, ...(JSON.parse(raw) as Partial<ExportNamingConfig>) };
    } catch {
      // ignore
    }
    return { ...DEFAULT_EXPORT_NAMING };
  });
  useEffect(() => {
    try {
      localStorage.setItem('antiai_export_naming_v1', JSON.stringify(naming));
    } catch {
      // ignore
    }
  }, [naming]);

  useEffect(() => {
    try {
      localStorage.setItem(
        'antiai_local_save_prefs_v1',
        JSON.stringify({ mode, preserveOriginalName, keepOriginalExt })
      );
    } catch {
      // ignore
    }
  }, [mode, preserveOriginalName, keepOriginalExt]);

  // Scalable folder tree state for 500–1,200+ photos
  const [treeSearch, setTreeSearch] = useState('');
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set());
  const [expandAllGroups, setExpandAllGroups] = useState(false);
  const [visibleGroupLimit, setVisibleGroupLimit] = useState(INITIAL_GROUP_LIMIT);
  const [showIssueDetails, setShowIssueDetails] = useState(false);

  const selectedPhotos = useMemo(
    () => photos.filter((p) => p.selectedForExport),
    [photos]
  );

  const sourceInfo = getLocalSourceInfo();
  const isBusy = Boolean(localProgress);
  const canDirectWrite =
    sourceInfo.hasElectronBridge ||
    (sourceInfo.hasDirectoryPicker && !sourceInfo.isIframe);

  const summary = useMemo(() => {
    let totalBytes = 0;
    const subMap = new Map<string, { count: number; bytes: number }>();

    for (const p of selectedPhotos) {
      totalBytes += p.originalSizeBytes || 0;
      const key = p.relativeFolder?.trim() || '(Thư mục gốc)';
      const cur = subMap.get(key) ?? { count: 0, bytes: 0 };
      cur.count += 1;
      cur.bytes += p.originalSizeBytes || 0;
      subMap.set(key, cur);
    }

    const groupMap = new Map<string, FolderGroup>();
    for (const [fullPath, stats] of subMap.entries()) {
      const parts = fullPath.split(/[\\/]+/).filter(Boolean);
      const groupName =
        fullPath === '(Thư mục gốc)'
          ? '(Thư mục gốc)'
          : parts[0] || '(Thư mục gốc)';
      const leafLabel = parts.length > 1 ? parts.slice(1).join(' / ') : '';

      const group = groupMap.get(groupName) ?? {
        name: groupName,
        totalPhotos: 0,
        totalBytes: 0,
        children: [],
      };
      group.totalPhotos += stats.count;
      group.totalBytes += stats.bytes;
      group.children.push({
        fullPath,
        leafLabel,
        count: stats.count,
        bytes: stats.bytes,
      });
      groupMap.set(groupName, group);
    }

    const groups = Array.from(groupMap.values())
      .map((g) => ({
        ...g,
        children: g.children.sort((a, b) =>
          a.fullPath.localeCompare(b.fullPath, 'vi')
        ),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'vi'));

    return {
      totalBytes,
      branchCount: subMap.size,
      groups,
      linkedCount: countLinkedPhotos(selectedPhotos),
    };
  }, [selectedPhotos]);

  const filteredGroups = useMemo(() => {
    const q = treeSearch.trim().toLowerCase();
    if (!q) return summary.groups;
    const out: FolderGroup[] = [];
    for (const g of summary.groups) {
      const groupMatches = g.name.toLowerCase().includes(q);
      const matchingChildren = groupMatches
        ? g.children
        : g.children.filter((c) => c.fullPath.toLowerCase().includes(q));
      if (groupMatches || matchingChildren.length > 0) {
        out.push({
          ...g,
          children: matchingChildren,
        });
      }
    }
    return out;
  }, [summary.groups, treeSearch]);

  const effectivePreserveName = mode === 'overwrite' ? true : preserveOriginalName;
  const effectiveKeepExt = mode === 'overwrite' ? true : keepOriginalExt;
  const progressPct = localProgress
    ? Math.min(
        100,
        Math.round(
          (localProgress.current / Math.max(1, localProgress.total)) * 100
        )
      )
    : 0;

  const isGroupExpanded = (name: string): boolean => {
    if (treeSearch.trim()) return true;
    if (expandAllGroups) return true;
    if (summary.groups.length <= 6 && !expandedGroups.has(`__closed:${name}`)) {
      return true;
    }
    return expandedGroups.has(name);
  };

  const toggleGroup = (name: string) => {
    setExpandAllGroups(false);
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (summary.groups.length <= 6) {
        const closedKey = `__closed:${name}`;
        if (next.has(closedKey)) next.delete(closedKey);
        else next.add(closedKey);
      } else {
        if (next.has(name)) next.delete(name);
        else next.add(name);
      }
      return next;
    });
  };

  const handlePrimaryClick = () => {
    if (selectedPhotos.length === 0) return;
    if (mode === 'overwrite') {
      setConfirmOverwriteOpen(true);
    } else {
      onSaveLocal({
        mode: 'copy_to_folder',
        preserveOriginalName: effectivePreserveName,
        keepOriginalExt: effectiveKeepExt,
        naming,
      });
    }
  };

  const isAllLinked =
    selectedPhotos.length > 0 && summary.linkedCount === selectedPhotos.length;

  const rootDisplayName =
    sourceInfo.savedRootName || album.title || 'Thư mục gốc';

  const activeConcurrencyOption =
    uploadConcurrency >= 8
      ? 8
      : uploadConcurrency >= 6
        ? 6
        : uploadConcurrency >= 4
          ? 4
          : 2;

  return (
    <div className="flex-1 overflow-y-auto studio-scroll bg-[#0B0B0C]">
      <div className="max-w-[1160px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 pb-20 space-y-6">
        {/* Compact Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-5">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#F4F3EF]">
                Lưu ảnh tại máy tính
              </h1>
              {sourceInfo.hasElectronBridge && (
                <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-[#14231A] text-[#4ADE80] border border-[#22C55E]/25">
                  Bản PC tối ưu 1.200+ ảnh
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm text-[#A1A1AA] max-w-2xl leading-relaxed">
              Giữ nguyên cây thư mục{' '}
              <span className="font-mono text-[#E4E4E7]">
                Tên Trường / Lớp / Tên / ảnh
              </span>
              , xử lý song song nhẹ RAM và ghi đè trực tiếp đúng file gốc — không cần đăng nhập Google.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onBackToStudio && (
              <button
                type="button"
                disabled={isBusy}
                onClick={onBackToStudio}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#141416] hover:bg-[#1E1E24] border border-white/[0.1] text-xs font-medium text-[#D4D4D8] transition-colors cursor-pointer disabled:opacity-50"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Chỉnh mẫu dấu</span>
              </button>
            )}
            {canDirectWrite && (
              <button
                type="button"
                disabled={isBusy}
                onClick={onPickFolderDirect}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#19191D] hover:bg-[#24242B] border border-white/[0.12] text-xs font-semibold text-[#F4F3EF] transition-colors cursor-pointer disabled:opacity-50 max-w-[260px]"
              >
                <FolderOpen className="w-4 h-4 text-[#E5A93B] shrink-0" />
                <span className="truncate">
                  {sourceInfo.savedRootName
                    ? sourceInfo.savedRootName
                    : 'Mở thư mục gốc'}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* 4-Metric Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl bg-[#111114] border border-white/[0.08] px-4 py-3 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#A1A1AA]">
              <ImageIcon className="w-3.5 h-3.5 text-[#E5A93B]" />
              <span>Ảnh sẽ xử lý</span>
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
              <span>Nhánh thư mục</span>
            </div>
            <div className="flex items-baseline gap-1.5 font-mono tabular-nums">
              <span className="text-xl font-bold text-[#F4F3EF]">
                {summary.branchCount.toLocaleString('vi-VN')}
              </span>
              <span className="text-[11px] text-[#71717A]">
                ({summary.groups.length} nhóm)
              </span>
            </div>
          </div>

          <div className="rounded-xl bg-[#111114] border border-white/[0.08] px-4 py-3 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#A1A1AA]">
              <HardDriveDownload className="w-3.5 h-3.5 text-[#E5A93B]" />
              <span>Dung lượng gốc</span>
            </div>
            <div className="text-xl font-bold font-mono tabular-nums text-[#F4F3EF]">
              {formatBytes(summary.totalBytes)}
            </div>
          </div>

          <div className="rounded-xl bg-[#111114] border border-white/[0.08] px-4 py-3 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#A1A1AA]">
              <ShieldCheck className="w-3.5 h-3.5 text-[#E5A93B]" />
              <span>Liên kết ghi đè</span>
            </div>
            <div
              className={`text-sm sm:text-base font-semibold truncate pt-0.5 ${
                isAllLinked
                  ? 'text-[#4ADE80]'
                  : selectedPhotos.length === 0
                    ? 'text-[#71717A]'
                    : canDirectWrite
                      ? 'text-[#F5E6C4]'
                      : 'text-[#A1A1AA]'
              }`}
            >
              {selectedPhotos.length === 0
                ? 'Chưa chọn ảnh'
                : isAllLinked
                  ? `Sẵn sàng (${summary.linkedCount})`
                  : canDirectWrite
                    ? sourceInfo.savedRootName
                      ? `Lưu vào "${sourceInfo.savedRootName}"`
                      : `Chọn thư mục khi lưu`
                    : 'Dùng chế độ ZIP'}
            </div>
          </div>
        </div>

        {/* Main 2-column grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Save Mode, Folder Tree, Resize */}
          <div className="lg:col-span-7 space-y-5">
            {/* Save mode selector */}
            <section className="rounded-xl bg-[#111114] border border-white/[0.08] p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#F4F3EF]">
                  Chế độ lưu file
                </h2>
                <span className="text-[11px] text-[#71717A]">
                  Tự giữ nguyên phân cấp thư mục
                </span>
              </div>

              {onChangeIncludeWatermark && (
                <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#0B0B0D] border border-white/[0.08]">
                  <button
                    type="button"
                    data-testid="local-wm-on"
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
                    data-testid="local-wm-off"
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setMode('overwrite')}
                  className={`p-3.5 rounded-xl border text-left space-y-1.5 transition-colors cursor-pointer disabled:opacity-60 ${
                    mode === 'overwrite'
                      ? 'bg-[#1D1A12] border-[#E5A93B]/70'
                      : 'bg-[#16161A] border-white/[0.08] hover:border-white/[0.18]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[#F4F3EF]">
                      Lưu đè ảnh gốc
                    </span>
                    <span
                      className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                        mode === 'overwrite'
                          ? 'border-[#E5A93B] bg-[#E5A93B]'
                          : 'border-white/25'
                      }`}
                    >
                      {mode === 'overwrite' && (
                        <Check className="w-2.5 h-2.5 text-[#0B0B0C] stroke-[3]" />
                      )}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#A1A1AA] leading-relaxed">
                    Thay trực tiếp file ảnh trong từng thư mục Lớp / Tên. Gọn sạch, không tạo file trùng.
                  </p>
                </button>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setMode('copy_to_folder')}
                  className={`p-3.5 rounded-xl border text-left space-y-1.5 transition-colors cursor-pointer disabled:opacity-60 ${
                    mode === 'copy_to_folder'
                      ? 'bg-[#1D1A12] border-[#E5A93B]/70'
                      : 'bg-[#16161A] border-white/[0.08] hover:border-white/[0.18]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[#F4F3EF]">
                      Lưu sang thư mục mới
                    </span>
                    <span
                      className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                        mode === 'copy_to_folder'
                          ? 'border-[#E5A93B] bg-[#E5A93B]'
                          : 'border-white/25'
                      }`}
                    >
                      {mode === 'copy_to_folder' && (
                        <Check className="w-2.5 h-2.5 text-[#0B0B0C] stroke-[3]" />
                      )}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#A1A1AA] leading-relaxed">
                    {includeWatermark
                      ? 'Giữ nguyên ảnh gốc an toàn, xuất bản có Watermark vào thư mục khác vẫn chia đúng Lớp / Tên.'
                      : 'Giữ nguyên ảnh gốc an toàn, xuất ảnh đã chỉnh sửa (không chèn Watermark) vào thư mục khác đúng Lớp / Tên.'}
                  </p>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-0.5">
                <label
                  className={`flex items-start gap-2.5 p-3 rounded-lg bg-[#16161A] border border-white/[0.06] text-xs ${
                    mode === 'overwrite' ? 'opacity-75' : 'cursor-pointer hover:border-white/[0.14]'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={effectivePreserveName}
                    disabled={mode === 'overwrite' || isBusy}
                    onChange={(e) => setPreserveOriginalName(e.target.checked)}
                    className="mt-0.5 accent-[#E5A93B]"
                  />
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-medium text-[#F4F3EF]">
                      Giữ tên file gốc
                    </div>
                    <div className="text-[11px] text-[#71717A] leading-snug">
                      {mode === 'overwrite'
                        ? 'Tự khóa bật để ghi đè chính xác.'
                        : 'Không thêm tiền tố AB-001_.'}
                    </div>
                  </div>
                </label>

                <label
                  className={`flex items-start gap-2.5 p-3 rounded-lg bg-[#16161A] border border-white/[0.06] text-xs ${
                    mode === 'overwrite' ? 'opacity-75' : 'cursor-pointer hover:border-white/[0.14]'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={effectiveKeepExt}
                    disabled={mode === 'overwrite' || isBusy}
                    onChange={(e) => setKeepOriginalExt(e.target.checked)}
                    className="mt-0.5 accent-[#E5A93B]"
                  />
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-medium text-[#F4F3EF]">
                      Giữ đuôi file gốc
                    </div>
                    <div className="text-[11px] text-[#71717A] leading-snug">
                      {mode === 'overwrite'
                        ? 'Tự khóa bật (.jpg/.png/.webp).'
                        : 'Xuất đúng định dạng ban đầu.'}
                    </div>
                  </div>
                </label>
              </div>
            </section>

            {/* Scalable Collapsible Folder Tree */}
            <section className="rounded-xl bg-[#111114] border border-white/[0.08] p-4 sm:p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Folder className="w-4 h-4 text-[#E5A93B] shrink-0" />
                  <h2 className="text-sm font-semibold text-[#F4F3EF] truncate">
                    {rootDisplayName}
                  </h2>
                  <span className="text-[11px] font-mono text-[#71717A] tabular-nums shrink-0">
                    {summary.branchCount} nhánh
                  </span>
                </div>

                {summary.groups.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (expandAllGroups) {
                        setExpandAllGroups(false);
                        setExpandedGroups(new Set());
                      } else {
                        setExpandAllGroups(true);
                      }
                    }}
                    className="text-[11px] font-medium text-[#A1A1AA] hover:text-[#E5A93B] transition-colors cursor-pointer"
                  >
                    {expandAllGroups ? 'Thu gọn tất cả' : 'Mở tất cả'}
                  </button>
                )}
              </div>

              {selectedPhotos.length === 0 ? (
                <div className="rounded-lg bg-[#16161A] border border-dashed border-white/[0.12] px-4 py-8 text-center space-y-3">
                  <FolderOpen className="w-7 h-7 text-[#52525B] mx-auto" />
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-[#E4E4E7]">
                      Chưa có ảnh nào được chọn
                    </p>
                    <p className="text-xs text-[#71717A] max-w-sm mx-auto">
                      Mở trực tiếp thư mục gốc Trường / Lớp / Tên để nạp nhanh 500–1.200 ảnh không tốn RAM.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    {canDirectWrite && (
                      <button
                        type="button"
                        onClick={onPickFolderDirect}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] text-xs font-semibold cursor-pointer"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>Mở thư mục gốc</span>
                      </button>
                    )}
                    {onBackToStudio && (
                      <button
                        type="button"
                        onClick={onBackToStudio}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#222228] hover:bg-[#2C2C34] text-[#F4F3EF] text-xs font-medium cursor-pointer"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span>Về Watermark</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  {summary.groups.length > 4 && (
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={treeSearch}
                        onChange={(e) => {
                          setTreeSearch(e.target.value);
                          setVisibleGroupLimit(INITIAL_GROUP_LIMIT);
                        }}
                        placeholder="Lọc nhanh theo lớp hoặc tên thư mục..."
                        className="w-full pl-8 pr-8 py-2 rounded-lg bg-[#0B0B0C] border border-white/[0.08] focus:border-[#E5A93B]/60 focus:outline-none text-xs text-[#F4F3EF] placeholder:text-[#52525B]"
                      />
                      {treeSearch && (
                        <button
                          type="button"
                          aria-label="Xoá tìm kiếm"
                          onClick={() => setTreeSearch('')}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#71717A] hover:text-[#F4F3EF] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}

                  <div className="rounded-lg bg-[#0D0D10] border border-white/[0.07] max-h-[300px] overflow-y-auto studio-scroll divide-y divide-white/[0.05]">
                    {filteredGroups.length === 0 ? (
                      <div className="p-5 text-center text-xs text-[#71717A]">
                        Không tìm thấy thư mục khớp &ldquo;{treeSearch}&rdquo;.
                      </div>
                    ) : (
                      filteredGroups.slice(0, visibleGroupLimit).map((group) => {
                        const hasNested =
                          group.children.length > 1 ||
                          (group.children.length === 1 &&
                            Boolean(group.children[0].leafLabel));
                        const open = hasNested && isGroupExpanded(group.name);
                        const shownChildren = open
                          ? group.children.slice(0, INITIAL_CHILD_LIMIT)
                          : [];

                        return (
                          <div key={group.name}>
                            <button
                              type="button"
                              onClick={() => hasNested && toggleGroup(group.name)}
                              className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors ${
                                hasNested
                                  ? 'hover:bg-white/[0.03] cursor-pointer'
                                  : 'cursor-default'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                {hasNested ? (
                                  open ? (
                                    <ChevronDown className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
                                  ) : (
                                    <ChevronRight className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
                                  )
                                ) : (
                                  <span className="w-3.5 shrink-0" />
                                )}
                                <Folder className="w-3.5 h-3.5 text-[#E5A93B]/90 shrink-0" />
                                <span className="font-mono text-xs font-medium text-[#F4F3EF] truncate">
                                  {group.name}
                                </span>
                                {hasNested && (
                                  <span className="text-[10px] font-mono text-[#71717A] shrink-0">
                                    {group.children.length} mục
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-3 shrink-0 font-mono text-[11px] tabular-nums">
                                <span className="hidden sm:inline text-[#52525B]">
                                  {formatBytes(group.totalBytes)}
                                </span>
                                <span className="text-[#D4D4D8]">
                                  {group.totalPhotos} ảnh
                                </span>
                              </div>
                            </button>

                            {open && (
                              <div className="bg-[#0B0B0D] pl-9 pr-3.5 pb-2 pt-0.5 space-y-1">
                                {shownChildren.map((child) => (
                                  <div
                                    key={child.fullPath}
                                    className="flex items-center justify-between gap-3 py-1 text-[11px]"
                                  >
                                    <span className="font-mono text-[#A1A1AA] truncate">
                                      {child.leafLabel || '(Ảnh trực tiếp trong thư mục)'}
                                    </span>
                                    <span className="font-mono text-[#71717A] tabular-nums shrink-0">
                                      {child.count}
                                    </span>
                                  </div>
                                ))}
                                {group.children.length > INITIAL_CHILD_LIMIT && (
                                  <div className="text-[11px] text-[#52525B] pt-0.5">
                                    ...và {group.children.length - INITIAL_CHILD_LIMIT} thư mục con khác
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}

                    {filteredGroups.length > visibleGroupLimit && (
                      <div className="p-2.5 text-center bg-[#0F0F13]">
                        <button
                          type="button"
                          onClick={() =>
                            setVisibleGroupLimit((prev) => prev + INITIAL_GROUP_LIMIT)
                          }
                          className="text-xs font-medium text-[#E5A93B] hover:text-[#F0B84F] cursor-pointer"
                        >
                          Hiện thêm ({filteredGroups.length - visibleGroupLimit} nhóm còn lại)
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}
            </section>

            {mode === 'copy_to_folder' && (
              <ExportNamingPanel
                naming={naming}
                onChange={(patch) => setNaming((prev) => ({ ...prev, ...patch }))}
                photos={selectedPhotos}
                albumTitle={album.title}
                keepOriginalExt={effectiveKeepExt}
              />
            )}

            {/* Resize & Quality */}
            <section className="rounded-xl bg-[#111114] border border-white/[0.08] p-4 sm:p-5 space-y-4">
              <ResizeControls
                protection={protection}
                onChangeProtection={onChangeProtection}
                watermark={watermark}
                samplePhoto={selectedPhotos[0] ?? null}
                targetPhotos={selectedPhotos}
                keepOriginalExt={effectiveKeepExt}
              />
              <div className="pt-3 border-t border-white/[0.07] flex items-start gap-2 text-[11px] text-[#A1A1AA] leading-relaxed">
                <ShieldCheck className="w-3.5 h-3.5 text-[#E5A93B] shrink-0 mt-0.5" />
                <span>
                  Watermark góc {watermark.angle}°, độ mờ{' '}
                  {Math.round(watermark.opacity * 100)}% · Anti-AI{' '}
                  {ANTI_AI_LEVEL_CONFIG[protection.antiAiLevel].label} · Xoá EXIF/GPS ·{' '}
                  {formatResizeSummary(protection)} · {formatQualitySummary(protection)}
                </span>
              </div>
            </section>
          </div>

          {/* Right Column: Live Export Preview + Sticky Action & Progress */}
          <div className="lg:col-span-5 lg:sticky lg:top-6 space-y-4">
            <ExportPreviewCard
              photos={selectedPhotos.length > 0 ? selectedPhotos : photos}
              watermark={watermark}
              protection={protection}
              includeWatermark={includeWatermark}
              preferredPhotoId={preferredPreviewPhotoId}
              title="Xem trước ảnh xuất về máy"
            />
            <div className="rounded-xl bg-[#141416] border border-[#E5A93B]/45 p-5 sm:p-6 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <h3 className="text-base sm:text-lg font-semibold text-[#F4F3EF]">
                    {mode === 'overwrite'
                      ? 'Ghi đè ảnh tại máy tính'
                      : 'Xuất sang thư mục mới'}
                  </h3>
                  <p className="text-xs font-mono text-[#A1A1AA] tabular-nums">
                    {selectedPhotos.length.toLocaleString('vi-VN')} ảnh ·{' '}
                    {summary.branchCount} nhánh · {formatBytes(summary.totalBytes)}
                  </p>
                </div>
                <FolderOutput className="w-5 h-5 text-[#E5A93B] shrink-0 mt-0.5" />
              </div>

              {!canDirectWrite && (
                <div className="p-3 rounded-lg bg-[#211C10] border border-[#E5A93B]/35 text-xs text-[#F5E6C4] space-y-2 leading-relaxed">
                  <p>
                    {sourceInfo.isIframe
                      ? 'Khung xem trước đang chặn ghi trực tiếp ổ đĩa. Hãy mở ứng dụng ở tab mới (Chrome/Edge) hoặc dùng bản Windows .exe.'
                      : 'Trình duyệt này chưa hỗ trợ ghi đè thư mục trực tiếp. Dùng Chrome/Edge, bản .exe hoặc tải file ZIP bên dưới.'}
                  </p>
                  {sourceInfo.isIframe && typeof window !== 'undefined' && (
                    <a
                      href={window.location.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] font-semibold"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Mở ứng dụng ở tab mới</span>
                    </a>
                  )}
                </div>
              )}

              {canDirectWrite &&
                mode === 'overwrite' &&
                selectedPhotos.length > 0 &&
                !isAllLinked && (
                  <div className="p-3 rounded-lg bg-[#1A1A20] border border-white/[0.08] text-xs text-[#D4D4D8] leading-relaxed">
                    {sourceInfo.savedRootName ? (
                      <>
                        Ảnh sẽ được lưu thẳng vào thư mục đã mở{' '}
                        <strong className="text-[#F4F3EF]">{sourceInfo.savedRootName}</strong>
                        , giữ nguyên đúng cấu trúc thư mục con (không cần chọn lại).
                      </>
                    ) : (
                      <>
                        Chưa mở thư mục nào. Khi bấm lưu đè, hãy chọn thư mục gốc{' '}
                        <strong className="text-[#F4F3EF]">{rootDisplayName}</strong>
                        . Lần sau sẽ tự lưu thẳng vào thư mục này.
                      </>
                    )}
                  </div>
                )}

              {/* Concurrency Selector (tuned for 500-1,200 photos on PC SSD) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#A1A1AA]">Tốc độ xử lý song song</span>
                  <span className="font-mono text-[#E5A93B] font-medium tabular-nums">
                    {activeConcurrencyOption} luồng
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {[
                    { value: 2, label: '2' },
                    { value: 4, label: '4' },
                    { value: 6, label: '6' },
                    { value: 8, label: '8' },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={isBusy}
                      onClick={() => onChangeUploadConcurrency(opt.value)}
                      className={`py-2 rounded-lg text-xs font-mono font-semibold border transition-colors cursor-pointer disabled:opacity-50 ${
                        activeConcurrencyOption === opt.value
                          ? 'bg-[#E5A93B]/20 border-[#E5A93B]/70 text-[#F5E6C4]'
                          : 'bg-[#0D0D10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F4F3EF] hover:border-white/[0.16]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-[#71717A]">
                  Máy yếu chọn 2–4 luồng · Chạy 500–1.200 ảnh trên SSD khuyên dùng 6–8 luồng.
                </p>
              </div>

              {/* Live Progress Panel */}
              {localProgress && (
                <div className="rounded-lg bg-[#0D0D10] border border-[#E5A93B]/30 p-3.5 space-y-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-lg font-bold font-mono tabular-nums text-[#E5A93B]">
                      {progressPct}%
                    </span>
                    <span className="text-xs font-mono tabular-nums text-[#F4F3EF]">
                      {localProgress.current.toLocaleString('vi-VN')} /{' '}
                      {localProgress.total.toLocaleString('vi-VN')} ảnh
                    </span>
                  </div>

                  <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-[#E5A93B] transition-all duration-150"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>

                  <div className="text-[11px] font-mono text-[#A1A1AA] truncate">
                    {localProgress.label}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums pt-0.5">
                    <div className="flex items-center gap-2.5 text-[#D4D4D8]">
                      <span>
                        {localProgress.speedPerMin
                          ? `${localProgress.speedPerMin} ảnh/phút`
                          : 'Đang tính tốc độ...'}
                      </span>
                      {localProgress.skippedCount > 0 && (
                        <span className="text-[#E5A93B]">
                          Bỏ qua: {localProgress.skippedCount}
                        </span>
                      )}
                      {localProgress.failedCount > 0 && (
                        <span className="text-red-400">
                          Lỗi: {localProgress.failedCount}
                        </span>
                      )}
                    </div>
                    {localProgress.etaSeconds !== undefined &&
                      localProgress.etaSeconds > 0 && (
                        <span className="text-[#A1A1AA] inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          Còn ~{formatDurationVi(localProgress.etaSeconds)}
                        </span>
                      )}
                  </div>
                </div>
              )}

              {/* Action Buttons */}
              <div className="space-y-2.5">
                {outputLocked && (
                  <div className="rounded-lg bg-red-500/10 border border-red-500/35 p-3 space-y-2 text-xs text-red-200">
                    <div className="flex items-start gap-2 leading-relaxed">
                      <Lock className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                      <span>
                        {lockReason ||
                          'Đã hết 1 giờ dùng thử trên máy này. Vui lòng nhập License Key để lưu hoặc xuất ZIP.'}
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
                    disabled={
                      isBusy || selectedPhotos.length === 0 || !canDirectWrite
                    }
                    onClick={handlePrimaryClick}
                    className={`flex-1 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-lg disabled:opacity-45 text-sm font-semibold transition-colors cursor-pointer ${
                      outputLocked
                        ? 'bg-[#2A1A1A] hover:bg-[#3A2222] border border-red-500/40 text-red-200'
                        : 'bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C]'
                    }`}
                  >
                    {outputLocked ? (
                      <Lock className="w-4 h-4 shrink-0" />
                    ) : (
                      <FolderOutput className="w-4 h-4 shrink-0" />
                    )}
                    <span className="truncate">
                      {outputLocked
                        ? 'Nhập Key để mở khoá lưu ảnh'
                        : isBusy
                          ? 'Đang xử lý lưu...'
                          : mode === 'overwrite'
                            ? `Lưu đè ảnh gốc (${selectedPhotos.length.toLocaleString('vi-VN')})`
                            : `Chọn thư mục & Lưu (${selectedPhotos.length.toLocaleString('vi-VN')})`}
                    </span>
                  </button>
                  {isBusy && (
                    <button
                      type="button"
                      onClick={onCancelSave}
                      className="inline-flex items-center gap-1.5 py-3 px-3.5 rounded-lg bg-red-600/20 hover:bg-red-600/35 border border-red-500/40 text-xs font-semibold text-red-200 cursor-pointer whitespace-nowrap"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      <span>Dừng</span>
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  disabled={isBusy || selectedPhotos.length === 0}
                  onClick={() =>
                    onDownloadZip({
                      preserveOriginalName: true,
                      keepOriginalExt: true,
                      naming,
                    })
                  }
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-[#1C1C22] hover:bg-[#26262E] border border-white/[0.1] disabled:opacity-45 text-xs font-medium text-[#E4E4E7] transition-colors cursor-pointer"
                >
                  {outputLocked ? (
                    <Lock className="w-4 h-4 text-red-400 shrink-0" />
                  ) : (
                    <HardDriveDownload className="w-4 h-4 text-[#E5A93B] shrink-0" />
                  )}
                  <span>
                    {outputLocked
                      ? 'Nhập Key để tải file ZIP'
                      : 'Tải file ZIP (giữ nguyên thư mục)'}
                  </span>
                </button>
              </div>
            </div>

            {/* Enhanced Result Card */}
            {lastResult && !isBusy && (
              <div
                className={`rounded-xl border p-5 space-y-3.5 ${
                  lastResult.failedCount > 0 || lastResult.skippedCount > 0 || lastResult.cancelled
                    ? 'bg-[#1A1610] border-[#E5A93B]/45'
                    : 'bg-[#101A14] border-[#22C55E]/40'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {lastResult.failedCount > 0 ||
                  lastResult.skippedCount > 0 ||
                  lastResult.cancelled ? (
                    <AlertTriangle className="w-4 h-4 text-[#E5A93B] shrink-0 mt-0.5" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-[#4ADE80] shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-0.5 min-w-0">
                    <div
                      className={`text-sm font-semibold leading-snug ${
                        lastResult.failedCount > 0 ||
                        lastResult.skippedCount > 0 ||
                        lastResult.cancelled
                          ? 'text-[#F5E6C4]'
                          : 'text-[#4ADE80]'
                      }`}
                    >
                      {lastResult.cancelled
                        ? `Đã dừng sớm — lưu được ${lastResult.savedCount.toLocaleString('vi-VN')} ảnh`
                        : lastResult.mode === 'overwrite'
                          ? `Đã lưu đè xong tại "${lastResult.targetName}"`
                          : lastResult.mode === 'zip'
                            ? `Đã tạo file "${lastResult.targetName}"`
                            : `Đã lưu vào "${lastResult.targetName}"`}
                    </div>
                    <div className="text-[11px] font-mono text-[#A1A1AA] tabular-nums">
                      Thời gian xử lý: {formatDurationVi(lastResult.durationSec)}
                    </div>
                  </div>
                </div>

                {/* Compact breakdown tiles */}
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg bg-black/25 border border-white/[0.06] px-3 py-2 text-center">
                    <div className="text-base font-bold font-mono tabular-nums text-[#4ADE80]">
                      {lastResult.savedCount.toLocaleString('vi-VN')}
                    </div>
                    <div className="text-[10px] text-[#A1A1AA]">Đã lưu</div>
                  </div>
                  <div className="rounded-lg bg-black/25 border border-white/[0.06] px-3 py-2 text-center">
                    <div className="text-base font-bold font-mono tabular-nums text-[#E5A93B]">
                      {lastResult.skippedCount.toLocaleString('vi-VN')}
                    </div>
                    <div className="text-[10px] text-[#A1A1AA]">Bỏ qua</div>
                  </div>
                  <div className="rounded-lg bg-black/25 border border-white/[0.06] px-3 py-2 text-center">
                    <div
                      className={`text-base font-bold font-mono tabular-nums ${
                        lastResult.failedCount > 0 ? 'text-red-400' : 'text-[#71717A]'
                      }`}
                    >
                      {lastResult.failedCount.toLocaleString('vi-VN')}
                    </div>
                    <div className="text-[10px] text-[#A1A1AA]">Lỗi</div>
                  </div>
                </div>

                {(lastResult.skippedCount > 0 || lastResult.failedCount > 0) && (
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => setShowIssueDetails((v) => !v)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#E5A93B] hover:text-[#F0B84F] cursor-pointer"
                    >
                      {showIssueDetails ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {showIssueDetails ? 'Ẩn danh sách chi tiết' : 'Xem file bỏ qua / lỗi'}
                      </span>
                    </button>

                    {showIssueDetails && (
                      <div className="rounded-lg bg-black/35 border border-white/[0.08] p-2.5 max-h-[140px] overflow-y-auto studio-scroll space-y-1 text-[11px] font-mono">
                        {lastResult.failedFiles.map((f, idx) => (
                          <div key={`f-${idx}`} className="text-red-300 truncate">
                            [Lỗi] {f}
                          </div>
                        ))}
                        {lastResult.skippedFiles.map((f, idx) => (
                          <div key={`s-${idx}`} className="text-[#E5A93B] truncate">
                            [Bỏ qua] {f}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {sourceInfo.hasElectronBridge && lastResult.targetPath && (
                    <button
                      type="button"
                      onClick={() =>
                        void openLocalFolderOnDesktop(lastResult.targetPath)
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#222228] hover:bg-[#2C2C34] border border-white/[0.12] text-xs font-medium text-[#F4F3EF] transition-colors cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-[#E5A93B]" />
                      <span>Mở thư mục</span>
                    </button>
                  )}

                  {onRetryFailed &&
                    lastResult.mode !== 'zip' &&
                    lastResult.failedIds &&
                    lastResult.failedIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          onRetryFailed(
                            lastResult.failedIds,
                            lastResult.mode as 'overwrite' | 'copy_to_folder'
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Thử lại {lastResult.failedIds.length} ảnh lỗi</span>
                      </button>
                    )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Confirmation dialog before overwriting original image files */}
      {confirmOverwriteOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl bg-[#161619] border border-[#E5A93B]/35 p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-[#E5A93B] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="text-lg font-semibold text-[#F4F3EF]">
                  Xác nhận lưu đè {selectedPhotos.length.toLocaleString('vi-VN')} ảnh gốc?
                </h3>
                <p className="text-xs text-[#A1A1AA] leading-relaxed">
                  Ứng dụng sẽ ghi đè trực tiếp nội dung của{' '}
                  <strong className="text-[#F4F3EF]">
                    {selectedPhotos.length.toLocaleString('vi-VN')} ảnh
                  </strong>{' '}
                  trong{' '}
                  <strong className="text-[#F4F3EF]">
                    {summary.branchCount} nhánh thư mục
                  </strong>{' '}
                  bằng bản đã gắn Watermark. Không tạo thêm thư mục hay file phụ.
                </p>
              </div>
            </div>
            <p className="text-[11px] text-[#F5E6C4]/85 bg-[#211C10] border border-[#E5A93B]/25 rounded-lg p-3">
              Mẹo an toàn: Nếu cần giữ lại bản ảnh gốc chưa gắn Watermark, hãy chọn chế độ{' '}
              <strong>Lưu sang thư mục mới</strong>.
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmOverwriteOpen(false)}
                className="px-4 py-2 rounded-lg bg-[#24242B] hover:bg-[#2F2F38] text-xs font-medium text-[#F4F3EF] cursor-pointer"
              >
                Huỷ bỏ
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmOverwriteOpen(false);
                  onSaveLocal({
                    mode: 'overwrite',
                    preserveOriginalName: true,
                    keepOriginalExt: true,
                  });
                }}
                className="px-4 py-2 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] text-xs font-semibold text-[#0B0B0C] cursor-pointer"
              >
                Xác nhận lưu đè
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
