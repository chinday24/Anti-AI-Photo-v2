import type {
  DetectedFaceZone,
  ExportFormat,
  PhotoEditConfig,
  PhotoItem,
  ProtectionConfig,
  WatermarkConfig,
  WatermarkFontFamily,
} from '../types/studio';
import {
  detectFacesFromDrawable,
  expandAndFilterFaceZones,
} from '../services/faceDetector';
import { renderEditedToCanvas } from './photoEditEngine';
import { hasActivePhotoEdit } from './photoEditLogic';

export const WATERMARK_FONT_OPTIONS: Array<{
  id: WatermarkFontFamily;
  label: string;
  stack: string;
}> = [
  { id: 'jakarta', label: 'Plus Jakarta (mặc định)', stack: '"Plus Jakarta Sans", system-ui, sans-serif' },
  { id: 'arial', label: 'Arial', stack: 'Arial, "Helvetica Neue", sans-serif' },
  { id: 'tahoma', label: 'Tahoma', stack: 'Tahoma, Verdana, sans-serif' },
  { id: 'segoe', label: 'Segoe UI', stack: '"Segoe UI", system-ui, sans-serif' },
  { id: 'times', label: 'Times New Roman', stack: '"Times New Roman", Times, serif' },
  { id: 'georgia', label: 'Georgia', stack: 'Georgia, "Times New Roman", serif' },
  { id: 'courier', label: 'Courier New', stack: '"Courier New", Courier, monospace' },
  { id: 'impact', label: 'Impact', stack: 'Impact, "Arial Black", sans-serif' },
];

export const DEFAULT_SUB_FONT_SCALE = 0.44;
export const DEFAULT_TRACKING_FONT_SCALE = 0.44;
export const DEFAULT_CORNER_FONT_SIZE = 13;

function getWatermarkFontStack(family?: WatermarkFontFamily): string {
  return (
    WATERMARK_FONT_OPTIONS.find((f) => f.id === family)?.stack ??
    WATERMARK_FONT_OPTIONS[0].stack
  );
}

function clampScale(value: number | undefined, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.max(min, Math.min(max, n));
}

const staticImageCache = new Map<string, HTMLImageElement>();
const exportCanvasPool: HTMLCanvasElement[] = [];
const microDotPatternCache = new Map<string, HTMLCanvasElement>();

function acquireExportCanvas(): HTMLCanvasElement {
  return exportCanvasPool.pop() ?? document.createElement('canvas');
}

function releaseExportCanvas(canvas: HTMLCanvasElement): void {
  if (exportCanvasPool.length < 10) {
    exportCanvasPool.push(canvas);
  } else {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export function clearImageCaches(): void {
  staticImageCache.clear();
  microDotPatternCache.clear();
  while (exportCanvasPool.length > 0) {
    const c = exportCanvasPool.pop()!;
    c.width = 0;
    c.height = 0;
  }
}

function isEphemeralLocalSrc(src: string): boolean {
  return src.startsWith('blob:') || src.includes('/__local-file?');
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  // Never pin blob: or Electron streamed /__local-file URLs in RAM — prevents gigabyte leaks during 500-1200 photo batches
  const isCacheable = !isEphemeralLocalSrc(src);
  if (isCacheable) {
    const cached = staticImageCache.get(src);
    if (cached && cached.complete && cached.naturalWidth > 0) {
      return Promise.resolve(cached);
    }
  }
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith('data:') && !src.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.decoding = 'async';
    img.onload = () => {
      if (isCacheable) {
        // Keep logo/sample cache bounded
        if (staticImageCache.size > 24) {
          const firstKey = staticImageCache.keys().next().value;
          if (firstKey) staticImageCache.delete(firstKey);
        }
        staticImageCache.set(src, img);
      }
      resolve(img);
    };
    img.onerror = () => reject(new Error('Không thể tải ảnh: ' + src));
    img.src = src;
  });
}

async function loadDrawableImage(
  src: string,
  targetFn: (natW: number, natH: number) => {
    width: number;
    height: number;
    crop: boolean;
  }
): Promise<{
  source: HTMLImageElement | ImageBitmap;
  width: number;
  height: number;
  close: () => void;
}> {
  if (isEphemeralLocalSrc(src) && typeof createImageBitmap === 'function') {
    try {
      const res = await fetch(src);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rawBlob = await res.blob();
      const firstBitmap = await createImageBitmap(rawBlob);
      const natW = firstBitmap.width;
      const natH = firstBitmap.height;
      const target = targetFn(natW, natH);
      if (
        !target.crop &&
        target.width < natW &&
        target.height < natH
      ) {
        firstBitmap.close();
        const scaled = await createImageBitmap(rawBlob, {
          resizeWidth: target.width,
          resizeHeight: target.height,
          resizeQuality: 'medium',
        });
        return {
          source: scaled,
          width: scaled.width,
          height: scaled.height,
          close: () => scaled.close(),
        };
      }
      return {
        source: firstBitmap,
        width: natW,
        height: natH,
        close: () => firstBitmap.close(),
      };
    } catch {
      // Fall back to standard Image element
    }
  }

  const img = await loadImage(src);
  return {
    source: img,
    width: img.naturalWidth,
    height: img.naturalHeight,
    close: () => {},
  };
}

function getMicroDotTile(
  dotStep: number,
  dotAlpha: number,
  dense = false
): HTMLCanvasElement {
  const key = `${dotStep}_${Math.round(dotAlpha * 1000)}_${dense ? 1 : 0}`;
  const existing = microDotPatternCache.get(key);
  if (existing) return existing;

  const tile = document.createElement('canvas');
  const size = dotStep * 2;
  tile.width = size;
  tile.height = size;
  const tctx = tile.getContext('2d');
  if (tctx) {
    const dotSize = Math.max(1.2, (dotStep / (dense ? 10 : 14)) * (dense ? 1.55 : 1.4));
    const half = dotStep >> 1;
    tctx.fillStyle = `rgba(255,255,255,${dotAlpha})`;
    tctx.fillRect(half, half, dotSize, dotSize);
    tctx.fillRect(dotStep + half, dotStep + half, dotSize, dotSize);
    tctx.fillStyle = `rgba(0,0,0,${dotAlpha})`;
    tctx.fillRect(dotStep + half, half, dotSize, dotSize);
    tctx.fillRect(half, dotStep + half, dotSize, dotSize);
    if (dense) {
      const q = Math.max(1, dotStep >> 2);
      const subAlpha = Math.min(0.24, dotAlpha * 0.72);
      tctx.fillStyle = `rgba(255,210,120,${subAlpha})`;
      tctx.fillRect(q, dotStep + q, dotSize, dotSize);
      tctx.fillRect(dotStep + q, q, dotSize, dotSize);
      tctx.fillStyle = `rgba(80,175,255,${subAlpha})`;
      tctx.fillRect(dotStep - q, q, dotSize, dotSize);
      tctx.fillRect(size - q, dotStep + q, dotSize, dotSize);
    }
  }
  if (microDotPatternCache.size > 20) {
    const first = microDotPatternCache.keys().next().value;
    if (first) microDotPatternCache.delete(first);
  }
  microDotPatternCache.set(key, tile);
  return tile;
}

function drawSpacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  letterSpacing: number,
  stroke: boolean
) {
  if (!text) return;
  if (letterSpacing <= 0) {
    if (stroke) ctx.strokeText(text, x, y);
    ctx.fillText(text, x, y);
    return;
  }

  const chars = Array.from(text);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const totalWidth =
    widths.reduce((sum, w) => sum + w, 0) + letterSpacing * (chars.length - 1);

  let cursor = x - totalWidth / 2;
  const prevAlign = ctx.textAlign;
  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length; i++) {
    if (stroke) ctx.strokeText(chars[i], cursor, y);
    ctx.fillText(chars[i], cursor, y);
    cursor += widths[i] + letterSpacing;
  }
  ctx.textAlign = prevAlign;
}

function measureSpacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  letterSpacing: number
): number {
  if (!text) return 0;
  if (letterSpacing <= 0) return ctx.measureText(text).width;
  const chars = Array.from(text);
  return (
    chars.reduce((sum, ch) => sum + ctx.measureText(ch).width, 0) +
    letterSpacing * (chars.length - 1)
  );
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const normalized =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(normalized, 16);
  if (Number.isNaN(num)) return `rgba(255, 255, 255, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function isDarkColor(hex: string): boolean {
  const clean = hex.replace('#', '');
  const normalized =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(normalized, 16);
  if (Number.isNaN(num)) return false;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
  return luminance < 128;
}

export function getOutputDimensions(
  naturalWidth: number,
  naturalHeight: number,
  maxEdge: number
): { width: number; height: number } {
  if (!maxEdge || maxEdge <= 0) {
    return { width: naturalWidth, height: naturalHeight };
  }
  const longest = Math.max(naturalWidth, naturalHeight);
  if (longest <= maxEdge) {
    return { width: naturalWidth, height: naturalHeight };
  }
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(naturalWidth * scale)),
    height: Math.max(1, Math.round(naturalHeight * scale)),
  };
}

export function computeResizeDimensions(
  naturalWidth: number,
  naturalHeight: number,
  protection: ProtectionConfig,
  overrideMaxEdge?: number
): { width: number; height: number; crop: boolean } {
  if (!naturalWidth || !naturalHeight) {
    return { width: 0, height: 0, crop: false };
  }

  if (overrideMaxEdge !== undefined) {
    const out = getOutputDimensions(naturalWidth, naturalHeight, overrideMaxEdge);
    return { ...out, crop: false };
  }

  if (protection.resizeEnabled === false) {
    return { width: naturalWidth, height: naturalHeight, crop: false };
  }

  const mode = protection.resizeMode || 'maxEdge';
  const allowUpscale = Boolean(protection.resizeAllowUpscale);

  if (mode === 'width') {
    const targetW = Math.max(16, Math.round(protection.resizeWidth || 0));
    if (!protection.resizeWidth || protection.resizeWidth <= 0) {
      return { width: naturalWidth, height: naturalHeight, crop: false };
    }
    const rawScale = targetW / naturalWidth;
    const scale = allowUpscale ? rawScale : Math.min(1, rawScale);
    return {
      width: Math.max(1, Math.round(naturalWidth * scale)),
      height: Math.max(1, Math.round(naturalHeight * scale)),
      crop: false,
    };
  }

  if (mode === 'height') {
    const targetH = Math.max(16, Math.round(protection.resizeHeight || 0));
    if (!protection.resizeHeight || protection.resizeHeight <= 0) {
      return { width: naturalWidth, height: naturalHeight, crop: false };
    }
    const rawScale = targetH / naturalHeight;
    const scale = allowUpscale ? rawScale : Math.min(1, rawScale);
    return {
      width: Math.max(1, Math.round(naturalWidth * scale)),
      height: Math.max(1, Math.round(naturalHeight * scale)),
      crop: false,
    };
  }

  if (mode === 'percent') {
    const pct = Math.max(1, Math.min(200, protection.resizePercent || 100));
    const scale = allowUpscale ? pct / 100 : Math.min(1, pct / 100);
    return {
      width: Math.max(1, Math.round(naturalWidth * scale)),
      height: Math.max(1, Math.round(naturalHeight * scale)),
      crop: false,
    };
  }

  if (mode === 'exact') {
    const w = Math.max(16, Math.round(protection.resizeWidth || naturalWidth));
    const h = Math.max(16, Math.round(protection.resizeHeight || naturalHeight));
    return { width: w, height: h, crop: true };
  }

  // Default: maxEdge
  const maxEdge = protection.maxEdge || 0;
  if (maxEdge <= 0) {
    return { width: naturalWidth, height: naturalHeight, crop: false };
  }
  const longest = Math.max(naturalWidth, naturalHeight);
  const rawScale = maxEdge / longest;
  const scale = allowUpscale ? rawScale : Math.min(1, rawScale);
  return {
    width: Math.max(1, Math.round(naturalWidth * scale)),
    height: Math.max(1, Math.round(naturalHeight * scale)),
    crop: false,
  };
}

export function formatResizeSummary(protection: ProtectionConfig): string {
  if (protection.resizeEnabled === false) {
    return 'Kích thước gốc';
  }
  const mode = protection.resizeMode || 'maxEdge';
  if (mode === 'width') {
    return protection.resizeWidth > 0
      ? `Rộng ${Math.round(protection.resizeWidth)}px`
      : 'Kích thước gốc';
  }
  if (mode === 'height') {
    return protection.resizeHeight > 0
      ? `Cao ${Math.round(protection.resizeHeight)}px`
      : 'Kích thước gốc';
  }
  if (mode === 'percent') {
    return `Tỉ lệ ${Math.round(protection.resizePercent || 100)}%`;
  }
  if (mode === 'exact') {
    return `Cố định ${Math.round(protection.resizeWidth || 0)}×${Math.round(protection.resizeHeight || 0)}px`;
  }
  return protection.maxEdge > 0 ? `Max ${protection.maxEdge}px` : 'Kích thước gốc';
}

export function formatQualitySummary(protection: ProtectionConfig): string {
  const fmt =
    protection.format === 'image/webp'
      ? 'WebP'
      : protection.format === 'image/png'
        ? 'PNG'
        : 'JPEG';
  if (protection.format === 'image/png') return `${fmt} (không nén)`;
  if (protection.compressEnabled === false) return `${fmt} gốc (95%)`;
  return `${fmt} ${Math.round((protection.quality || 0.78) * 100)}%`;
}

export interface RenderOptions {
  watermark: WatermarkConfig;
  protection: ProtectionConfig;
  photoCode: string;
  targetMaxEdge?: number; // override for preview vs export
  skipWatermark?: boolean; // used for Before side of comparison slider
  detectedFaces?: DetectedFaceZone[]; // optional pre-detected raw face zones
  photoEdit?: PhotoEditConfig; // non-destructive crop/color/retouch recipe
}

export async function renderProtectedCanvas(
  canvas: HTMLCanvasElement,
  photoSrc: string,
  options: RenderOptions
): Promise<{
  width: number;
  height: number;
  detectedFaces?: DetectedFaceZone[];
}> {
  const hasEdit = Boolean(options.photoEdit && hasActivePhotoEdit(options.photoEdit));
  const rawDrawable = await loadDrawableImage(photoSrc, (natW, natH) =>
    hasEdit
      ? { width: natW, height: natH, crop: false }
      : computeResizeDimensions(natW, natH, options.protection, options.targetMaxEdge)
  );
  let editedCanvas: HTMLCanvasElement | null = null;
  try {
    let baseSource: CanvasImageSource = rawDrawable.source;
    let baseW = rawDrawable.width;
    let baseH = rawDrawable.height;

    if (hasEdit && options.photoEdit) {
      let editFaceZones: DetectedFaceZone[] | undefined = options.detectedFaces;
      if ((options.photoEdit.autoBackdropSmooth || options.photoEdit.autoLipEnabled) && !editFaceZones) {
        editFaceZones = await detectFacesFromDrawable(
          photoSrc,
          rawDrawable.source,
          rawDrawable.width,
          rawDrawable.height
        ).catch(() => undefined);
      }
      editedCanvas = acquireExportCanvas();
      renderEditedToCanvas(
        rawDrawable.source,
        rawDrawable.width,
        rawDrawable.height,
        options.photoEdit,
        {
          maxEdge: options.targetMaxEdge,
          faceZones: editFaceZones,
          targetCanvas: editedCanvas,
        }
      );
      baseSource = editedCanvas;
      baseW = editedCanvas.width;
      baseH = editedCanvas.height;
    }

    const drawable = { source: baseSource, width: baseW, height: baseH };

    const logoImg =
      options.watermark.logoDataUrl &&
      (options.watermark.contentMode === 'logo' ||
        options.watermark.contentMode === 'both')
        ? await loadImage(options.watermark.logoDataUrl).catch(() => null)
        : null;

    const { width: imgW, height: imgH, crop } = computeResizeDimensions(
      drawable.width,
      drawable.height,
      options.protection,
      options.targetMaxEdge
    );

    const borderPad = options.protection.addProofBorder
      ? Math.max(18, Math.round(Math.min(imgW, imgH) * 0.032))
      : 0;
    const cornerFontPx = Math.max(
      8,
      Math.round(
        clampScale(options.watermark.cornerFontSize, DEFAULT_CORNER_FONT_SIZE, 6, 60) *
          (Math.min(imgW, imgH) / 900)
      )
    );
    const footerExtra = options.protection.addProofBorder
      ? Math.max(30, Math.round(borderPad * 1.15), Math.round(cornerFontPx * 1.7))
      : 0;

    const outW = imgW + borderPad * 2;
    const outH = imgH + borderPad * 2 + footerExtra;

    canvas.width = outW;
    canvas.height = outH;

    const needsPixelRead =
      !options.skipWatermark &&
      options.protection.antiAiNoise &&
      options.protection.antiAiNoiseIntensity > 0;
    const ctx = canvas.getContext('2d', {
      willReadFrequently: needsPixelRead,
    });
    if (!ctx) return { width: outW, height: outH };

    ctx.clearRect(0, 0, outW, outH);

    // Proof border background
    if (borderPad > 0) {
      ctx.fillStyle = options.skipWatermark ? '#18181b' : '#0f0f11';
      ctx.fillRect(0, 0, outW, outH);
    }

    // Draw base image (EXIF stripped implicitly by canvas re-encoding)
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    let cropRect: { sx: number; sy: number; sw: number; sh: number } | null = null;
    if (crop) {
      // Center-crop cover so exact W×H photos never stretch or distort faces
      const srcRatio = drawable.width / drawable.height;
      const dstRatio = imgW / imgH;
      let sx = 0;
      let sy = 0;
      let sw = drawable.width;
      let sh = drawable.height;
      if (srcRatio > dstRatio) {
        sw = Math.round(drawable.height * dstRatio);
        sx = Math.round((drawable.width - sw) / 2);
      } else if (srcRatio < dstRatio) {
        sh = Math.round(drawable.width / dstRatio);
        sy = Math.round((drawable.height - sh) / 2);
      }
      cropRect = { sx, sy, sw, sh };
      ctx.drawImage(drawable.source, sx, sy, sw, sh, borderPad, borderPad, imgW, imgH);
    } else {
      ctx.drawImage(drawable.source, borderPad, borderPad, imgW, imgH);
    }

    if (options.skipWatermark) {
      return { width: outW, height: outH };
    }

    // Ultra-fast offline multi-face detection reusing the already-decoded bitmap (0 extra disk reads)
    let activeFaceZones: DetectedFaceZone[] | undefined;
    const useAutoFace =
      Boolean(options.watermark.avoidFaceEnabled) &&
      options.watermark.avoidFaceAutoDetect !== false;
    if (useAutoFace) {
      const faceKey =
        hasEdit && options.photoEdit
          ? `${photoSrc}#${options.photoEdit.rotation}_${options.photoEdit.flipX ? 1 : 0}_${options.photoEdit.crop.x.toFixed(2)}_${options.photoEdit.crop.y.toFixed(2)}_${options.photoEdit.crop.w.toFixed(2)}_${options.photoEdit.crop.h.toFixed(2)}`
          : photoSrc;
      const rawFaces =
        options.detectedFaces ??
        (await detectFacesFromDrawable(
          faceKey,
          drawable.source,
          drawable.width,
          drawable.height,
          { boostGroup: (options.watermark.avoidFaceMaxPeople ?? 2) > 2 }
        ));
      const mapped: DetectedFaceZone[] = cropRect
        ? rawFaces
            .map((z): DetectedFaceZone | null => {
              const nx = (z.x * drawable.width - cropRect!.sx) / cropRect!.sw;
              const ny = (z.y * drawable.height - cropRect!.sy) / cropRect!.sh;
              const nrx = (z.rx * drawable.width) / cropRect!.sw;
              const nry = (z.ry * drawable.height) / cropRect!.sh;
              if (nx + nrx < 0 || nx - nrx > 1 || ny + nry < 0 || ny - nry > 1) {
                return null;
              }
              return {
                x: nx,
                y: ny,
                rx: nrx,
                ry: nry,
                score: z.score,
                tiltRad: z.tiltRad,
              };
            })
            .filter((z): z is DetectedFaceZone => z !== null)
        : rawFaces;
      activeFaceZones = expandAndFilterFaceZones(
        mapped,
        options.watermark.avoidFaceMaxPeople ?? 2,
        options.watermark.avoidFacePadding ?? 1.28
      );
    }

    const wm = options.watermark;
    const prot = options.protection;
    const baseScale = Math.min(imgW, imgH) / 900;
    const fontSize = Math.max(11, Math.round(wm.fontSize * baseScale));
    const subFontSize = Math.max(
      8,
      Math.round(fontSize * clampScale(wm.subFontScale, DEFAULT_SUB_FONT_SCALE, 0.2, 1.2))
    );
    const trackingFontSize = Math.max(
      8,
      Math.round(
        fontSize * clampScale(wm.trackingFontScale, DEFAULT_TRACKING_FONT_SCALE, 0.2, 1.2)
      )
    );
    const fontStack = getWatermarkFontStack(wm.fontFamily);
    const italicPrefix = wm.fontItalic ? 'italic ' : '';
    const mainFont = `${italicPrefix}${wm.fontWeight === 'bold' ? '700' : '500'} ${fontSize}px ${fontStack}`;
    const line2FontSize = (isAlternateRow: boolean) =>
      isAlternateRow && trackingLine ? trackingFontSize : subFontSize;
    const line2Font = (isAlternateRow: boolean) =>
      `${italicPrefix}500 ${line2FontSize(isAlternateRow)}px ${fontStack}`;
    const letterSpacing = wm.letterSpacing * baseScale;
    const subLetterSpacing = Math.max(1, letterSpacing * 0.65);

    const mainText = wm.uppercase ? wm.text.toUpperCase() : wm.text;
    const subText = wm.uppercase ? wm.subtext.toUpperCase() : wm.subtext;
    const trackingLine =
      prot.clientTrackingEnabled && prot.clientTrackingText.trim()
        ? wm.uppercase
          ? prot.clientTrackingText.trim().toUpperCase()
          : prot.clientTrackingText.trim()
        : '';

    const showText =
      (wm.contentMode === 'text' || wm.contentMode === 'both') &&
      (mainText.trim().length > 0 || subText.trim().length > 0);
    const showLogo =
      Boolean(logoImg) &&
      (wm.contentMode === 'logo' || wm.contentMode === 'both');

    // Clip watermark layers strictly inside image area
    ctx.save();
    ctx.beginPath();
    ctx.rect(borderPad, borderPad, imgW, imgH);
    ctx.clip();

    const isExtremeAntiAi = prot.antiAiLevel === 'extreme';

    // 0. Fast Anti-AI adversarial RGB micro-perturbation (no per-pixel div/mod!)
    if (needsPixelRead) {
      try {
        const imageData = ctx.getImageData(borderPad, borderPad, imgW, imgH);
        const data = imageData.data;
        const amp = Math.max(1, Math.min(24, prot.antiAiNoiseIntensity));
        const scaleR = amp * (isExtremeAntiAi ? 1.65 : 1.45) * (1 / 255);
        const waveBias = amp * (isExtremeAntiAi ? 0.34 : 0.25);
        const chromaBias = isExtremeAntiAi ? amp * 0.22 : 0;
        let seed = 2166136261;
        for (let i = 0; i < options.photoCode.length; i++) {
          seed ^= options.photoCode.charCodeAt(i);
          seed = Math.imul(seed, 16777619);
        }
        if (seed === 0) seed = 2463534242;

        let idx = 0;
        for (let y = 0; y < imgH; y++) {
          const yMod = y & 3;
          const yMod8 = y & 7;
          const yParity = (y & 1) === 0 ? chromaBias : -chromaBias;
          for (let x = 0; x < imgW; x++, idx += 4) {
            seed ^= seed << 13;
            seed ^= seed >>> 17;
            seed ^= seed << 5;
            const n = ((seed & 255) - 127.5) * scaleR;
            const wave = ((x + yMod) & 3) === 0 ? waveBias : -waveBias;

            let r = data[idx] + n + wave;
            let g = data[idx + 1] - n * (isExtremeAntiAi ? 0.78 : 0.6);
            let b = data[idx + 2] + n * 0.85 - wave;

            if (isExtremeAntiAi) {
              const counterWave = ((x - yMod8) & 7) < 2 ? chromaBias : -chromaBias * 0.5;
              const edgeShift = ((x & 1) === 0 ? yParity : -yParity) * 0.65;
              r += counterWave + edgeShift;
              g -= counterWave * 0.55;
              b -= counterWave - edgeShift;
            }

            data[idx] = r < 0 ? 0 : r > 255 ? 255 : r;
            data[idx + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
            data[idx + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
          }
        }
        ctx.putImageData(imageData, borderPad, borderPad);
      } catch {
        // Ignore if canvas is tainted by cross-origin image
      }
    }

    // 1. Fast cached Anti-AI high-frequency micro-dot pattern (1 draw call!)
    if (prot.antiAiMicroDots) {
      const dotStep = Math.max(
        isExtremeAntiAi ? 8 : 10,
        Math.round((isExtremeAntiAi ? 10 : 14) * baseScale)
      );
      const dotAlpha = Math.max(
        0.035,
        Math.min(isExtremeAntiAi ? 0.22 : 0.16, prot.antiInpaintIntensity * (isExtremeAntiAi ? 1.35 : 1.25))
      );
      const tile = getMicroDotTile(dotStep, dotAlpha, isExtremeAntiAi);
      const pattern = ctx.createPattern(tile, 'repeat');
      if (pattern) {
        ctx.save();
        ctx.translate(borderPad, borderPad);
        ctx.fillStyle = pattern;
        ctx.fillRect(0, 0, imgW, imgH);
        ctx.restore();
      }
    }

  // 2. Optional subtle anti-AI-inpaint harmonic diagonal security mesh
  if (prot.antiInpaintGrid) {
    const gridAlpha = Math.max(0.018, Math.min(0.24, prot.antiInpaintIntensity));
    const step = Math.max(
      isExtremeAntiAi ? 14 : 18,
      Math.round((isExtremeAntiAi ? 20 : 28) * baseScale)
    );
    ctx.save();
    ctx.strokeStyle = isDarkColor(wm.color)
      ? `rgba(0,0,0,${gridAlpha})`
      : `rgba(255,255,255,${gridAlpha})`;
    ctx.lineWidth = Math.max(0.75, (isExtremeAntiAi ? 1.05 : 0.9) * baseScale);
    const diag = Math.hypot(imgW, imgH);
    ctx.translate(borderPad + imgW / 2, borderPad + imgH / 2);
    ctx.rotate((wm.angle * Math.PI) / 180);
    ctx.beginPath();
    for (let x = -diag; x <= diag; x += step) {
      ctx.moveTo(x, -diag);
      ctx.lineTo(x, diag);
    }
    ctx.stroke();

    // Faint counter lines for harder inpainting removal
    ctx.strokeStyle = isDarkColor(wm.color)
      ? `rgba(255,255,255,${gridAlpha * (isExtremeAntiAi ? 0.85 : 0.7)})`
      : `rgba(0,0,0,${gridAlpha * (isExtremeAntiAi ? 0.85 : 0.7)})`;
    ctx.beginPath();
    for (let y = -diag; y <= diag; y += isExtremeAntiAi ? step * 1.5 : step * 2) {
      ctx.moveTo(-diag, y);
      ctx.lineTo(diag, y);
    }
    ctx.stroke();

    // Extra third-angle harmonic mesh in extreme mode
    if (isExtremeAntiAi) {
      ctx.rotate((-wm.angle * Math.PI) / 180 + Math.PI / 4);
      ctx.strokeStyle = isDarkColor(wm.color)
        ? `rgba(0,0,0,${gridAlpha * 0.55})`
        : `rgba(255,255,255,${gridAlpha * 0.55})`;
      ctx.beginPath();
      const crossStep = Math.max(22, Math.round(step * 1.7));
      for (let x = -diag; x <= diag; x += crossStep) {
        ctx.moveTo(x, -diag);
        ctx.lineTo(x, diag);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // Helper that paints visible grid + diagonal watermark onto any target context
  const paintOverlayOnContext = (
    oCtx: CanvasRenderingContext2D,
    offX: number,
    offY: number,
    includeGrid: boolean
  ) => {
    if (includeGrid && wm.gridEnabled) {
      const gStep = Math.max(16, Math.round((wm.gridSpacing || 64) * baseScale));
      const gAlpha = Math.max(0.04, Math.min(0.85, wm.gridOpacity ?? 0.2));
      const gWidth = Math.max(0.5, (wm.gridLineWidth || 1) * baseScale);
      const hex = wm.gridColor || wm.color || '#FFFFFF';
      const cleanHex = hex.replace('#', '');
      const parsedNum = parseInt(
        cleanHex.length === 3
          ? cleanHex
              .split('')
              .map((c) => c + c)
              .join('')
          : cleanHex,
        16
      );
      const gr = Number.isFinite(parsedNum) ? (parsedNum >> 16) & 255 : 255;
      const gg = Number.isFinite(parsedNum) ? (parsedNum >> 8) & 255 : 255;
      const gb = Number.isFinite(parsedNum) ? parsedNum & 255 : 255;

      oCtx.save();
      oCtx.strokeStyle = `rgba(${gr},${gg},${gb},${gAlpha})`;
      oCtx.lineWidth = gWidth;
      oCtx.beginPath();

      if (wm.gridStyle === 'square') {
        const endX = offX + imgW;
        const endY = offY + imgH;
        for (let x = offX + gStep; x < endX; x += gStep) {
          oCtx.moveTo(x, offY);
          oCtx.lineTo(x, endY);
        }
        for (let y = offY + gStep; y < endY; y += gStep) {
          oCtx.moveTo(offX, y);
          oCtx.lineTo(endX, y);
        }
      } else {
        const diag = Math.hypot(imgW, imgH);
        oCtx.translate(offX + imgW / 2, offY + imgH / 2);
        oCtx.rotate((wm.angle * Math.PI) / 180);
        for (let x = -diag; x <= diag; x += gStep) {
          oCtx.moveTo(x, -diag);
          oCtx.lineTo(x, diag);
        }
        if (wm.gridStyle !== 'lines') {
          for (let y = -diag; y <= diag; y += gStep) {
            oCtx.moveTo(-diag, y);
            oCtx.lineTo(diag, y);
          }
        }
      }

      oCtx.stroke();
      oCtx.restore();
    }
  };

  // Draw visible grid directly when not masking face or when grid shouldn't be masked
  const maskGrid = Boolean(wm.avoidFaceEnabled && wm.avoidFaceApplyToGrid !== false);
  if (!maskGrid) {
    paintOverlayOnContext(ctx, borderPad, borderPad, true);
  }

  // Helper to stamp one watermark unit at (0, 0) in local coords
  const drawStampUnit = (
    scaleMultiplier: number,
    opacityValue: number,
    isAlternateRow: boolean
  ) => {
    ctx.save();
    ctx.scale(scaleMultiplier, scaleMultiplier);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const contrastIsLightText = !isDarkColor(wm.color);
    const fill = hexToRgba(wm.color, opacityValue);
    const useOutline = wm.useStroke || prot.antiAiDualPolarity;
    const dualStrength = isExtremeAntiAi ? 1.0 : 0.9;
    const strokeColor = contrastIsLightText
      ? `rgba(0, 0, 0, ${Math.min(0.82, opacityValue * (prot.antiAiDualPolarity ? dualStrength : 0.8))})`
      : `rgba(255, 255, 255, ${Math.min(0.82, opacityValue * (prot.antiAiDualPolarity ? dualStrength : 0.8))})`;

    if (wm.useShadow || prot.antiAiDualPolarity) {
      ctx.shadowColor = contrastIsLightText
        ? `rgba(0, 0, 0, ${Math.min(0.85, opacityValue * (isExtremeAntiAi ? 1.35 : 1.2))})`
        : `rgba(255, 255, 255, ${Math.min(0.8, opacityValue * (isExtremeAntiAi ? 1.1 : 0.95))})`;
      ctx.shadowBlur = Math.max(3, (isExtremeAntiAi ? 7 : 6) * baseScale);
      ctx.shadowOffsetX = prot.antiAiDualPolarity ? Math.max(0.8, (isExtremeAntiAi ? 1.2 : 1) * baseScale) : 0;
      ctx.shadowOffsetY = Math.max(1, 1.5 * baseScale);
    } else {
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
    }

    ctx.fillStyle = fill;
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = Math.max(
      1,
      fontSize * (isExtremeAntiAi && prot.antiAiDualPolarity ? 0.072 : prot.antiAiDualPolarity ? 0.055 : 0.045)
    );

    const activeLogoW = showLogo && logoImg ? fontSize * 2.2 * wm.logoScale : 0;
    const activeLogoH =
      showLogo && logoImg
        ? (logoImg.naturalHeight / Math.max(1, logoImg.naturalWidth)) *
          activeLogoW
        : 0;

    let totalBlockH = 0;
    if (showLogo) totalBlockH += activeLogoH + (showText ? fontSize * 0.28 : 0);
    if (showText) {
      if (mainText.trim()) totalBlockH += fontSize;
      const line2 = isAlternateRow && trackingLine ? trackingLine : subText;
      if (line2.trim()) totalBlockH += line2FontSize(isAlternateRow) * 1.45;
    }

    let curY = -totalBlockH / 2;

    if (showLogo && logoImg) {
      ctx.save();
      ctx.globalAlpha = opacityValue;
      ctx.drawImage(
        logoImg,
        -activeLogoW / 2,
        curY,
        activeLogoW,
        activeLogoH
      );
      ctx.restore();
      curY += activeLogoH + (showText ? fontSize * 0.28 : 0);
    }

    if (showText) {
      const line2 = isAlternateRow && trackingLine ? trackingLine : subText;
      if (mainText.trim()) {
        ctx.font = mainFont;
        drawSpacedText(
          ctx,
          mainText,
          0,
          curY + fontSize / 2,
          letterSpacing,
          useOutline
        );
        curY += fontSize * 1.12;
      }
      if (line2.trim()) {
        const l2Size = line2FontSize(isAlternateRow);
        ctx.font = line2Font(isAlternateRow);
        ctx.lineWidth = Math.max(0.75, l2Size * 0.05);
        drawSpacedText(
          ctx,
          line2,
          0,
          curY + l2Size * 0.55,
          subLetterSpacing,
          useOutline
        );
      }
    }

    ctx.restore();
  };

  // Compute stamp bounding metrics for spacing
  ctx.font = mainFont;
  const mainW = showText ? measureSpacedText(ctx, mainText || 'WATERMARK', letterSpacing) : 0;
  ctx.font = line2Font(false);
  const subOnlyW = showText ? measureSpacedText(ctx, subText, subLetterSpacing) : 0;
  ctx.font = line2Font(true);
  const trackingW =
    showText && trackingLine ? measureSpacedText(ctx, trackingLine, subLetterSpacing) : 0;
  const subW = Math.max(subOnlyW, trackingW);
  const maxLine2Size = Math.max(subFontSize, trackingLine ? trackingFontSize : 0);
  const logoW = showLogo && logoImg ? fontSize * 2.2 * wm.logoScale : 0;
  const logoH =
    showLogo && logoImg
      ? (logoImg.naturalHeight / Math.max(1, logoImg.naturalWidth)) * logoW
      : 0;

  const stampW = Math.max(fontSize * 4.5, mainW, subW, logoW);
  const stampH = Math.max(
    fontSize * 2.2,
    logoH + fontSize * 1.6,
    (showLogo ? logoH + fontSize * 0.28 : 0) + fontSize * 1.12 + maxLine2Size * 1.45
  );

  const stepX = Math.max(stampW * 1.05, stampW * wm.spacingX);
  const stepY = Math.max(stampH * 1.15, stampH * wm.spacingY * 1.15);

  const renderDiagonalLayer = (
    angleDeg: number,
    opacityMult: number,
    staggered: boolean,
    scaleMult: number
  ) => {
    ctx.save();
    ctx.translate(borderPad + imgW / 2, borderPad + imgH / 2);
    ctx.rotate((angleDeg * Math.PI) / 180);

    const diag = Math.hypot(imgW, imgH) * 0.72;
    const cols = Math.ceil((diag * 2) / stepX) + 2;
    const rows = Math.ceil((diag * 2) / stepY) + 2;

    for (let r = -rows; r <= rows; r++) {
      const y = r * stepY;
      const offsetX = staggered && Math.abs(r) % 2 === 1 ? stepX * 0.5 : 0;
      const isAlt = Math.abs(r) % 2 === 1;
      for (let c = -cols; c <= cols; c++) {
        const x = c * stepX + offsetX;
        if (Math.abs(x) > diag + stepX || Math.abs(y) > diag + stepY) continue;
        ctx.save();
        ctx.translate(x, y);
        drawStampUnit(scaleMult, wm.opacity * opacityMult, isAlt);
        ctx.restore();
      }
    }
    ctx.restore();
  };

  const drawStampsOnto = (
    targetCtx: CanvasRenderingContext2D,
    offX: number,
    offY: number
  ) => {
    const prevDraw = (
      scaleMultiplier: number,
      opacityValue: number,
      isAlternateRow: boolean
    ) => {
      targetCtx.save();
      targetCtx.scale(scaleMultiplier, scaleMultiplier);
      targetCtx.textAlign = 'center';
      targetCtx.textBaseline = 'middle';

      const contrastIsLightText = !isDarkColor(wm.color);
      const fill = hexToRgba(wm.color, opacityValue);
      const useOutline = wm.useStroke || prot.antiAiDualPolarity;
      const dualStrength = isExtremeAntiAi ? 1.0 : 0.9;
      const strokeColor = contrastIsLightText
        ? `rgba(0, 0, 0, ${Math.min(0.82, opacityValue * (prot.antiAiDualPolarity ? dualStrength : 0.8))})`
        : `rgba(255, 255, 255, ${Math.min(0.82, opacityValue * (prot.antiAiDualPolarity ? dualStrength : 0.8))})`;

      if (wm.useShadow || prot.antiAiDualPolarity) {
        targetCtx.shadowColor = contrastIsLightText
          ? `rgba(0, 0, 0, ${Math.min(0.85, opacityValue * (isExtremeAntiAi ? 1.35 : 1.2))})`
          : `rgba(255, 255, 255, ${Math.min(0.8, opacityValue * (isExtremeAntiAi ? 1.1 : 0.95))})`;
        targetCtx.shadowBlur = Math.max(3, (isExtremeAntiAi ? 7 : 6) * baseScale);
        targetCtx.shadowOffsetX = prot.antiAiDualPolarity ? Math.max(0.8, (isExtremeAntiAi ? 1.2 : 1) * baseScale) : 0;
        targetCtx.shadowOffsetY = Math.max(1, 1.5 * baseScale);
      } else {
        targetCtx.shadowColor = 'transparent';
        targetCtx.shadowBlur = 0;
      }

      targetCtx.fillStyle = fill;
      targetCtx.strokeStyle = strokeColor;
      targetCtx.lineWidth = Math.max(
        1,
        fontSize * (isExtremeAntiAi && prot.antiAiDualPolarity ? 0.072 : prot.antiAiDualPolarity ? 0.055 : 0.045)
      );

      const activeLogoW = showLogo && logoImg ? fontSize * 2.2 * wm.logoScale : 0;
      const activeLogoH =
        showLogo && logoImg
          ? (logoImg.naturalHeight / Math.max(1, logoImg.naturalWidth)) * activeLogoW
          : 0;

      let totalBlockH = 0;
      if (showLogo) totalBlockH += activeLogoH + (showText ? fontSize * 0.28 : 0);
      if (showText) {
        if (mainText.trim()) totalBlockH += fontSize;
        const line2 = isAlternateRow && trackingLine ? trackingLine : subText;
        if (line2.trim()) totalBlockH += line2FontSize(isAlternateRow) * 1.45;
      }

      let curY = -totalBlockH / 2;

      if (showLogo && logoImg) {
        targetCtx.save();
        targetCtx.globalAlpha = opacityValue;
        targetCtx.drawImage(logoImg, -activeLogoW / 2, curY, activeLogoW, activeLogoH);
        targetCtx.restore();
        curY += activeLogoH + (showText ? fontSize * 0.28 : 0);
      }

      if (showText) {
        const line2 = isAlternateRow && trackingLine ? trackingLine : subText;
        if (mainText.trim()) {
          targetCtx.font = mainFont;
          drawSpacedText(targetCtx, mainText, 0, curY + fontSize / 2, letterSpacing, useOutline);
          curY += fontSize * 1.12;
        }
        if (line2.trim()) {
          const l2Size = line2FontSize(isAlternateRow);
          targetCtx.font = line2Font(isAlternateRow);
          targetCtx.lineWidth = Math.max(0.75, l2Size * 0.05);
          drawSpacedText(targetCtx, line2, 0, curY + l2Size * 0.55, subLetterSpacing, useOutline);
        }
      }

      targetCtx.restore();
    };

    const layer = (
      angleDeg: number,
      opacityMult: number,
      staggered: boolean,
      scaleMult: number
    ) => {
      targetCtx.save();
      targetCtx.translate(offX + imgW / 2, offY + imgH / 2);
      targetCtx.rotate((angleDeg * Math.PI) / 180);

      const diag = Math.hypot(imgW, imgH) * 0.72;
      const cols = Math.ceil((diag * 2) / stepX) + 2;
      const rows = Math.ceil((diag * 2) / stepY) + 2;

      for (let r = -rows; r <= rows; r++) {
        const y = r * stepY;
        const offsetX = staggered && Math.abs(r) % 2 === 1 ? stepX * 0.5 : 0;
        const isAlt = Math.abs(r) % 2 === 1;
        for (let c = -cols; c <= cols; c++) {
          const x = c * stepX + offsetX;
          if (Math.abs(x) > diag + stepX || Math.abs(y) > diag + stepY) continue;
          targetCtx.save();
          targetCtx.translate(x, y);
          prevDraw(scaleMult, wm.opacity * opacityMult, isAlt);
          targetCtx.restore();
        }
      }
      targetCtx.restore();
    };

    if (showText || showLogo) {
      if (wm.pattern === 'tile') {
        layer(wm.angle, 1, false, 1);
      } else if (wm.pattern === 'stagger') {
        layer(wm.angle, 1, true, 1);
      } else if (wm.pattern === 'crosshatch') {
        layer(wm.angle, 0.85, true, 0.92);
        layer(-wm.angle, 0.55, false, 0.82);
      } else if (wm.pattern === 'center_tile') {
        layer(wm.angle, 0.58, true, 0.82);
        targetCtx.save();
        targetCtx.translate(offX + imgW / 2, offY + imgH / 2);
        targetCtx.rotate((wm.angle * Math.PI) / 180);
        prevDraw(1.72, Math.min(0.92, wm.opacity * 1.4), false);
        targetCtx.restore();
      }
    }
  };

  if (wm.avoidFaceEnabled && (showText || showLogo || maskGrid)) {
    const manualZone: DetectedFaceZone = {
      x: Math.max(0, Math.min(1, wm.avoidFaceX ?? 0.5)),
      y: Math.max(0, Math.min(1, wm.avoidFaceY ?? 0.42)),
      rx: Math.max(0.06, Math.min(0.48, wm.avoidFaceRadiusX ?? 0.19)),
      ry: Math.max(0.06, Math.min(0.48, wm.avoidFaceRadiusY ?? 0.14)),
    };
    const zonesToMask: DetectedFaceZone[] = useAutoFace
      ? activeFaceZones && activeFaceZones.length > 0
        ? activeFaceZones
        : wm.avoidFaceFallbackManual
          ? [manualZone]
          : []
      : [manualZone];

    if (zonesToMask.length > 0) {
      const overlayCanvas = acquireExportCanvas();
      try {
        overlayCanvas.width = imgW;
        overlayCanvas.height = imgH;
        const oCtx = overlayCanvas.getContext('2d');
        if (oCtx) {
          oCtx.clearRect(0, 0, imgW, imgH);
          if (maskGrid) {
            paintOverlayOnContext(oCtx, 0, 0, true);
          }
          drawStampsOnto(oCtx, 0, 0);

          const strength = Math.max(0.2, Math.min(1, wm.avoidFaceClearStrength ?? 0.96));
          const feather = Math.max(0.08, Math.min(0.92, wm.avoidFaceFeather ?? 0.55));
          const innerStop = Math.max(0.05, 1 - feather);

          // Smooth tilted elliptical cutout for EVERY detected face (up to 12 people)
          oCtx.globalCompositeOperation = 'destination-out';
          for (const zone of zonesToMask) {
            const cx = Math.max(0, Math.min(1, zone.x)) * imgW;
            const cy = Math.max(0, Math.min(1, zone.y)) * imgH;
            const rx = Math.max(12, Math.max(0.04, Math.min(0.48, zone.rx)) * imgW);
            const ry = Math.max(12, Math.max(0.04, Math.min(0.48, zone.ry)) * imgH);

            oCtx.save();
            oCtx.translate(cx, cy);
            if (zone.tiltRad) {
              oCtx.rotate(zone.tiltRad);
            }
            oCtx.scale(rx, ry);
            const midStop = innerStop + (1 - innerStop) * 0.48;
            const outerStop = innerStop + (1 - innerStop) * 0.8;
            const maskGrad = oCtx.createRadialGradient(0, 0, 0, 0, 0, 1);
            maskGrad.addColorStop(0, `rgba(0,0,0,${strength})`);
            maskGrad.addColorStop(innerStop, `rgba(0,0,0,${strength})`);
            maskGrad.addColorStop(midStop, `rgba(0,0,0,${strength * 0.56})`);
            maskGrad.addColorStop(outerStop, `rgba(0,0,0,${strength * 0.16})`);
            maskGrad.addColorStop(1, 'rgba(0,0,0,0)');
            oCtx.fillStyle = maskGrad;
            oCtx.beginPath();
            oCtx.arc(0, 0, 1, 0, Math.PI * 2);
            oCtx.fill();
            oCtx.restore();
          }
          oCtx.globalCompositeOperation = 'source-over';

          ctx.drawImage(overlayCanvas, borderPad, borderPad);
        }
      } finally {
        releaseExportCanvas(overlayCanvas);
      }
    } else {
      if (maskGrid) {
        paintOverlayOnContext(ctx, borderPad, borderPad, true);
      }
      drawStampsOnto(ctx, borderPad, borderPad);
    }
  } else {
    void drawStampUnit;
    void renderDiagonalLayer;
    drawStampsOnto(ctx, borderPad, borderPad);
  }

  // 2. Subtle inner corner stamps (when proof border is off)
  if (borderPad === 0 && (wm.showCornerStamp || wm.showPhotoCode)) {
    const stampFont = cornerFontPx;
    const stripH = Math.max(24, Math.round(32 * baseScale), Math.round(stampFont * 2.4));
    const grad = ctx.createLinearGradient(0, imgH - stripH * 1.9, 0, imgH);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.56)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, imgH - stripH * 1.9, imgW, stripH * 1.9);

    const padX = Math.max(12, Math.round(18 * baseScale));
    const padY = Math.max(10, Math.round(14 * baseScale));

    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 4;
    ctx.fillStyle = 'rgba(244, 243, 239, 0.92)';
    ctx.textBaseline = 'bottom';

    if (wm.showCornerStamp && wm.cornerText.trim()) {
      ctx.font = `${italicPrefix}500 ${stampFont}px ${fontStack}`;
      ctx.textAlign = 'left';
      ctx.fillText(wm.cornerText.trim(), padX, imgH - padY);
    }
    if (wm.showPhotoCode && options.photoCode) {
      ctx.font = `600 ${stampFont}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'right';
      const maxCodeW = Math.max(80, Math.round(imgW * 0.58));
      ctx.fillText(options.photoCode, imgW - padX, imgH - padY, maxCodeW);
    }
  }

  ctx.restore();

  // 3. Proof border footer metadata
  if (borderPad > 0) {
    const footerFont = cornerFontPx;
    const footerY = imgH + borderPad + footerExtra * 0.55;
    ctx.fillStyle = 'rgba(244, 243, 239, 0.78)';
    ctx.textBaseline = 'middle';

    if (wm.showCornerStamp && wm.cornerText.trim()) {
      ctx.font = `${italicPrefix}500 ${footerFont}px ${fontStack}`;
      ctx.textAlign = 'left';
      ctx.fillText(wm.cornerText.trim(), borderPad, footerY);
    }
    if (wm.showPhotoCode && options.photoCode) {
      ctx.font = `600 ${footerFont}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'right';
      ctx.fillStyle = '#E5A93B';
      const maxCodeW = Math.max(80, Math.round(outW * 0.58));
      ctx.fillText(options.photoCode, outW - borderPad, footerY, maxCodeW);
    }
  }

    return { width: outW, height: outH, detectedFaces: activeFaceZones };
  } finally {
    if (editedCanvas) releaseExportCanvas(editedCanvas);
    rawDrawable.close();
  }
}

export function getOriginalPhotoCode(
  fileName?: string | null,
  fallbackCode?: string
): string {
  const raw = (fileName || '').trim();
  if (!raw) return fallbackCode || '';
  const baseName = raw.split(/[\\/]/).pop()?.trim() || raw;
  const stripped = baseName.replace(/\.[^./\\]+$/, '').trim();
  return stripped || fallbackCode || '';
}

export function inferFormatFromFileName(fileName: string): ExportFormat {
  const lower = (fileName || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

export async function exportPhotoBlob(
  photo: PhotoItem,
  watermark: WatermarkConfig,
  protection: ProtectionConfig,
  options?: { overrideFormat?: ExportFormat; skipWatermark?: boolean }
): Promise<{ blob: Blob; width: number; height: number; ext: string }> {
  const canvas = acquireExportCanvas();
  try {
    const { width, height } = await renderProtectedCanvas(canvas, photo.src, {
      watermark,
      protection,
      photoCode: getOriginalPhotoCode(photo.name, photo.code),
      photoEdit: photo.edit,
      skipWatermark: options?.skipWatermark,
    });

    const format: ExportFormat = options?.overrideFormat ?? protection.format;
    const quality =
      format === 'image/png'
        ? undefined
        : protection.compressEnabled === false
          ? 0.95
          : protection.quality;

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => {
          if (b) resolve(b);
          else reject(new Error('Không thể xuất ảnh từ canvas'));
        },
        format,
        quality
      );
    });

    const ext =
      format === 'image/webp' ? 'webp' : format === 'image/png' ? 'png' : 'jpg';
    return { blob, width, height, ext };
  } finally {
    releaseExportCanvas(canvas);
  }
}

