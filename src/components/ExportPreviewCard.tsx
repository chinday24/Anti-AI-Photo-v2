import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  ScanFace,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  formatBytes,
  getOriginalPhotoCode,
  renderProtectedCanvas,
} from '../utils/watermarkEngine';
import type {
  PhotoItem,
  ProtectionConfig,
  WatermarkConfig,
} from '../types/studio';

interface ExportPreviewCardProps {
  photos: PhotoItem[];
  watermark: WatermarkConfig;
  protection: ProtectionConfig;
  includeWatermark?: boolean;
  preferredPhotoId?: string | null;
  paused?: boolean;
  title?: string;
}

interface RenderedPreviewMeta {
  url: string;
  sizeBytes: number;
  width: number;
  height: number;
  formatLabel: string;
  detectedFaceCount: number;
}

export function ExportPreviewCard({
  photos,
  watermark,
  protection,
  includeWatermark = true,
  preferredPhotoId = null,
  paused = false,
  title = 'Ảnh xem trước bản xuất',
}: ExportPreviewCardProps) {
  const [indexOffset, setIndexOffset] = useState(0);
  const [showOriginal, setShowOriginal] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [meta, setMeta] = useState<RenderedPreviewMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const prevUrlRef = useRef<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const zoomAreaRef = useRef<HTMLDivElement | null>(null);

  const clampZoom = (z: number) => Math.min(4, Math.max(0.5, Math.round(z * 100) / 100));

  // Reset zoom whenever the lightbox opens or the photo changes
  useEffect(() => {
    setZoom(1);
  }, [lightboxOpen, indexOffset]);

  // Mouse wheel = zoom only (no panning by drag). Callback ref so the
  // listener is attached whenever the lightbox element actually mounts.
  const wheelCleanupRef = useRef<(() => void) | null>(null);
  const attachZoomArea = (el: HTMLDivElement | null) => {
    wheelCleanupRef.current?.();
    wheelCleanupRef.current = null;
    zoomAreaRef.current = el;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setZoom((z) => clampZoom(z + (e.deltaY < 0 ? 0.15 : -0.15)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    wheelCleanupRef.current = () => el.removeEventListener('wheel', onWheel);
  };

  // Pick initial index matching preferredPhotoId if present
  const baseIndex = useMemo(() => {
    if (!preferredPhotoId || photos.length === 0) return 0;
    const found = photos.findIndex((p) => p.id === preferredPhotoId);
    return found >= 0 ? found : 0;
  }, [photos, preferredPhotoId]);

  const currentIndex =
    photos.length > 0
      ? ((baseIndex + indexOffset) % photos.length + photos.length) % photos.length
      : 0;
  const activePhoto = photos[currentIndex] ?? null;

  // Reset offset if preferredPhotoId changes
  useEffect(() => {
    setIndexOffset(0);
  }, [preferredPhotoId]);

  // Close lightbox on Escape
  useEffect(() => {
    if (!lightboxOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxOpen(false);
      if (e.key === 'ArrowLeft' && photos.length > 1) {
        setIndexOffset((v) => v - 1);
      }
      if (e.key === 'ArrowRight' && photos.length > 1) {
        setIndexOffset((v) => v + 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxOpen, photos.length]);

  // Revoke object URL on unmount
  useEffect(() => {
    return () => {
      if (prevUrlRef.current) {
        URL.revokeObjectURL(prevUrlRef.current);
        prevUrlRef.current = null;
      }
    };
  }, []);

  // Re-render actual export output (debounced) whenever photo or export settings change
  useEffect(() => {
    // While a batch is exporting, keep the last frame instead of rendering alongside it
    if (paused) {
      setLoading(false);
      return;
    }
    if (!activePhoto) {
      if (prevUrlRef.current) {
        URL.revokeObjectURL(prevUrlRef.current);
        prevUrlRef.current = null;
      }
      setMeta(null);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const canvas = document.createElement('canvas');
          const mime = protection.format || 'image/jpeg';
          const quality =
            mime === 'image/png'
              ? undefined
              : protection.compressEnabled === false
                ? 0.95
                : Math.max(0.4, Math.min(0.95, protection.quality || 0.78));

          const rendered = await renderProtectedCanvas(canvas, activePhoto.src, {
            watermark,
            protection,
            photoCode: getOriginalPhotoCode(activePhoto.name, activePhoto.code),
            skipWatermark: !includeWatermark,
            photoEdit: activePhoto.edit,
          });

          if (cancelled) {
            canvas.width = 0;
            canvas.height = 0;
            return;
          }

          const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob((b) => resolve(b), mime, quality)
          );
          canvas.width = 0;
          canvas.height = 0;

          if (cancelled) return;
          if (!blob) {
            setError('Không tạo được ảnh xem trước.');
            setLoading(false);
            return;
          }

          const nextUrl = URL.createObjectURL(blob);
          if (prevUrlRef.current) {
            URL.revokeObjectURL(prevUrlRef.current);
          }
          prevUrlRef.current = nextUrl;

          const formatLabel =
            mime === 'image/webp'
              ? 'WebP'
              : mime === 'image/png'
                ? 'PNG'
                : 'JPEG';

          setMeta({
            url: nextUrl,
            sizeBytes: blob.size,
            width: rendered.width,
            height: rendered.height,
            formatLabel,
            detectedFaceCount: rendered.detectedFaces?.length ?? 0,
          });
          setLoading(false);
        } catch {
          if (!cancelled) {
            setError('Không tải được ảnh xem trước.');
            setLoading(false);
          }
        }
      })();
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activePhoto, watermark, protection, includeWatermark, paused]);

  const displayUrl =
    showOriginal && activePhoto ? activePhoto.src : (meta?.url ?? null);

  return (
    <>
      <div className="rounded-xl bg-[#111114] border border-white/[0.08] overflow-hidden">
        <div className="px-3.5 py-2.5 border-b border-white/[0.07] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <ImageIcon className="w-3.5 h-3.5 text-[#E5A93B] shrink-0" />
            <span className="text-xs font-semibold text-[#F4F3EF] truncate">
              {title}
            </span>
          </div>
          {photos.length > 1 && (
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                aria-label="Ảnh trước"
                onClick={() => setIndexOffset((v) => v - 1)}
                className="w-6 h-6 rounded-md bg-white/[0.04] hover:bg-white/[0.1] text-[#D4D4D8] flex items-center justify-center cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="text-[11px] font-mono text-[#A1A1AA] tabular-nums min-w-[44px] text-center">
                {currentIndex + 1}/{photos.length}
              </span>
              <button
                type="button"
                aria-label="Ảnh sau"
                onClick={() => setIndexOffset((v) => v + 1)}
                className="w-6 h-6 rounded-md bg-white/[0.04] hover:bg-white/[0.1] text-[#D4D4D8] flex items-center justify-center cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        <div className="relative bg-[#09090B] aspect-[4/3] max-h-[250px] w-full flex items-center justify-center overflow-hidden">
          {!activePhoto ? (
            <div className="px-4 text-center space-y-1.5">
              <ImageIcon className="w-6 h-6 text-[#52525B] mx-auto" />
              <p className="text-[11px] text-[#71717A]">
                Thêm ảnh để xem trước đúng bản xuất thực tế.
              </p>
            </div>
          ) : error ? (
            <p className="px-4 text-center text-[11px] text-red-300">{error}</p>
          ) : displayUrl ? (
            <img
              src={displayUrl}
              alt={activePhoto.name}
              onClick={() => setLightboxOpen(true)}
              className="w-full h-full object-contain cursor-zoom-in select-none"
            />
          ) : null}

          {loading && activePhoto && (
            <div className="absolute inset-0 bg-black/45 backdrop-blur-[1px] flex items-center justify-center pointer-events-none">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/75 border border-white/[0.1] text-[11px] text-[#F5E6C4]">
                <Loader2 className="w-3 h-3 animate-spin text-[#E5A93B]" />
                <span>Đang dựng bản xuất…</span>
              </div>
            </div>
          )}

          {activePhoto && (
            <div className="absolute top-2 right-2 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowOriginal((v) => !v)}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold border backdrop-blur-sm transition-colors cursor-pointer ${
                  showOriginal
                    ? 'bg-[#E5A93B] border-[#E5A93B] text-[#0B0B0C]'
                    : 'bg-black/65 border-white/[0.14] text-[#F4F3EF] hover:bg-black/85'
                }`}
              >
                <Eye className="w-3 h-3" />
                <span>{showOriginal ? 'Đang xem gốc' : 'So sánh gốc'}</span>
              </button>
              <button
                type="button"
                aria-label="Phóng to ảnh xem trước"
                onClick={() => setLightboxOpen(true)}
                className="w-6 h-6 rounded-md bg-black/65 hover:bg-black/85 border border-white/[0.14] text-[#F4F3EF] flex items-center justify-center backdrop-blur-sm cursor-pointer"
              >
                <Maximize2 className="w-3 h-3" />
              </button>
            </div>
          )}

          {activePhoto &&
            includeWatermark &&
            watermark.avoidFaceEnabled &&
            watermark.avoidFaceAutoDetect !== false &&
            meta &&
            meta.detectedFaceCount > 0 &&
            !showOriginal && (
              <div className="absolute bottom-2 left-2 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-black/70 border border-[#4ADE80]/40 text-[10px] font-medium text-[#86EFAC]">
                <ScanFace className="w-3 h-3" />
                <span>Đã né {meta.detectedFaceCount} khuôn mặt</span>
              </div>
            )}
        </div>

        {activePhoto && (
          <div className="px-3.5 py-2 border-t border-white/[0.06] flex items-center justify-between gap-2 text-[11px]">
            <span className="text-[#D4D4D8] truncate" title={activePhoto.name}>
              {activePhoto.name}
            </span>
            <span className="font-mono text-[#E5A93B] tabular-nums shrink-0">
              {meta
                ? `${meta.width}×${meta.height} · ${meta.formatLabel} · ${formatBytes(meta.sizeBytes)}`
                : '…'}
            </span>
          </div>
        )}
      </div>

      {lightboxOpen && activePhoto && displayUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex flex-col p-4 sm:p-6"
          onClick={() => setLightboxOpen(false)}
        >
          <div
            className="flex items-center justify-between gap-3 pb-3 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="font-semibold text-[#F4F3EF] truncate">
                {activePhoto.name}
              </span>
              {meta && (
                <span className="font-mono text-[#E5A93B] tabular-nums shrink-0">
                  {meta.width}×{meta.height} · {meta.formatLabel} ·{' '}
                  {formatBytes(meta.sizeBytes)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowOriginal((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                  showOriginal
                    ? 'bg-[#E5A93B] border-[#E5A93B] text-[#0B0B0C]'
                    : 'bg-white/[0.06] border-white/[0.14] text-[#F4F3EF] hover:bg-white/[0.12]'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>{showOriginal ? 'Đang xem ảnh gốc' : 'Xem ảnh gốc'}</span>
              </button>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Thu nhỏ"
                  onClick={() => setZoom((z) => clampZoom(z - 0.25))}
                  className="w-8 h-8 rounded-lg bg-white/[0.08] hover:bg-white/[0.16] text-[#F4F3EF] flex items-center justify-center cursor-pointer"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label="Về kích thước vừa khung"
                  onClick={() => setZoom(1)}
                  className="font-mono text-[#A1A1AA] hover:text-[#F4F3EF] min-w-[52px] text-center tabular-nums cursor-pointer"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  aria-label="Phóng to"
                  onClick={() => setZoom((z) => clampZoom(z + 0.25))}
                  className="w-8 h-8 rounded-lg bg-white/[0.08] hover:bg-white/[0.16] text-[#F4F3EF] flex items-center justify-center cursor-pointer"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
              </div>
              {photos.length > 1 && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Ảnh trước"
                    onClick={() => setIndexOffset((v) => v - 1)}
                    className="w-8 h-8 rounded-lg bg-white/[0.08] hover:bg-white/[0.16] text-[#F4F3EF] flex items-center justify-center cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="font-mono text-[#A1A1AA] min-w-[52px] text-center tabular-nums">
                    {currentIndex + 1}/{photos.length}
                  </span>
                  <button
                    type="button"
                    aria-label="Ảnh sau"
                    onClick={() => setIndexOffset((v) => v + 1)}
                    className="w-8 h-8 rounded-lg bg-white/[0.08] hover:bg-white/[0.16] text-[#F4F3EF] flex items-center justify-center cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
              <button
                type="button"
                aria-label="Đóng xem trước"
                onClick={() => setLightboxOpen(false)}
                className="w-8 h-8 rounded-lg bg-white/[0.08] hover:bg-white/[0.18] text-[#F4F3EF] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div
            ref={attachZoomArea}
            className="flex-1 min-h-0 overflow-auto flex"
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            <img
              src={displayUrl}
              alt={activePhoto.name}
              draggable={false}
              onDragStart={(e) => e.preventDefault()}
              style={{
                height: `calc((100vh - 130px) * ${zoom})`,
                width: 'auto',
                maxWidth: 'none',
                maxHeight: 'none',
              }}
              className="m-auto shrink-0 object-contain rounded-lg shadow-2xl select-none"
            />
          </div>
        </div>
      )}
    </>
  );
}
