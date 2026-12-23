/**
 * Keeps the user's last settings across app restarts.
 *
 * All settings already live in localStorage. In the desktop (.exe) build we also
 * mirror them to a JSON file in the app's userData folder, so nothing is lost if
 * the local server port (= localStorage origin) changes between launches.
 *
 * Only plain UI / watermark settings are mirrored — never license, trial,
 * machine-id or Google auth data.
 */

export const STORAGE_UI_PREFS_KEY = 'antiai_ui_prefs_v1';
export const STORAGE_INSPECTOR_PREFS_KEY = 'antiai_inspector_prefs_v1';
export const STORAGE_COLOR_PRESETS_KEY = 'antiai_color_presets_v1';
/** Last export result per menu (states and reasons only, no image data) */
export const EXPORT_JOB_KEYS = {
  local: 'antiai_export_job_local_v1',
  drive: 'antiai_export_job_drive_v1',
} as const;

const PERSISTED_SETTING_KEYS = new Set<string>([
  STORAGE_COLOR_PRESETS_KEY,
  EXPORT_JOB_KEYS.local,
  EXPORT_JOB_KEYS.drive,
  'anban_custom_presets_v1',
  'anban_album_meta_v1',
  'anban_drive_org_v1',
  'antiai_drive_folder_by_account_v1',
  'antiai_protection_v1',
  'antiai_watermark_v1',
  'antiai_export_prefs_v1',
  'antiai_local_save_prefs_v1',
  STORAGE_UI_PREFS_KEY,
  STORAGE_INSPECTOR_PREFS_KEY,
]);

let installed = false;
let flushTimer: number | null = null;

function collectSettings(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of PERSISTED_SETTING_KEYS) {
    try {
      const value = localStorage.getItem(key);
      if (value !== null) out[key] = value;
    } catch {
      // ignore
    }
  }
  return out;
}

function flushNow(sync: boolean): void {
  const bridge = window.antiAiDesktop;
  if (!bridge) return;
  const payload = collectSettings();
  try {
    if (sync && bridge.saveSettingsSync) {
      bridge.saveSettingsSync(payload);
    } else if (bridge.saveSettings) {
      bridge.saveSettings(payload);
    }
  } catch {
    // ignore
  }
}

function scheduleFlush(): void {
  if (flushTimer !== null) window.clearTimeout(flushTimer);
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    flushNow(false);
  }, 400);
}

/**
 * Must run BEFORE React renders, so the App's initial useState() readers
 * already see the restored values.
 */
export function initSettingsPersistence(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  const bridge = window.antiAiDesktop;
  if (!bridge?.loadSettingsSync || !bridge.saveSettings) return;

  // 1. Restore settings from the desktop file when localStorage lost them
  try {
    const saved = bridge.loadSettingsSync();
    if (saved && typeof saved === 'object') {
      for (const [key, value] of Object.entries(saved)) {
        if (!PERSISTED_SETTING_KEYS.has(key) || typeof value !== 'string') continue;
        if (localStorage.getItem(key) === null) {
          localStorage.setItem(key, value);
        }
      }
    }
  } catch {
    // ignore corrupted file / storage errors
  }

  // 2. Mirror every future settings change to the desktop file
  const originalSetItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function patchedSetItem(this: Storage, key: string, value: string) {
    originalSetItem.call(this, key, value);
    if (this === window.localStorage && PERSISTED_SETTING_KEYS.has(key)) {
      scheduleFlush();
    }
  };

  // 3. Final synchronous save when the window closes
  window.addEventListener('beforeunload', () => {
    if (flushTimer !== null) {
      window.clearTimeout(flushTimer);
      flushTimer = null;
    }
    flushNow(true);
  });

  // Make sure the file exists right away with the current settings
  scheduleFlush();
}
