import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  ClipboardPaste,
  FileImage,
  Folder,
  FolderOutput,
  FolderUp,
  HardDrive,
  Heart,
  Trash2,
  Upload,
} from 'lucide-react';
import type { PhotoItem } from '../types/studio';
import { Thumbnail } from './Thumbnail';
import { getOriginalPhotoCode } from '../utils/watermarkEngine';

export interface IncomingPhotoFile {
  file?: File;
  directUrl?: string;
  fileName?: string;
  fileSize?: number;
  relativeFolder?: string; // e.g. "Le cuoi/Chup gia dinh"
  rootFolderName?: string; // e.g. "Cuoi_Minh_Lan"
  // Optional direct-write handles attached when opened via native folder picker
  fileHandle?: unknown;
  electronMeta?: {
    rootDir: string;
    relativeFolder: string;
    name: string;
  };
}

interface FilmstripProps {
  photos: PhotoItem[];
  activeId: string | null;
  zipBusy: boolean;
  onSelect: (id: string) => void;
  onAddFiles: (items: FileList | File[] | IncomingPhotoFile[]) => void;
  onPickFolderDirect?: () => void;
  onPasteClick: () => void;
  onToggleExport: (id: string) => void;
  onRemove: (id: string) => void;
  onRemoveSelected: () => void;
  onSelectAllExport: (selected: boolean) => void;
  onOpenLocalSave?: () => void;
  onQuickBatchExport: () => void;
}

