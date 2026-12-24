export type PatternMode = 'tile' | 'stagger' | 'crosshatch' | 'center_tile';
export type ContentMode = 'text' | 'logo' | 'both';
export type ExportFormat = 'image/jpeg' | 'image/webp' | 'image/png';
export type ActiveView = 'studio' | 'edit' | 'local' | 'export' | 'manager';

export type WatermarkGridStyle = 'square' | 'diagonal' | 'lines';
export type WatermarkColorMode = 'solid' | 'gradient';
export type WatermarkFontFamily =
  | 'jakarta'
  | 'arial'
  | 'tahoma'
  | 'segoe'
  | 'verdana'
  | 'trebuchet'
  | 'calibri'
  | 'cambria'
  | 'times'
  | 'georgia'
  | 'courier'
  | 'impact';
export type FaceZonePreset = 'baby_seated' | 'portrait_upper' | 'center' | 'custom';

export interface DetectedFacePoint {
  x: number; // 0..1 normalized
  y: number; // 0..1 normalized
}

/** Soft lip mask produced by MediaPipe Face Mesh (normalized coordinates of the owning image). */
export interface LipMask {
  x0: number; // normalized left of the mask box (may be < 0 near image edges)
  y0: number; // normalized top
  w: number; // normalized width
  h: number; // normalized height
  cols: number;
  rows: number;
  data: Uint8Array; // cols*rows, 0..255 lip probability
}

export interface DetectedFaceZone {
  lipMask?: LipMask;
  x: number; // 0..1 center X
  y: number; // 0..1 center Y
  rx: number; // 0..0.5 radius X (unpadded base radius)
  ry: number; // 0..0.5 radius Y (unpadded base radius)
  score?: number;
  rightEye?: DetectedFacePoint;
  leftEye?: DetectedFacePoint;
  nose?: DetectedFacePoint;
  mouth?: DetectedFacePoint;
  tiltRad?: number; // head roll angle in radians (eye-to-eye)
}

export interface WatermarkConfig {
  contentMode: ContentMode;
  text: string;
  subtext: string;
  pattern: PatternMode;
  crossEnabled?: boolean; // repeated diagonal watermark on/off (default on)
  angle: number; // -60 to 60 degrees
  opacity: number; // 0.05 to 0.90
  fontSize: number; // 14 to 72 (relative to 1000px base width)
  spacingX: number; // 1.0 to 3.5 multiplier
  spacingY: number; // 0.9 to 3.5 multiplier
  color: string; // hex color
  useShadow: boolean;
  useStroke: boolean;
  logoDataUrl: string | null;
  logoScale: number; // 0.5 to 2.2
  showCornerStamp: boolean;
  cornerText: string;
  showPhotoCode: boolean;
  uppercase: boolean;
  fontWeight: 'normal' | 'bold';
  letterSpacing: number; // 0 to 8
  fontFamily?: WatermarkFontFamily; // text font for all watermark lines
  fontItalic?: boolean; // italic main/sub text
  subFontScale?: number; // 0.25 to 1.0 — subtext size relative to main text (default 0.44)
  trackingFontScale?: number; // 0.25 to 1.0 — Anti-AI client tracking line size relative to main text (default 0.44)
  cornerFontSize?: number; // 8 to 48 — corner copyright / photo code size (relative to 900px base, default 13)
  photoCodeFontSize?: number; // 8 to 48 — original photo code size; falls back to cornerFontSize
  // --- Text style (all optional: configs saved before these existed render exactly as before) ---
  colorMode?: WatermarkColorMode; // 'solid' (default) or 'gradient'
  gradientColor?: string; // hex — second gradient color (first is `color`)
  gradientAngle?: number; // 0 to 360 degrees
  fontWeightValue?: number; // 100 to 900 — main text weight (overrides fontWeight)
  subFontWeightValue?: number; // 100 to 900 — subtext weight (default 500)
  subColor?: string; // hex — subtext color (default: same as main text)
  showSubtext?: boolean; // false hides the subtext line (default true)
  subLetterSpacing?: number; // 0 to 12 — subtext letter spacing (default derived from letterSpacing)
  lineSpacing?: number; // -0.5 to 2 — extra gap between main text and subtext
  strokeColor?: string; // hex — outline color used when useStroke is on
  strokeWidth?: number; // 0.5 to 8 — outline width (relative to 900px base)
  shadowColor?: string; // hex — shadow color used when useShadow is on
  shadowBlur?: number; // 0 to 30 — shadow blur (relative to 900px base)
  shadowDistance?: number; // 0 to 24 — shadow offset distance (relative to 900px base)
  shadowAngle?: number; // 0 to 360 — shadow direction (0 = right, 90 = down)
  gridEnabled: boolean;
  gridStyle: WatermarkGridStyle;
  gridSpacing: number; // 24 to 160 px relative to base scale
  gridOpacity: number; // 0.05 to 0.70
  gridLineWidth: number; // 0.5 to 4 px
  gridColor: string; // hex color
  avoidFaceEnabled: boolean;
  avoidFaceAutoDetect?: boolean; // fast offline multi-face auto-detection (default true)
  avoidFaceMaxPeople?: number; // 1, 2, or 6 max faces to clear
  avoidFacePadding?: number; // 0.95 to 1.75 multiplier around detected face oval
  avoidFaceFallbackManual?: boolean; // fall back to manual oval if 0 faces detected
  avoidFacePreset: FaceZonePreset;
  avoidFaceX: number; // 0.1 to 0.9 of image width
  avoidFaceY: number; // 0.1 to 0.9 of image height
  avoidFaceRadiusX: number; // 0.08 to 0.42 of image width
  avoidFaceRadiusY: number; // 0.08 to 0.42 of image height
  avoidFaceFeather: number; // 0 to 1 softness
  avoidFaceClearStrength: number; // 0.3 to 1.0 opacity reduction over face
  avoidFaceApplyToGrid: boolean; // also fade visible grid overlay over face
}

