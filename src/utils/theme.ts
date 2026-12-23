export type ThemeMode = 'dark' | 'light';

const STORAGE_KEY = 'anti-ai-photo:theme';

export function getStoredTheme(): ThemeMode {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function applyTheme(mode: ThemeMode): void {
  document.documentElement.setAttribute('data-theme', mode);
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    /* storage unavailable: theme just won't persist */
  }
}

// Apply the saved theme as soon as this module loads (before first paint).
if (typeof document !== 'undefined') {
  document.documentElement.setAttribute('data-theme', getStoredTheme());
}