export function Filmstrip({
  photos,
  activeId,
  zipBusy,
  onSelect,
  onAddFiles,
  onPickFolderDirect,
  onPasteClick,
  onToggleExport,
  onRemove,
  onRemoveSelected,
  onSelectAllExport,
  onOpenLocalSave,
  onQuickBatchExport,
}: FilmstripProps) {
  const singleInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(80);
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [folderLimits, setFolderLimits] = useState<Record<string, number>>({});

  // Set webkitdirectory / directory attributes cleanly for React + TypeScript
  useEffect(() => {
    const el = folderInputRef.current;
    if (!el) return;
    el.setAttribute('webkitdirectory', '');
    el.setAttribute('directory', '');
  }, []);

  // Reset window size cleanly when clearing photos
  useEffect(() => {
    if (photos.length <= 80 && visibleLimit !== 80) {
      setVisibleLimit(80);
    }
  }, [photos.length, visibleLimit]);

  const exportCount = photos.filter((p) => p.selectedForExport).length;
  const allSelected = photos.length > 0 && exportCount === photos.length;
  const visiblePhotos = photos.slice(0, visibleLimit);
  const remainingCount = Math.max(0, photos.length - visiblePhotos.length);

  const subfolderCount = new Set(
    photos
      .map((p) => p.relativeFolder?.trim())
      .filter((s): s is string => Boolean(s))
  ).size;

  const groupedByParent = useMemo(() => {
    if (subfolderCount === 0) return null;
    const groups = new Map<string, PhotoItem[]>();
    for (const p of photos) {
      const rel = p.relativeFolder?.trim();
      const parentKey = rel ? rel.split('/')[0] : 'Ảnh lẻ (gốc)';
      const bucket = groups.get(parentKey) ?? [];
      bucket.push(p);
      groups.set(parentKey, bucket);
    }
    return Array.from(groups.entries());
  }, [photos, subfolderCount]);

  const renderPhotoCard = (photo: PhotoItem) => {
    const isActive = photo.id === activeId;
    return (
      <div
        key={photo.id}
        onClick={() => onSelect(photo.id)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(photo.id);
          }
        }}
        className={`group relative flex-shrink-0 w-[156px] lg:w-full rounded-lg overflow-hidden border transition-colors cursor-pointer ${
          isActive
            ? 'border-[#E5A93B] bg-[#1C1C20]'
            : 'border-white/[0.07] bg-[#161619] hover:border-white/[0.2]'
        }`}
      >
        <div className="relative aspect-[4/3] bg-[#0B0B0C] overflow-hidden">
          <Thumbnail
            src={photo.src}
            alt={photo.name}
            className="w-full h-full object-cover select-none"
          />
          <button
            type="button"
            aria-label={
              photo.selectedForExport
                ? `Bỏ chọn xuất ${photo.code}`
                : `Chọn xuất ${photo.code}`
            }
            onClick={(e) => {
              e.stopPropagation();
              onToggleExport(photo.id);
            }}
            className={`absolute top-2 left-2 w-5 h-5 rounded flex items-center justify-center border transition-colors cursor-pointer ${
              photo.selectedForExport
                ? 'bg-[#E5A93B] border-[#E5A93B] text-[#0B0B0C]'
                : 'bg-black/60 border-white/30 text-transparent hover:border-white'
            }`}
          >
            <Check className="w-3.5 h-3.5 stroke-[2.6]" />
          </button>

          <button
            type="button"
            aria-label={`Xoá ${photo.code}`}
            onClick={(e) => {
              e.stopPropagation();
              onRemove(photo.id);
            }}
            className="absolute top-2 right-2 w-6 h-6 rounded bg-black/65 hover:bg-red-600/90 text-white/80 hover:text-white flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>

          {photo.clientPicked && (
            <div
              title="Khách đã đánh dấu chọn"
              className="absolute bottom-2 right-2 w-5 h-5 rounded-full bg-black/70 flex items-center justify-center text-[#E5A93B]"
            >
              <Heart className="w-3 h-3 fill-[#E5A93B]" />
            </div>
          )}
        </div>

        <div className="px-2.5 py-2 space-y-0.5 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span
              className="font-mono font-medium text-[#E4E4E7] tabular-nums truncate min-w-0"
              title={photo.name}
            >
              {getOriginalPhotoCode(photo.name, photo.code)}
            </span>
            <span className="font-mono text-[#71717A] tabular-nums truncate">
              {photo.width > 0 && photo.height > 0
                ? `${photo.width}×${photo.height}`
                : 'Sẵn sàng'}
            </span>
          </div>
          {photo.relativeFolder && (
            <div
              className="flex items-center gap-1 text-[10px] text-[#E5A93B]/90 truncate"
              title={photo.relativeFolder}
            >
              <Folder className="w-2.5 h-2.5 shrink-0" />
              <span className="truncate">{photo.relativeFolder}</span>
            </div>
          )}
        </div>
      </div>
    );
  };

  const handleFolderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const mapped: IncomingPhotoFile[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const rawRel = (f as File & { webkitRelativePath?: string })
        .webkitRelativePath;
      if (rawRel) {
        const parts = rawRel.split('/').filter(Boolean);
        // parts[0] is the root uploaded folder; parts[1..-2] are subfolders; parts[-1] is filename
        const rootFolderName = parts.length > 1 ? parts[0] : undefined;
        const relativeFolder =
          parts.length > 2 ? parts.slice(1, -1).join('/') : '';
        mapped.push({ file: f, relativeFolder, rootFolderName });
      } else {
        mapped.push({ file: f });
      }
    }
    onAddFiles(mapped);
    e.target.value = '';
  };

  return (
    <aside
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={() => setIsDragging(false)}
      className={`flex flex-col shrink-0 border-b lg:border-b-0 lg:border-r border-white/[0.08] bg-[#111113] lg:w-[260px] transition-colors ${
        isDragging ? 'bg-[#1D1A12] border-[#E5A93B]/60' : ''
      }`}
    >
      {/* Hidden pickers: Single image & Direct Folder (with nested subfolders, no zipping!) */}
      <input
        ref={singleInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onAddFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleFolderChange}
      />

      {/* Source Controls */}
      <div className="p-3.5 border-b border-white/[0.08] flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-semibold text-[#F4F3EF]">
            Nguồn ảnh
          </span>
          <span className="text-[11px] font-mono tabular-nums text-[#A1A1AA]">
            {exportCount}/{photos.length} chọn
          </span>
        </div>

        <button
          type="button"
          onClick={onPasteClick}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-[#E5A93B]/15 hover:bg-[#E5A93B]/25 border border-[#E5A93B]/50 text-xs font-semibold text-[#F5E6C4] transition-colors cursor-pointer whitespace-nowrap"
        >
          <ClipboardPaste className="w-3.5 h-3.5 text-[#E5A93B]" />
          <span>Dán ảnh (Ctrl+V)</span>
        </button>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => singleInputRef.current?.click()}
            className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg bg-[#1C1C20] hover:bg-[#26262C] border border-white/[0.1] text-xs font-medium text-[#E4E4E7] transition-colors cursor-pointer whitespace-nowrap"
          >
            <FileImage className="w-3.5 h-3.5 text-[#A1A1AA] shrink-0" />
            <span>Tải file ảnh</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (onPickFolderDirect) {
                onPickFolderDirect();
              } else {
                folderInputRef.current?.click();
              }
            }}
            title="Chọn cả thư mục (giữ nguyên toàn bộ thư mục con, không cần nén ZIP)"
            className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg bg-[#1C1C20] hover:bg-[#26262C] border border-white/[0.14] text-xs font-medium text-[#F4F3EF] transition-colors cursor-pointer whitespace-nowrap"
          >
            <FolderUp className="w-3.5 h-3.5 text-[#E5A93B] shrink-0" />
            <span>Tải thư mục</span>
          </button>
        </div>

        {subfolderCount > 0 && (
          <div className="text-[11px] text-[#E5A93B] flex items-center gap-1.5">
            <Folder className="w-3 h-3 shrink-0" />
            <span>Giữ nguyên {subfolderCount} thư mục con</span>
          </div>
        )}

        {photos.length > 0 && (
          <div className="flex items-center justify-between text-[11px] text-[#A1A1AA] pt-0.5 gap-2">
            <button
              type="button"
              onClick={() => onSelectAllExport(!allSelected)}
              className="hover:text-[#F4F3EF] transition-colors cursor-pointer whitespace-nowrap"
            >
              {allSelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
            </button>
            {exportCount > 0 && (
              <button
                type="button"
                onClick={onRemoveSelected}
                className="text-red-400/90 hover:text-red-300 transition-colors cursor-pointer whitespace-nowrap"
              >
                Xoá đã chọn ({exportCount})
              </button>
            )}
          </div>
        )}
      </div>

      {/* Drop overlay hint */}
      {isDragging && (
        <div className="mx-3 mt-3 p-3 rounded-lg bg-[#E5A93B]/15 border border-[#E5A93B]/50 flex items-center gap-2 text-xs text-[#F5E6C4]">
          <Upload className="w-4 h-4 shrink-0" />
          <span>Thả cả thư mục (có thư mục con) hoặc ảnh vào đây</span>
        </div>
      )}

      {/* Thumbnails list: horizontal on mobile, vertical on desktop (windowed for 500-1200 photos) */}
      <div
        onScroll={(e) => {
          if (remainingCount <= 0) return;
          const el = e.currentTarget;
          if (el.scrollHeight - el.scrollTop - el.clientHeight < 320) {
            setVisibleLimit((prev) => Math.min(photos.length, prev + 120));
          }
        }}
        className="flex lg:flex-col gap-2.5 p-3 overflow-x-auto lg:overflow-x-hidden lg:overflow-y-auto studio-scroll flex-1"
      >
        {photos.length === 0 ? (
          <div className="w-full py-10 px-3 text-center text-xs text-[#71717A] leading-relaxed">
            Dán ảnh (<strong className="text-[#A1A1AA]">Ctrl+V</strong>), bấm{' '}
            <strong className="text-[#A1A1AA]">Tải file ảnh</strong> hoặc{' '}
            <strong className="text-[#A1A1AA]">Tải thư mục</strong> để tự đọc toàn bộ thư mục con mà không cần nén.
          </div>
        ) : groupedByParent ? (
          <div className="flex lg:flex-col gap-2 w-full">
            {groupedByParent.map(([folderName, items], idx) => {
              const isOpen =
                collapsedFolders[folderName] !== undefined
                  ? !collapsedFolders[folderName]
                  : idx === 0;
              const limit = folderLimits[folderName] ?? 40;
              const shown = items.slice(0, limit);
              const extra = Math.max(0, items.length - shown.length);
              const selectedInFolder = items.filter(
                (p) => p.selectedForExport
              ).length;
              return (
                <div
                  key={folderName}
                  className="rounded-lg bg-[#141416] border border-white/[0.08] overflow-hidden shrink-0 lg:shrink"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedFolders((prev) => ({
                        ...prev,
                        [folderName]: isOpen,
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
                      <span
                        className="text-xs font-semibold text-[#F4F3EF] truncate"
                        title={folderName}
                      >
                        {folderName}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-[#A1A1AA] tabular-nums shrink-0">
                      {selectedInFolder}/{items.length}
                    </span>
                  </button>
                  {isOpen && (
                    <div className="p-2 pt-1.5 border-t border-white/[0.06] flex lg:flex-col gap-2">
                      {shown.map(renderPhotoCard)}
                      {extra > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setFolderLimits((prev) => ({
                              ...prev,
                              [folderName]: limit + 60,
                            }))
                          }
                          className="py-2 px-3 rounded-md bg-[#19191D] hover:bg-[#24242B] border border-white/[0.08] text-[11px] text-[#D4D4D8] cursor-pointer whitespace-nowrap"
                        >
                          Hiện thêm ({Math.min(60, extra)}/{extra})
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <>
            {visiblePhotos.map(renderPhotoCard)}
            {remainingCount > 0 && (
              <button
                type="button"
                onClick={() =>
                  setVisibleLimit((prev) => Math.min(photos.length, prev + 120))
                }
                className="flex-shrink-0 w-[140px] lg:w-full py-2.5 px-3 rounded-lg bg-[#19191D] hover:bg-[#24242B] border border-white/[0.08] text-xs font-medium text-[#D4D4D8] cursor-pointer"
              >
                Hiện thêm ({Math.min(120, remainingCount)}/{remainingCount} còn lại)
              </button>
            )}
          </>
        )}
      </div>

      {/* Sticky quick save & Drive export footer */}
      <div className="p-3 border-t border-white/[0.08] bg-[#0E0E10] space-y-2">
        {onOpenLocalSave && (
          <button
            type="button"
            disabled={zipBusy || exportCount === 0}
            onClick={onOpenLocalSave}
            className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-[#1C1C22] hover:bg-[#26262E] border border-white/[0.14] disabled:opacity-45 text-[#F4F3EF] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <FolderOutput className="w-3.5 h-3.5 text-[#E5A93B]" />
            <span>Lưu về máy ({exportCount})</span>
          </button>
        )}
        <button
          type="button"
          disabled={zipBusy || exportCount === 0}
          onClick={onQuickBatchExport}
          className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] disabled:opacity-45 text-[#0B0B0C] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
        >
          <HardDrive className="w-3.5 h-3.5" />
          <span>
            {zipBusy
              ? 'Đang tải lên Drive...'
              : `Xuất Drive (${exportCount})`}
          </span>
        </button>
      </div>
    </aside>
  );
}
