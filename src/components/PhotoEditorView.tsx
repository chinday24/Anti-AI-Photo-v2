import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bandage,
  Check,
  ChevronDown,
  CloudUpload,
  CopyCheck,
  Crop,
  Droplet,
  Eye,
  FlipHorizontal2,
  FolderArchive,
  FolderUp,
  HardDriveDownload,
  Plus,
  Redo2,
  RotateCcw,
  RotateCw,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Wand2,
  Sun,
  Contrast,
  SunMedium,
  Moon,
  Circle,
  CircleDot,
  Thermometer,
  Pipette,
  Sparkle,
  Droplets,
  Focus,
  Aperture,
  Palette,
  Lightbulb,
  ScanEye,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { detectFacesFromDrawable } from '../services/faceDetector';
import { attachLipMasks } from '../services/faceMeshLips';
import type { IncomingPhotoFile } from './Filmstrip';
import type {
  ColorAdjustments,
  DetectedFaceZone,
  PhotoCropRect,
  PhotoEditConfig,
  PhotoItem,
  RetouchBrushTool,
  RetouchStroke,
  WhiteBalanceMode,
} from '../types/studio';
import {
  autoAnalyzePhotoColor,
  autoDetectPhotoBorderCrop,
  autoDetectPhotoSpots,
  renderEditedToCanvas,
} from '../utils/photoEditEngine';
import {
  applyAspectRatioToCrop,
  clampCropRect,
  clonePhotoEdit,
  COLOR_PRESETS,
  CROP_ASPECT_PRESETS,
  DEFAULT_COLOR_ADJUSTMENTS,
  DEFAULT_PHOTO_EDIT,
  FULL_CROP,
  getEditedOutputDimensions,
  getOrientedDimensions,
  hasActivePhotoEdit,
  isCropModified,
  LIP_COLOR_SWATCHES,
  WHITE_BALANCE_OPTIONS,
} from '../utils/photoEditLogic';
import { CustomColorPresets } from './CustomColorPresets';
import { Thumbnail } from './Thumbnail';
import { getPersonMask } from '../services/personSegmenter';
import { TOOL_KEYS, isToolActive, resetTool, restoreTool, type ToolKey } from '../utils/toolReset';
import {
  type AiInpaintState,
  editHasAiStrokes,
  ensureAiPatch,
  getAiInpaintState,
  getCachedAiPatch,
  preloadAiInpainter,
  subscribeAiInpaintState,
} from '../services/lamaInpainter';

export type EditorTool = 'crop' | 'color' | 'wrinkle' | 'lip' | 'heal';

interface PhotoEditorViewProps {
  photo: PhotoItem | null;
  allPhotos: PhotoItem[];
  includeWatermark: boolean;
  exportBusy?: boolean;
  onChangeIncludeWatermark: (value: boolean) => void;
  onSelectPhoto: (id: string) => void;
  onToggleSelectExport: (id: string) => void;
  onSelectAllExport: (selected: boolean) => void;
  onUpdateEdit: (photoId: string, edit: PhotoEditConfig | undefined) => void;
  onBatchApplyColor: (color: ColorAdjustments, targetIds: string[]) => void;
  /**
   * Copy some edit settings (as they are on the current photo) to other photos.
   * With `strokeTools`, the targets' brush strokes of those tools are replaced by `patch.strokes`.
   */
  onBatchApplyEditPatch: (
    patch: Partial<PhotoEditConfig>,
    targetIds: string[],
    message: string,
    strokeTools?: RetouchBrushTool[]
  ) => void;
  onBatchAutoTrim: (
    tolerance: number,
    marginPct: number,
    targetIds: string[],
    onProgress?: (done: number, total: number) => void
  ) => Promise<void>;
  onBatchAutoColor: (
    targetIds: string[],
    onProgress?: (done: number, total: number) => void
  ) => Promise<void>;
  onBatchAutoEnhanceAll: (
    tolerance: number,
    marginPct: number,
    targetIds: string[],
    onProgress?: (done: number, total: number) => void
  ) => Promise<void>;
  onBatchAutoSpots: (
    sensitivity: number,
    includeBackdropDust: boolean,
    targetIds: string[],
    onProgress?: (done: number, total: number) => void
  ) => Promise<void>;
  onBatchAutoClothes: (
    strength: number,
    targetIds: string[],
    onProgress?: (done: number, total: number) => void
  ) => Promise<void> | void;
  onBatchAutoWrinkle: (
    strength: number,
    tolerance: number,
    targetIds: string[],
    onProgress?: (done: number, total: number) => void
  ) => Promise<void>;
  onBatchAutoLip: (
    color: string,
    opacity: number,
    gloss: number,
    targetIds: string[],
    onProgress?: (done: number, total: number) => void
  ) => Promise<void>;
  onOpenLocalSave: () => void;
  onQuickDownloadZip: () => void;
  onQuickExportDrive: () => void;
  onGoToWatermark: () => void;
  onAddFiles: (files: FileList | File[] | IncomingPhotoFile[]) => void;
  onPickFolderDirect?: () => void;
  onNotify: (msg: string, kind?: 'info' | 'success' | 'warn') => void;
}

const PREVIEW_MAX_EDGE = 1200;

const TOOLS: Array<{
  id: EditorTool;
  label: string;
  short: string;
  hint: string;
  key: string;
  icon: typeof Crop;
}> = [
  { id: 'crop', label: 'Cắt & Auto-Cut', short: 'Cắt viền', hint: 'C', key: 'c', icon: Crop },
  { id: 'color', label: 'Chỉnh màu', short: 'Màu sắc', hint: 'M', key: 'm', icon: SlidersHorizontal },
  { id: 'wrinkle', label: 'Xoá nhăn phông', short: 'Xoá nhăn', hint: 'W', key: 'w', icon: Sparkles },
  { id: 'lip', label: 'Tô môi tự nhiên', short: 'Tô môi', hint: 'L', key: 'l', icon: Droplet },
  { id: 'heal', label: 'Xoá vết & mụn', short: 'Xoá vết', hint: 'H', key: 'h', icon: Bandage },
];

