export const isTauri = (): boolean => {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
};

export interface SidecarStatus {
  name: string;
  group: string;
  role: 'primary' | 'backup';
  bundled: boolean;
  source: 'updated' | 'bundled' | 'system' | 'missing';
  installed: boolean;
  path: string | null;
  version: string | null;
  latestVersion: string | null;
  updateAvailable: boolean;
  installHint: string;
  purpose: string;
}

export interface BatchProgressPayload {
  current: number;
  total: number;
  percent: number;
  file: string;
  status: string;
  done: boolean;
}

export interface DownloadProgressPayload {
  percent: number;
  speed: string;
  eta: string;
  status: string;
  done: boolean;
}

export interface VideoFormatInfo {
  formatId: string;
  resolution: string;
  height: number;
  fps: number | null;
  ext: string;
  vcodec: string;
  hdr: boolean;
  filesizeMb: number | null;
}

export interface VideoProbeInfo {
  title: string;
  uploader: string;
  duration: number | null;
  maxHeight: number;
  formats: VideoFormatInfo[];
}

export const DEFAULT_SIDECARS: SidecarStatus[] = [
  {
    name: 'ffmpeg',
    group: 'Video & Audio',
    role: 'primary',
    bundled: false,
    source: 'missing',
    installed: false,
    path: null,
    version: null,
    latestVersion: null,
    updateAvailable: false,
    installHint: 'winget install Gyan.FFmpeg',
    purpose: 'Video and audio compression, conversion, trimming, denoising, and GPU encoding',
  },
  {
    name: 'ffprobe',
    group: 'Video & Audio',
    role: 'primary',
    bundled: false,
    source: 'missing',
    installed: false,
    path: null,
    version: null,
    latestVersion: null,
    updateAvailable: false,
    installHint: 'winget install Gyan.FFmpeg',
    purpose: 'Media metadata, codecs, resolution, bitrate, and duration inspection',
  },
  {
    name: 'HandBrakeCLI',
    group: 'Video & Audio',
    role: 'backup',
    bundled: false,
    source: 'missing',
    installed: false,
    path: null,
    version: null,
    latestVersion: null,
    updateAvailable: false,
    installHint: 'winget install HandBrake.HandBrake.CLI',
    purpose: 'Backup video compressor/converter if FFmpeg is unavailable',
  },
  {
    name: 'yt-dlp',
    group: 'Video Download',
    role: 'primary',
    bundled: false,
    source: 'missing',
    installed: false,
    path: null,
    version: null,
    latestVersion: null,
    updateAvailable: false,
    installHint: 'winget install yt-dlp.yt-dlp',
    purpose: 'Download 4K/8K videos and audio from links offline',
  },
  {
    name: 'gallery-dl',
    group: 'Video Download',
    role: 'backup',
    bundled: false,
    source: 'missing',
    installed: false,
    path: null,
    version: null,
    latestVersion: null,
    updateAvailable: false,
    installHint: 'winget install mikf.gallery-dl',
    purpose: 'Backup downloader for social media videos and image galleries',
  },
  {
    name: 'qpdf',
    group: 'PDF & Docs',
    role: 'primary',
    bundled: false,
    source: 'missing',
    installed: false,
    path: null,
    version: null,
    latestVersion: null,
    updateAvailable: false,
    installHint: 'winget install QPDF.QPDF',
    purpose: 'PDF encryption, decryption, linearization, and lossless optimization',
  },
  {
    name: 'gswin64c',
    group: 'PDF & Docs',
    role: 'backup',
    bundled: false,
    source: 'missing',
    installed: false,
    path: null,
    version: null,
    latestVersion: null,
    updateAvailable: false,
    installHint: 'https://github.com/ArtifexSoftware/ghostpdl-downloads/releases/latest',
    purpose: 'High-ratio PDF compression, flattening, and backup rendering',
  },
  {
    name: 'tesseract',
    group: 'OCR',
    role: 'primary',
    bundled: false,
    source: 'missing',
    installed: false,
    path: null,
    version: null,
    latestVersion: null,
    updateAvailable: false,
    installHint: 'winget install UB-Mannheim.TesseractOCR',
    purpose: 'Local OCR and searchable PDF generation (falls back to Windows.Media.Ocr)',
  },
  {
    name: 'magick',
    group: 'Images',
    role: 'backup',
    bundled: false,
    source: 'missing',
    installed: false,
    path: null,
    version: null,
    latestVersion: null,
    updateAvailable: false,
    installHint: 'winget install ImageMagick.ImageMagick',
    purpose: 'Backup image engine for HEIC/RAW/exotic formats beyond built-in Canvas',
  },
  {
    name: 'soffice',
    group: 'PDF & Docs',
    role: 'primary',
    bundled: false,
    source: 'missing',
    installed: false,
    path: null,
    version: null,
    latestVersion: null,
    updateAvailable: false,
    installHint: 'winget install TheDocumentFoundation.LibreOffice',
    purpose: 'Headless Office (DOCX/PPTX/XLSX) to PDF conversion',
  },
  {
    name: 'pandoc',
    group: 'PDF & Docs',
    role: 'backup',
    bundled: false,
    source: 'missing',
    installed: false,
    path: null,
    version: null,
    latestVersion: null,
    updateAvailable: false,
    installHint: 'winget install JohnMacFarlane.Pandoc',
    purpose: 'Backup converter for Markdown, HTML, DOCX, RTF, and TXT documents',
  },
];

export async function invokeSafe<T>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  if (!isTauri()) {
    return {
      ok: false,
      error: 'Running in browser preview mode. Launch with `npm run tauri dev` to execute native Rust and Windows commands.',
    };
  }
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const data = await invoke<T>(cmd, args);
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function checkSidecars(): Promise<SidecarStatus[]> {
  const res = await invokeSafe<SidecarStatus[]>('check_sidecars');
  if (res.ok) return res.data;
  return DEFAULT_SIDECARS;
}

export async function windowAction(action: 'minimize' | 'toggleMaximize' | 'close'): Promise<void> {
  if (!isTauri()) return;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const win = getCurrentWindow();
    if (action === 'minimize') await win.minimize();
    if (action === 'toggleMaximize') await win.toggleMaximize();
    if (action === 'close') await win.close();
  } catch {
    // Ignore outside Tauri window
  }
}
