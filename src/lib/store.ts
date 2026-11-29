// Local store — settings + saved APIs (masked only).
// SECURITY NOTE: secrets (licence key, API keys) must go to the OS keyring
// in production — Windows Credential Manager / macOS Keychain via the Rust
// backend (see docs/platforms.md §4). This frontend store NEVER keeps a raw
// licence key or raw API key: only a masked display value + an
// "activated/saved" flag. The web build uses localStorage as a stand-in
// for the encrypted Rust store; the real desktop app replaces these
// persistence calls with Tauri commands.

export interface AppSettings {
  pair: string;
  topicId: string;
  length: string;
  voiceId: string;
  musicId: string;
  musicVolume: number;
  beatSyncEnabled: boolean;
  chartSpeed: number;
  customMusicName: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  beatSyncEnabled: true,
  chartSpeed: 1.5,
  customMusicName: "",
  length: "auto",
  musicId: "tu-tin",
  musicVolume: 0.6,
  pair: "XAUUSD",
  topicId: "bull-flag",
  voiceId: "vieneu-minh-anh",
};

export interface ActivationInfo {
  maskedKey: string;
  packageName: string;
  expiry: string;
  videosUsed: number;
  videosRemaining: number;
  activatedAt: string;
}

export interface SavedApi {
  id: string;
  name: string;
  provider: string;
  /** Masked only, e.g. AIza...1234. The raw key is never stored here. */
  maskedKey: string;
  status: "unchecked" | "ok" | "failed";
  models: string[];
  addedAt: string;
  endpoint?: string;
  region?: string;
}

const SETTINGS_KEY = "tradeclip.settings.v1";
const ACTIVATION_KEY = "tradeclip.activation.v1";
const APIS_KEY = "tradeclip.apis.v1";

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...(JSON.parse(raw) as Partial<T>) } as T;
  } catch {
    return fallback;
  }
}

function readList<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full / unavailable — settings simply do not persist.
  }
}

export function loadSettings(): AppSettings {
  return readJson<AppSettings>(SETTINGS_KEY, DEFAULT_SETTINGS);
}

export function saveSettings(settings: AppSettings): void {
  writeJson(SETTINGS_KEY, settings);
}

export function getActivation(): ActivationInfo | null {
  try {
    const raw = localStorage.getItem(ACTIVATION_KEY);
    return raw ? (JSON.parse(raw) as ActivationInfo) : null;
  } catch {
    return null;
  }
}

/** Store activation with the MASKED key only — never the raw licence key. */
export function setActivation(info: ActivationInfo): void {
  writeJson(ACTIVATION_KEY, info);
}

export function clearActivation(): void {
  try {
    localStorage.removeItem(ACTIVATION_KEY);
  } catch {
    // ignore
  }
}

export function isActivated(): boolean {
  return getActivation() !== null;
}

export function loadSavedApis(): SavedApi[] {
  return readList<SavedApi>(APIS_KEY);
}

export function saveSavedApis(apis: SavedApi[]): void {
  writeJson(APIS_KEY, apis);
}

export function addSavedApi(api: SavedApi): SavedApi[] {
  const list = loadSavedApis();
  if (list.some((a) => a.maskedKey === api.maskedKey)) return list;
  const next = [...list, api];
  saveSavedApis(next);
  return next;
}

export function removeSavedApi(id: string): SavedApi[] {
  const next = loadSavedApis().filter((a) => a.id !== id);
  saveSavedApis(next);
  return next;
}

export function updateSavedApi(id: string, patch: Partial<SavedApi>): SavedApi[] {
  const next = loadSavedApis().map((a) => (a.id === id ? { ...a, ...patch } : a));
  saveSavedApis(next);
  return next;
}
