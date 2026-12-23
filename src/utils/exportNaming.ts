/**
 * Export naming: custom file names (prefix / main / suffix / sequence number),
 * custom folder name and "single folder" mode. Pure functions, no I/O.
 * Never touches the source photo names; only the names written on output.
 */

export interface ExportNamingConfig {
  /** false = legacy naming and folder structure, everything below is ignored */
  enabled: boolean;
  /** 'original' keeps the source base name as the main part, 'custom' uses mainName */
  nameMode: 'original' | 'custom';
  prefix: string;
  mainName: string;
  suffix: string;
  separator: string;
  numbering: boolean;
  startNumber: number;
  digits: number;
  /** user typed output folder name; supports {ngay} and {album} */
  folderName: string;
  /** true = every file goes into the single folder `folderName`, no sub folders */
  singleFolder: boolean;
}

export const DEFAULT_EXPORT_NAMING: ExportNamingConfig = {
  enabled: false,
  nameMode: 'original',
  prefix: '',
  mainName: '',
  suffix: '',
  separator: '_',
  numbering: false,
  startNumber: 1,
  digits: 3,
  folderName: '',
  singleFolder: false,
};

const INVALID_CHARS = /[\\/:*?"<>|\u0000-\u001f]+/g;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function sanitizeNamePart(value: string): string {
  return (value || '')
    .replace(INVALID_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|[. ]+$/g, '');
}

function safeSeparator(value: string): string {
  return (value || '').replace(INVALID_CHARS, '').slice(0, 4);
}

export function formatDateStamp(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

export function resolveFolderName(
  folderName: string,
  ctx: { albumTitle?: string; date?: Date } = {}
): string {
  const resolved = (folderName || '')
    .replace(/\{ngay\}/gi, formatDateStamp(ctx.date))
    .replace(/\{album\}/gi, ctx.albumTitle || '');
  let clean = sanitizeNamePart(resolved).slice(0, 120);
  if (RESERVED.test(clean)) clean = `${clean}_`;
  return clean;
}

export function formatSequence(n: number, digits: number): string {
  const d = Math.max(1, Math.min(8, Math.round(digits) || 1));
  return String(Math.max(0, Math.round(n))).padStart(d, '0');
}

/**
 * Build the file name WITHOUT extension.
 * Parts are independent: any empty part is skipped (no dangling separators).
 */
export function buildCustomBaseName(
  cfg: ExportNamingConfig,
  originalBase: string,
  index: number // 0-based position in the export batch
): string {
  const sep = safeSeparator(cfg.separator);
  const main = cfg.nameMode === 'custom' ? cfg.mainName : originalBase;
  const parts = [
    sanitizeNamePart(cfg.prefix),
    sanitizeNamePart(main),
    cfg.numbering ? formatSequence(cfg.startNumber + index, cfg.digits) : '',
    sanitizeNamePart(cfg.suffix),
  ].filter(Boolean);
  let name = parts.join(sep).slice(0, 150);
  if (!name) name = sanitizeNamePart(originalBase) || 'anh';
  if (RESERVED.test(name)) name = `${name}_`;
  return name;
}

/** Returns a name not yet in `used` (case-insensitive, like Windows). Registers the result. */
export function reserveUniqueBase(used: Set<string>, dir: string, baseName: string): string {
  const make = (n: number) => (n > 1 ? `${baseName}_${n}` : baseName);
  let n = 1;
  let name = make(n);
  while (used.has(`${dir}/${name}`.toLowerCase())) {
    n += 1;
    name = make(n);
  }
  used.add(`${dir}/${name}`.toLowerCase());
  return name;
}

export interface PlannedExportPath {
  folder: string; // '' = chosen root
  baseName: string; // unique inside its folder, WITHOUT extension (ext is known only after rendering)
}

/**
 * Plan names + folders for a whole batch up front so names are deterministic
 * (independent of worker concurrency) and never collide inside the batch.
 */
export function planExportPaths(
  items: { name: string; relativeFolder?: string }[],
  cfg: ExportNamingConfig,
  ctx: { albumTitle?: string; date?: Date } = {}
): PlannedExportPath[] {
  const used = new Set<string>();
  const folderRoot = cfg.enabled ? resolveFolderName(cfg.folderName, ctx) : '';
  return items.map((item, i) => {
    const subs = (item.relativeFolder || '')
      .split(/[\\/]+/)
      .map((s) => s.trim())
      .filter((s) => s && s !== '.' && s !== '..');
    const folder =
      cfg.enabled && cfg.singleFolder
        ? folderRoot
        : [folderRoot, ...subs].filter(Boolean).join('/');
    const originalBase = (item.name || '').split(/[\\/]/).pop()!.replace(/\.[^./\\]+$/, '');
    const base = cfg.enabled ? buildCustomBaseName(cfg, originalBase, i) : originalBase;
    return { folder, baseName: reserveUniqueBase(used, folder, base) };
  });
}