export type AntiAiLevel = 'off' | 'medium' | 'strong' | 'max' | 'extreme';
export type ResizeMode = 'percent' | 'exact';

export interface ProtectionConfig {
  resizeEnabled: boolean; // checkbox toggle for resizing before export
  compressEnabled: boolean; // checkbox toggle for custom image quality/format compression
  resizeMode: ResizeMode;
  resizeWidth: number; // target width in px for 'exact' mode
  resizeHeight: number; // target height in px for 'exact' mode
  resizePercent: number; // 10 to 100 for 'percent' mode
  resizeAllowUpscale: boolean; // false prevents enlarging smaller photos
  quality: number; // 0.40 to 0.95
  format: ExportFormat;
  stripExif: boolean; // always true on canvas export
  antiAiLevel: AntiAiLevel;
  antiAiNoise: boolean; // adversarial pixel perturbation
  antiAiNoiseIntensity: number; // 0 to 24 RGB delta
  antiInpaintGrid: boolean; // harmonic diagonal cross mesh
  antiInpaintIntensity: number; // 0.02 to 0.22
  antiAiMicroDots: boolean; // high-frequency luminance dot matrix
  antiAiDualPolarity: boolean; // dual light/dark edge watermark text
  addProofBorder: boolean;
  clientTrackingEnabled: boolean;
  clientTrackingText: string; // e.g. "Gửi riêng: Chị Lan - 0987***210"
  blockRightClick: boolean;
  blockShortcuts: boolean;
  blurOnFocusLoss: boolean;
  pinCode: string; // empty or 4-6 digits
}

export interface AlbumMeta {
  title: string;
  studioName: string;
  contactInfo: string;
  noteForClient: string;
}

export interface PhotoCropRect {
  x: number; // 0..1 normalized left
  y: number; // 0..1 normalized top
  w: number; // 0.05..1 normalized width
  h: number; // 0.05..1 normalized height
}

export interface ColorAdjustments {
  exposure: number; // -100..100
  contrast: number; // -100..100
  highlights: number; // -100..100
  shadows: number; // -100..100
  whites: number; // -100..100
  blacks: number; // -100..100
  temperature: number; // -100..100 (cool..warm)
  tint: number; // -100..100 (green..magenta)
  vibrance: number; // -100..100
  saturation: number; // -100..100
  clarity: number; // 0..100 (lightweight unsharp/detail)
  vignette: number; // 0..100
  whiteBalance?: WhiteBalanceMode; // UI label of the chosen WB preset (temperature/tint hold the values)
  colorEnabled?: boolean; // false = Temperature/Tint/Vibrance/Saturation ignored (default on)
}

export type WhiteBalanceMode =
  | 'as_shot'
  | 'auto'
  | 'daylight'
  | 'cloudy'
  | 'shade'
  | 'tungsten'
  | 'fluorescent'
  | 'custom';

// ai_erase: repainted by the LaMa inpainting model (falls back to spot healing without a GPU)
export type RetouchBrushTool = 'spot_heal' | 'wrinkle_smooth' | 'lip_tint' | 'ai_erase';

export interface RetouchPoint {
  x: number; // 0..1 normalized on cropped+oriented image
  y: number; // 0..1 normalized on cropped+oriented image
}

export interface RetouchStroke {
  id: string;
  tool: RetouchBrushTool;
  points: RetouchPoint[];
  radius: number; // 0.005..0.18 relative to max image dimension
  strength: number; // 0..1 opacity/intensity
  color?: string; // hex color for lip_tint
  gloss?: number; // 0..1 specular boost for lip_tint
  tolerance?: number; // 0..100 color distance tolerance for wrinkle_smooth
}

export interface PhotoEditConfig {
  crop: PhotoCropRect;
  rotation: 0 | 90 | 180 | 270;
  flipX: boolean;
  color: ColorAdjustments;
  autoBackdropSmooth: boolean;
  autoBackdropStrength: number; // 0..1
  autoBackdropTolerance: number; // 8..65
  autoLipEnabled?: boolean;
  autoLipColor?: string; // hex color for auto lip tint
  autoLipOpacity?: number; // 0..1
  autoLipGloss?: number; // 0..1
  autoClothesSmooth?: boolean; // AI clothing de-wrinkle
  autoClothesStrength?: number; // 0..1
  strokes: RetouchStroke[];
}

export interface PhotoItem {
  id: string;
  code: string;
  name: string;
  relativeFolder?: string; // e.g. "Le cuoi/Chup gia dinh" (no leading/trailing slash)
  src: string;
  width: number;
  height: number;
  originalSizeBytes?: number;
  selectedForExport: boolean;
  clientPicked: boolean;
  clientNote: string;
  isSample?: boolean;
  edit?: PhotoEditConfig;
}

export interface WatermarkPreset {
  id: string;
  name: string;
  description: string;
  isCustom?: boolean;
  watermark: WatermarkConfig;
  protection?: Partial<ProtectionConfig>;
}