export async function exportPhotoDataUrl(
  photo: PhotoItem,
  watermark: WatermarkConfig,
  protection: ProtectionConfig,
  overrideMaxEdge?: number
): Promise<string> {
  const canvas = document.createElement('canvas');
  await renderProtectedCanvas(canvas, photo.src, {
    watermark,
    protection,
    photoCode: getOriginalPhotoCode(photo.name, photo.code),
    targetMaxEdge: overrideMaxEdge ?? protection.maxEdge,
    photoEdit: photo.edit,
  });
  const format: ExportFormat =
    protection.format === 'image/png' ? 'image/jpeg' : protection.format;
  return canvas.toDataURL(format, Math.min(0.84, protection.quality));
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function estimateOutputBytesQuick(
  photo: PhotoItem,
  protection: ProtectionConfig,
  overrideFormat?: ExportFormat
): { estimatedBytes: number; estWidth: number; estHeight: number } {
  const format: ExportFormat = overrideFormat ?? protection.format;
  const quality =
    format === 'image/png'
      ? 1
      : protection.compressEnabled === false
        ? 0.95
        : protection.quality;

  const hasDims = photo.width > 0 && photo.height > 0;
  const out = hasDims
    ? computeResizeDimensions(photo.width, photo.height, protection)
    : { width: 0, height: 0, crop: false };

  let estimatedBytes = photo.originalSizeBytes || 0;

  if (hasDims && out.width > 0 && out.height > 0) {
    const pixels = out.width * out.height;
    // Approximate bits-per-pixel by codec & quality
    let bpp = 0.72;
    if (format === 'image/png') {
      bpp = 3.8;
    } else if (format === 'image/webp') {
      bpp = 0.14 + Math.pow(quality, 2.4) * 1.15;
    } else {
      // JPEG
      bpp = 0.22 + Math.pow(quality, 2.2) * 1.85;
    }
    if (protection.antiAiNoise) {
      bpp *= 1 + Math.min(0.62, (protection.antiAiNoiseIntensity || 0) * 0.032);
    }
    estimatedBytes = Math.max(8 * 1024, Math.round((pixels * bpp) / 8));
  } else if (estimatedBytes > 0) {
    // Fallback when photo natural dimensions haven't been decoded yet
    let areaScale = 1;
    if (protection.resizeEnabled !== false) {
      const mode = protection.resizeMode || 'maxEdge';
      if (mode === 'percent') {
        const pct = Math.max(0.1, Math.min(1, (protection.resizePercent || 100) / 100));
        areaScale = pct * pct;
      } else if (mode === 'exact') {
        const approxPixels = (protection.resizeWidth || 1200) * (protection.resizeHeight || 1200);
        areaScale = Math.max(0.05, Math.min(1.5, approxPixels / (4000 * 3000)));
      } else {
        const edge =
          mode === 'width'
            ? protection.resizeWidth
            : mode === 'height'
              ? protection.resizeHeight
              : protection.maxEdge;
        if (edge > 0) {
          areaScale = Math.max(0.04, Math.min(1, Math.pow(edge / 4000, 2)));
        }
      }
    }
    let codecFactor = 1;
    if (format === 'image/png') codecFactor = 2.4;
    else if (format === 'image/webp') codecFactor = 0.45 + quality * 0.45;
    else codecFactor = 0.35 + Math.pow(quality, 1.8) * 0.85;
    if (protection.antiAiNoise) {
      codecFactor *= protection.antiAiLevel === 'extreme' ? 1.32 : 1.18;
    }
    estimatedBytes = Math.max(10 * 1024, Math.round(estimatedBytes * areaScale * codecFactor));
  }

  return {
    estimatedBytes,
    estWidth: out.width,
    estHeight: out.height,
  };
}

export async function sha256Hex(input: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function buildExportFileName(
  photo: PhotoItem,
  ext: string,
  options?: { preserveOriginalName?: boolean; keepOriginalExt?: boolean }
): string {
  if (options?.preserveOriginalName) {
    const cleaned = (photo.name || `${photo.code}.${ext}`)
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .trim();
    if (options.keepOriginalExt && /\.(jpe?g|png|webp)$/i.test(cleaned)) {
      return cleaned;
    }
    const baseUnicode = cleaned.replace(/\.[^.]+$/, '').trim() || photo.code;
    return `${baseUnicode}.${ext}`;
  }

  const base = photo.name
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${photo.code}_${base || 'anh'}.${ext}`;
}