/** "Apply these settings to the N selected photos" button, the same in every tab. */
function ApplyToSelectedButton({
  count,
  label,
  disabled,
  onClick,
  testId,
}: {
  count: number;
  label: string;
  disabled?: boolean;
  onClick: () => void;
  testId?: string;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      disabled={disabled || count === 0}
      onClick={onClick}
      title={count === 0 ? 'Chọn ảnh ở dải dưới trước' : undefined}
      className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-lg bg-[#E5A93B]/15 hover:bg-[#E5A93B]/25 border border-[#E5A93B]/40 text-xs font-semibold text-[#F6D58E] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
    >
      <CopyCheck className="w-3.5 h-3.5" />
      <span>
        {label} cho {count} ảnh đã chọn
      </span>
    </button>
  );
}

type DragHandle =
  | 'move'
  | 'nw'
  | 'ne'
  | 'sw'
  | 'se'
  | 'n'
  | 's'
  | 'w'
  | 'e';

export function PhotoEditorView({
  photo,
  allPhotos,
  includeWatermark,
  exportBusy = false,
  onChangeIncludeWatermark,
  onSelectPhoto,
  onToggleSelectExport,
  onSelectAllExport,
  onUpdateEdit,
  onBatchApplyColor,
  onBatchApplyEditPatch,
  onBatchAutoTrim,
  onBatchAutoColor,
  onBatchAutoEnhanceAll,
  onBatchAutoSpots,
  onBatchAutoWrinkle,
  onBatchAutoClothes,
  onBatchAutoLip,
  onOpenLocalSave,
  onQuickDownloadZip,
  onQuickExportDrive,
  onGoToWatermark,
  onAddFiles,
  onPickFolderDirect,
  onNotify,
}: PhotoEditorViewProps) {
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const el = folderInputRef.current;
    if (!el) return;
    el.setAttribute('webkitdirectory', '');
    el.setAttribute('directory', '');
  });
  const handleFolderInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const mapped: IncomingPhotoFile[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const rawRel = (f as File & { webkitRelativePath?: string }).webkitRelativePath;
      if (rawRel) {
        const parts = rawRel.split('/').filter(Boolean);
        mapped.push({
          file: f,
          relativeFolder: parts.length > 2 ? parts.slice(1, -1).join('/') : '',
          rootFolderName: parts.length > 1 ? parts[0] : undefined,
        });
      } else {
        mapped.push({ file: f });
      }
    }
    onAddFiles(mapped);
    e.target.value = '';
  };
  const pickFolder = () => {
    if (onPickFolderDirect) onPickFolderDirect();
    else folderInputRef.current?.click();
  };
  const [tool, setTool] = useState<EditorTool>('crop');
  const [showOriginal, setShowOriginal] = useState(false);
  const [autoTrimTolerance, setAutoTrimTolerance] = useState(28);
  const [autoTrimMargin, setAutoTrimMargin] = useState(0);
  const [aspectId, setAspectId] = useState('free');
  const [autoTrimBusy, setAutoTrimBusy] = useState(false);
  const [autoColorBusy, setAutoColorBusy] = useState(false);
  const [autoSpotBusy, setAutoSpotBusy] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{
    label: string;
    done: number;
    total: number;
  } | null>(null);

  // Brush & auto retouch settings
  const [healRadius, setHealRadius] = useState(0.022);
  const [healStrength, setHealStrength] = useState(0.92);
  const [autoSpotSensitivity, setAutoSpotSensitivity] = useState(55);
  const [autoSpotBackdropDust, setAutoSpotBackdropDust] = useState(false);
  const [colorSectionOpen, setColorSectionOpen] = useState(true);
  const [wrinkleRadius, setWrinkleRadius] = useState(0.065);
  const [wrinkleStrength, setWrinkleStrength] = useState(0.76);
  const [wrinkleTolerance, setWrinkleTolerance] = useState(38);
  const [lipColor, setLipColor] = useState('#C8233C');
  const [lipRadius, setLipRadius] = useState(0.018);
  const [lipOpacity, setLipOpacity] = useState(0.55);
  const [lipGloss, setLipGloss] = useState(0.28);
  // "Xoá bằng AI" brush (LaMa on the GPU), under Auto xoá nhăn; off = classic wrinkle brush
  const [wrinkleAiBrush, setWrinkleAiBrush] = useState(false);
  const [aiEraseRadius, setAiEraseRadius] = useState(0.03);
  const [aiState, setAiState] = useState<AiInpaintState>(getAiInpaintState());
  useEffect(() => subscribeAiInpaintState(setAiState), []);
  useEffect(() => {
    if (tool === 'heal' || (tool === 'wrinkle' && wrinkleAiBrush)) preloadAiInpainter();
  }, [tool, wrinkleAiBrush]);

  // Undo / Redo per current photo
  const [undoStack, setUndoStack] = useState<PhotoEditConfig[]>([]);
  const [redoStack, setRedoStack] = useState<PhotoEditConfig[]>([]);
  const prevPhotoIdRef = useRef<string | null>(null);

  // Image & canvas state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageWrapRef = useRef<HTMLDivElement | null>(null);
  // Real available size of the preview area, so the photo never overflows
  const [stageBox, setStageBox] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = stageWrapRef.current;
    if (!el) return;
    const update = () => setStageBox({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [photo?.id]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const loadedImgRef = useRef<{
    src: string;
    img: HTMLImageElement;
    faces?: DetectedFaceZone[];
    personMask?: HTMLCanvasElement | null;
  } | null>(null);
  const [imgVersion, setImgVersion] = useState(0);
  const shownAiPatchRef = useRef<ReturnType<typeof getCachedAiPatch>>(null);
  const [canvasRect, setCanvasRect] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(null);

  // Preview zoom & pan (view only, never changes the photo)
  const zoomWrapRef = useRef<HTMLDivElement | null>(null);
  const panDragRef = useRef<{ x: number; y: number } | null>(null);
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 });
  const zoom = view.zoom;
  const previewEdge = zoom > 1.5 ? PREVIEW_MAX_EDGE * 2 : PREVIEW_MAX_EDGE;

  const clampView = useCallback((zoomValue: number, x: number, y: number) => {
    const z = Math.max(1, Math.min(8, zoomValue));
    const el = zoomWrapRef.current;
    const limX = el ? (el.offsetWidth * (z - 1)) / 2 : 0;
    const limY = el ? (el.offsetHeight * (z - 1)) / 2 : 0;
    return {
      zoom: z,
      x: Math.max(-limX, Math.min(limX, x)),
      y: Math.max(-limY, Math.min(limY, y)),
    };
  }, []);

  /** Zoom by `factor`, keeping the point (px, py) from the stage centre in place. */
  const zoomBy = useCallback(
    (factor: number, px = 0, py = 0) => {
      setView((v) => {
        const z = Math.max(1, Math.min(8, v.zoom * factor));
        const k = z / v.zoom;
        return clampView(z, px - (px - v.x) * k, py - (py - v.y) * k);
      });
    },
    [clampView]
  );

  useEffect(() => {
    setView({ zoom: 1, x: 0, y: 0 });
  }, [photo?.id]);

  useEffect(() => {
    const el = stageWrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomBy(
        e.deltaY < 0 ? 1.2 : 1 / 1.2,
        e.clientX - rect.left - rect.width / 2,
        e.clientY - rect.top - rect.height / 2
      );
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [photo?.id, zoomBy]);

  // Holding Ctrl turns the mouse into a "hand" for moving the zoomed photo
  const [ctrlHeld, setCtrlHeld] = useState(false);
  useEffect(() => {
    const sync = (e: KeyboardEvent) => setCtrlHeld(e.ctrlKey || e.metaKey);
    const release = () => setCtrlHeld(false);
    window.addEventListener('keydown', sync);
    window.addEventListener('keyup', sync);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', sync);
      window.removeEventListener('keyup', sync);
      window.removeEventListener('blur', release);
    };
  }, []);

  // Drag to move the zoomed photo: Ctrl + drag (any tool), right / middle button, or
  // left button on the empty area and in tools that do not paint on the photo.
  const handleStagePointerDown = (e: React.PointerEvent) => {
    if (zoom <= 1) return;
    const target = e.target as HTMLElement;
    if (target.closest('button') && !((e.ctrlKey || e.metaKey) && zoomWrapRef.current?.contains(target))) return;
    const paints = tool === 'heal' || tool === 'wrinkle' || tool === 'lip' || tool === 'crop';
    const hand = e.ctrlKey || e.metaKey;
    if (e.button === 0 && !hand && paints && zoomWrapRef.current?.contains(target)) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    panDragRef.current = { x: e.clientX - view.x, y: e.clientY - view.y };
  };
  const handleStagePointerMove = (e: React.PointerEvent) => {
    const start = panDragRef.current;
    if (start) setView((v) => clampView(v.zoom, e.clientX - start.x, e.clientY - start.y));
  };
  const handleStagePointerUp = () => {
    panDragRef.current = null;
  };

  // Live stroke / crop drag refs
  const activeStrokeRef = useRef<RetouchStroke | null>(null);
  const [draftStrokeTick, setDraftStrokeTick] = useState(0);
  const cropDragRef = useRef<{
    handle: DragHandle;
    startX: number;
    startY: number;
    startCrop: PhotoCropRect;
  } | null>(null);
  const [draftCrop, setDraftCrop] = useState<PhotoCropRect | null>(null);

  const selectedIds = useMemo(
    () => allPhotos.filter((p) => p.selectedForExport).map((p) => p.id),
    [allPhotos]
  );
  const selectedCount = selectedIds.length;
  /** Selected photos other than the one being edited (targets of "apply to selected"). */
  const otherSelectedCount =
    photo && selectedIds.includes(photo.id) ? selectedCount - 1 : selectedCount;
  const allSelected = allPhotos.length > 0 && selectedCount === allPhotos.length;
  const batchBusy = batchProgress !== null;

  const currentEdit: PhotoEditConfig = photo?.edit ?? DEFAULT_PHOTO_EDIT;
  const effectiveCrop = draftCrop ?? currentEdit.crop;

  // Reset undo/redo stack when switching photos
  useEffect(() => {
    const id = photo?.id ?? null;
    if (prevPhotoIdRef.current !== id) {
      prevPhotoIdRef.current = id;
      setUndoStack([]);
      setRedoStack([]);
      setDraftCrop(null);
      activeStrokeRef.current = null;
      setShowOriginal(false);
      if (photo?.edit?.autoLipColor) setLipColor(photo.edit.autoLipColor);
      if (photo?.edit?.autoLipOpacity !== undefined) setLipOpacity(photo.edit.autoLipOpacity);
      if (photo?.edit?.autoLipGloss !== undefined) setLipGloss(photo.edit.autoLipGloss);
    }
  }, [photo?.id]);

  // Load image once per photo src (lightweight single decoded Image in memory)
  useEffect(() => {
    if (!photo) {
      loadedImgRef.current = null;
      setImgVersion((v) => v + 1);
      return;
    }
    if (loadedImgRef.current?.src === photo.src) return;
    let cancelled = false;
    const img = new Image();
    if (!photo.src.startsWith('data:') && !photo.src.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.decoding = 'async';
    img.onload = () => {
      if (cancelled) return;
      loadedImgRef.current = { src: photo.src, img };
      setImgVersion((v) => v + 1);
      // Warm up face zones quietly for auto backdrop wrinkle, auto lip & auto spot protection
      void detectFacesFromDrawable(photo.src, img, img.naturalWidth, img.naturalHeight)
        .then((faces) => {
          if (!cancelled && loadedImgRef.current?.src === photo.src) {
            loadedImgRef.current.faces = faces;
            setImgVersion((v) => v + 1);
          }
        })
        .catch(() => {});
    };
    img.src = photo.src;
    return () => {
      cancelled = true;
    };
  }, [photo?.src]);

  // Face Mesh lip mask: computed lazily only while Auto môi is on (model loads once, results cached)
  useEffect(() => {
    const loaded = loadedImgRef.current;
    if (!photo || !currentEdit.autoLipEnabled || !loaded || loaded.src !== photo.src) return;
    const faces = loaded.faces;
    if (!faces || faces.length === 0 || faces.every((f) => f.lipMask)) return;
    let cancelled = false;
    void attachLipMasks(photo.src, loaded.img, loaded.img.naturalWidth, loaded.img.naturalHeight, faces)
      .then((withMasks) => {
        if (cancelled || loadedImgRef.current?.src !== photo.src) return;
        if (withMasks.some((f) => f.lipMask)) {
          loadedImgRef.current.faces = withMasks;
          setImgVersion((v) => v + 1);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [photo?.src, currentEdit.autoLipEnabled, imgVersion]);

  // Person mask for backdrop smoothing: computed only while it is switched on
  useEffect(() => {
    const loaded = loadedImgRef.current;
    if (!photo || !loaded || loaded.src !== photo.src) return;
    if (!currentEdit.autoBackdropSmooth && !currentEdit.autoClothesSmooth) return;
    if (loaded.personMask !== undefined) return;
    let cancelled = false;
    void getPersonMask(photo.src, loaded.img, loaded.img.naturalWidth, loaded.img.naturalHeight)
      .then((mask) => {
        if (cancelled || loadedImgRef.current?.src !== photo.src) return;
        loadedImgRef.current.personMask = mask;
        if (mask) setImgVersion((v) => v + 1);
        else if (currentEdit.autoClothesSmooth) {
          onNotify('AI không nhận ra người trong ảnh này nên chưa xoá nhăn áo được.', 'warn');
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [photo?.src, currentEdit.autoBackdropSmooth, currentEdit.autoClothesSmooth, imgVersion]);

  const commitEdit = useCallback(
    (next: PhotoEditConfig, recordHistory = true) => {
      if (!photo) return;
      if (recordHistory) {
        setUndoStack((prev) => [...prev.slice(-29), clonePhotoEdit(photo.edit)]);
        setRedoStack([]);
      }
      onUpdateEdit(photo.id, hasActivePhotoEdit(next) ? next : undefined);
    },
    [onUpdateEdit, photo]
  );

  const handleUndo = useCallback(() => {
    if (!photo || undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev.slice(-29), clonePhotoEdit(photo.edit)]);
    onUpdateEdit(photo.id, hasActivePhotoEdit(previous) ? previous : undefined);
  }, [onUpdateEdit, photo, undoStack]);

  const handleRedo = useCallback(() => {
    if (!photo || redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev.slice(-29), clonePhotoEdit(photo.edit)]);
    onUpdateEdit(photo.id, hasActivePhotoEdit(next) ? next : undefined);
  }, [onUpdateEdit, photo, redoStack]);

  // Per-tool cancel with a short "undo" toast
  const [resetToast, setResetToast] = useState<{
    message: string;
    photoId: string;
    keys: ToolKey[];
    previous: PhotoEditConfig;
  } | null>(null);
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const activeTools = TOOL_KEYS.filter((key) => isToolActive(photo?.edit, key));
  const toolName = (key: ToolKey) => TOOLS.find((t) => t.id === key)?.short ?? key;

  useEffect(() => {
    if (!resetToast) return;
    const t = window.setTimeout(() => setResetToast(null), 5000);
    return () => window.clearTimeout(t);
  }, [resetToast]);

  useEffect(() => setConfirmResetAll(false), [photo?.id]);

  const resetTools = (keys: ToolKey[]) => {
    if (!photo || batchProgress !== null || keys.length === 0) return;
    const previous = clonePhotoEdit(photo.edit);
    if (keys.includes('crop')) setDraftCrop(null);
    commitEdit(keys.reduce((edit, key) => resetTool(edit, key), previous));
    setConfirmResetAll(false);
    setResetToast({
      message:
        keys.length === 1 ? `Đã hủy ${toolName(keys[0])}` : 'Đã hủy tất cả chỉnh sửa của ảnh này',
      photoId: photo.id,
      keys,
      previous,
    });
  };

  const undoReset = () => {
    if (!resetToast || batchProgress !== null) return;
    const { photoId, keys, previous } = resetToast;
    setResetToast(null);
    const target = allPhotos.find((p) => p.id === photoId);
    if (!target) return;
    const next = keys.reduce((edit, key) => restoreTool(edit, previous, key), clonePhotoEdit(target.edit));
    if (photoId === photo?.id) commitEdit(next);
    else onUpdateEdit(photoId, hasActivePhotoEdit(next) ? next : undefined);
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      const lower = e.key.toLowerCase();
      const matched = TOOLS.find((t) => t.key === lower);
      if (matched) {
        setTool(matched.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleRedo, handleUndo]);

  // Render preview canvas whenever edit / tool / draft stroke changes
  useEffect(() => {
    const canvas = canvasRef.current;
    const loaded = loadedImgRef.current;
    if (!canvas || !photo || !loaded || loaded.src !== photo.src) return;

    const img = loaded.img;
    const srcW = img.naturalWidth;
    const srcH = img.naturalHeight;
    if (srcW <= 0 || srcH <= 0) return;

    const isCropMode = tool === 'crop' && !showOriginal;
    const editToRender: PhotoEditConfig = showOriginal
      ? { ...clonePhotoEdit(undefined), rotation: currentEdit.rotation, flipX: currentEdit.flipX }
      : {
          ...currentEdit,
          // In crop tool, display full uncropped oriented frame so user can drag/expand crop box freely
          crop: isCropMode ? FULL_CROP : currentEdit.crop,
          strokes: activeStrokeRef.current
            ? [...currentEdit.strokes, activeStrokeRef.current]
            : currentEdit.strokes,
        };

    const shownAiPatch = getCachedAiPatch(photo.src);
    const rendered = renderEditedToCanvas(img, srcW, srcH, editToRender, {
      maxEdge: previewEdge,
      faceZones: loaded.faces,
      targetCanvas: canvas,
      personMask: loaded.personMask,
      aiPatch: showOriginal ? null : shownAiPatch,
      aiPending: aiState !== 'unavailable',
    });
    shownAiPatchRef.current = shownAiPatch;
    setCanvasRect({ w: rendered.width, h: rendered.height });
  }, [photo, imgVersion, currentEdit, tool, showOriginal, draftStrokeTick, previewEdge, aiState]);

  // LaMa repairs spot / AI-erase strokes in the background, then the preview is redrawn
  useEffect(() => {
    const loaded = loadedImgRef.current;
    if (!photo || !loaded || loaded.src !== photo.src || !editHasAiStrokes(currentEdit)) return;
    const src = photo.src;
    const timer = window.setTimeout(() => {
      void ensureAiPatch(src, loaded.img, loaded.img.naturalWidth, loaded.img.naturalHeight, currentEdit).then(
        (patch) => {
          if (loadedImgRef.current?.src !== src) return;
          if (patch && patch !== shownAiPatchRef.current) setImgVersion((v) => v + 1);
        }
      );
    }, 250);
    return () => window.clearTimeout(timer);
  }, [photo, currentEdit, imgVersion]);

  // Crop interactions
  const handleCropPointerDown = (handle: DragHandle, e: React.PointerEvent) => {
    if (!photo || tool !== 'crop' || showOriginal) return;
    if ((e.ctrlKey || e.metaKey) && zoom > 1) return; // let the stage move the photo
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    cropDragRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: clampCropRect(currentEdit.crop),
    };
    setDraftCrop(clampCropRect(currentEdit.crop));
  };

  const handleCropPointerMove = (e: React.PointerEvent) => {
    const drag = cropDragRef.current;
    const canvas = canvasRef.current;
    if (!drag || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dx = (e.clientX - drag.startX) / rect.width;
    const dy = (e.clientY - drag.startY) / rect.height;
    const s = drag.startCrop;
    const minS = 0.08;
    let next: PhotoCropRect = { ...s };

    if (drag.handle === 'move') {
      next.x = Math.max(0, Math.min(1 - s.w, s.x + dx));
      next.y = Math.max(0, Math.min(1 - s.h, s.y + dy));
    } else {
      let x0 = s.x;
      let y0 = s.y;
      let x1 = s.x + s.w;
      let y1 = s.y + s.h;
      if (drag.handle.includes('w')) x0 = Math.max(0, Math.min(x1 - minS, s.x + dx));
      if (drag.handle.includes('e')) x1 = Math.min(1, Math.max(x0 + minS, s.x + s.w + dx));
      if (drag.handle.includes('n')) y0 = Math.max(0, Math.min(y1 - minS, s.y + dy));
      if (drag.handle.includes('s')) y1 = Math.min(1, Math.max(y0 + minS, s.y + s.h + dy));
      next = clampCropRect({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }
    setDraftCrop(next);
  };

  const handleCropPointerUp = () => {
    if (!cropDragRef.current) return;
    cropDragRef.current = null;
    if (draftCrop) {
      commitEdit({ ...clonePhotoEdit(currentEdit), crop: clampCropRect(draftCrop) });
      setDraftCrop(null);
    }
  };

  // Brush interactions
  const aiEraseActive = tool === 'wrinkle' && wrinkleAiBrush && aiState !== 'unavailable';
  const activeBrushRadius =
    tool === 'heal'
      ? healRadius
      : tool === 'wrinkle'
        ? aiEraseActive
          ? aiEraseRadius
          : wrinkleRadius
        : lipRadius;

  const getNormalizedPoint = (e: React.PointerEvent) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
      pxX: e.clientX - rect.left,
      pxY: e.clientY - rect.top,
      rectW: rect.width,
      rectH: rect.height,
    };
  };

  const isBrushTool = tool === 'heal' || tool === 'wrinkle' || tool === 'lip';

  const handleCanvasPointerDown = (e: React.PointerEvent) => {
    if (!photo || !isBrushTool || showOriginal || e.button !== 0) return;
    if ((e.ctrlKey || e.metaKey) && zoom > 1) return; // Ctrl + drag moves the photo
    const pt = getNormalizedPoint(e);
    if (!pt) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);

    const brushType: RetouchBrushTool = aiEraseActive
      ? 'ai_erase'
      : tool === 'heal'
        ? 'spot_heal'
        : tool === 'wrinkle'
          ? 'wrinkle_smooth'
          : 'lip_tint';

    activeStrokeRef.current = {
      id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tool: brushType,
      points: [{ x: pt.x, y: pt.y }],
      radius: activeBrushRadius,
      strength: aiEraseActive
        ? 1
        : tool === 'heal'
          ? healStrength
          : tool === 'wrinkle'
            ? wrinkleStrength
            : lipOpacity,
      ...(tool === 'lip' ? { color: lipColor, gloss: lipGloss } : {}),
      ...(tool === 'wrinkle' && !aiEraseActive ? { tolerance: wrinkleTolerance } : {}),
    };
    setDraftStrokeTick((t) => t + 1);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent) => {
    const pt = getNormalizedPoint(e);
    if (!pt) return;
    setCursorPos({ x: pt.pxX, y: pt.pxY });

    const stroke = activeStrokeRef.current;
    if (!stroke) return;
    const last = stroke.points[stroke.points.length - 1];
    if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.004) return;
    stroke.points.push({ x: pt.x, y: pt.y });
    setDraftStrokeTick((t) => t + 1);
  };

  const handleCanvasPointerUp = () => {
    const stroke = activeStrokeRef.current;
    if (!stroke) return;
    activeStrokeRef.current = null;
    commitEdit({
      ...clonePhotoEdit(currentEdit),
      strokes: [...currentEdit.strokes, stroke],
    });
  };

  const handleAutoTrimCurrent = async () => {
    if (!photo) return;
    setAutoTrimBusy(true);
    try {
      const detected = await autoDetectPhotoBorderCrop(
        photo.src,
        autoTrimTolerance,
        autoTrimMargin,
        currentEdit.rotation,
        currentEdit.flipX
      );
      commitEdit({ ...clonePhotoEdit(currentEdit), crop: detected });
      const trimmed = isCropModified(detected);
      onNotify(
        trimmed
          ? `Đã tự cắt viền thừa (${Math.round(detected.w * 100)}% × ${Math.round(detected.h * 100)}%).`
          : 'Ảnh không có viền thừa rõ rệt để cắt.',
        trimmed ? 'success' : 'info'
      );
    } catch {
      onNotify('Không phân tích được viền thừa của ảnh.', 'warn');
    } finally {
      setAutoTrimBusy(false);
    }
  };

  const handleAutoColorCurrent = async () => {
    if (!photo) return;
    setAutoColorBusy(true);
    try {
      const color = await autoAnalyzePhotoColor(
        photo.src,
        currentEdit.crop,
        currentEdit.rotation,
        currentEdit.flipX
      );
      commitEdit({ ...clonePhotoEdit(currentEdit), color });
      onNotify('Đã tự cân bằng sáng & màu theo histogram ảnh.', 'success');
    } catch {
      onNotify('Không phân tích được ánh sáng ảnh.', 'warn');
    } finally {
      setAutoColorBusy(false);
    }
  };

  const handleApplyAspect = (id: string, ratio: number | null) => {
    setAspectId(id);
    if (!photo || !ratio) return;
    const naturalW = loadedImgRef.current?.src === photo.src ? loadedImgRef.current.img.naturalWidth : 0;
    const naturalH = loadedImgRef.current?.src === photo.src ? loadedImgRef.current.img.naturalHeight : 0;
    const oriented = getOrientedDimensions(
      naturalW || photo.width || 1000,
      naturalH || photo.height || 1000,
      currentEdit.rotation
    );
    const nextCrop = applyAspectRatioToCrop(
      currentEdit.crop,
      ratio,
      oriented.width,
      oriented.height
    );
    commitEdit({ ...clonePhotoEdit(currentEdit), crop: nextCrop });
  };

  const handleWhiteBalance = async (id: WhiteBalanceMode) => {
    const opt = WHITE_BALANCE_OPTIONS.find((o) => o.id === id);
    if (!opt) return;
    if (id === 'auto' && photo) {
      try {
        const auto = await autoAnalyzePhotoColor(
          photo.src,
          currentEdit.crop,
          currentEdit.rotation,
          currentEdit.flipX
        );
        handleColorChange({ whiteBalance: id, temperature: auto.temperature, tint: auto.tint });
      } catch {
        onNotify('Không phân tích được cân bằng trắng.', 'warn');
      }
      return;
    }
    handleColorChange({ whiteBalance: id, temperature: opt.temperature, tint: opt.tint });
  };

  const handleColorChange = (patch: Partial<ColorAdjustments>) => {
    commitEdit({
      ...clonePhotoEdit(currentEdit),
      color: { ...currentEdit.color, ...patch },
    });
  };

  const clearStrokesByTool = (targetTool: RetouchBrushTool, label: string) => {
    const remaining = currentEdit.strokes.filter((s) => s.tool !== targetTool);
    if (remaining.length === currentEdit.strokes.length) return;
    commitEdit({ ...clonePhotoEdit(currentEdit), strokes: remaining });
    onNotify(`Đã xoá toàn bộ nét ${label} trên ảnh này.`, 'info');
  };

  const runBatchAutoTrim = async () => {
    if (selectedIds.length === 0) {
      onNotify('Hãy chọn ít nhất 1 ảnh ở dải dưới để cắt hàng loạt.', 'warn');
      return;
    }
    setBatchProgress({ label: 'Đang cắt viền', done: 0, total: selectedIds.length });
    try {
      await onBatchAutoTrim(autoTrimTolerance, autoTrimMargin, selectedIds, (done, total) => {
        setBatchProgress({ label: 'Đang cắt viền', done, total });
      });
    } finally {
      setBatchProgress(null);
    }
  };

  const runBatchAutoColor = async () => {
    if (selectedIds.length === 0) {
      onNotify('Hãy chọn ít nhất 1 ảnh ở dải dưới để chỉnh màu hàng loạt.', 'warn');
      return;
    }
    setBatchProgress({ label: 'Đang cân bằng màu', done: 0, total: selectedIds.length });
    try {
      await onBatchAutoColor(selectedIds, (done, total) => {
        setBatchProgress({ label: 'Đang cân bằng màu', done, total });
      });
    } finally {
      setBatchProgress(null);
    }
  };

  const runBatchAutoEnhanceAll = async () => {
    if (selectedIds.length === 0) {
      onNotify('Hãy chọn ít nhất 1 ảnh ở dải dưới để Auto xử lý.', 'warn');
      return;
    }
    setBatchProgress({ label: 'Auto cắt + cân màu', done: 0, total: selectedIds.length });
    try {
      await onBatchAutoEnhanceAll(autoTrimTolerance, autoTrimMargin, selectedIds, (done, total) => {
        setBatchProgress({ label: 'Auto cắt + cân màu', done, total });
      });
    } finally {
      setBatchProgress(null);
    }
  };

  const handleAutoSpotsCurrent = async () => {
    if (!photo) return;
    setAutoSpotBusy(true);
    try {
      let faces = loadedImgRef.current?.src === photo.src ? loadedImgRef.current.faces : undefined;
      if (!faces && loadedImgRef.current?.src === photo.src) {
        faces = await detectFacesFromDrawable(
          photo.src,
          loadedImgRef.current.img,
          loadedImgRef.current.img.naturalWidth,
          loadedImgRef.current.img.naturalHeight
        ).catch(() => []);
        if (loadedImgRef.current?.src === photo.src) {
          loadedImgRef.current.faces = faces;
          setImgVersion((v) => v + 1);
        }
      }
      const detected = await autoDetectPhotoSpots(photo.src, currentEdit, faces, {
        sensitivity: autoSpotSensitivity,
        includeBackdropDust: autoSpotBackdropDust,
      });
      // Replace previous automatic spot dots cleanly so tweaking sensitivity never duplicates them
      const manualStrokes = currentEdit.strokes.filter((s) => !s.id.startsWith('auto_spot_'));
      commitEdit({
        ...clonePhotoEdit(currentEdit),
        strokes: [...manualStrokes, ...detected],
      });
      onNotify(
        detected.length > 0
          ? `Đã tự động xoá ${detected.length} điểm mụn/vết/bụi (giữ nguyên mắt, mũi, môi).`
          : 'Không phát hiện mụn/vết rõ rệt ở độ nhạy hiện tại.',
        detected.length > 0 ? 'success' : 'info'
      );
    } catch {
      onNotify('Không phân tích được vết mụn trên ảnh.', 'warn');
    } finally {
      setAutoSpotBusy(false);
    }
  };

  const handleToggleAutoWrinkle = () => {
    const nextEnabled = !currentEdit.autoBackdropSmooth;
    commitEdit({
      ...clonePhotoEdit(currentEdit),
      autoBackdropSmooth: nextEnabled,
      autoBackdropStrength: nextEnabled ? currentEdit.autoBackdropStrength || 0.72 : currentEdit.autoBackdropStrength,
      autoBackdropTolerance: nextEnabled ? currentEdit.autoBackdropTolerance || 36 : currentEdit.autoBackdropTolerance,
    });
    onNotify(
      nextEnabled
        ? 'Đã bật Auto xoá nhăn phông (bảo vệ tóc, mặt & vai).'
        : 'Đã tắt Auto xoá nhăn phông.',
      nextEnabled ? 'success' : 'info'
    );
  };

  const handleToggleAutoLip = async () => {
    if (!photo) return;
    const nextEnabled = !currentEdit.autoLipEnabled;
    if (nextEnabled && loadedImgRef.current?.src === photo.src && !loadedImgRef.current.faces) {
      const faces = await detectFacesFromDrawable(
        photo.src,
        loadedImgRef.current.img,
        loadedImgRef.current.img.naturalWidth,
        loadedImgRef.current.img.naturalHeight
      ).catch(() => []);
      if (loadedImgRef.current?.src === photo.src) {
        loadedImgRef.current.faces = faces;
        setImgVersion((v) => v + 1);
      }
      if (!faces.length) {
        onNotify('Không tìm thấy khuôn mặt rõ trong ảnh để tự tô môi — bạn có thể dùng cọ thủ công.', 'warn');
        return;
      }
    }
    commitEdit({
      ...clonePhotoEdit(currentEdit),
      autoLipEnabled: nextEnabled,
      autoLipColor: lipColor,
      autoLipOpacity: lipOpacity,
      autoLipGloss: lipGloss,
    });
    onNotify(
      nextEnabled
        ? 'Đã bật Auto tô môi tự nhiên (đổi màu/đậm nhạt sẽ cập nhật ngay).'
        : 'Đã tắt Auto tô môi.',
      nextEnabled ? 'success' : 'info'
    );
  };

  const updateLipColor = (hex: string) => {
    setLipColor(hex);
    if (currentEdit.autoLipEnabled) {
      commitEdit(
        { ...clonePhotoEdit(currentEdit), autoLipColor: hex },
        false
      );
    }
  };

  const updateLipOpacity = (val: number) => {
    setLipOpacity(val);
    if (currentEdit.autoLipEnabled) {
      commitEdit(
        { ...clonePhotoEdit(currentEdit), autoLipOpacity: val },
        false
      );
    }
  };

  const updateLipGloss = (val: number) => {
    setLipGloss(val);
    if (currentEdit.autoLipEnabled) {
      commitEdit(
        { ...clonePhotoEdit(currentEdit), autoLipGloss: val },
        false
      );
    }
  };

  const runBatchAutoSpots = async () => {
    if (selectedIds.length === 0) {
      onNotify('Hãy chọn ít nhất 1 ảnh ở dải dưới để Auto xoá vết hàng loạt.', 'warn');
      return;
    }
    setBatchProgress({ label: 'Auto xoá vết & mụn', done: 0, total: selectedIds.length });
    try {
      await onBatchAutoSpots(autoSpotSensitivity, autoSpotBackdropDust, selectedIds, (done, total) => {
        setBatchProgress({ label: 'Auto xoá vết & mụn', done, total });
      });
    } finally {
      setBatchProgress(null);
    }
  };

  const runBatchAutoWrinkle = async () => {
    if (selectedIds.length === 0) {
      onNotify('Hãy chọn ít nhất 1 ảnh ở dải dưới để Auto xoá nhăn hàng loạt.', 'warn');
      return;
    }
    setBatchProgress({ label: 'Auto xoá nhăn phông', done: 0, total: selectedIds.length });
    try {
      await onBatchAutoWrinkle(
        currentEdit.autoBackdropStrength || 0.72,
        currentEdit.autoBackdropTolerance || 36,
        selectedIds,
        (done, total) => {
          setBatchProgress({ label: 'Auto xoá nhăn phông', done, total });
        }
      );
    } finally {
      setBatchProgress(null);
    }
  };

  const handleToggleAutoClothes = () => {
    const nextEnabled = !currentEdit.autoClothesSmooth;
    commitEdit({ ...clonePhotoEdit(currentEdit), autoClothesSmooth: nextEnabled });
    onNotify(
      nextEnabled ? 'Đã bật AI xoá nhăn áo.' : 'Đã tắt AI xoá nhăn áo.',
      nextEnabled ? 'success' : 'info'
    );
  };

  const runBatchAutoClothes = async () => {
    if (selectedIds.length === 0) {
      onNotify('Hãy chọn ít nhất 1 ảnh ở dải dưới để xoá nhăn áo hàng loạt.', 'warn');
      return;
    }
    await onBatchAutoClothes(currentEdit.autoClothesStrength ?? 0.6, selectedIds);
  };

  /** Copy the current photo's settings (and optionally brush strokes) to every selected photo. */
  const applyToSelected = (
    patch: Partial<PhotoEditConfig>,
    message: string,
    strokeTools?: RetouchBrushTool[]
  ) => {
    const targets = photo ? selectedIds.filter((id) => id !== photo.id) : selectedIds;
    if (targets.length === 0) {
      onNotify('Hãy chọn thêm ảnh ở dải dưới (ngoài ảnh đang sửa) để áp dụng.', 'warn');
      return;
    }
    if (strokeTools) {
      const toolSet = new Set(strokeTools);
      patch = {
        ...patch,
        strokes: currentEdit.strokes.filter(
          (s) => toolSet.has(s.tool) && !s.id.startsWith('auto_spot_')
        ),
      };
    }
    onBatchApplyEditPatch(patch, targets, message, strokeTools);
  };

  const countManualStrokes = (tools: RetouchBrushTool[]) =>
    currentEdit.strokes.filter((s) => tools.includes(s.tool) && !s.id.startsWith('auto_spot_'))
      .length;

  const runBatchAutoLip = async () => {
    if (selectedIds.length === 0) {
      onNotify('Hãy chọn ít nhất 1 ảnh ở dải dưới để Auto tô môi hàng loạt.', 'warn');
      return;
    }
    setBatchProgress({ label: 'Auto tô môi', done: 0, total: selectedIds.length });
    try {
      await onBatchAutoLip(lipColor, lipOpacity, lipGloss, selectedIds, (done, total) => {
        setBatchProgress({ label: 'Auto tô môi', done, total });
      });
    } finally {
      setBatchProgress(null);
    }
  };

  const loadedNatW =
    photo && loadedImgRef.current?.src === photo.src ? loadedImgRef.current.img.naturalWidth : 0;
  const loadedNatH =
    photo && loadedImgRef.current?.src === photo.src ? loadedImgRef.current.img.naturalHeight : 0;
  const outDims = photo
    ? getEditedOutputDimensions(
        loadedNatW || photo.width,
        loadedNatH || photo.height,
        currentEdit
      )
    : { width: 0, height: 0 };
  const activeStrokeCounts = {
    heal: currentEdit.strokes.filter((s) => s.tool === 'spot_heal').length,
    autoHeal: currentEdit.strokes.filter((s) => s.tool === 'spot_heal' && s.id.startsWith('auto_spot_')).length,
    wrinkle: currentEdit.strokes.filter((s) => s.tool === 'wrinkle_smooth').length,
    lip: currentEdit.strokes.filter((s) => s.tool === 'lip_tint').length,
    aiErase: currentEdit.strokes.filter((s) => s.tool === 'ai_erase').length,
  };

  // Cursor ring size in screen pixels
  const canvasDomRect = canvasRef.current?.getBoundingClientRect();
  const displayMaxDim = canvasDomRect
    ? Math.max(canvasDomRect.width, canvasDomRect.height)
    : 600;
  const cursorRadiusPx = Math.max(5, Math.round(activeBrushRadius * displayMaxDim));

  if (!photo) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-[#0B0B0C]">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) onAddFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <div className="w-16 h-16 rounded-2xl bg-[#E5A93B]/10 border border-[#E5A93B]/30 flex items-center justify-center mb-5">
          <SlidersHorizontal className="w-7 h-7 text-[#E5A93B]" />
        </div>
        <h2 className="text-lg font-semibold text-[#F4F3EF]">
          Chọn hoặc tải ảnh để chỉnh sửa
        </h2>
        <p className="text-sm text-[#A1A1AA] mt-2 max-w-md leading-relaxed">
          Auto-Cut viền thừa chính xác, cân bằng sáng màu tự động, xoá nhăn phông, tô môi, xoá vết — xuất hàng loạt có hoặc không chèn Watermark.
        </p>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] text-sm font-semibold cursor-pointer transition-colors"
        >
          <Upload className="w-4 h-4" />
          <span>Tải ảnh lên ngay</span>
        </button>
        <input
          ref={folderInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={handleFolderInputChange}
        />
        <button
          type="button"
          onClick={pickFolder}
          className="mt-2 inline-flex items-center gap-2 px-5 py-2 rounded-xl border border-[#E5A93B]/40 text-[#F6D58E] text-sm font-medium cursor-pointer hover:bg-[#E5A93B]/10"
        >
          <FolderUp className="w-4 h-4" />
          <span>Chọn thư mục</span>
        </button>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden bg-[#0B0B0C]">
      <input
        ref={folderInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleFolderInputChange}
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) onAddFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Center Stage + Bottom Batch Strip */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
        {/* Stage Header Bar */}
        <div className="h-12 shrink-0 px-4 flex items-center justify-between gap-2 border-b border-white/[0.06] bg-[#101012]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-medium text-[#F4F3EF] truncate max-w-[160px] sm:max-w-[260px]">
              {photo.name}
            </span>
            <span className="hidden sm:inline text-[11px] font-mono text-[#71717A] tabular-nums">
              {outDims.width}×{outDims.height} px
            </span>
            {hasActivePhotoEdit(photo.edit) && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#E5A93B]/15 text-[#F6D58E] font-medium whitespace-nowrap">
                Đã chỉnh
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              title="Hoàn tác (Ctrl+Z)"
              className="p-1.5 rounded-lg bg-[#19191D] hover:bg-[#232329] border border-white/[0.08] text-[#D4D4D8] disabled:opacity-35 cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              title="Làm lại (Ctrl+Y)"
              className="p-1.5 rounded-lg bg-[#19191D] hover:bg-[#232329] border border-white/[0.08] text-[#D4D4D8] disabled:opacity-35 cursor-pointer"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={() => setShowOriginal(true)}
              onMouseUp={() => setShowOriginal(false)}
              onMouseLeave={() => setShowOriginal(false)}
              onTouchStart={() => setShowOriginal(true)}
              onTouchEnd={() => setShowOriginal(false)}
              title="Giữ để so sánh với ảnh gốc"
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                showOriginal
                  ? 'bg-[#E5A93B] border-[#E5A93B] text-[#0B0B0C]'
                  : 'bg-[#19191D] border-white/[0.08] text-[#D4D4D8] hover:bg-[#232329]'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{showOriginal ? 'Ảnh gốc' : 'So sánh'}</span>
            </button>
            <button
              type="button"
              disabled={!hasActivePhotoEdit(photo.edit)}
              onClick={() => {
                commitEdit(clonePhotoEdit(undefined));
                setAspectId('free');
                onNotify('Đã khôi phục ảnh gốc.', 'info');
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#19191D] hover:bg-[#232329] border border-white/[0.08] text-xs text-[#A1A1AA] hover:text-[#F4F3EF] disabled:opacity-35 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Gốc</span>
            </button>
            <button
              type="button"
              onClick={onGoToWatermark}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#1F1F24] hover:bg-[#2A2A31] border border-white/[0.12] text-[#F4F3EF] text-xs font-medium cursor-pointer whitespace-nowrap"
            >
              <span className="hidden sm:inline">Đóng dấu</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Canvas Preview Area */}
        <div
          ref={stageWrapRef}
          className={`relative flex-1 min-h-0 flex items-center justify-center p-4 overflow-hidden bg-[#09090B] select-none ${
            ctrlHeld && zoom > 1 ? 'cursor-grab active:cursor-grabbing [&_*]:!cursor-grab' : ''
          }`}
          onPointerDown={handleStagePointerDown}
          onPointerMove={handleStagePointerMove}
          onPointerUp={handleStagePointerUp}
          onPointerCancel={handleStagePointerUp}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div className="absolute right-3 bottom-3 z-20 flex items-center gap-1 p-1 rounded-lg bg-[#19191D] border border-white/[0.12] shadow-lg">
            <button
              type="button"
              onClick={() => zoomBy(1 / 1.4)}
              disabled={zoom <= 1}
              title="Thu nhỏ (lăn chuột)"
              className="w-7 h-7 rounded text-base text-[#F4F3EF] hover:bg-white/[0.08] disabled:opacity-35 cursor-pointer"
            >
              −
            </button>
            <button
              type="button"
              onClick={() => setView({ zoom: 1, x: 0, y: 0 })}
              title="Vừa khung"
              className="min-w-[48px] h-7 rounded text-[11px] font-mono text-[#F4F3EF] hover:bg-white/[0.08] cursor-pointer"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => zoomBy(1.4)}
              disabled={zoom >= 8}
              title="Phóng to (lăn chuột) · giữ Ctrl rồi kéo để di chuyển"
              className="w-7 h-7 rounded text-base text-[#F4F3EF] hover:bg-white/[0.08] disabled:opacity-35 cursor-pointer"
            >
              +
            </button>
          </div>
          <div
            ref={zoomWrapRef}
            className="relative max-w-full max-h-full flex items-center justify-center"
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${zoom})` }}
            onPointerLeave={() => setCursorPos(null)}
          >
            <canvas
              ref={canvasRef}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={handleCanvasPointerUp}
              onPointerCancel={handleCanvasPointerUp}
              style={
                stageBox
                  ? {
                      maxWidth: Math.max(80, stageBox.w - 34),
                      maxHeight: Math.max(80, stageBox.h - 34),
                    }
                  : undefined
              }
              className={`max-w-full w-auto h-auto rounded-lg shadow-2xl border border-white/[0.08] touch-none ${
                isBrushTool && !showOriginal ? 'cursor-none' : 'cursor-default'
              }`}
            />

            {/* Brush cursor preview ring */}
            {isBrushTool && !showOriginal && cursorPos && (
              <div
                className="pointer-events-none absolute rounded-full border-2 shadow-[0_0_0_1px_rgba(0,0,0,0.65)]"
                style={{
                  left: (cursorPos.x - cursorRadiusPx) / zoom,
                  top: (cursorPos.y - cursorRadiusPx) / zoom,
                  width: (cursorRadiusPx * 2) / zoom,
                  height: (cursorRadiusPx * 2) / zoom,
                  borderWidth: 2 / zoom,
                  borderColor: tool === 'lip' ? lipColor : '#E5A93B',
                  backgroundColor:
                    tool === 'lip'
                      ? `${lipColor}28`
                      : 'rgba(229,169,59,0.12)',
                }}
              />
            )}

            {/* Interactive Crop Box Overlay */}
            {tool === 'crop' && !showOriginal && canvasRect.w > 0 && (
              <div
                className="absolute inset-0 overflow-hidden rounded-lg touch-none"
                onPointerMove={handleCropPointerMove}
                onPointerUp={handleCropPointerUp}
                onPointerCancel={handleCropPointerUp}
              >
                <div
                  data-testid="crop-box-overlay"
                  onPointerDown={(e) => handleCropPointerDown('move', e)}
                  className="absolute border-2 border-[#E5A93B] cursor-move shadow-[0_0_0_9999px_rgba(0,0,0,0.62)]"
                  style={{
                    left: `${effectiveCrop.x * 100}%`,
                    top: `${effectiveCrop.y * 100}%`,
                    width: `${effectiveCrop.w * 100}%`,
                    height: `${effectiveCrop.h * 100}%`,
                  }}
                >
                  <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                    <div className="border-r border-b border-white/25" />
                    <div className="border-r border-b border-white/25" />
                    <div className="border-b border-white/25" />
                    <div className="border-r border-b border-white/25" />
                    <div className="border-r border-b border-white/25" />
                    <div className="border-b border-white/25" />
                    <div className="border-r border-white/25" />
                    <div className="border-r border-white/25" />
                    <div />
                  </div>

                  {(
                    [
                      { h: 'nw', cls: '-top-1.5 -left-1.5 cursor-nwse-resize' },
                      { h: 'ne', cls: '-top-1.5 -right-1.5 cursor-nesw-resize' },
                      { h: 'sw', cls: '-bottom-1.5 -left-1.5 cursor-nesw-resize' },
                      { h: 'se', cls: '-bottom-1.5 -right-1.5 cursor-nwse-resize' },
                      { h: 'n', cls: '-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize' },
                      { h: 's', cls: '-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize' },
                      { h: 'w', cls: 'top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize' },
                      { h: 'e', cls: 'top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize' },
                    ] as Array<{ h: DragHandle; cls: string }>
                  ).map(({ h, cls }) => (
                    <button
                      key={h}
                      type="button"
                      aria-label={`Kéo góc ${h}`}
                      onPointerDown={(e) => handleCropPointerDown(h, e)}
                      className={`absolute w-3.5 h-3.5 rounded-sm bg-[#E5A93B] border border-[#0B0B0C] ${cls}`}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Sleek Bottom Batch Filmstrip */}
        <div className="h-[92px] shrink-0 border-t border-white/[0.08] bg-[#0F0F12] px-3 py-2 flex items-center gap-3">
          {/* Batch selection controls */}
          <div className="flex flex-col justify-between h-full shrink-0 pr-2 border-r border-white/[0.08] min-w-[116px]">
            <div className="flex items-stretch gap-1">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#E5A93B]/15 hover:bg-[#E5A93B]/25 border border-[#E5A93B]/35 text-[11px] font-semibold text-[#F6D58E] cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Thêm ảnh</span>
              </button>
              <button
                type="button"
                onClick={pickFolder}
                title="Chọn thư mục (giữ nguyên thư mục con)"
                aria-label="Thêm cả thư mục"
                className="inline-flex items-center justify-center px-2 rounded-lg bg-[#E5A93B]/15 hover:bg-[#E5A93B]/25 border border-[#E5A93B]/35 text-[#F6D58E] cursor-pointer"
              >
                <FolderUp className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => onSelectAllExport(!allSelected)}
                className="text-[#A1A1AA] hover:text-[#F4F3EF] cursor-pointer whitespace-nowrap"
              >
                {allSelected ? 'Bỏ chọn' : 'Chọn hết'}
              </button>
              <span className="font-mono text-[#E5A93B] tabular-nums">
                {selectedCount}/{allPhotos.length}
              </span>
            </div>
          </div>

          {/* Thumbnail queue */}
          <div className="flex-1 flex items-center gap-2 overflow-x-auto studio-scroll h-full py-0.5">
            {allPhotos.map((p) => {
              const isCurrent = p.id === photo.id;
              const edited = hasActivePhotoEdit(p.edit);
              const trimmed = p.edit ? isCropModified(p.edit.crop) : false;
              return (
                <div
                  key={p.id}
                  onClick={() => onSelectPhoto(p.id)}
                  title={p.name}
                  className={`relative h-[68px] w-[68px] shrink-0 rounded-lg overflow-hidden border-2 cursor-pointer transition-all group ${
                    isCurrent
                      ? 'border-[#E5A93B] ring-2 ring-[#E5A93B]/25'
                      : p.selectedForExport
                        ? 'border-white/25 hover:border-white/45'
                        : 'border-white/[0.06] opacity-55 hover:opacity-90'
                  }`}
                >
                  <Thumbnail src={p.src} alt={p.name} className="w-full h-full object-cover" />
                  {/* Selection checkbox */}
                  <button
                    type="button"
                    aria-label={`Chọn ${p.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleSelectExport(p.id);
                    }}
                    className={`absolute top-1 left-1 w-4 h-4 rounded flex items-center justify-center border cursor-pointer transition-colors ${
                      p.selectedForExport
                        ? 'bg-[#E5A93B] border-[#E5A93B] text-[#0B0B0C]'
                        : 'bg-black/60 border-white/40 text-transparent hover:border-white'
                    }`}
                  >
                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                  </button>
                  {edited && (
                    <span
                      title="Đã chỉnh sửa"
                      className="absolute top-1 right-1 w-2 h-2 rounded-full bg-emerald-400 ring-1 ring-black"
                    />
                  )}
                  {trimmed && (
                    <span className="absolute bottom-0 inset-x-0 bg-black/70 text-[9px] font-medium text-[#F6D58E] text-center py-0.5 leading-none">
                      Đã cắt
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Right Tool Inspector + Docked Batch Export Footer */}
      <aside className="flex flex-col shrink-0 lg:w-[336px] border-t lg:border-t-0 lg:border-l border-white/[0.08] bg-[#111113] overflow-hidden">
        <div className="h-12 shrink-0 px-4 border-b border-white/[0.06] flex items-center justify-between">
          <span className="text-[13px] font-semibold text-[#F4F3EF]">
            {TOOLS.find((t) => t.id === tool)?.label}
          </span>
          <span className="text-[10px] font-mono text-[#71717A] uppercase">
            Phím {TOOLS.find((t) => t.id === tool)?.hint}
          </span>
        </div>

        <div className="edit-tool-tabs grid grid-cols-5 gap-1 p-2 border-b border-white/[0.08] bg-[#0E0E10]">
          {TOOLS.map((item) => {
            const Icon = item.icon;
            const active = tool === item.id;
            const applied = activeTools.includes(item.id as ToolKey);
            return (
              <div key={item.id} className="relative flex">
              <button
                type="button"
                data-testid={`edit-tool-${item.id}`}
                onClick={() => setTool(item.id)}
                aria-pressed={active}
                title={`${item.label} (${item.hint})`}
                className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-1 py-2 rounded-lg text-[10px] font-medium transition-colors cursor-pointer whitespace-nowrap border ${
                  active
                    ? 'bg-[#E5A93B]/15 border-[#E5A93B]/45 text-[#F6D58E]'
                    : 'bg-transparent border-transparent text-[#A1A1AA] hover:text-[#F4F3EF] hover:bg-white/[0.04]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.short}</span>
              </button>
              {applied && (
                <>
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1 left-1 w-1.5 h-1.5 rounded-full bg-emerald-400"
                  />
                  <button
                    type="button"
                    data-testid={`reset-tool-x-${item.id}`}
                    title={`Hủy riêng ${item.short}`}
                    aria-label={`Hủy riêng ${item.short}`}
                    disabled={batchBusy}
                    onClick={(e) => {
                      e.stopPropagation();
                      resetTools([item.id as ToolKey]);
                    }}
                    className="tool-reset-x absolute -top-1 -right-1 w-4 h-4 flex items-center justify-center rounded-full bg-[#2A2A30] hover:bg-red-600 border border-white/20 text-[11px] leading-none text-white cursor-pointer disabled:opacity-40"
                  >
                    ×
                  </button>
                </>
              )}
              </div>
            );
          })}
        </div>

        {/* Tools currently applied to this photo */}
        {activeTools.length > 0 && (
          <div
            data-testid="applied-tools-bar"
            className="flex flex-wrap items-center gap-1 px-3 py-2 border-b border-white/[0.08] text-[11px]"
          >
            <span className="text-[#A1A1AA]">Đang bật:</span>
            {activeTools.map((key) => (
              <button
                key={key}
                type="button"
                title={`Hủy riêng ${toolName(key)}`}
                disabled={batchBusy}
                onClick={() => resetTools([key])}
                className="px-2 py-0.5 rounded-full border border-white/[0.14] bg-[#19191D] hover:border-red-500/60 text-[#F4F3EF] cursor-pointer disabled:opacity-45"
              >
                {toolName(key)} ×
              </button>
            ))}
            {activeTools.length >= 2 &&
              (confirmResetAll ? (
                <span className="ml-auto flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="reset-all-confirm-btn"
                    disabled={batchBusy}
                    onClick={() => resetTools(activeTools)}
                    className="text-red-400 font-semibold cursor-pointer"
                  >
                    Hủy hết
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmResetAll(false)}
                    className="text-[#A1A1AA] cursor-pointer"
                  >
                    Không
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  data-testid="reset-all-btn"
                  disabled={batchBusy}
                  onClick={() => setConfirmResetAll(true)}
                  className="ml-auto text-[#A1A1AA] underline cursor-pointer disabled:opacity-45"
                >
                  Hủy tất cả
                </button>
              ))}
          </div>
        )}

        {activeTools.includes(tool as ToolKey) && (
          <div className="px-3 pt-2">
            <button
              type="button"
              data-testid="reset-current-tool-btn"
              disabled={batchBusy}
              onClick={() => resetTools([tool as ToolKey])}
              className="w-full py-1.5 rounded-lg border border-white/[0.14] bg-transparent hover:border-red-500/60 text-[11px] text-[#A1A1AA] cursor-pointer disabled:opacity-45"
            >
              Hủy / Đặt lại {toolName(tool as ToolKey)}
            </button>
          </div>
        )}

        {resetToast && (
          <div
            role="status"
            className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-4 py-2.5 rounded-xl shadow-xl text-xs"
            style={{ background: '#18181B', color: '#FAFAFA', border: '1px solid #3F3F46' }}
          >
            <span>{resetToast.message}</span>
            <button
              type="button"
              data-testid="reset-undo-btn"
              onClick={undoReset}
              className="font-semibold underline cursor-pointer"
              style={{ color: '#FBBF24' }}
            >
              Hoàn tác
            </button>
          </div>
        )}

        {/* Live batch progress bar */}
        {batchProgress && (
          <div className="px-4 py-2.5 bg-[#19150E] border-b border-[#E5A93B]/25 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#F6D58E] font-medium">{batchProgress.label}…</span>
              <span className="font-mono text-[#E4E4E7] tabular-nums">
                {batchProgress.done}/{batchProgress.total}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full bg-[#E5A93B] transition-all duration-150"
                style={{
                  width: `${Math.round(
                    (batchProgress.done / Math.max(1, batchProgress.total)) * 100
                  )}%`,
                }}
              />
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto studio-scroll p-4 space-y-4">
          {tool === 'crop' && (
            <>
              <div className="rounded-xl border border-[#E5A93B]/30 bg-[#E5A93B]/[0.06] p-3 space-y-2.5">
                <button
                  type="button"
                  data-testid="auto-trim-btn"
                  disabled={autoTrimBusy || batchBusy}
                  onClick={() => void handleAutoTrimCurrent()}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  <Scissors className="w-3.5 h-3.5" />
                  <span>{autoTrimBusy ? 'Đang dò viền 512px...' : 'Auto-Cut viền thừa'}</span>
                </button>

                <button
                  type="button"
                  data-testid="auto-enhance-batch-btn"
                  disabled={batchBusy || selectedCount === 0}
                  onClick={() => void runBatchAutoEnhanceAll()}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-[#1F1A11] hover:bg-[#2A2315] border border-[#E5A93B]/40 text-[#F6D58E] text-[11px] font-semibold cursor-pointer disabled:opacity-45"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>Auto Cắt + Cân màu ({selectedCount} ảnh)</span>
                </button>

                <button
                  type="button"
                  data-testid="batch-auto-trim-btn"
                  disabled={batchBusy || selectedCount === 0}
                  onClick={() => void runBatchAutoTrim()}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-white/[0.12] bg-[#19191D] hover:bg-[#232329] text-[11px] font-medium text-[#F4F3EF] cursor-pointer disabled:opacity-45"
                >
                  <CopyCheck className="w-3.5 h-3.5 text-[#E5A93B]" />
                  <span>Chỉ Auto-Cut đã chọn ({selectedCount})</span>
                </button>

                <div className="pt-1 space-y-2.5">
                  <EditSlider
                    label="Độ nhạy dò viền"
                    value={autoTrimTolerance}
                    min={8}
                    max={72}
                    display={`${autoTrimTolerance}`}
                    onChange={setAutoTrimTolerance}
                  />
                  <EditSlider
                    label="Chừa lề an toàn"
                    value={autoTrimMargin}
                    min={0}
                    max={4}
                    step={0.5}
                    display={`${autoTrimMargin.toFixed(1)}%`}
                    onChange={setAutoTrimMargin}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-medium text-[#A1A1AA]">Tỉ lệ khung hình</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {CROP_ASPECT_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleApplyAspect(p.id, p.ratio)}
                      className={`py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                        aspectId === p.id
                          ? 'bg-[#E5A93B]/15 border-[#E5A93B] text-[#F6D58E]'
                          : 'bg-[#19191D] border-white/[0.08] text-[#A1A1AA] hover:text-[#F4F3EF]'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-medium text-[#A1A1AA]">Xoay &amp; Lật ảnh</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      commitEdit({
                        ...clonePhotoEdit(currentEdit),
                        rotation: (((currentEdit.rotation + 270) % 360) as 0 | 90 | 180 | 270),
                      })
                    }
                    className="inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-[#19191D] hover:bg-[#232329] border border-white/[0.08] text-xs text-[#E4E4E7] cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Xoay trái</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      commitEdit({
                        ...clonePhotoEdit(currentEdit),
                        rotation: (((currentEdit.rotation + 90) % 360) as 0 | 90 | 180 | 270),
                      })
                    }
                    className="inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-[#19191D] hover:bg-[#232329] border border-white/[0.08] text-xs text-[#E4E4E7] cursor-pointer"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span>Xoay phải</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      commitEdit({
                        ...clonePhotoEdit(currentEdit),
                        flipX: !currentEdit.flipX,
                      })
                    }
                    className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border text-xs cursor-pointer ${
                      currentEdit.flipX
                        ? 'bg-[#E5A93B]/15 border-[#E5A93B] text-[#F6D58E]'
                        : 'bg-[#19191D] hover:bg-[#232329] border-white/[0.08] text-[#E4E4E7]'
                    }`}
                  >
                    <FlipHorizontal2 className="w-3.5 h-3.5" />
                    <span>Lật ngang</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAspectId('free');
                      commitEdit({ ...clonePhotoEdit(currentEdit), crop: { ...FULL_CROP } });
                    }}
                    className="py-2 rounded-lg bg-[#19191D] hover:bg-[#232329] border border-white/[0.08] text-xs text-[#A1A1AA] hover:text-[#F4F3EF] cursor-pointer"
                  >
                    Bỏ cắt
                  </button>
                </div>
              </div>

              <ApplyToSelectedButton
                testId="apply-crop-selected-btn"
                count={otherSelectedCount}
                disabled={batchBusy}
                label="Áp khung cắt + xoay/lật"
                onClick={() =>
                  applyToSelected(
                    {
                      crop: { ...currentEdit.crop },
                      rotation: currentEdit.rotation,
                      flipX: currentEdit.flipX,
                    },
                    'Đã áp khung cắt + xoay/lật'
                  )
                }
              />
            </>
          )}

          {tool === 'color' && (
            <>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  data-testid="auto-color-btn"
                  disabled={autoColorBusy || batchBusy}
                  onClick={() => void handleAutoColorCurrent()}
                  className="inline-flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>{autoColorBusy ? 'Đang cân…' : 'Auto Đẹp'}</span>
                </button>
                <button
                  type="button"
                  disabled={batchBusy || selectedCount === 0}
                  onClick={() => void runBatchAutoColor()}
                  className="inline-flex items-center justify-center gap-1 py-2.5 px-2 rounded-lg bg-[#19191D] hover:bg-[#232329] border border-[#E5A93B]/35 text-[#F6D58E] text-xs font-medium cursor-pointer disabled:opacity-45"
                >
                  <span>Auto ({selectedCount})</span>
                </button>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-medium text-[#A1A1AA]">Preset màu nhanh</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {COLOR_PRESETS.map((preset) => {
                    const active = (Object.keys(preset.color) as Array<keyof ColorAdjustments>).every(
                      (k) => currentEdit.color[k] === preset.color[k]
                    );
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() =>
                          commitEdit({
                            ...clonePhotoEdit(currentEdit),
                            color: { ...preset.color },
                          })
                        }
                        className={`py-2 px-2.5 rounded-lg border text-xs cursor-pointer truncate text-left transition-colors ${
                          active
                            ? 'bg-[#E5A93B]/15 border-[#E5A93B] text-[#F6D58E] font-medium'
                            : 'bg-[#19191D] hover:bg-[#232329] border-white/[0.08] text-[#E4E4E7]'
                        }`}
                      >
                        {preset.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <CustomColorPresets
                color={currentEdit.color}
                onApply={(color) => commitEdit({ ...clonePhotoEdit(currentEdit), color })}
                onNotify={onNotify}
              />

              <div className="space-y-3 pt-1 border-t border-white/[0.07]">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#F6D58E]">
                  <Lightbulb className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Ánh sáng</span>
                </div>
                <EditSlider icon={Sun} track={TONE_TRACK.exposure} label="Phơi sáng" value={currentEdit.color.exposure} min={-100} max={100} onChange={(v) => handleColorChange({ exposure: v })} />
                <EditSlider icon={Contrast} track={TONE_TRACK.contrast} label="Tương phản" value={currentEdit.color.contrast} min={-100} max={100} onChange={(v) => handleColorChange({ contrast: v })} />
                <EditSlider icon={SunMedium} track={TONE_TRACK.highlights} label="Vùng sáng" value={currentEdit.color.highlights} min={-100} max={100} onChange={(v) => handleColorChange({ highlights: v })} />
                <EditSlider icon={Moon} track={TONE_TRACK.shadows} label="Vùng tối" value={currentEdit.color.shadows} min={-100} max={100} onChange={(v) => handleColorChange({ shadows: v })} />
                <EditSlider icon={Circle} track={TONE_TRACK.whites} label="Điểm trắng" value={currentEdit.color.whites} min={-100} max={100} onChange={(v) => handleColorChange({ whites: v })} />
                <EditSlider icon={CircleDot} track={TONE_TRACK.blacks} label="Điểm đen" value={currentEdit.color.blacks} min={-100} max={100} onChange={(v) => handleColorChange({ blacks: v })} />
              </div>

              <div className="space-y-3 pt-1 border-t border-white/[0.07]">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setColorSectionOpen((o) => !o)}
                    className="flex items-center gap-1 text-[11px] font-semibold text-[#F6D58E] cursor-pointer"
                    aria-expanded={colorSectionOpen}
                  >
                    <ChevronDown className={`w-3.5 h-3.5 transition-transform ${colorSectionOpen ? '' : '-rotate-90'}`} />
                    <Palette className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Color</span>
                  </button>
                  <label className="flex items-center gap-1.5 text-[11px] text-[#A1A1AA] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={currentEdit.color.colorEnabled !== false}
                      onChange={(e) => handleColorChange({ colorEnabled: e.target.checked })}
                      className="accent-[#E5A93B]"
                    />
                    <span>Bật hiệu ứng</span>
                  </label>
                </div>
                {colorSectionOpen && (
                  <div className={`space-y-3 ${currentEdit.color.colorEnabled === false ? 'opacity-50' : ''}`}>
                    <div className="space-y-1">
                      <div className="flex items-center gap-1.5 text-xs text-[#A1A1AA]">
                        <Pipette className="edit-slider-icon w-3.5 h-3.5" aria-hidden="true" />
                        <span>White Balance</span>
                      </div>
                      <select
                        value={currentEdit.color.whiteBalance ?? 'as_shot'}
                        onChange={(e) => void handleWhiteBalance(e.target.value as WhiteBalanceMode)}
                        className="w-full py-1.5 px-2 rounded-lg bg-[#19191D] border border-white/[0.08] text-xs text-[#E4E4E7] cursor-pointer"
                      >
                        {WHITE_BALANCE_OPTIONS.map((o) => (
                          <option key={o.id} value={o.id}>{o.name}</option>
                        ))}
                        {currentEdit.color.whiteBalance === 'custom' && <option value="custom">Custom</option>}
                      </select>
                    </div>
                    <EditSlider icon={Thermometer} track={TONE_TRACK.temperature} label="Temperature (Lạnh – Ấm)" value={currentEdit.color.temperature} min={-100} max={100} onChange={(v) => handleColorChange({ temperature: v, whiteBalance: 'custom' })} onReset={() => handleColorChange({ temperature: 0, whiteBalance: 'custom' })} />
                    <EditSlider icon={Droplets} track={TONE_TRACK.tint} label="Tint (Xanh lá – Tím hồng)" value={currentEdit.color.tint} min={-100} max={100} onChange={(v) => handleColorChange({ tint: v, whiteBalance: 'custom' })} onReset={() => handleColorChange({ tint: 0, whiteBalance: 'custom' })} />
                    <EditSlider icon={Sparkle} track={TONE_TRACK.vibrance} label="Vibrance" value={currentEdit.color.vibrance} min={-100} max={100} onChange={(v) => handleColorChange({ vibrance: v })} onReset={() => handleColorChange({ vibrance: 0 })} />
                    <EditSlider icon={Droplet} track={TONE_TRACK.saturation} label="Saturation" value={currentEdit.color.saturation} min={-100} max={100} onChange={(v) => handleColorChange({ saturation: v })} onReset={() => handleColorChange({ saturation: 0 })} />
                  </div>
                )}
              </div>

              <div className="space-y-3 pt-1 border-t border-white/[0.07]">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#F6D58E]">
                  <ScanEye className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Chi tiết &amp; Viền</span>
                </div>
                <EditSlider icon={Focus} track={TONE_TRACK.clarity} label="Độ nét (Clarity)" value={currentEdit.color.clarity} min={0} max={100} onChange={(v) => handleColorChange({ clarity: v })} />
                <EditSlider icon={Aperture} track={TONE_TRACK.vignette} label="Tối viền (Vignette)" value={currentEdit.color.vignette} min={0} max={100} onChange={(v) => handleColorChange({ vignette: v })} />
              </div>

              <div className="space-y-1.5 pt-1">
                <ApplyToSelectedButton
                  testId="apply-color-selected-btn"
                  count={otherSelectedCount}
                  disabled={batchBusy}
                  label="Áp màu này"
                  onClick={() =>
                    onBatchApplyColor(
                      { ...currentEdit.color },
                      photo ? selectedIds.filter((id) => id !== photo.id) : selectedIds
                    )
                  }
                />
                <button
                  type="button"
                  onClick={() =>
                    commitEdit({
                      ...clonePhotoEdit(currentEdit),
                      color: { ...DEFAULT_COLOR_ADJUSTMENTS },
                    })
                  }
                  className="w-full py-2 rounded-lg bg-[#19191D] hover:bg-[#232329] border border-white/[0.08] text-xs text-[#A1A1AA] hover:text-[#F4F3EF] cursor-pointer"
                >
                  Đặt lại màu về 0
                </button>
              </div>
            </>
          )}

          {tool === 'wrinkle' && (
            <>
              <div className="rounded-xl border border-[#E5A93B]/30 bg-[#E5A93B]/[0.06] p-3 space-y-2.5">
                <button
                  type="button"
                  data-testid="auto-wrinkle-btn"
                  disabled={batchBusy}
                  onClick={handleToggleAutoWrinkle}
                  className={`w-full inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-xs font-semibold cursor-pointer transition-colors disabled:opacity-50 ${
                    currentEdit.autoBackdropSmooth
                      ? 'bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C]'
                      : 'bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C]'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>
                    {currentEdit.autoBackdropSmooth
                      ? 'Đang bật Auto xoá nhăn (Bấm để tắt)'
                      : 'Auto xoá nhăn phông'}
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="batch-auto-wrinkle-btn"
                  disabled={batchBusy || selectedCount === 0}
                  onClick={() => void runBatchAutoWrinkle()}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-white/[0.12] bg-[#19191D] hover:bg-[#232329] text-[11px] font-medium text-[#F4F3EF] cursor-pointer disabled:opacity-45"
                >
                  <CopyCheck className="w-3.5 h-3.5 text-[#E5A93B]" />
                  <span>Auto nhăn ({selectedCount} ảnh)</span>
                </button>

                <p className="text-[11px] text-[#A1A1AA] leading-relaxed">
                  Tự dựng bản đồ ánh sáng 4 góc (bilinear) + khóa cạnh Sobel giúp phẳng phông vải mà giữ nguyên tóc, vai &amp; khuôn mặt.
                </p>

                {currentEdit.autoBackdropSmooth && (
                  <div className="space-y-2.5 pt-1">
                    <EditSlider
                      label="Độ mịn phông"
                      value={Math.round(currentEdit.autoBackdropStrength * 100)}
                      min={10}
                      max={100}
                      display={`${Math.round(currentEdit.autoBackdropStrength * 100)}%`}
                      onChange={(v) =>
                        commitEdit({
                          ...clonePhotoEdit(currentEdit),
                          autoBackdropStrength: v / 100,
                        }, false)
                      }
                    />
                    <EditSlider
                      label="Dung sai màu phông"
                      value={currentEdit.autoBackdropTolerance}
                      min={10}
                      max={65}
                      onChange={(v) =>
                        commitEdit({
                          ...clonePhotoEdit(currentEdit),
                          autoBackdropTolerance: v,
                        }, false)
                      }
                    />
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-[#E5A93B]/30 bg-[#E5A93B]/[0.06] p-3 space-y-2.5">
                <button
                  type="button"
                  data-testid="ai-erase-btn"
                  disabled={aiState === 'unavailable'}
                  onClick={() => {
                    const next = !wrinkleAiBrush;
                    setWrinkleAiBrush(next);
                    if (next) preloadAiInpainter();
                  }}
                  className={`w-full inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-xs font-semibold cursor-pointer transition-colors disabled:opacity-50 ${
                    wrinkleAiBrush
                      ? 'bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C]'
                      : 'border border-[#E5A93B]/50 bg-[#19191D] hover:bg-[#232329] text-[#F6D58E]'
                  }`}
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>{wrinkleAiBrush ? 'Đang dùng cọ Xoá bằng AI (bấm để tắt)' : 'Xoá bằng AI'}</span>
                </button>
                <p className="text-[11px] text-[#A1A1AA] leading-relaxed">
                  Tô lên <strong className="text-[#F4F3EF]">nếp nhăn sâu, vết bẩn, vật thừa</strong> trên phông: vùng tô hiện màu đỏ, AI sẽ vẽ lại chỗ đó (chạy trên card đồ hoạ, không cần mạng).
                </p>
                <div className="text-[11px] text-[#D4D4D8]">
                  {aiState === 'unavailable'
                    ? 'Máy này không chạy được AI (thiếu WebGPU). Hãy dùng cọ xoá nhăn thủ công bên dưới.'
                    : aiState === 'loading'
                      ? 'Đang nạp AI… (lần đầu mất vài giây)'
                      : aiState === 'running'
                        ? 'AI đang vá…'
                        : aiState === 'ready'
                          ? 'AI sẵn sàng.'
                          : 'AI sẽ nạp khi bạn bật cọ.'}
                </div>
                {wrinkleAiBrush && (
                  <EditSlider
                    label="Cỡ cọ AI"
                    value={Math.round(aiEraseRadius * 1000)}
                    min={6}
                    max={140}
                    display={`${Math.round(aiEraseRadius * 1000)}`}
                    onChange={(v) => setAiEraseRadius(v / 1000)}
                  />
                )}
                {activeStrokeCounts.aiErase > 0 && (
                  <button
                    type="button"
                    onClick={() => clearStrokesByTool('ai_erase', 'xoá bằng AI')}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-red-500/25 bg-red-500/10 text-xs text-red-200 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Xoá {activeStrokeCounts.aiErase} nét AI đã tô</span>
                  </button>
                )}
              </div>

              <div className="space-y-3 pt-1 border-t border-white/[0.07]">
                <div className="text-xs font-semibold text-[#F6D58E]">
                  Cọ xoá nhăn thủ công
                </div>
                {wrinkleAiBrush && (
                  <p className="text-[11px] text-amber-200">
                    Đang dùng cọ Xoá bằng AI. Tắt nút ở trên để quay lại cọ xoá nhăn thủ công.
                  </p>
                )}
                <EditSlider
                  label="Cỡ cọ"
                  value={Math.round(wrinkleRadius * 1000)}
                  min={20}
                  max={140}
                  display={`${Math.round(wrinkleRadius * 1000)}`}
                  onChange={(v) => setWrinkleRadius(v / 1000)}
                />
                <EditSlider
                  label="Độ mượt"
                  value={Math.round(wrinkleStrength * 100)}
                  min={15}
                  max={100}
                  display={`${Math.round(wrinkleStrength * 100)}%`}
                  onChange={(v) => setWrinkleStrength(v / 100)}
                />
                <EditSlider
                  label="Giữ cạnh nét"
                  value={wrinkleTolerance}
                  min={12}
                  max={85}
                  onChange={setWrinkleTolerance}
                />
                {activeStrokeCounts.wrinkle > 0 && (
                  <button
                    type="button"
                    onClick={() => clearStrokesByTool('wrinkle_smooth', 'xoá nhăn')}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-red-500/25 bg-red-500/10 text-xs text-red-200 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Xoá {activeStrokeCounts.wrinkle} nét đã vẽ</span>
                  </button>
                )}
              </div>

              <div className="space-y-1.5 pt-1 border-t border-white/[0.07]">
                <ApplyToSelectedButton
                  testId="apply-backdrop-selected-btn"
                  count={otherSelectedCount}
                  disabled={batchBusy}
                  label="Áp thiết lập xoá phông"
                  onClick={() =>
                    applyToSelected(
                      {
                        autoBackdropSmooth: currentEdit.autoBackdropSmooth,
                        autoBackdropStrength: currentEdit.autoBackdropStrength,
                        autoBackdropTolerance: currentEdit.autoBackdropTolerance,
                      },
                      'Đã áp thiết lập xoá phông'
                    )
                  }
                />
                {countManualStrokes(['wrinkle_smooth', 'ai_erase']) > 0 && (
                  <>
                    <ApplyToSelectedButton
                      testId="apply-backdrop-strokes-selected-btn"
                      count={otherSelectedCount}
                      disabled={batchBusy}
                      label={`Áp thiết lập + ${countManualStrokes(['wrinkle_smooth', 'ai_erase'])} nét cọ`}
                      onClick={() =>
                        applyToSelected(
                          {
                            autoBackdropSmooth: currentEdit.autoBackdropSmooth,
                            autoBackdropStrength: currentEdit.autoBackdropStrength,
                            autoBackdropTolerance: currentEdit.autoBackdropTolerance,
                          },
                          'Đã áp thiết lập + nét cọ xoá phông',
                          ['wrinkle_smooth', 'ai_erase']
                        )
                      }
                    />
                    <p className="text-[10px] text-[#71717A] leading-snug">
                      Nét cọ được chép theo vị trí tương đối, hợp với loạt ảnh cùng góc chụp. Nét cọ phông cũ của các ảnh kia sẽ bị thay.
                    </p>
                  </>
                )}
              </div>
            </>
          )}

          {tool === 'lip' && (
            <>
              <div className="rounded-xl border border-[#E5A93B]/30 bg-[#E5A93B]/[0.06] p-3 space-y-2.5">
                <button
                  type="button"
                  data-testid="auto-lip-btn"
                  disabled={batchBusy}
                  onClick={() => void handleToggleAutoLip()}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  <Droplet className="w-3.5 h-3.5" />
                  <span>
                    {currentEdit.autoLipEnabled
                      ? 'Đang bật Auto tô môi (Bấm để tắt)'
                      : 'Auto tô môi'}
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="batch-auto-lip-btn"
                  disabled={batchBusy || selectedCount === 0}
                  onClick={() => void runBatchAutoLip()}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-white/[0.12] bg-[#19191D] hover:bg-[#232329] text-[11px] font-medium text-[#F4F3EF] cursor-pointer disabled:opacity-45"
                >
                  <CopyCheck className="w-3.5 h-3.5 text-[#E5A93B]" />
                  <span>Auto môi ({selectedCount} ảnh)</span>
                </button>

                <p className="text-[11px] text-[#A1A1AA] leading-relaxed">
                  Tự dò vùng môi theo tỷ lệ đỏ tương đối với da má, loại trừ răng trắng và hoà trộn Soft-Light giữ vân môi tự nhiên.
                </p>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-medium text-[#A1A1AA]">Chọn màu son</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {LIP_COLOR_SWATCHES.map((sw) => {
                    const active = lipColor.toLowerCase() === sw.hex.toLowerCase();
                    return (
                      <button
                        key={sw.hex}
                        type="button"
                        data-testid={`lip-swatch-${sw.hex.replace('#', '')}`}
                        onClick={() => updateLipColor(sw.hex)}
                        className={`flex items-center gap-1.5 px-2 py-2 rounded-lg border text-[11px] cursor-pointer ${
                          active
                            ? 'bg-[#222228] border-[#E5A93B] text-[#F4F3EF]'
                            : 'bg-[#19191D] border-white/[0.08] text-[#A1A1AA] hover:text-[#F4F3EF]'
                        }`}
                      >
                        <span
                          className="w-3.5 h-3.5 rounded-full shrink-0 border border-white/25 flex items-center justify-center"
                          style={{ backgroundColor: sw.hex }}
                        >
                          {active && <Check className="w-2.5 h-2.5 text-white" />}
                        </span>
                        <span className="truncate">{sw.name}</span>
                      </button>
                    );
                  })}
                </div>
                <label className="flex items-center justify-between px-3 py-2 rounded-lg bg-[#19191D] border border-white/[0.08] text-xs text-[#D4D4D8] cursor-pointer">
                  <span>Màu tuỳ chỉnh</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] text-[#A1A1AA] uppercase">{lipColor}</span>
                    <input
                      type="color"
                      value={lipColor}
                      onChange={(e) => updateLipColor(e.target.value)}
                      className="w-6 h-6 bg-transparent border-0 cursor-pointer"
                    />
                  </div>
                </label>
              </div>

              <div className="space-y-3 pt-1 border-t border-white/[0.07]">
                <EditSlider
                  label="Độ đậm màu son"
                  value={Math.round(lipOpacity * 100)}
                  min={10}
                  max={95}
                  display={`${Math.round(lipOpacity * 100)}%`}
                  onChange={(v) => updateLipOpacity(v / 100)}
                />
                <EditSlider
                  label="Độ bóng tự nhiên"
                  value={Math.round(lipGloss * 100)}
                  min={0}
                  max={100}
                  display={`${Math.round(lipGloss * 100)}%`}
                  onChange={(v) => updateLipGloss(v / 100)}
                />
                <div className="pt-1 border-t border-white/[0.06] space-y-2.5">
                  <div className="text-[11px] font-semibold text-[#F6D58E]">
                    Chỉnh cọ tô tay thêm
                  </div>
                  <EditSlider
                    label="Cỡ cọ môi"
                    value={Math.round(lipRadius * 1000)}
                    min={6}
                    max={60}
                    display={`${Math.round(lipRadius * 1000)}`}
                    onChange={(v) => setLipRadius(v / 1000)}
                  />
                </div>
                {activeStrokeCounts.lip > 0 && (
                  <button
                    type="button"
                    onClick={() => clearStrokesByTool('lip_tint', 'tô môi')}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-red-500/25 bg-red-500/10 text-xs text-red-200 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Xoá {activeStrokeCounts.lip} nét tô môi tay</span>
                  </button>
                )}
              </div>

              <div className="space-y-1.5 pt-1 border-t border-white/[0.07]">
                <ApplyToSelectedButton
                  testId="apply-lip-selected-btn"
                  count={otherSelectedCount}
                  disabled={batchBusy}
                  label="Áp thiết lập tô môi"
                  onClick={() =>
                    applyToSelected(
                      {
                        autoLipEnabled: Boolean(currentEdit.autoLipEnabled),
                        autoLipColor: currentEdit.autoLipColor ?? lipColor,
                        autoLipOpacity: currentEdit.autoLipOpacity ?? lipOpacity,
                        autoLipGloss: currentEdit.autoLipGloss ?? lipGloss,
                      },
                      'Đã áp thiết lập tô môi'
                    )
                  }
                />
              </div>
            </>
          )}

          {tool === 'heal' && (
            <div className="space-y-3.5">
              <div className="rounded-xl border border-[#E5A93B]/30 bg-[#E5A93B]/[0.06] p-3 space-y-2.5">
                <button
                  type="button"
                  data-testid="auto-spots-btn"
                  disabled={autoSpotBusy || batchBusy}
                  onClick={() => void handleAutoSpotsCurrent()}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] text-xs font-semibold cursor-pointer disabled:opacity-55"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>{autoSpotBusy ? 'Đang quét mụn & vết…' : 'Auto xoá mụn & vết'}</span>
                </button>

                <button
                  type="button"
                  data-testid="batch-auto-spots-btn"
                  disabled={batchBusy || selectedCount === 0}
                  onClick={() => void runBatchAutoSpots()}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-white/[0.12] bg-[#19191D] hover:bg-[#232329] text-[11px] font-medium text-[#F4F3EF] cursor-pointer disabled:opacity-45"
                >
                  <CopyCheck className="w-3.5 h-3.5 text-[#E5A93B]" />
                  <span>Auto vết ({selectedCount} ảnh)</span>
                </button>

                <div className="pt-1 space-y-2.5">
                  <EditSlider
                    label="Độ nhạy quét mụn"
                    value={autoSpotSensitivity}
                    min={15}
                    max={95}
                    display={`${autoSpotSensitivity}`}
                    onChange={setAutoSpotSensitivity}
                  />
                  <label className="flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={autoSpotBackdropDust}
                      onChange={(e) => setAutoSpotBackdropDust(e.target.checked)}
                      className="accent-[#E5A93B]"
                    />
                    <span>Quét cả bụi trên phông</span>
                  </label>
                </div>

                {activeStrokeCounts.autoHeal > 0 && (
                  <button
                    type="button"
                    data-testid="clear-auto-spots-btn"
                    onClick={() => {
                      const remaining = currentEdit.strokes.filter(
                        (s) => !s.id.startsWith('auto_spot_')
                      );
                      commitEdit({ ...clonePhotoEdit(currentEdit), strokes: remaining });
                      onNotify(`Đã xoá ${activeStrokeCounts.autoHeal} điểm mụn auto.`, 'info');
                    }}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-[11px] text-amber-200 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Xoá {activeStrokeCounts.autoHeal} điểm auto</span>
                  </button>
                )}
              </div>

              <div className="rounded-xl border border-[#E5A93B]/30 bg-[#E5A93B]/[0.06] p-3 space-y-2.5">
                <button
                  type="button"
                  data-testid="auto-clothes-btn"
                  disabled={batchBusy}
                  onClick={handleToggleAutoClothes}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] text-[#0B0B0C] text-xs font-semibold cursor-pointer disabled:opacity-55"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>
                    {currentEdit.autoClothesSmooth ? 'Đang bật xoá nhăn áo (bấm để tắt)' : 'AI xoá nhăn áo'}
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="batch-auto-clothes-btn"
                  disabled={batchBusy || selectedCount === 0}
                  onClick={() => void runBatchAutoClothes()}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-white/[0.12] bg-[#19191D] hover:bg-[#232329] text-[11px] font-medium text-[#F4F3EF] cursor-pointer disabled:opacity-45"
                >
                  <CopyCheck className="w-3.5 h-3.5 text-[#E5A93B]" />
                  <span>Nhăn áo ({selectedCount} ảnh)</span>
                </button>
                {currentEdit.autoClothesSmooth && (
                  <EditSlider
                    label="Độ mịn áo"
                    value={Math.round((currentEdit.autoClothesStrength ?? 0.6) * 100)}
                    min={20}
                    max={100}
                    display={`${Math.round((currentEdit.autoClothesStrength ?? 0.6) * 100)}%`}
                    onChange={(v) =>
                      commitEdit(
                        { ...clonePhotoEdit(currentEdit), autoClothesStrength: v / 100 },
                        false
                      )
                    }
                  />
                )}
              </div>

              <div className="space-y-3 pt-1 border-t border-white/[0.07]">
                <div className="text-xs font-semibold text-[#F6D58E]">
                  Cọ chấm vết thủ công
                </div>
                <p className="text-[11px] text-[#A1A1AA] leading-relaxed">
                  Chấm trực tiếp lên <strong className="text-[#F4F3EF]">mụn, vết thâm, bụi bẩn</strong> để tự vá bằng da sạch (giữ hạt da tự nhiên).
                </p>
                <EditSlider
                  label="Cỡ cọ chấm vết"
                  value={Math.round(healRadius * 1000)}
                  min={6}
                  max={80}
                  display={`${Math.round(healRadius * 1000)}`}
                  onChange={(v) => setHealRadius(v / 1000)}
                />
                <EditSlider
                  label="Độ hoà trộn"
                  value={Math.round(healStrength * 100)}
                  min={25}
                  max={100}
                  display={`${Math.round(healStrength * 100)}%`}
                  onChange={(v) => setHealStrength(v / 100)}
                />
                {activeStrokeCounts.heal > 0 && (
                  <button
                    type="button"
                    onClick={() => clearStrokesByTool('spot_heal', 'xoá vết')}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-red-500/25 bg-red-500/10 text-xs text-red-200 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Xoá tất cả {activeStrokeCounts.heal} điểm đã vá</span>
                  </button>
                )}
              </div>

              <div className="space-y-1.5 pt-1 border-t border-white/[0.07]">
                <ApplyToSelectedButton
                  testId="apply-clothes-selected-btn"
                  count={otherSelectedCount}
                  disabled={batchBusy}
                  label="Áp thiết lập xoá nhăn áo"
                  onClick={() =>
                    applyToSelected(
                      {
                        autoClothesSmooth: Boolean(currentEdit.autoClothesSmooth),
                        autoClothesStrength: currentEdit.autoClothesStrength ?? 0.6,
                      },
                      'Đã áp thiết lập xoá nhăn áo'
                    )
                  }
                />
                <p className="text-[10px] text-[#71717A] leading-snug">
                  Mụn &amp; vết ở mỗi ảnh một khác, hãy dùng nút “Auto vết” ở trên để quét riêng từng ảnh.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Docked Batch Export Footer (With / Without Watermark) */}
        <div className="shrink-0 p-3.5 border-t border-white/[0.1] bg-[#0D0D10] space-y-2.5">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#16161A] border border-white/[0.08]">
            <button
              type="button"
              data-testid="edit-wm-on"
              onClick={() => onChangeIncludeWatermark(true)}
              className={`py-1.5 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                includeWatermark
                  ? 'bg-[#E5A93B] text-[#0B0B0C]'
                  : 'text-[#A1A1AA] hover:text-[#F4F3EF]'
              }`}
            >
              Chèn Watermark
            </button>
            <button
              type="button"
              data-testid="edit-wm-off"
              onClick={() => onChangeIncludeWatermark(false)}
              className={`py-1.5 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                !includeWatermark
                  ? 'bg-[#E5A93B] text-[#0B0B0C]'
                  : 'text-[#A1A1AA] hover:text-[#F4F3EF]'
              }`}
            >
              Không chèn
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              disabled={selectedCount === 0 || exportBusy || batchBusy}
              onClick={onOpenLocalSave}
              className="inline-flex items-center justify-center gap-1 py-2 px-2 rounded-lg bg-[#19191D] hover:bg-[#232329] border border-white/[0.1] text-[11px] font-medium text-[#F4F3EF] cursor-pointer disabled:opacity-40 whitespace-nowrap"
            >
              <HardDriveDownload className="w-3.5 h-3.5 text-[#E5A93B] shrink-0" />
              <span>Lưu ({selectedCount})</span>
            </button>
            <button
              type="button"
              data-testid="edit-export-zip-btn"
              disabled={selectedCount === 0 || exportBusy || batchBusy}
              onClick={onQuickDownloadZip}
              className="inline-flex items-center justify-center gap-1 py-2 px-2 rounded-lg bg-[#E5A93B] hover:bg-[#F0B84F] text-[11px] font-semibold text-[#0B0B0C] cursor-pointer disabled:opacity-40 whitespace-nowrap"
            >
              <FolderArchive className="w-3.5 h-3.5 shrink-0" />
              <span>ZIP ({selectedCount})</span>
            </button>
            <button
              type="button"
              disabled={selectedCount === 0 || exportBusy || batchBusy}
              onClick={onQuickExportDrive}
              className="inline-flex items-center justify-center gap-1 py-2 px-2 rounded-lg bg-[#19191D] hover:bg-[#232329] border border-white/[0.1] text-[11px] font-medium text-[#F4F3EF] cursor-pointer disabled:opacity-40 whitespace-nowrap"
            >
              <CloudUpload className="w-3.5 h-3.5 text-[#E5A93B] shrink-0" />
              <span>Drive</span>
            </button>
          </div>

          <div className="text-[10px] text-[#71717A] text-center leading-tight">
            {includeWatermark
              ? 'Xuất ảnh đã sửa + Watermark + Anti-AI'
              : 'Chỉ xuất ảnh đã sửa + Resize (không chèn dấu)'}
          </div>
        </div>
      </aside>
    </div>
  );
}

function EditSlider({
  label,
  value,
  min,
  max,
  step = 1,
  display,
  onChange,
  onReset,
  icon: Icon,
  track,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  display?: string;
  onChange: (value: number) => void;
  onReset?: () => void;
  /** Optional illustration icon shown before the label. */
  icon?: LucideIcon;
  /** Optional CSS gradient painted on the track (Photoshop/Lightroom style). */
  track?: string;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span
          className={`inline-flex items-center gap-1.5 text-[#A1A1AA] ${onReset ? 'cursor-pointer' : ''}`}
          title={onReset ? 'Nhấp đúp để đặt lại về 0' : undefined}
          onDoubleClick={onReset}
        >
          {Icon && <Icon className="edit-slider-icon w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
          {label}
        </span>
        <span className="font-mono text-[11px] tabular-nums text-[#E4E4E7]">
          {display ?? (value > 0 ? `+${value}` : `${value}`)}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className={track ? 'tone-slider w-full cursor-pointer' : 'w-full accent-[#E5A93B] cursor-pointer'}
        style={track ? ({ '--tone-track': track } as React.CSSProperties) : undefined}
      />
    </div>
  );
}

/** Track gradients for the colour tab, modelled on Lightroom/Photoshop Camera Raw. */
const TONE_TRACK = {
  exposure: 'linear-gradient(90deg, #000000, #ffffff)',
  contrast: 'linear-gradient(90deg, #8f8f8f, #5c5c5c 50%, #111111 75%, #f5f5f5)',
  highlights: 'linear-gradient(90deg, #5a5a5a, #ffffff)',
  shadows: 'linear-gradient(90deg, #000000, #9a9a9a)',
  whites: 'linear-gradient(90deg, #8a8a8a, #ffffff)',
  blacks: 'linear-gradient(90deg, #000000, #6e6e6e)',
  temperature: 'linear-gradient(90deg, #2f6bff, #eef2f7 50%, #ffc21a)',
  tint: 'linear-gradient(90deg, #1fbf4a, #eef2f7 50%, #e03bd6)',
  vibrance: 'linear-gradient(90deg, #8a8a8a, #b07cc6 55%, #d02bff)',
  saturation:
    'linear-gradient(90deg, #808080, #ff3b3b 55%, #ffd23b 66%, #3bd16a 77%, #3b8bff 88%, #b23bff)',
  clarity: 'linear-gradient(90deg, #c7cbd1, #3f4652)',
  vignette: 'linear-gradient(90deg, #f3f4f6, #111111)',
} as const;
