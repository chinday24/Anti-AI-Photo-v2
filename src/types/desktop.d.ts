interface LocalScannedFile {
  relativeFolder: string;
  name: string;
  size: number;
  relativePath: string;
  previewUrl?: string;
}

interface LocalScanResult {
  rootDir: string;
  rootName: string;
  files: LocalScannedFile[];
}

interface AntiAiDesktopBridge {
  isElectron: boolean;
  demoV3?: boolean;
  verifyDemoV3?: (key: string) => Promise<import('../services/licenseService').LicenseVerifyOutcome>;
  openDemoV3Admin?: () => Promise<void>;
  platform: string;
  setExportActive: (active: boolean) => void;
  zoomIn: () => Promise<number>;
  zoomOut: () => Promise<number>;
  resetZoom: () => Promise<number>;
  toggleMaximize: () => Promise<boolean>;
  toggleFullscreen: () => Promise<boolean>;
  selectLocalFolder?: () => Promise<string | null>;
  scanLocalFolder?: (rootDir: string) => Promise<LocalScanResult | null>;
  readLocalFile?: (rootDir: string, relativePath: string) => Promise<Uint8Array | null>;
  writeLocalImage?: (payload: {
    rootDir: string;
    relativeFolder: string;
    fileName: string;
    bytes: Uint8Array;
    overwriteOnly: boolean;
    noReplace?: boolean;
  }) => Promise<{ ok: boolean; writtenPath?: string; skipped?: boolean; error?: string }>;
  openLocalFolder?: (rootDir: string) => Promise<boolean>;
  getMachineIdentity?: () => Promise<MachineIdentity>;
  loadSettingsSync?: () => Record<string, string>;
  saveSettings?: (payload: Record<string, string>) => void;
  saveSettingsSync?: (payload: Record<string, string>) => boolean;
}

interface MachineIdentity {
  machineId: string;
  rawCpuTag?: string;
  cpuLabel: string;
  source: 'hardware_cpu' | 'browser_fallback';
  verified?: boolean;
}

interface Window {
  antiAiDesktop?: AntiAiDesktopBridge;
  anbanDesktop?: AntiAiDesktopBridge;
}
