import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ClipboardPaste,
  Maximize,
  ShieldCheck,
  Stamp,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  DetectedFaceZone,
  PhotoItem,
  ProtectionConfig,
  WatermarkConfig,
} from '../types/studio';
import { ANTI_AI_LEVEL_CONFIG } from '../data/presets';
import {
  computeResizeDimensions,
  exportPhotoBlob,
  formatBytes,
  formatResizeSummary,
  getOriginalPhotoCode,
  renderProtectedCanvas,
} from '../utils/watermarkEngine';

interface CanvasStageProps {
  photo: PhotoItem | null;
  watermark: WatermarkConfig;
  protection: ProtectionConfig;
  showFaceGuide: boolean;
  onAddFiles: (files: FileList | File[]) => void;
  onPasteClick: () => void;
  onNotify: (message: string, kind?: 'info' | 'success' | 'warn') => void;
}

// Preview zoom steps (1 = 100% of the rendered preview)
const ZOOM_STEPS = [0.1, 0.15, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8];
const MIN_ZOOM = ZOOM_STEPS[0];
const MAX_ZOOM = ZOOM_STEPS[ZOOM_STEPS.length - 1];

export function CanvasStage({
  photo,
  watermark,
  protection,
  showFaceGuide,
  onAddFiles,
  onPasteClick,
  onNotify,
}: CanvasStageProps) {
  const afterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const panRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  // null = fit to frame, number = explicit zoom factor
  const [zoom, setZoom] = useState<number | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [estimatedBytes, setEstimatedBytes] = useState<number | null>(null);
  const [renderedSize, setRenderedSize] = useState<{ w: number; h: number }>({
    w: 0,
    h: 0,
  });
  const [detectedFaces, setDetectedFaces] = useState<DetectedFaceZone[]>([]);

  // Real free space inside the viewport (minus padding), so "fit" never overflows
  const [fitBox, setFitBox] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => {
      const cs = window.getComputedStyle(el);
      const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
      const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      setFitBox({
        w: Math.max(80, el.clientWidth - padX),
        h: Math.max(80, el.clientHeight - padY),
      });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [photo?.id]);

  // Back to "fit" whenever another photo is selected
  useEffect(() => {
    setZoom(null);
  }, [photo?.id]);

  // ---- Live preview scheduler -------------------------------------------
  // Dragging a slider fires many changes per second. Previously every change
  // started its own full render; they all ran to completion in parallel, piled
  // up on the main thread (lag/freeze), drew straight into the visible canvas
  // (half-drawn flicker) and could finish out of order. Now: at most one render
  // runs at a time, only the newest request is kept while it runs, and each
  // finished frame is drawn off-screen then copied to the screen in one step.
  // The render itself (renderProtectedCanvas) is unchanged.
  type PreviewRequest = {
    photo: PhotoItem;
    watermark: WatermarkConfig;
    protection: ProtectionConfig;
  };
  const pendingPreviewRef = useRef<PreviewRequest | null>(null);
  const previewBusyRef = useRef(false);
  const previewGenRef = useRef(0);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);

  const pumpPreview = useCallback(async () => {
    if (previewBusyRef.current) return;
    previewBusyRef.current = true;
    try {
      while (pendingPreviewRef.current) {
        const req = pendingPreviewRef.current;
        pendingPreviewRef.current = null;
        const gen = previewGenRef.current;
        const off = offscreenRef.current ?? document.createElement('canvas');
        offscreenRef.current = off;
        try {
          const size = await renderProtectedCanvas(off, req.photo.src, {
            watermark: req.watermark,
            protection: req.protection,
            photoCode: getOriginalPhotoCode(req.photo.name, req.photo.code),
            targetMaxEdge: req.protection.resizeMode === 'exact' ? undefined : 1360,
            photoEdit: req.photo.edit,
          });
          const visible = afterCanvasRef.current;
          // Photo cleared / component unmounted while rendering: drop the frame.
          if (gen !== previewGenRef.current || !visible) continue;
          if (visible.width !== off.width) visible.width = off.width;
          if (visible.height !== off.height) visible.height = off.height;
          const vctx = visible.getContext('2d');
          if (vctx) {
            vctx.clearRect(0, 0, visible.width, visible.height);
            vctx.drawImage(off, 0, 0);
          }
          setRenderedSize({ w: size.width, h: size.height });
          setDetectedFaces(size.detectedFaces ?? []);
        } catch {
          // keep the last good frame on screen
        }
      }
    } finally {
      previewBusyRef.current = false;
      if (pendingPreviewRef.current) {
        void pumpPreview();
      } else {
        setRendering(false);
      }
    }
  }, []);

  // Queue a render whenever photo/config changes (latest request wins)
  useEffect(() => {
    if (!photo) {
      previewGenRef.current += 1;
      pendingPreviewRef.current = null;
      setDetectedFaces([]);
      setRendering(false);
      return;
    }
    pendingPreviewRef.current = { photo, watermark, protection };
    setRendering(true);
    void pumpPreview();
  }, [photo, watermark, protection, pumpPreview]);

  // Drop any in-flight frame when the stage unmounts and free the buffer
  useEffect(
    () => () => {
      previewGenRef.current += 1;
      pendingPreviewRef.current = null;
      const off = offscreenRef.current;
      if (off) {
        off.width = 0;
        off.height = 0;
      }
    },
    []
  );

  const [exportedSize, setExportedSize] = useState<{ w: number; h: number } | null>(null);

  // Estimate exported file size. This is a full-resolution export, so it waits
  // until the user pauses and never runs two at once (a newer request queued
  // while one is running is processed right after it).
  const estimateBusyRef = useRef(false);
  const estimatePendingRef = useRef<PreviewRequest | null>(null);
  const estimateGenRef = useRef(0);

  const pumpEstimate = useCallback(async () => {
    if (estimateBusyRef.current) return;
    estimateBusyRef.current = true;
    try {
      while (estimatePendingRef.current) {
        const req = estimatePendingRef.current;
        estimatePendingRef.current = null;
        const gen = estimateGenRef.current;
        try {
          const { blob, width, height } = await exportPhotoBlob(
            req.photo,
            req.watermark,
            req.protection
          );
          // Only show the result if nothing newer was asked for meanwhile
          if (gen === estimateGenRef.current && !estimatePendingRef.current) {
            setEstimatedBytes(blob.size);
            setExportedSize({ w: width, h: height });
          }
        } catch {
          // ignore – estimate is informational only
        }
      }
    } finally {
      estimateBusyRef.current = false;
      if (estimatePendingRef.current) void pumpEstimate();
    }
  }, []);

  useEffect(() => {
    estimateGenRef.current += 1;
    if (!photo) {
      estimatePendingRef.current = null;
      setEstimatedBytes(null);
      setExportedSize(null);
      return;
    }
    const timer = window.setTimeout(() => {
      estimatePendingRef.current = { photo, watermark, protection };
      void pumpEstimate();
    }, 600);
    return () => {
      window.clearTimeout(timer);
    };
  }, [photo, watermark, protection, pumpEstimate]);

  // Current effective scale (also when in "fit" mode)
  const getCurrentScale = useCallback((): number => {
    if (zoom !== null) return zoom;
    const canvas = afterCanvasRef.current;
    if (!canvas || renderedSize.w <= 0) return 1;
    return canvas.clientWidth / renderedSize.w || 1;
  }, [zoom, renderedSize.w]);

  const zoomIn = useCallback(() => {
    const current = getCurrentScale();
    const next = ZOOM_STEPS.find((s) => s > current + 0.001) ?? MAX_ZOOM;
    setZoom(next);
  }, [getCurrentScale]);

  const zoomOut = useCallback(() => {
    const current = getCurrentScale();
    const prev = [...ZOOM_STEPS].reverse().find((s) => s < current - 0.001) ?? MIN_ZOOM;
    setZoom(prev);
  }, [getCurrentScale]);

  // Ctrl + mouse wheel zoom inside the preview
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (e.deltaY < 0) zoomIn();
      else zoomOut();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomIn, zoomOut, photo]);

  // Drag to pan when zoomed in
  useEffect(() => {
    if (!isPanning) return;
    const handleMove = (e: PointerEvent) => {
      const el = viewportRef.current;
      const start = panRef.current;
      if (!el || !start) return;
      el.scrollLeft = start.left - (e.clientX - start.x);
      el.scrollTop = start.top - (e.clientY - start.y);
    };
    const handleUp = () => {
      panRef.current = null;
      setIsPanning(false);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [isPanning]);

  if (!photo) {
    return (
      <main className="flex-1 flex flex-col items-center justify-center p-8 bg-[#0B0B0C] min-h-[420px]">
        <input
          ref={fileInputRef}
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
        <div className="w-full max-w-md rounded-2xl bg-[#111114] border border-white/[0.08] p-7 text-center space-y-5 shadow-[0_20px_60px_rgba(0,0,0,0.45)]">
          <div className="w-12 h-12 mx-auto rounded-xl bg-[#E5A93B]/15 border border-[#E5A93B]/35 flex items-center justify-center">
            <Stamp className="w-6 h-6 text-[#E5A93B]" />
          </div>
          <div className="space-y-2">
            <h2 className="text-lg font-semibold text-[#F4F3EF]">
              Thêm ảnh để gắn Watermark ngay
            </h2>
            <p className="text-xs sm:text-sm text-[#A1A1AA] leading-relaxed">
              Nhấn <strong className="text-[#F4F3EF]">Ctrl+V</strong> để dán ảnh, kéo thả cả thư mục, hoặc chọn file từ máy. Sau đó bấm{' '}
              <strong className="text-[#E5A93B]">Chép gửi khách</strong> hoặc lưu về máy.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={onPasteClick}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] text-sm font-semibold transition-colors cursor-pointer"
            >
              <ClipboardPaste className="w-4 h-4" />
              <span>Dán ảnh (Ctrl+V)</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#1C1C22] hover:bg-[#26262E] border border-white/[0.12] text-[#F4F3EF] text-sm font-medium transition-colors cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>Tải ảnh lên</span>
            </button>
          </div>
        </div>
      </main>
    );
  }

  const computedDims = computeResizeDimensions(
    photo.width,
    photo.height,
    protection
  );
  const displayW = exportedSize?.w || computedDims.width;
  const displayH = exportedSize?.h || computedDims.height;
  const isZoomed = zoom !== null;
  const zoomLabel = isZoomed ? `${Math.round(zoom * 100)}%` : 'Vừa khung';

  return (
    <main className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#0B0B0C] overflow-hidden">
      {/* Stage toolbar: view-only + zoom */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 lg:px-6 py-3 border-b border-white/[0.08] bg-[#101012]">
        <div className="flex items-center gap-2 text-xs text-[#A1A1AA] min-w-0">
          <span className="font-semibold text-[#F4F3EF] shrink-0">
            Xem trước
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono font-semibold text-[#E5A93B] tabular-nums">
            {getOriginalPhotoCode(photo.name, photo.code)}
          </span>
          <span aria-hidden="true" className="hidden sm:inline">
            ·
          </span>
          <span className="hidden sm:inline font-mono tabular-nums">
            {displayW > 0 && displayH > 0
              ? `${displayW}×${displayH}px`
              : formatResizeSummary(protection)}
          </span>
          {estimatedBytes !== null && (
            <>
              <span aria-hidden="true" className="hidden md:inline">
                ·
              </span>
              <span className="hidden md:inline font-mono tabular-nums text-[#D4D4D8]">
                ~{formatBytes(estimatedBytes)}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#09090B] border border-white/[0.08]">
          <button
            type="button"
            onClick={zoomOut}
            title="Thu nhỏ (Ctrl + lăn chuột xuống)"
            aria-label="Thu nhỏ"
            className="w-7 h-7 rounded-md text-[#E4E4E7] hover:bg-white/[0.08] flex items-center justify-center cursor-pointer"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            title="Xem 100%"
            className="min-w-[72px] h-7 px-2 rounded-md text-[11px] font-mono tabular-nums text-[#F4F3EF] hover:bg-white/[0.08] cursor-pointer"
          >
            {zoomLabel}
          </button>
          <button
            type="button"
            onClick={zoomIn}
            title="Phóng to (Ctrl + lăn chuột lên)"
            aria-label="Phóng to"
            className="w-7 h-7 rounded-md text-[#E4E4E7] hover:bg-white/[0.08] flex items-center justify-center cursor-pointer"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <span className="w-px h-4 bg-white/[0.1] mx-0.5" aria-hidden="true" />
          <button
            type="button"
            onClick={() => setZoom(null)}
            title="Vừa khung"
            aria-label="Vừa khung"
            className={`w-7 h-7 rounded-md flex items-center justify-center cursor-pointer ${
              isZoomed
                ? 'text-[#E4E4E7] hover:bg-white/[0.08]'
                : 'bg-[#E5A93B]/15 text-[#E5A93B]'
            }`}
          >
            <Maximize className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Canvas Viewport */}
      <div
        ref={viewportRef}
        onPointerDown={(e) => {
          if (!isZoomed || e.button !== 0) return;
          const el = viewportRef.current;
          if (!el) return;
          e.preventDefault();
          panRef.current = {
            x: e.clientX,
            y: e.clientY,
            left: el.scrollLeft,
            top: el.scrollTop,
          };
          setIsPanning(true);
        }}
        onDoubleClick={() => setZoom((z) => (z === null ? 1 : null))}
        className={`flex-1 min-h-0 relative flex p-4 lg:p-8 studio-scroll ${
          isZoomed
            ? `overflow-auto ${isPanning ? 'cursor-grabbing' : 'cursor-grab'}`
            : 'overflow-hidden items-center justify-center cursor-zoom-in'
        }`}
        style={{
          backgroundImage:
            'radial-gradient(rgba(255,255,255,0.06) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      >
        <div
          onContextMenu={(e) => {
            if (protection.blockRightClick) {
              e.preventDefault();
              onNotify('Chế độ chống lưu chuột phải đang bật.', 'info');
            }
          }}
          className={`relative select-none protected-media shadow-2xl shadow-black/60 rounded overflow-hidden shrink-0 ${
            isZoomed ? 'm-auto' : 'max-w-full max-h-full'
          }`}
          style={{
            opacity: rendering ? 0.92 : 1,
            transition: 'opacity 140ms ease',
          }}
        >
          {/* Protected Watermarked Canvas (view only) */}
          <canvas
            ref={afterCanvasRef}
            draggable={false}
            className={`block ${
              isZoomed ? 'max-w-none' : 'max-w-full w-auto h-auto'
            }`}
            style={
              isZoomed && renderedSize.w > 0
                ? {
                    width: `${Math.round(renderedSize.w * zoom)}px`,
                    height: `${Math.round(renderedSize.h * zoom)}px`,
                  }
                : fitBox
                  ? { maxWidth: fitBox.w, maxHeight: fitBox.h }
                  : undefined
            }
          />

          {/* Face safe-zone guides (display only, never exported) */}
          {watermark.avoidFaceEnabled && showFaceGuide && (
            watermark.avoidFaceAutoDetect !== false && detectedFaces.length > 0 ? (
              <>
                {detectedFaces.map((face, idx) => (
                  <div
                    key={`${idx}-${face.x.toFixed(2)}-${face.y.toFixed(2)}`}
                    style={{
                      left: `${face.x * 100}%`,
                      top: `${face.y * 100}%`,
                      width: `${face.rx * 200}%`,
                      height: `${face.ry * 200}%`,
                      transform: face.tiltRad
                        ? `translate(-50%, -50%) rotate(${((face.tiltRad * 180) / Math.PI).toFixed(1)}deg)`
                        : 'translate(-50%, -50%)',
                    }}
                    className="absolute rounded-full border-2 border-dashed border-[#4ADE80]/85 bg-[#4ADE80]/10 z-20 flex items-end justify-center pb-1 pointer-events-none select-none"
                  >
                    <span className="px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-medium text-[#86EFAC] whitespace-nowrap">
                      Mặt {idx + 1}
                    </span>
                  </div>
                ))}
              </>
            ) : watermark.avoidFaceAutoDetect === false ||
              watermark.avoidFaceFallbackManual ? (
              <div
                style={{
                  left: `${(watermark.avoidFaceX ?? 0.5) * 100}%`,
                  top: `${(watermark.avoidFaceY ?? 0.42) * 100}%`,
                  width: `${(watermark.avoidFaceRadiusX ?? 0.19) * 200}%`,
                  height: `${(watermark.avoidFaceRadiusY ?? 0.14) * 200}%`,
                  transform: 'translate(-50%, -50%)',
                }}
                className="absolute rounded-full border-2 border-dashed border-[#E5A93B]/90 bg-[#E5A93B]/10 z-20 flex items-end justify-center pb-1.5 pointer-events-none select-none"
              >
                <span className="px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-medium text-[#F5E6C4] whitespace-nowrap">
                  Vùng né mặt
                </span>
              </div>
            ) : null
          )}
        </div>
      </div>

      {/* Quiet bottom info bar */}
      <div className="px-4 lg:px-6 py-2.5 border-t border-white/[0.08] bg-[#101012] flex flex-wrap items-center justify-between gap-2 text-xs text-[#A1A1AA]">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-3.5 h-3.5 text-[#E5A93B] shrink-0" />
          <span>
            Anti-AI:{' '}
            <strong className="text-[#F4F3EF]">
              {ANTI_AI_LEVEL_CONFIG[protection.antiAiLevel].label}
            </strong>{' '}
            · <strong className="text-[#F4F3EF] font-mono">Ctrl + lăn chuột</strong> phóng to/thu nhỏ ·
            nháy đúp để chuyển 100% / vừa khung · kéo để di chuyển khi phóng to
          </span>
        </div>
        <div className="font-mono text-[11px] tabular-nums text-[#71717A]">
          {renderedSize.w}×{renderedSize.h} · {zoomLabel}
        </div>
      </div>
    </main>
  );
}
