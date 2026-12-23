import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ClipboardPaste,
  Columns2,
  Copy,
  Download,
  Maximize2,
  Minimize2,
  ShieldCheck,
  Stamp,
  Upload,
} from 'lucide-react';
import type {
  DetectedFaceZone,
  PhotoItem,
  ProtectionConfig,
  WatermarkConfig,
} from '../types/studio';
import { ANTI_AI_LEVEL_CONFIG } from '../data/presets';
import {
  buildExportFileName,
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
  copiedFeedback: boolean;
  showFaceGuide: boolean;
  onChangeWatermark: (patch: Partial<WatermarkConfig>) => void;
  onAddFiles: (files: FileList | File[]) => void;
  onPasteClick: () => void;
  onCopyImage: () => void;
  onNotify: (message: string, kind?: 'info' | 'success' | 'warn') => void;
}

export function CanvasStage({
  photo,
  watermark,
  protection,
  copiedFeedback,
  showFaceGuide,
  onChangeWatermark,
  onAddFiles,
  onPasteClick,
  onCopyImage,
  onNotify,
}: CanvasStageProps) {
  const afterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const beforeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const compareContainerRef = useRef<HTMLDivElement | null>(null);

  const [compareMode, setCompareMode] = useState(false);
  const [splitPos, setSplitPos] = useState(50);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const [isDraggingFace, setIsDraggingFace] = useState(false);
  const [zoomFull, setZoomFull] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [estimatedBytes, setEstimatedBytes] = useState<number | null>(null);
  const [renderedSize, setRenderedSize] = useState<{ w: number; h: number }>({
    w: 0,
    h: 0,
  });
  const [detectedFaces, setDetectedFaces] = useState<DetectedFaceZone[]>([]);

  // Render live protected canvas whenever photo/config changes
  useEffect(() => {
    if (!photo || !afterCanvasRef.current) {
      setDetectedFaces([]);
      return;
    }
    let cancelled = false;
    setRendering(true);

    const previewMaxEdge = protection.resizeMode === 'exact' ? undefined : 1360;
    const afterCanvas = afterCanvasRef.current;

    const originalCode = getOriginalPhotoCode(photo.name, photo.code);
    renderProtectedCanvas(afterCanvas, photo.src, {
      watermark,
      protection,
      photoCode: originalCode,
      targetMaxEdge: previewMaxEdge,
      photoEdit: photo.edit,
    })
      .then((size) => {
        if (cancelled) return;
        setRenderedSize({ w: size.width, h: size.height });
        setDetectedFaces(size.detectedFaces ?? []);
        setRendering(false);
      })
      .catch(() => {
        if (!cancelled) setRendering(false);
      });

    if (compareMode && beforeCanvasRef.current) {
      renderProtectedCanvas(beforeCanvasRef.current, photo.src, {
        watermark,
        protection,
        photoCode: originalCode,
        targetMaxEdge: previewMaxEdge,
        skipWatermark: true,
        photoEdit: photo.edit,
      }).catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, [photo, watermark, protection, compareMode]);

  const [exportedSize, setExportedSize] = useState<{ w: number; h: number } | null>(null);

  // Estimate exported file size debounced so UI stays silky smooth
  useEffect(() => {
    if (!photo) {
      setEstimatedBytes(null);
      setExportedSize(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      exportPhotoBlob(photo, watermark, protection)
        .then(({ blob, width, height }) => {
          if (!cancelled) {
            setEstimatedBytes(blob.size);
            setExportedSize({ w: width, h: height });
          }
        })
        .catch(() => {});
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [photo, watermark, protection]);

  // Split slider pointer dragging
  useEffect(() => {
    if (!isDraggingSplit) return;
    const handleMove = (e: PointerEvent) => {
      if (!compareContainerRef.current) return;
      const rect = compareContainerRef.current.getBoundingClientRect();
      const pct = ((e.clientX - rect.left) / rect.width) * 100;
      setSplitPos(Math.max(5, Math.min(95, pct)));
    };
    const handleUp = () => setIsDraggingSplit(false);
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [isDraggingSplit]);

  // Drag handler for live face safe-zone oval guide
  useEffect(() => {
    if (!isDraggingFace) return;
    const handleMove = (e: PointerEvent) => {
      const container = compareContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const nx = Math.max(0.1, Math.min(0.9, (e.clientX - rect.left) / rect.width));
      const ny = Math.max(0.1, Math.min(0.9, (e.clientY - rect.top) / rect.height));
      onChangeWatermark({
        avoidFaceX: Number(nx.toFixed(2)),
        avoidFaceY: Number(ny.toFixed(2)),
        avoidFacePreset: 'custom',
      });
    };
    const handleUp = () => setIsDraggingFace(false);
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [isDraggingFace, onChangeWatermark]);

  const handleDownloadSingle = async () => {
    if (!photo) return;
    try {
      const { blob, ext } = await exportPhotoBlob(photo, watermark, protection);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = buildExportFileName(photo, ext);
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify(`Đã tải ${photo.code} (${formatBytes(blob.size)}) đã xoá EXIF.`, 'success');
    } catch {
      onNotify('Không thể xuất ảnh này, vui lòng thử lại.', 'warn');
    }
  };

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

  return (
    <main className="flex-1 flex flex-col min-w-0 bg-[#0B0B0C] overflow-hidden">
      {/* Stage toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 lg:px-6 py-3 border-b border-white/[0.08] bg-[#101012]">
        <div className="flex items-center gap-2 text-xs text-[#A1A1AA] min-w-0">
          <span className="font-semibold text-[#F4F3EF] shrink-0">
            Xem trước
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono font-semibold text-[#E5A93B] tabular-nums">
            {photo.code}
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

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCompareMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              compareMode
                ? 'bg-[#E5A93B] text-[#0B0B0C]'
                : 'bg-[#1C1C20] text-[#E4E4E7] hover:bg-[#26262C]'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
            <span>So sánh gốc</span>
          </button>

          <button
            type="button"
            onClick={() => setZoomFull((v) => !v)}
            title={zoomFull ? 'Thu vừa khung' : 'Phóng to kiểm tra dấu'}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#1C1C20] text-[#E4E4E7] hover:bg-[#26262C] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            {zoomFull ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">
              {zoomFull ? 'Vừa khung' : 'Phóng 1:1'}
            </span>
          </button>

          <button
            type="button"
            onClick={onPasteClick}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#1C1C20] text-[#E4E4E7] hover:bg-[#26262C] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            <ClipboardPaste className="w-3.5 h-3.5 text-[#E5A93B]" />
            <span>Dán (Ctrl+V)</span>
          </button>

          <button
            type="button"
            onClick={onCopyImage}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              copiedFeedback
                ? 'bg-[#22C55E] text-[#052E16]'
                : 'bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C]'
            }`}
          >
            {copiedFeedback ? (
              <Check className="w-3.5 h-3.5 stroke-[2.5]" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copiedFeedback ? 'Đã chép ảnh!' : 'Chép gửi khách'}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadSingle}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#2A2A30] text-[#F4F3EF] hover:bg-[#34343C] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Tải về</span>
          </button>
        </div>
      </div>

      {/* Canvas Viewport */}
      <div
        className={`flex-1 relative flex items-center justify-center p-4 lg:p-8 studio-scroll ${
          zoomFull ? 'overflow-auto items-start justify-start' : 'overflow-hidden'
        }`}
        style={{
          backgroundImage:
            'radial-gradient(rgba(255,255,255,0.06) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      >
        <div
          ref={compareContainerRef}
          onContextMenu={(e) => {
            if (protection.blockRightClick) {
              e.preventDefault();
              onNotify('Chế độ chống lưu chuột phải đang bật.', 'info');
            }
          }}
          className={`relative select-none protected-media shadow-2xl shadow-black/60 rounded overflow-hidden ${
            zoomFull ? 'max-w-none' : 'max-w-full max-h-full'
          }`}
          style={{
            opacity: rendering ? 0.92 : 1,
            transition: 'opacity 140ms ease',
          }}
        >
          {/* Protected Watermarked Canvas */}
          <canvas
            ref={afterCanvasRef}
            className={`block ${
              zoomFull
                ? 'w-auto h-auto max-w-none'
                : 'max-w-full max-h-[calc(100vh-220px)] w-auto h-auto'
            }`}
          />

          {/* Before (Original) overlay when compareMode active */}
          {compareMode && (
            <>
              <div
                className="absolute inset-0 overflow-hidden pointer-events-none"
                style={{
                  clipPath: `inset(0 ${100 - splitPos}% 0 0)`,
                }}
              >
                <canvas
                  ref={beforeCanvasRef}
                  className="block w-full h-full object-contain"
                />
              </div>

              {/* Labels */}
              <div className="pointer-events-none absolute top-3 left-3 px-2 py-1 rounded bg-black/70 text-[11px] font-medium text-[#F4F3EF]">
                Ảnh gốc
              </div>
              <div className="pointer-events-none absolute top-3 right-3 px-2 py-1 rounded bg-black/70 text-[11px] font-medium text-[#E5A93B]">
                Đã bảo vệ
              </div>

              {/* Draggable divider */}
              <div
                onPointerDown={(e) => {
                  e.preventDefault();
                  setIsDraggingSplit(true);
                }}
                style={{ left: `${splitPos}%` }}
                className="absolute inset-y-0 w-0.5 bg-[#E5A93B] cursor-ew-resize z-20"
              >
                <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-8 h-8 rounded-full bg-[#E5A93B] text-[#0B0B0C] shadow-lg flex items-center justify-center font-bold text-xs">
                  ↔
                </div>
              </div>
            </>
          )}
          {/* Interactive face safe-zone guides (editor-only, never exported) */}
          {watermark.avoidFaceEnabled && showFaceGuide && !compareMode && (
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
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsDraggingFace(true);
                }}
                title="Kéo để căn vùng khuôn mặt (không in ra ảnh xuất)"
                style={{
                  left: `${(watermark.avoidFaceX ?? 0.5) * 100}%`,
                  top: `${(watermark.avoidFaceY ?? 0.42) * 100}%`,
                  width: `${(watermark.avoidFaceRadiusX ?? 0.19) * 200}%`,
                  height: `${(watermark.avoidFaceRadiusY ?? 0.14) * 200}%`,
                  transform: 'translate(-50%, -50%)',
                }}
                className={`absolute rounded-full border-2 border-dashed border-[#E5A93B]/90 bg-[#E5A93B]/10 z-20 flex items-end justify-center pb-1.5 select-none ${
                  isDraggingFace ? 'cursor-grabbing' : 'cursor-grab'
                }`}
              >
                <span className="px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-medium text-[#F5E6C4] whitespace-nowrap pointer-events-none">
                  Né mặt (kéo chỉnh)
                </span>
              </div>
            ) : null
          )}
        </div>
      </div>

      {/* Quiet bottom workflow hint */}
      <div className="px-4 lg:px-6 py-2.5 border-t border-white/[0.08] bg-[#101012] flex flex-wrap items-center justify-between gap-2 text-xs text-[#A1A1AA]">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-3.5 h-3.5 text-[#E5A93B] shrink-0" />
          <span>
            Anti-AI:{' '}
            <strong className="text-[#F4F3EF]">
              {ANTI_AI_LEVEL_CONFIG[protection.antiAiLevel].label}
            </strong>{' '}
            · EXIF đã xoá ·{' '}
            <strong className="text-[#F4F3EF] font-mono">Ctrl+V</strong> dán ·{' '}
            <strong className="text-[#F4F3EF] font-mono">Ctrl+C</strong> chép gửi khách
          </span>
        </div>
        <div className="font-mono text-[11px] tabular-nums text-[#71717A]">
          {renderedSize.w}×{renderedSize.h} · Góc {watermark.angle}° · Mờ{' '}
          {Math.round(watermark.opacity * 100)}%
        </div>
      </div>
    </main>
  );
}
