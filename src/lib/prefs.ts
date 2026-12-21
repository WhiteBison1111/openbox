const FAV_KEY = 'openbox_favorites';
const RECENT_KEY = 'openbox_recent';
const SETTINGS_KEY = 'openbox_settings';

export interface AppSettings {
  theme: 'dark' | 'light';
  hwAccel: boolean;
  outputDir: string;
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  hwAccel: true,
  outputDir: '',
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      theme: parsed.theme === 'light' ? 'light' : 'dark',
      hwAccel: typeof parsed.hwAccel === 'boolean' ? parsed.hwAccel : true,
      outputDir: typeof parsed.outputDir === 'string' ? parsed.outputDir : '',
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(next: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

export function loadFavorites(): string[] {
  try {
    const raw = localStorage.getItem(FAV_KEY);
    return raw ? JSON.parse(raw) : ['compress-video', 'download-video', 'merge-pdfs', 'json-formatter'];
  } catch {
    return ['compress-video', 'download-video', 'merge-pdfs', 'json-formatter'];
  }
}

export function saveFavorites(ids: string[]): void {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify(ids));
  } catch {
    // ignore storage errors
  }
}

export function loadRecent(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function pushRecent(id: string): string[] {
  const next = [id, ...loadRecent().filter((x) => x !== id)].slice(0, 6);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}
