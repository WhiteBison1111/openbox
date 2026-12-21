import React, { Suspense, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  FileSearch,
  FolderOpen,
  FolderPlus,
  Play,
  Square,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import { CATEGORY_BY_ID, ToolDef } from '../data/tools';
import {
  BatchProgressPayload,
  DownloadProgressPayload,
  invokeSafe,
  isTauri,
  VideoProbeInfo,
} from '../lib/tauri';
import { DynamicIcon } from './Icon';

const DevToolPanel = React.lazy(() =>
  import('./tools/DevTools').then((m) => ({ default: m.DevToolPanel })),
);
const TextAndUtilityPanel = React.lazy(() =>
  import('./tools/TextAndUtilityTools').then((m) => ({ default: m.TextAndUtilityPanel })),
);
const ImageToolPanel = React.lazy(() =>
  import('./tools/ImageTools').then((m) => ({ default: m.ImageToolPanel })),
);
const PdfToolPanel = React.lazy(() =>
  import('./tools/PdfTools').then((m) => ({ default: m.PdfToolPanel })),
);

interface ToolWorkspaceProps {
  tool: ToolDef;
  hwAccel: boolean;
  outputDir: string;
  onBack: () => void;
}

const IMAGE_INTERACTIVE = new Set([
  'beautify-screenshot',
  'convert-images',
  'compress-images',
  'resize-images',
  'rotate-images',
  'remove-metadata',
  'watermark',
  'color-picker',
  'favicon-generator',
]);

const PDF_INTERACTIVE = new Set([
  'merge-pdfs',
  'split-pdf',
  'organize-pdf',
  'delete-pages',
  'extract-pages',
  'images-to-pdf',
  'markdown-to-pdf',
]);

const TEXT_UTILITY_INTERACTIVE = new Set([
  'word-counter',
  'case-converter',
  'text-to-speech',
  'qr-code',
  'batch-rename',
  'dead-pixel-test',
  'clean-keyboard',
  'record-audio',
]);

function formatDuration(sec: number | null): string {
  if (!sec || !Number.isFinite(sec)) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
}

const selectCls =
  'rounded-lg border border-border-subtle px-2.5 py-1.5 text-[12.5px] outline-none focus:border-accent/60';
const surfaceStyle = { backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' };

export const ToolWorkspace: React.FC<ToolWorkspaceProps> = ({
  tool,
  hwAccel,
  outputDir,
  onBack,
}) => {
  const cat = CATEGORY_BY_ID[tool.category];
  const [copied, setCopied] = useState(false);
  const [targetInput, setTargetInput] = useState('');
  const [batchFiles, setBatchFiles] = useState<string[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  // Downloader state
  const [quality, setQuality] = useState('4k');
  const [container, setContainer] = useState<'mkv' | 'mp4'>('mkv');
  const [allowPlaylist, setAllowPlaylist] = useState(false);
  const [cookiesBrowser, setCookiesBrowser] = useState('none');
  const [embedSubs, setEmbedSubs] = useState(false);
  const [embedChapters, setEmbedChapters] = useState(false);
  const [probing, setProbing] = useState(false);
  const [probeInfo, setProbeInfo] = useState<VideoProbeInfo | null>(null);

  // FFmpeg & PDF CLI parameter state
  const [codec, setCodec] = useState<'h264' | 'hevc'>('h264');
  const [crf, setCrf] = useState(24);
  const [outFormat, setOutFormat] = useState(
    tool.id === 'extract-frames'
      ? 'png'
      : tool.id === 'convert-audio' || tool.id === 'extract-audio' || tool.id === 'merge-audio'
        ? 'mp3'
        : 'mp4',
  );
  const [resolution, setResolution] = useState('1080');
  const [startTime, setStartTime] = useState('00:00:00');
  const [endTime, setEndTime] = useState('00:00:30');
  const [streamCopy, setStreamCopy] = useState(true);
  const [cropRatio, setCropRatio] = useState('none');
  const [rotateOpt, setRotateOpt] = useState('0');
  const [speed, setSpeed] = useState(tool.id === 'change-audio-speed' ? 1.25 : 2.0);
  const [volumeDb, setVolumeDb] = useState(3);
  const [fps, setFps] = useState(1);
  const [secondaryFile, setSecondaryFile] = useState('');
  const [pdfPreset, setPdfPreset] = useState('ebook');
  const [pdfPassword, setPdfPassword] = useState('');

  // Screen recording toggle
  const [screenRecording, setScreenRecording] = useState(false);

  // Execution state
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [progress, setProgress] = useState<BatchProgressPayload | null>(null);
  const [dlProgress, setDlProgress] = useState<DownloadProgressPayload | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isDev = tool.category === 'developer';
  const isImage = IMAGE_INTERACTIVE.has(tool.id);
  const isPdf = PDF_INTERACTIVE.has(tool.id);
  const isTextUtil = TEXT_UTILITY_INTERACTIVE.has(tool.id);
  const hasInteractivePanel = isDev || isImage || isPdf || isTextUtil;
  const supportsBatch = tool.tauriCommand === 'run_ffmpeg';
  const isMerge = tool.id === 'merge-videos' || tool.id === 'merge-audio';
  const isDownloader = tool.engine === 'yt-dlp';
  const isPdfCli = tool.tauriCommand === 'run_pdf_cli';
  const isScreenRec = tool.tauriCommand === 'toggle_screen_record';

  useEffect(() => {
    if (!isTauri() || (!supportsBatch && !isDownloader)) return;
    let unlistenBatch: (() => void) | undefined;
    let unlistenDl: (() => void) | undefined;
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        if (supportsBatch) {
          unlistenBatch = await listen<BatchProgressPayload>('ffmpeg-progress', (ev) => {
            setProgress(ev.payload);
          });
        }
        if (isDownloader) {
          unlistenDl = await listen<DownloadProgressPayload>('download-progress', (ev) => {
            setDlProgress(ev.payload);
          });
        }
      } catch {
        // ignore outside Tauri
      }
    })();
    return () => {
      if (unlistenBatch) unlistenBatch();
      if (unlistenDl) unlistenDl();
    };
  }, [supportsBatch, isDownloader]);

  // Native Tauri drag-and-drop
  useEffect(() => {
    if (!isTauri() || hasInteractivePanel || isDownloader || isScreenRec) return;
    let unlisten: (() => void) | undefined;
    void (async () => {
      try {
        const { getCurrentWebview } = await import('@tauri-apps/api/webview');
        unlisten = await getCurrentWebview().onDragDropEvent((event) => {
          if (event.payload.type === 'enter' || event.payload.type === 'over') {
            setIsDragging(true);
          } else if (event.payload.type === 'leave') {
            setIsDragging(false);
          } else if (event.payload.type === 'drop') {
            setIsDragging(false);
            const paths = event.payload.paths;
            if (!paths || paths.length === 0) return;
            if (supportsBatch && (isMerge || paths.length > 1 || batchFiles.length > 0)) {
              setBatchFiles((prev) => Array.from(new Set([...prev, ...paths])));
            } else {
              setTargetInput(paths[0]);
            }
          }
        });
      } catch {
        // ignore outside Tauri
      }
    })();
    return () => {
      if (unlisten) unlisten();
    };
  }, [hasInteractivePanel, isDownloader, isScreenRec, supportsBatch, isMerge, batchFiles.length]);

  const pickFiles = async () => {
    if (!isTauri()) return;
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({ multiple: supportsBatch, directory: false });
      if (!selected) return;
      if (Array.isArray(selected)) {
        setBatchFiles((prev) => Array.from(new Set([...prev, ...selected])));
      } else if (supportsBatch && isMerge) {
        setBatchFiles((prev) => Array.from(new Set([...prev, selected])));
      } else {
        setTargetInput(selected);
      }
    } catch {
      // cancelled
    }
  };

  const pickSecondaryFile = async () => {
    if (!isTauri()) return;
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({ multiple: false, directory: false });
      if (typeof selected === 'string' && selected) {
        setSecondaryFile(selected);
      }
    } catch {
      // cancelled
    }
  };

  const copyCommand = () => {
    if (!tool.commandHint) return;
    void navigator.clipboard.writeText(tool.commandHint);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleProbe = async () => {
    setProbing(true);
    setError(null);
    setProbeInfo(null);
    const res = await invokeSafe<VideoProbeInfo>('probe_video', {
      target: targetInput.trim(),
      cookiesBrowser: cookiesBrowser === 'none' ? null : cookiesBrowser,
    });
    if (res.ok) {
      setProbeInfo(res.data);
    } else {
      setError(res.error);
    }
    setProbing(false);
  };

  const handleCancel = async () => {
    setCancelling(true);
    await invokeSafe<string>('cancel_active_task');
    setCancelling(false);
  };

  const runNative = async () => {
    if (!tool.tauriCommand) return;
    setError(null);
    setResult(null);
    setProgress(null);
    setDlProgress(null);

    if (isScreenRec) {
      setRunning(true);
      const res = await invokeSafe<string>('toggle_screen_record', {
        outputDir: outputDir || null,
      });
      if (res.ok) {
        setScreenRecording((prev) => !prev);
        setResult(res.data);
      } else {
        setError(res.error);
      }
      setRunning(false);
      return;
    }

    setRunning(true);

    if (isPdfCli) {
      const res = await invokeSafe<string>('run_pdf_cli', {
        toolId: tool.id,
        target: targetInput.trim(),
        password: pdfPassword || null,
        preset: pdfPreset,
        outputDir: outputDir || null,
      });
      if (res.ok) setResult(res.data);
      else setError(res.error);
      setRunning(false);
      return;
    }

    if (isDownloader) {
      const res = await invokeSafe<string>('download_video', {
        target: targetInput.trim(),
        quality,
        container,
        playlist: allowPlaylist,
        outputDir: outputDir || null,
        cookiesBrowser: cookiesBrowser === 'none' ? null : cookiesBrowser,
        embedSubs,
        embedChapters,
      });
      if (res.ok) setResult(res.data);
      else setError(res.error);
      setRunning(false);
      return;
    }

    const ffmpegOptions = {
      startTime,
      endTime,
      streamCopy,
      format: outFormat,
      resolution,
      codec,
      crf,
      crop: cropRatio,
      rotate: rotateOpt,
      speed,
      volumeDb,
      fps,
      secondaryFile: secondaryFile.trim() || null,
      mergeFiles: isMerge ? batchFiles : null,
      outputDir: outputDir || null,
    };

    if (supportsBatch && (batchFiles.length > 0 || isMerge)) {
      const res = await invokeSafe<string>('run_ffmpeg_batch', {
        toolId: tool.id,
        targets: batchFiles,
        hwAccel,
        options: ffmpegOptions,
      });
      if (res.ok) setResult(res.data);
      else setError(res.error);
      setRunning(false);
      return;
    }

    const payload: Record<string, unknown> = supportsBatch
      ? {
          toolId: tool.id,
          target: targetInput.trim(),
          hwAccel,
          options: ffmpegOptions,
        }
      : {
          toolId: tool.id,
          target: targetInput.trim(),
          quality,
          hwAccel,
          commandHint: tool.commandHint ?? '',
        };

    const res = await invokeSafe<string>(tool.tauriCommand, payload);
    if (res.ok) {
      setResult(res.data);
    } else {
      setError(res.error);
    }
    setRunning(false);
  };

  return (
    <div className="max-w-4xl space-y-5 pb-12">
      <button
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-[12.5px] font-medium hover:opacity-100 opacity-75 transition-opacity"
        style={{ color: 'var(--text-secondary)' }}
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        Back to {cat.label}
      </button>

      {/* Tool Header */}
      <div className="flex items-start gap-4">
        <div
          className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0"
          style={{ backgroundColor: 'rgba(79, 156, 249, 0.14)', color: cat.accent }}
        >
          <DynamicIcon name={tool.icon} className="w-6 h-6" strokeWidth={1.85} />
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              {tool.name}
            </h1>
            <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-white/[0.06]" style={{ color: 'var(--text-secondary)' }}>
              {cat.label}
            </span>
            <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-blue-500/15 text-blue-400">
              {tool.engine}
            </span>
          </div>
          <p className="text-[13.5px] mt-1" style={{ color: 'var(--text-secondary)' }}>
            {tool.description}
          </p>
          {tool.windowsNote && (
            <p className="text-[12px] mt-1.5 text-amber-300/90">
              Windows note: {tool.windowsNote}
            </p>
          )}
        </div>
      </div>

      {/* Main workspace card */}
      <div
        className={`rounded-card border p-5 transition-colors ${
          isDragging ? 'border-accent bg-accent/10' : 'border-border-subtle'
        }`}
        style={isDragging ? undefined : { backgroundColor: 'var(--bg-card)' }}
      >
        <Suspense
          fallback={
            <div className="py-10 text-center text-[13px]" style={{ color: 'var(--text-muted)' }}>
              Loading tool...
            </div>
          }
        >
          {isDev && <DevToolPanel toolId={tool.id} />}
          {isImage && <ImageToolPanel toolId={tool.id} />}
          {isPdf && <PdfToolPanel toolId={tool.id} />}
          {isTextUtil && <TextAndUtilityPanel toolId={tool.id} />}
        </Suspense>

        {!hasInteractivePanel && (
          <div className="space-y-4">
            {!isScreenRec && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                    {isDownloader
                      ? 'Video URL'
                      : isMerge
                        ? 'Drop or add 2+ files in order to merge'
                        : tool.mode === 'system'
                          ? 'Optional parameter (folder path, SSID, or leave blank)'
                          : 'Input file path (drag & drop onto this card or browse)'}
                  </label>
                  {isTauri() && !isDownloader && tool.mode !== 'system' && (
                    <button
                      onClick={() => void pickFiles()}
                      className="inline-flex items-center gap-1.5 text-[11.5px] px-2.5 py-1 rounded-lg border border-border-strong hover:bg-white/[0.06] transition-colors"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      <FolderPlus className="w-3.5 h-3.5 text-blue-400" />
                      {supportsBatch ? 'Add Files to Queue' : 'Browse File'}
                    </button>
                  )}
                </div>

                {supportsBatch && batchFiles.length > 0 && (
                  <div className="rounded-xl border border-border-subtle divide-y divide-border-subtle overflow-hidden">
                    {batchFiles.map((f, idx) => (
                      <div
                        key={`${f}-${idx}`}
                        className="px-3 py-2 flex items-center justify-between gap-2 text-[12px] font-mono"
                        style={surfaceStyle}
                      >
                        <span className="truncate">
                          {isMerge ? `${idx + 1}. ` : ''}
                          {f}
                        </span>
                        <button
                          onClick={() => setBatchFiles((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1 rounded hover:bg-white/[0.08] text-slate-400 hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {!isMerge && (
                  <input
                    value={targetInput}
                    onChange={(e) => setTargetInput(e.target.value)}
                    placeholder={
                      isDownloader
                        ? 'Paste YouTube / video link here...'
                        : 'C:\\Users\\...\\file'
                    }
                    className="w-full rounded-xl border border-border-subtle px-3.5 py-2.5 text-[13px] font-mono outline-none focus:border-accent/60"
                    style={surfaceStyle}
                  />
                )}
              </div>
            )}

            {/* Video Downloader Controls */}
            {isDownloader && (
              <div className="space-y-3 pt-1">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2">
                    <label className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                      Quality:
                    </label>
                    <select
                      value={quality}
                      onChange={(e) => {
                        const next = e.target.value;
                        setQuality(next);
                        if (next === '1080p' || next === '720p') setContainer('mp4');
                        else if (next === '8k' || next === '4k' || next === '1440p' || next === 'best')
                          setContainer('mkv');
                      }}
                      className={selectCls}
                      style={surfaceStyle}
                    >
                      <option value="8k">8K Ultra HD (4320p)</option>
                      <option value="4k">4K Ultra HD (2160p)</option>
                      <option value="1440p">2K QHD (1440p)</option>
                      <option value="1080p">Full HD (1080p)</option>
                      <option value="720p">HD (720p)</option>
                      <option value="best">Best Available (Uncapped)</option>
                      <option value="audio">Audio Only (MP3 Best)</option>
                    </select>
                  </div>

                  {quality !== 'audio' && (
                    <div className="flex items-center gap-2">
                      <label className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                        Format:
                      </label>
                      <select
                        value={container}
                        onChange={(e) => setContainer(e.target.value as 'mkv' | 'mp4')}
                        className={selectCls}
                        style={surfaceStyle}
                      >
                        <option value="mkv">MKV (best for 4K/8K)</option>
                        <option value="mp4">MP4 (broad player support)</option>
                      </select>
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <label className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                      Cookies:
                    </label>
                    <select
                      value={cookiesBrowser}
                      onChange={(e) => setCookiesBrowser(e.target.value)}
                      className={selectCls}
                      style={surfaceStyle}
                      title="Use browser session cookies for age-restricted or member-only videos"
                    >
                      <option value="none">None</option>
                      <option value="chrome">Chrome</option>
                      <option value="edge">Edge</option>
                      <option value="firefox">Firefox</option>
                      <option value="brave">Brave</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowPlaylist}
                      onChange={(e) => setAllowPlaylist(e.target.checked)}
                    />
                    Download full playlist
                  </label>
                  {quality !== 'audio' && (
                    <>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={embedSubs}
                          onChange={(e) => setEmbedSubs(e.target.checked)}
                        />
                        Embed English subtitles
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={embedChapters}
                          onChange={(e) => setEmbedChapters(e.target.checked)}
                        />
                        Embed chapters
                      </label>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* FFmpeg Parameter Controls */}
            {tool.id === 'compress-video' && (
              <div className="flex flex-wrap items-center gap-4 text-[12.5px]">
                <label className="flex items-center gap-2">
                  Codec:
                  <select
                    value={codec}
                    onChange={(e) => setCodec(e.target.value as 'h264' | 'hevc')}
                    className={selectCls}
                    style={surfaceStyle}
                  >
                    <option value="h264">H.264 (Best compatibility)</option>
                    <option value="hevc">H.265 / HEVC (Smaller files)</option>
                  </select>
                </label>
                <label className="flex items-center gap-2">
                  Quality CRF: <span className="font-mono">{crf}</span>
                  <input
                    type="range"
                    min={18}
                    max={34}
                    value={crf}
                    onChange={(e) => setCrf(Number(e.target.value))}
                  />
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    (lower = sharper)
                  </span>
                </label>
              </div>
            )}

            {(tool.id === 'convert-video' || tool.id === 'merge-videos') && (
              <div className="flex items-center gap-2 text-[12.5px]">
                <label>Output Container:</label>
                <select
                  value={outFormat}
                  onChange={(e) => setOutFormat(e.target.value)}
                  className={selectCls}
                  style={surfaceStyle}
                >
                  <option value="mp4">MP4</option>
                  <option value="mkv">MKV</option>
                  <option value="mov">MOV</option>
                  <option value="webm">WebM (VP9)</option>
                  <option value="avi">AVI</option>
                </select>
              </div>
            )}

            {tool.id === 'resize-video' && (
              <div className="flex items-center gap-2 text-[12.5px]">
                <label>Target Height:</label>
                <select
                  value={resolution}
                  onChange={(e) => setResolution(e.target.value)}
                  className={selectCls}
                  style={surfaceStyle}
                >
                  <option value="2160">4K (2160p)</option>
                  <option value="1440">2K (1440p)</option>
                  <option value="1080">1080p</option>
                  <option value="720">720p</option>
                  <option value="480">480p</option>
                </select>
              </div>
            )}

            {(tool.id === 'trim-video' || tool.id === 'trim-audio') && (
              <div className="flex flex-wrap items-center gap-3 text-[12.5px]">
                <label className="flex items-center gap-1.5">
                  Start:
                  <input
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    placeholder="00:00:00"
                    className="w-28 rounded-lg border border-border-subtle px-2.5 py-1.5 font-mono"
                    style={surfaceStyle}
                  />
                </label>
                <label className="flex items-center gap-1.5">
                  End:
                  <input
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    placeholder="00:00:30"
                    className="w-28 rounded-lg border border-border-subtle px-2.5 py-1.5 font-mono"
                    style={surfaceStyle}
                  />
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={streamCopy}
                    onChange={(e) => setStreamCopy(e.target.checked)}
                  />
                  Instant lossless copy
                </label>
              </div>
            )}

            {tool.id === 'crop-rotate-video' && (
              <div className="flex flex-wrap items-center gap-4 text-[12.5px]">
                <label className="flex items-center gap-2">
                  Aspect Crop:
                  <select
                    value={cropRatio}
                    onChange={(e) => setCropRatio(e.target.value)}
                    className={selectCls}
                    style={surfaceStyle}
                  >
                    <option value="none">Keep Original</option>
                    <option value="9:16">9:16 (Vertical / Shorts)</option>
                    <option value="1:1">1:1 (Square)</option>
                    <option value="16:9">16:9 (Widescreen)</option>
                  </select>
                </label>
                <label className="flex items-center gap-2">
                  Rotate / Flip:
                  <select
                    value={rotateOpt}
                    onChange={(e) => setRotateOpt(e.target.value)}
                    className={selectCls}
                    style={surfaceStyle}
                  >
                    <option value="0">None</option>
                    <option value="90">Rotate 90° CW</option>
                    <option value="180">Rotate 180°</option>
                    <option value="270">Rotate 90° CCW</option>
                    <option value="hflip">Flip Horizontal</option>
                    <option value="vflip">Flip Vertical</option>
                  </select>
                </label>
              </div>
            )}

            {(tool.id === 'change-speed' || tool.id === 'change-audio-speed') && (
              <div className="flex items-center gap-2 text-[12.5px]">
                <label>Playback Speed:</label>
                <select
                  value={String(speed)}
                  onChange={(e) => setSpeed(Number(e.target.value))}
                  className={selectCls}
                  style={surfaceStyle}
                >
                  <option value="0.5">0.5x (Slow)</option>
                  <option value="0.75">0.75x</option>
                  <option value="1.25">1.25x</option>
                  <option value="1.5">1.5x</option>
                  <option value="2">2.0x (Fast)</option>
                  <option value="4">4.0x (Timelapse)</option>
                </select>
              </div>
            )}

            {tool.id === 'change-volume' && (
              <label className="flex items-center gap-2 text-[12.5px]">
                Gain: <span className="font-mono">{volumeDb > 0 ? `+${volumeDb}` : volumeDb} dB</span>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={1}
                  value={volumeDb}
                  onChange={(e) => setVolumeDb(Number(e.target.value))}
                />
              </label>
            )}

            {tool.id === 'extract-frames' && (
              <div className="flex flex-wrap items-center gap-4 text-[12.5px]">
                <label className="flex items-center gap-2">
                  Frames / sec:
                  <input
                    type="number"
                    min={0.1}
                    max={30}
                    step={0.5}
                    value={fps}
                    onChange={(e) => setFps(Number(e.target.value))}
                    className="w-20 rounded-lg border border-border-subtle px-2 py-1 font-mono"
                    style={surfaceStyle}
                  />
                </label>
                <label className="flex items-center gap-2">
                  Format:
                  <select
                    value={outFormat}
                    onChange={(e) => setOutFormat(e.target.value)}
                    className={selectCls}
                    style={surfaceStyle}
                  >
                    <option value="png">PNG</option>
                    <option value="jpg">JPG</option>
                  </select>
                </label>
              </div>
            )}

            {(tool.id === 'extract-audio' || tool.id === 'convert-audio' || tool.id === 'merge-audio') && (
              <div className="flex items-center gap-2 text-[12.5px]">
                <label>Audio Format:</label>
                <select
                  value={outFormat}
                  onChange={(e) => setOutFormat(e.target.value)}
                  className={selectCls}
                  style={surfaceStyle}
                >
                  <option value="mp3">MP3</option>
                  <option value="m4a">M4A (AAC)</option>
                  <option value="wav">WAV (Lossless)</option>
                  <option value="flac">FLAC (Lossless)</option>
                  <option value="ogg">OGG (Vorbis)</option>
                </select>
              </div>
            )}

            {(tool.id === 'burn-in-subtitles' || tool.id === 'replace-audio') && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                    {tool.id === 'burn-in-subtitles' ? 'Subtitle file (.srt / .ass)' : 'Replacement audio track'}
                  </label>
                  {isTauri() && (
                    <button
                      onClick={() => void pickSecondaryFile()}
                      className="text-[11.5px] px-2.5 py-1 rounded-lg border border-border-strong hover:bg-white/[0.06]"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      Browse
                    </button>
                  )}
                </div>
                <input
                  value={secondaryFile}
                  onChange={(e) => setSecondaryFile(e.target.value)}
                  placeholder={tool.id === 'burn-in-subtitles' ? 'C:\\...\\subtitles.srt' : 'C:\\...\\audio.mp3'}
                  className="w-full rounded-xl border border-border-subtle px-3 py-2 text-[12.5px] font-mono outline-none focus:border-accent/60"
                  style={surfaceStyle}
                />
              </div>
            )}

            {/* PDF CLI Controls */}
            {tool.id === 'compress-pdf' && (
              <div className="flex items-center gap-2 text-[12.5px]">
                <label>Compression Preset:</label>
                <select
                  value={pdfPreset}
                  onChange={(e) => setPdfPreset(e.target.value)}
                  className={selectCls}
                  style={surfaceStyle}
                >
                  <option value="screen">Smallest File (72 dpi)</option>
                  <option value="ebook">Balanced eBook (150 dpi)</option>
                  <option value="printer">High Quality Print (300 dpi)</option>
                </select>
              </div>
            )}

            {(tool.id === 'add-password' || tool.id === 'remove-password') && (
              <div className="space-y-1.5">
                <label className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                  PDF Password
                </label>
                <input
                  type="password"
                  value={pdfPassword}
                  onChange={(e) => setPdfPassword(e.target.value)}
                  placeholder="Enter password..."
                  className="w-full sm:w-80 rounded-xl border border-border-subtle px-3 py-2 text-[13px] outline-none focus:border-accent/60"
                  style={surfaceStyle}
                />
              </div>
            )}

            {/* Action Buttons */}
            {tool.tauriCommand && (
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  onClick={() => void runNative()}
                  disabled={running}
                  className={`px-4 py-2 rounded-lg text-white text-[13px] font-medium inline-flex items-center gap-2 transition-colors disabled:opacity-50 ${
                    screenRecording ? 'bg-rose-600 hover:bg-rose-700' : 'bg-accent hover:bg-accent-hover'
                  }`}
                >
                  {screenRecording ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  {isScreenRec
                    ? screenRecording
                      ? 'Stop Recording'
                      : 'Start Screen Recording'
                    : running
                      ? isDownloader
                        ? 'Downloading...'
                        : 'Processing...'
                      : isMerge
                        ? `Merge ${batchFiles.length} Files`
                        : batchFiles.length > 0 && supportsBatch
                          ? `Run Batch (${batchFiles.length} files)`
                          : isDownloader
                            ? quality === 'audio'
                              ? 'Download Audio (MP3)'
                              : `Download ${quality.toUpperCase()} Video`
                            : isTauri()
                              ? 'Run'
                              : 'Preview Native Action'}
                </button>

                {isTauri() && isDownloader && (
                  <button
                    onClick={() => void handleProbe()}
                    disabled={probing || running || !targetInput.trim()}
                    className="px-3 py-2 rounded-lg border border-border-strong hover:bg-white/[0.06] text-[12.5px] font-medium inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    <FileSearch className="w-3.5 h-3.5 text-cyan-400" />
                    {probing ? 'Checking...' : 'Check Formats'}
                  </button>
                )}

                {isTauri() && running && !isScreenRec && (
                  <button
                    onClick={() => void handleCancel()}
                    disabled={cancelling}
                    className="px-3 py-2 rounded-lg border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    Cancel
                  </button>
                )}

                {isTauri() && (isDownloader || supportsBatch || isPdfCli || isScreenRec) && (
                  <button
                    onClick={() => void invokeSafe('open_folder', { path: outputDir || null })}
                    className="px-3 py-2 rounded-lg border border-border-strong hover:bg-white/[0.06] text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-blue-400" />
                    Open Output Folder
                  </button>
                )}
              </div>
            )}

            {/* Format Probe Card */}
            {probeInfo && (
              <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                      {probeInfo.title}
                    </div>
                    <div className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                      {[probeInfo.uploader, formatDuration(probeInfo.duration)].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-cyan-500/20 text-cyan-300 shrink-0">
                    Max: {probeInfo.maxHeight >= 4320 ? '8K' : probeInfo.maxHeight >= 2160 ? '4K' : `${probeInfo.maxHeight}p`}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {probeInfo.formats.map((f) => (
                    <span
                      key={`${f.formatId}-${f.resolution}-${f.hdr}`}
                      className="px-2 py-1 rounded-lg border border-border-subtle text-[11px] font-mono"
                      style={surfaceStyle}
                    >
                      {f.height}p{f.fps ? ` ${Math.round(f.fps)}fps` : ''}
                      {f.hdr ? ' HDR' : ''} · {f.vcodec}/{f.ext}
                      {f.filesizeMb ? ` · ${f.filesizeMb}MB` : ''}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Download Progress */}
            {dlProgress && (
              <div className="space-y-1.5">
                <div className="flex justify-between gap-2 text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                  <span className="truncate">{dlProgress.status}</span>
                  <span className="font-mono shrink-0">
                    {dlProgress.percent.toFixed(1)}%
                    {dlProgress.speed ? ` · ${dlProgress.speed}` : ''}
                    {dlProgress.eta ? ` · ETA ${dlProgress.eta}` : ''}
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-white/[0.08] overflow-hidden">
                  <div
                    className="h-full bg-accent transition-all duration-150"
                    style={{ width: `${Math.min(100, Math.max(0, dlProgress.percent))}%` }}
                  />
                </div>
              </div>
            )}

            {/* Batch FFmpeg Progress */}
            {progress && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                  <span>{progress.status}</span>
                  <span className="font-mono">{progress.percent}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-white/[0.08] overflow-hidden">
                  <div
                    className="h-full bg-accent transition-all duration-200"
                    style={{ width: `${progress.percent}%` }}
                  />
                </div>
              </div>
            )}

            {result && (
              <pre className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-[12px] font-mono whitespace-pre-wrap break-all text-emerald-200">
                {result}
              </pre>
            )}

            {error && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-[12.5px] text-amber-200 whitespace-pre-wrap">
                {error}
              </div>
            )}

            {tool.commandHint && (
              <div className="space-y-2 pt-2 border-t border-border-subtle">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                    <Terminal className="w-3.5 h-3.5" /> Local Command Equivalent
                  </span>
                  <button
                    onClick={copyCommand}
                    className="inline-flex items-center gap-1 text-[11.5px] px-2 py-1 rounded border border-border-subtle hover:border-border-strong transition-colors"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre
                  className="rounded-xl border border-border-subtle p-3.5 text-[12px] font-mono overflow-x-auto"
                  style={surfaceStyle}
                >
                  {tool.commandHint}
                </pre>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
