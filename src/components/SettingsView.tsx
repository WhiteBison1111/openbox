import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  FolderOpen,
  Moon,
  RefreshCw,
  Sun,
  Terminal,
  XCircle,
} from 'lucide-react';
import { checkSidecars, invokeSafe, isTauri, SidecarStatus } from '../lib/tauri';

interface SettingsViewProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  hwAccel: boolean;
  onToggleHwAccel: () => void;
  outputDir: string;
  onChangeOutputDir: (dir: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  theme,
  onToggleTheme,
  hwAccel,
  onToggleHwAccel,
  outputDir,
  onChangeOutputDir,
}) => {
  const [sidecars, setSidecars] = useState<SidecarStatus[]>([]);
  const [gpuEncoders, setGpuEncoders] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [copiedName, setCopiedName] = useState<string | null>(null);
  const [busyEngine, setBusyEngine] = useState<string | null>(null);
  const [updatingAll, setUpdatingAll] = useState(false);
  const [installingAll, setInstallingAll] = useState(false);
  const [engineMsg, setEngineMsg] = useState<{ text: string; isError: boolean } | null>(null);
  const [contextMenuEnabled, setContextMenuEnabled] = useState(false);
  const [ctxBusy, setCtxBusy] = useState(false);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateInstalling, setUpdateInstalling] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<{ text: string; isError: boolean } | null>(null);
  const [availableUpdate, setAvailableUpdate] = useState<{ version: string; body?: string; downloadAndInstall: (cb?: (ev: any) => void) => Promise<void> } | null>(null);

  const handleCheckUpdate = async () => {
    if (!isTauri()) return;
    setUpdateChecking(true);
    setUpdateStatus(null);
    setAvailableUpdate(null);
    try {
      const { check } = await import('@tauri-apps/plugin-updater');
      const update = await check();
      if (update) {
        setAvailableUpdate(update);
        setUpdateStatus({
          text: `OpenBox v${update.version} is available!`,
          isError: false,
        });
      } else {
        setUpdateStatus({
          text: 'You are on the latest version of OpenBox.',
          isError: false,
        });
      }
    } catch (err) {
      setUpdateStatus({
        text: `Update check failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true,
      });
    }
    setUpdateChecking(false);
  };

  const handleInstallUpdate = async () => {
    if (!availableUpdate) return;
    setUpdateInstalling(true);
    setUpdateStatus({ text: `Downloading OpenBox v${availableUpdate.version}...`, isError: false });
    try {
      let downloaded = 0;
      let total = 0;
      await availableUpdate.downloadAndInstall((ev: any) => {
        if (ev.event === 'Started') {
          total = ev.data?.contentLength ?? 0;
        } else if (ev.event === 'Progress') {
          downloaded += ev.data?.chunkLength ?? 0;
          if (total > 0) {
            const pct = Math.min(100, Math.round((downloaded / total) * 100));
            setUpdateStatus({ text: `Downloading update... ${pct}%`, isError: false });
          }
        } else if (ev.event === 'Finished') {
          setUpdateStatus({ text: 'Update installed! Restarting OpenBox...', isError: false });
        }
      });
      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
    } catch (err) {
      setUpdateStatus({
        text: `Could not install update: ${err instanceof Error ? err.message : String(err)}`,
        isError: true,
      });
    }
    setUpdateInstalling(false);
  };

  const loadSidecars = async () => {
    setLoading(true);
    const list = await checkSidecars();
    setSidecars(list);
    if (isTauri()) {
      const [ctx, enc] = await Promise.all([
        invokeSafe<boolean>('get_context_menu_status'),
        invokeSafe<string[]>('get_gpu_encoders'),
      ]);
      if (ctx.ok) setContextMenuEnabled(ctx.data);
      if (enc.ok) setGpuEncoders(enc.data);
    }
    setLoading(false);
  };

  const pickOutputDir = async () => {
    if (!isTauri()) return;
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({ directory: true, multiple: false });
      if (typeof selected === 'string' && selected) {
        onChangeOutputDir(selected);
      }
    } catch {
      // cancelled
    }
  };

  useEffect(() => {
    void loadSidecars();
  }, []);

  const anyEngineBusy = busyEngine !== null || updatingAll || installingAll;

  const handleEngineAction = async (name: string, action: 'install' | 'update') => {
    if (anyEngineBusy) return;
    setBusyEngine(`${action}:${name}`);
    setEngineMsg({
      text: `${action === 'install' ? 'Installing' : 'Checking & updating'} ${name}...`,
      isError: false,
    });
    const cmd = action === 'install' ? 'install_engine' : 'update_engine';
    const res = await invokeSafe<string>(cmd, { name });
    if (res.ok) {
      setEngineMsg({ text: res.data, isError: false });
    } else {
      setEngineMsg({ text: `Could not ${action} ${name}: ${res.error}`, isError: true });
    }
    setBusyEngine(null);
    await loadSidecars();
  };

  const handleBatchEngineAction = async (mode: 'update' | 'install') => {
    if (anyEngineBusy) return;
    const targets = sidecars
      .filter((s) => (mode === 'update' ? s.installed && s.updateAvailable : !s.installed))
      .map((s) => s.name)
      // Updating or installing ffmpeg already installs/updates ffprobe from the same archive
      .filter(
        (name, idx, arr) =>
          !(name === 'ffprobe' && arr.includes('ffmpeg') && idx > arr.indexOf('ffmpeg')),
      );
    if (targets.length === 0) {
      setEngineMsg({
        text: mode === 'install' ? 'All engines are already installed.' : 'All installed engines are already up to date.',
        isError: false,
      });
      return;
    }

    if (mode === 'update') setUpdatingAll(true);
    else setInstallingAll(true);

    const lines: string[] = [];
    let hasError = false;
    const verb = mode === 'install' ? 'Installing' : 'Checking & updating';
    const cmd = mode === 'install' ? 'install_engine' : 'update_engine';

    for (let i = 0; i < targets.length; i++) {
      const name = targets[i];
      setBusyEngine(`${mode}:${name}`);
      setEngineMsg({
        text: [...lines, `⏳ [${i + 1}/${targets.length}] ${verb} ${name}...`].join('\n'),
        isError: hasError,
      });
      const res = await invokeSafe<string>(cmd, { name });
      if (res.ok) {
        lines.push(`✓ ${name}: ${res.data}`);
      } else {
        hasError = true;
        lines.push(`✗ ${name}: ${res.error}`);
      }
      setEngineMsg({ text: lines.join('\n'), isError: hasError });
    }

    setBusyEngine(null);
    setUpdatingAll(false);
    setInstallingAll(false);
    await loadSidecars();
  };

  const handleToggleContextMenu = async () => {
    setCtxBusy(true);
    const cmd = contextMenuEnabled ? 'remove_context_menu' : 'install_context_menu';
    const res = await invokeSafe<string>(cmd);
    if (res.ok) {
      setContextMenuEnabled(!contextMenuEnabled);
      setEngineMsg({ text: res.data, isError: false });
    } else {
      setEngineMsg({ text: res.error, isError: true });
    }
    setCtxBusy(false);
  };

  const copyText = (name: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedName(name);
    setTimeout(() => setCopiedName(null), 1600);
  };

  return (
    <div className="max-w-3xl space-y-6 pb-12">
      <div>
        <h2 className="text-[22px] font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
          Settings
        </h2>
        <p className="text-[13px] mt-1" style={{ color: 'var(--text-secondary)' }}>
          Appearance, GPU encoding, Explorer integration, and local CLI sidecar engines.
        </p>
      </div>

      {/* Appearance & Performance & Explorer */}
      <div
        className="rounded-card border border-border-subtle divide-y divide-border-subtle overflow-hidden"
        style={{ backgroundColor: 'var(--bg-card)' }}
      >
        <div className="p-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-accent/15 text-blue-400 flex items-center justify-center">
              {theme === 'dark' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </div>
            <div>
              <div className="text-[13.5px] font-medium" style={{ color: 'var(--text-primary)' }}>
                Appearance Theme
              </div>
              <div className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                Switch between macOS-inspired dark slate and crisp light mode.
              </div>
            </div>
          </div>
          <button
            onClick={onToggleTheme}
            className="px-3 py-1.5 rounded-lg text-[12.5px] font-medium border border-border-strong hover:bg-white/[0.06] transition-colors"
            style={{ color: 'var(--text-primary)' }}
          >
            {theme === 'dark' ? 'Switch to Light' : 'Switch to Dark'}
          </button>
        </div>

        <div className="p-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-purple-500/15 text-purple-400 flex items-center justify-center">
              <Cpu className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[13.5px] font-medium" style={{ color: 'var(--text-primary)' }}>
                Hardware Encoding (NVENC / AMF / QSV)
              </div>
              <div className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                Prefer GPU encoders when running FFmpeg video compression, with automatic CPU fallback.
                {gpuEncoders.length > 0 && (
                  <span className="block text-[11px] font-mono text-purple-300 mt-0.5">
                    Detected: {gpuEncoders.join(', ')}
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            onClick={onToggleHwAccel}
            className={`px-3 py-1.5 rounded-lg text-[12.5px] font-medium border transition-colors ${
              hwAccel
                ? 'bg-accent/20 border-accent/40 text-blue-400'
                : 'border-border-subtle text-slate-400'
            }`}
          >
            {hwAccel ? 'Enabled' : 'Disabled'}
          </button>
        </div>

        <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-cyan-500/15 text-cyan-400 flex items-center justify-center shrink-0">
              <FolderOpen className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-[13.5px] font-medium" style={{ color: 'var(--text-primary)' }}>
                Default Output Folder
              </div>
              <div className="text-[12px] truncate" style={{ color: 'var(--text-secondary)' }}>
                {outputDir
                  ? outputDir
                  : 'Default: dated OpenBox_YYYY-MM-DD subfolder next to input (or Downloads)'}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => void pickOutputDir()}
              disabled={!isTauri()}
              className="px-3 py-1.5 rounded-lg text-[12px] font-medium border border-border-strong hover:bg-white/[0.06] disabled:opacity-50 transition-colors"
              style={{ color: 'var(--text-primary)' }}
            >
              Choose Folder
            </button>
            {outputDir && (
              <button
                onClick={() => onChangeOutputDir('')}
                className="px-2.5 py-1.5 rounded-lg text-[12px] font-medium border border-border-subtle hover:bg-white/[0.06] transition-colors"
                style={{ color: 'var(--text-secondary)' }}
              >
                Reset
              </button>
            )}
          </div>
        </div>

        <div className="p-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-amber-500/15 text-amber-400 flex items-center justify-center">
              <FolderOpen className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[13.5px] font-medium" style={{ color: 'var(--text-primary)' }}>
                Windows Explorer Right-Click Menu
              </div>
              <div className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                Add &ldquo;Open with OpenBox&rdquo; to your per-user file context menu (no admin required).
              </div>
            </div>
          </div>
          <button
            onClick={() => void handleToggleContextMenu()}
            disabled={ctxBusy || !isTauri()}
            className={`px-3 py-1.5 rounded-lg text-[12.5px] font-medium border transition-colors disabled:opacity-50 ${
              contextMenuEnabled
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                : 'border-border-strong hover:bg-white/[0.06]'
            }`}
            style={contextMenuEnabled ? undefined : { color: 'var(--text-primary)' }}
          >
            {ctxBusy ? 'Working...' : contextMenuEnabled ? 'Enabled (Remove)' : 'Add to Menu'}
          </button>
        </div>
      </div>

      {/* Sidecars */}
      <div
        className="rounded-card border border-border-subtle overflow-hidden"
        style={{ backgroundColor: 'var(--bg-card)' }}
      >
        <div className="p-4 border-b border-border-subtle flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Terminal className="w-4 h-4 text-blue-400" />
            <div>
              <div className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                Local Engine Sidecars
              </div>
              <div className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                {isTauri()
                  ? 'User-updated binaries load first (%LOCALAPPDATA%\\OpenBox\\binaries), then bundled, then PATH.'
                  : 'Browser preview mode: launch with `npm run tauri dev` for live detection and installs.'}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isTauri() && (() => {
              const missingCount = sidecars.filter((s) => !s.installed).length;
              const upgradableCount = sidecars.filter((s) => s.installed && s.updateAvailable).length;
              return (
                <>
                  {missingCount > 0 && (
                    <button
                      onClick={() => void handleBatchEngineAction('install')}
                      disabled={anyEngineBusy}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-accent hover:bg-accent-hover text-white disabled:opacity-50 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {installingAll ? 'Installing...' : `Install All (${missingCount})`}
                    </button>
                  )}
                  {sidecars.some((s) => s.installed) && (
                    <button
                      onClick={() => void handleBatchEngineAction('update')}
                      disabled={anyEngineBusy || upgradableCount === 0}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                        upgradableCount > 0
                          ? 'bg-accent/20 hover:bg-accent/30 text-blue-300'
                          : 'bg-white/[0.06] text-slate-400'
                      }`}
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${updatingAll ? 'animate-spin' : ''}`} />
                      {updatingAll
                        ? 'Updating...'
                        : upgradableCount > 0
                          ? `Update All (${upgradableCount})`
                          : 'All Up to Date'}
                    </button>
                  )}
                </>
              );
            })()}
            <button
              onClick={loadSidecars}
              disabled={loading || anyEngineBusy}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium border border-border-strong hover:bg-white/[0.06] disabled:opacity-50 transition-colors"
              style={{ color: 'var(--text-primary)' }}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Recheck
            </button>
          </div>
        </div>

        {engineMsg && (
          <div
            className={`px-4 py-2.5 text-[12px] font-mono whitespace-pre-wrap border-b border-border-subtle ${
              engineMsg.isError
                ? 'bg-amber-500/10 text-amber-200'
                : 'bg-emerald-500/10 text-emerald-200'
            }`}
          >
            {engineMsg.text}
          </div>
        )}

        <div className="divide-y divide-border-subtle">
          {sidecars.map((sc) => {
            const isInstalling = busyEngine === `install:${sc.name}`;
            const isUpdating = busyEngine === `update:${sc.name}`;
            return (
              <div key={sc.name} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {sc.installed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-slate-500 shrink-0" />
                    )}
                    <span className="text-[13.5px] font-semibold font-mono" style={{ color: 'var(--text-primary)' }}>
                      {sc.name}
                    </span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                        sc.role === 'primary'
                          ? 'bg-blue-500/15 text-blue-400'
                          : 'bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {sc.role === 'primary' ? 'Primary' : 'Backup'}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06]" style={{ color: 'var(--text-muted)' }}>
                      {sc.group}
                    </span>
                    {sc.source === 'updated' && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 font-medium">
                        Updated
                      </span>
                    )}
                    {sc.source === 'bundled' && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 font-medium">
                        Bundled
                      </span>
                    )}
                    {sc.source === 'system' && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-500/20 text-slate-300 font-medium">
                        System PATH
                      </span>
                    )}
                    {sc.version && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.05]" style={{ color: 'var(--text-secondary)' }}>
                        {sc.version}
                      </span>
                    )}
                    {sc.installed && (
                      <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400">
                        Ready
                      </span>
                    )}
                  </div>
                  <p className="text-[12px] mt-1" style={{ color: 'var(--text-secondary)' }}>
                    {sc.purpose}
                  </p>
                  {sc.path && (
                    <p className="text-[11px] font-mono mt-0.5 truncate" style={{ color: 'var(--text-muted)' }}>
                      {sc.path}
                    </p>
                  )}
                </div>

                <div className="shrink-0 flex items-center gap-2">
                  {isTauri() && !sc.installed && (
                    <button
                      onClick={() => void handleEngineAction(sc.name, 'install')}
                      disabled={anyEngineBusy}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium bg-accent hover:bg-accent-hover text-white disabled:opacity-50 transition-colors"
                    >
                      <Download className="w-3 h-3" />
                      {isInstalling ? 'Installing...' : 'Install'}
                    </button>
                  )}
                  {isTauri() && sc.installed && (
                    <button
                      onClick={() => void handleEngineAction(sc.name, 'update')}
                      disabled={anyEngineBusy || !sc.updateAvailable}
                      title={
                        sc.updateAvailable
                          ? `Update to ${sc.latestVersion ?? 'latest'}`
                          : 'Already on the latest available version'
                      }
                      className={`px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                        sc.updateAvailable
                          ? 'bg-accent/20 hover:bg-accent/30 text-blue-300'
                          : 'bg-white/[0.06] text-slate-400'
                      }`}
                    >
                      {isUpdating
                        ? 'Updating...'
                        : sc.updateAvailable
                          ? sc.latestVersion
                            ? `Update → ${sc.latestVersion}`
                            : 'Update'
                          : 'Up to date'}
                    </button>
                  )}
                  <button
                    onClick={() => copyText(sc.name, sc.installHint)}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-mono border border-border-subtle hover:border-border-strong transition-colors"
                    style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-secondary)' }}
                    title="Copy Winget command"
                  >
                    <Copy className="w-3 h-3" />
                    <span>{copiedName === sc.name ? 'Copied!' : 'Winget'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* About & App Updates */}
      <div
        className="rounded-card border border-border-subtle p-4 space-y-3 text-[12.5px] leading-relaxed"
        style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
              About OpenBox v0.1.2
            </div>
            <p className="text-[12px] mt-0.5">
              Free, MIT-licensed desktop utility suite built with Tauri v2, React, TypeScript, and Rust.
              Signed updates download directly from{' '}
              <span className="font-mono text-blue-400">WhiteBison1111/openbox</span>.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {availableUpdate && (
              <button
                onClick={() => void handleInstallUpdate()}
                disabled={updateInstalling}
                className="px-3 py-1.5 rounded-lg text-[12px] font-medium bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 transition-colors"
              >
                {updateInstalling ? 'Installing...' : `Install v${availableUpdate.version}`}
              </button>
            )}
            <button
              onClick={() => void handleCheckUpdate()}
              disabled={updateChecking || updateInstalling || !isTauri()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium border border-border-strong hover:bg-white/[0.06] disabled:opacity-50 transition-colors"
              style={{ color: 'var(--text-primary)' }}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${updateChecking ? 'animate-spin' : ''}`} />
              {updateChecking ? 'Checking...' : 'Check for Updates'}
            </button>
          </div>
        </div>
        {updateStatus && (
          <div
            className={`px-3 py-2 rounded-lg text-[12px] font-mono ${
              updateStatus.isError
                ? 'bg-amber-500/10 text-amber-200 border border-amber-500/30'
                : 'bg-emerald-500/10 text-emerald-200 border border-emerald-500/30'
            }`}
          >
            {updateStatus.text}
          </div>
        )}
      </div>
    </div>
  );
};
