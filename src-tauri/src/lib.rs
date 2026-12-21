use chrono::Local;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};
use walkdir::WalkDir;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

static KEEP_AWAKE: AtomicBool = AtomicBool::new(false);
static ACTIVE_CANCELLED: AtomicBool = AtomicBool::new(false);
static ACTIVE_PID: Mutex<Option<u32>> = Mutex::new(None);
static SCREEN_REC_STDIN: Mutex<Option<ChildStdin>> = Mutex::new(None);
static SCREEN_REC_PATH: Mutex<Option<String>> = Mutex::new(None);

#[derive(Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegOptions {
    pub start_time: Option<String>,
    pub end_time: Option<String>,
    pub stream_copy: Option<bool>,
    pub format: Option<String>,
    pub resolution: Option<String>,
    pub codec: Option<String>,
    pub crf: Option<u8>,
    pub crop: Option<String>,
    pub rotate: Option<String>,
    pub speed: Option<f32>,
    pub volume_db: Option<f32>,
    pub fps: Option<f32>,
    pub secondary_file: Option<String>,
    pub merge_files: Option<Vec<String>>,
    pub output_dir: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoFormatInfo {
    pub format_id: String,
    pub resolution: String,
    pub height: u32,
    pub fps: Option<f64>,
    pub ext: String,
    pub vcodec: String,
    pub hdr: bool,
    pub filesize_mb: Option<f64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoProbeInfo {
    pub title: String,
    pub uploader: String,
    pub duration: Option<u64>,
    pub max_height: u32,
    pub formats: Vec<VideoFormatInfo>,
}

fn kill_pid_tree(pid: u32) {
    #[cfg(windows)]
    {
        let mut cmd = Command::new("taskkill");
        no_window(&mut cmd);
        let _ = cmd.args(["/T", "/F", "/PID", &pid.to_string()]).output();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("kill").args(["-9", &pid.to_string()]).output();
    }
}

fn set_active_pid(pid: Option<u32>) {
    if let Ok(mut guard) = ACTIVE_PID.lock() {
        *guard = pid;
    }
}

#[tauri::command]
fn cancel_active_task() -> Result<String, String> {
    ACTIVE_CANCELLED.store(true, Ordering::SeqCst);

    // If screen recording is active, stop gracefully so container metadata finalizes cleanly
    if let Ok(mut stdin_guard) = SCREEN_REC_STDIN.lock() {
        if let Some(mut stdin) = stdin_guard.take() {
            let _ = stdin.write_all(b"q\n");
            let _ = stdin.flush();
            let path = SCREEN_REC_PATH
                .lock()
                .ok()
                .and_then(|mut g| g.take())
                .unwrap_or_default();
            return Ok(if path.is_empty() {
                "Stopping screen recording...".to_string()
            } else {
                format!("Stopping screen recording -> {path}")
            });
        }
    }

    if let Ok(mut guard) = ACTIVE_PID.lock() {
        if let Some(pid) = guard.take() {
            kill_pid_tree(pid);
            return Ok("Cancelled active process.".to_string());
        }
    }
    Ok("No active background task to cancel.".to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SidecarStatus {
    pub name: String,
    pub group: String,
    pub role: String,
    pub bundled: bool,
    pub source: String,
    pub installed: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub install_hint: String,
    pub purpose: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchProgressPayload {
    pub current: usize,
    pub total: usize,
    pub percent: u8,
    pub file: String,
    pub status: String,
    pub done: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgressPayload {
    pub percent: f32,
    pub speed: String,
    pub eta: String,
    pub status: String,
    pub done: bool,
}

fn no_window(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Strip Windows extended-length verbatim path prefix (`\\?\`) so paths display cleanly
/// and work reliably with external CLI tools like yt-dlp, ffmpeg, and Explorer registry entries.
fn clean_path_str(path: &Path) -> String {
    let s = path.display().to_string();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        s
    }
}

fn clean_path(path: &Path) -> PathBuf {
    PathBuf::from(clean_path_str(path))
}

fn user_binaries_dir() -> Option<PathBuf> {
    dirs::data_local_dir().map(|d| d.join("OpenBox").join("binaries"))
}

fn find_winget_links_binary(exe: &str) -> Option<PathBuf> {
    if let Some(local_app) = dirs::data_local_dir() {
        let link = local_app.join("Microsoft").join("WinGet").join("Links").join(exe);
        if link.exists() {
            return Some(clean_path(&link));
        }
    }
    None
}

fn find_first_matching_child_exe(parent: &Path, dir_prefix: &str, rel_exe: &str) -> Option<PathBuf> {
    let entries = fs::read_dir(parent).ok()?;
    let mut matches: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .filter(|e| {
            e.file_type().map(|t| t.is_dir()).unwrap_or(false)
                && e.file_name()
                    .to_string_lossy()
                    .to_ascii_lowercase()
                    .starts_with(&dir_prefix.to_ascii_lowercase())
        })
        .map(|e| e.path().join(rel_exe))
        .filter(|p| p.exists())
        .collect();
    // Pick highest/newest lexicographical folder name (e.g. gs10.08.1 over gs10.02.0)
    matches.sort();
    matches.pop().map(|p| clean_path(&p))
}

/// Check standard Windows installer and WinGet package folders for engines that do not
/// add themselves to PATH or `%LOCALAPPDATA%\Microsoft\WinGet\Links`.
fn find_known_install_binary(name: &str) -> Option<PathBuf> {
    let pf = PathBuf::from(r"C:\Program Files");
    let pf86 = PathBuf::from(r"C:\Program Files (x86)");
    let local_app = dirs::data_local_dir();
    let winget_pkgs = local_app
        .as_ref()
        .map(|d| d.join("Microsoft").join("WinGet").join("Packages"));

    let candidates: Vec<PathBuf> = match name {
        "tesseract" => vec![
            pf.join("Tesseract-OCR").join("tesseract.exe"),
            pf86.join("Tesseract-OCR").join("tesseract.exe"),
        ],
        "soffice" => vec![
            pf.join("LibreOffice").join("program").join("soffice.com"),
            pf.join("LibreOffice").join("program").join("soffice.exe"),
            pf86.join("LibreOffice").join("program").join("soffice.com"),
            pf86.join("LibreOffice").join("program").join("soffice.exe"),
        ],
        "HandBrakeCLI" => vec![pf.join("HandBrake").join("HandBrakeCLI.exe")],
        "pandoc" => {
            let mut v = vec![pf.join("Pandoc").join("pandoc.exe")];
            if let Some(ref la) = local_app {
                v.insert(0, la.join("Pandoc").join("pandoc.exe"));
            }
            v
        }
        _ => Vec::new(),
    };
    for p in candidates {
        if p.exists() {
            return Some(clean_path(&p));
        }
    }

    match name {
        "magick" => find_first_matching_child_exe(&pf, "ImageMagick", "magick.exe"),
        "qpdf" => find_first_matching_child_exe(&pf, "qpdf", r"bin\qpdf.exe"),
        "gswin64c" => find_first_matching_child_exe(&pf.join("gs"), "gs", r"bin\gswin64c.exe"),
        "HandBrakeCLI" => winget_pkgs
            .as_deref()
            .and_then(|d| find_first_matching_child_exe(d, "HandBrake.HandBrake.CLI", "HandBrakeCLI.exe")),
        "gallery-dl" => winget_pkgs
            .as_deref()
            .and_then(|d| find_first_matching_child_exe(d, "mikf.gallery-dl", "gallery-dl.exe")),
        _ => None,
    }
}

/// Resolve a sidecar binary in priority order:
/// 1. User-updated overrides in %LOCALAPPDATA%\OpenBox\binaries (writable, no admin needed)
/// 2. Bundled app resource dir (zero-setup installer)
/// 3. Dev-time src-tauri/binaries
/// 4. System PATH, WinGet Links, and standard Program Files / WinGet Package dirs
fn find_binary_with_app(app: Option<&AppHandle>, name: &str) -> Option<(PathBuf, &'static str)> {
    let exe = format!("{name}.exe");

    // 1. User-managed updated binaries (takes precedence over read-only bundled copies)
    if let Some(user_dir) = user_binaries_dir() {
        let user_bin = user_dir.join(&exe);
        if user_bin.exists() {
            return Some((clean_path(&user_bin), "updated"));
        }
    }

    // 2. Tauri bundled resource dir (zero-setup production build)
    if let Some(a) = app {
        if let Ok(res_dir) = a.path().resource_dir() {
            let bundled = res_dir.join("binaries").join(&exe);
            if bundled.exists() {
                return Some((clean_path(&bundled), "bundled"));
            }
        }
    }

    // 3. Check dev-time src-tauri/binaries/
    let dev_bin = PathBuf::from("src-tauri/binaries").join(&exe);
    if dev_bin.exists() {
        return Some((clean_path(&dev_bin), "bundled"));
    }
    let dev_bin_alt = PathBuf::from("binaries").join(&exe);
    if dev_bin_alt.exists() {
        return Some((clean_path(&dev_bin_alt), "bundled"));
    }

    // 4. Fallback to system PATH
    if let Ok(p) = which::which(name) {
        return Some((clean_path(&p), "system"));
    }

    // 5. Fallback to WinGet Links folder (picks up newly installed tools without app restart)
    if let Some(p) = find_winget_links_binary(&exe) {
        return Some((p, "system"));
    }

    // 6. Fallback to standard Windows / WinGet package install folders
    if let Some(p) = find_known_install_binary(name) {
        return Some((p, "system"));
    }
    None
}

fn get_binary_version(name: &str, path: &Path) -> Option<String> {
    // On Windows, LibreOffice's GUI launcher (soffice.exe) opens a console window that blocks
    // on "Press Enter to continue...". Always query its console wrapper (soffice.com) instead.
    let target_buf: PathBuf;
    let query_path: &Path = if name == "soffice" {
        let com = path.with_extension("com");
        if com.exists() {
            target_buf = com;
            &target_buf
        } else {
            return None;
        }
    } else {
        path
    };

    let arg = match name {
        "ffmpeg" | "ffprobe" => "-version",
        _ => "--version",
    };
    let mut cmd = Command::new(query_path);
    no_window(&mut cmd);
    let out = cmd.stdin(Stdio::null()).arg(arg).output().ok()?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    let combined = if stdout.trim().is_empty() { stderr } else { stdout };
    let first = combined.lines().find(|l| !l.trim().is_empty())?.trim();
    // Keep concise version string for UI badges
    if let Some(rest) = first.strip_prefix("ffmpeg version ") {
        return Some(rest.split_whitespace().next().unwrap_or(rest).to_string());
    }
    if let Some(rest) = first.strip_prefix("ffprobe version ") {
        return Some(rest.split_whitespace().next().unwrap_or(rest).to_string());
    }
    if name == "soffice" {
        let parts: Vec<&str> = first.split_whitespace().collect();
        if parts.len() >= 2 && parts[0].eq_ignore_ascii_case("LibreOffice") {
            return Some(parts[1].to_string());
        }
    }
    if first.len() > 48 {
        Some(first[..48].to_string())
    } else {
        Some(first.to_string())
    }
}

fn winget_package_id(name: &str) -> Option<&'static str> {
    match name {
        "ffmpeg" | "ffprobe" => Some("Gyan.FFmpeg"),
        "HandBrakeCLI" => Some("HandBrake.HandBrake.CLI"),
        "yt-dlp" => Some("yt-dlp.yt-dlp"),
        "gallery-dl" => Some("mikf.gallery-dl"),
        "qpdf" => Some("QPDF.QPDF"),
        "tesseract" => Some("UB-Mannheim.TesseractOCR"),
        "magick" => Some("ImageMagick.ImageMagick"),
        "soffice" => Some("TheDocumentFoundation.LibreOffice"),
        "pandoc" => Some("JohnMacFarlane.Pandoc"),
        _ => None,
    }
}

fn check_winget_upgrades() -> HashMap<String, String> {
    let mut map = HashMap::new();
    let mut cmd = Command::new("winget");
    no_window(&mut cmd);
    let Ok(out) = cmd
        .stdin(Stdio::null())
        .args(["upgrade", "--accept-source-agreements"])
        .output()
    else {
        return map;
    };
    let text = String::from_utf8_lossy(&out.stdout);
    let known_ids = [
        "Gyan.FFmpeg",
        "HandBrake.HandBrake.CLI",
        "yt-dlp.yt-dlp",
        "mikf.gallery-dl",
        "QPDF.QPDF",
        "UB-Mannheim.TesseractOCR",
        "ImageMagick.ImageMagick",
        "TheDocumentFoundation.LibreOffice",
        "JohnMacFarlane.Pandoc",
    ];
    for line in text.lines() {
        for id in &known_ids {
            if let Some(idx) = line.find(id) {
                let after = line[idx + id.len()..].trim();
                let cols: Vec<&str> = after.split_whitespace().collect();
                // Expected columns after Id: <installed_ver> <available_ver> [source]
                if cols.len() >= 2 {
                    map.insert((*id).to_string(), cols[1].to_string());
                } else if cols.len() == 1 {
                    map.insert((*id).to_string(), cols[0].to_string());
                } else {
                    map.insert((*id).to_string(), "available".to_string());
                }
            }
        }
    }
    map
}

fn fetch_latest_ghostscript_tag() -> Option<String> {
    let mut cmd = Command::new("curl.exe");
    no_window(&mut cmd);
    let out = cmd
        .stdin(Stdio::null())
        .args([
            "-sI",
            "--connect-timeout",
            "8",
            "--max-time",
            "12",
            "https://github.com/ArtifexSoftware/ghostpdl-downloads/releases/latest",
        ])
        .output()
        .ok()?;
    let headers = String::from_utf8_lossy(&out.stdout);
    for line in headers.lines() {
        if line.to_ascii_lowercase().starts_with("location:") {
            let tag = line.split("/tag/").nth(1)?.trim();
            if !tag.is_empty() {
                return Some(tag.to_string());
            }
        }
    }
    None
}

fn digits_only(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii_digit()).collect()
}

fn dated_output_dir(input: Option<&Path>, custom_base: Option<&str>) -> PathBuf {
    if let Some(c) = custom_base {
        let trimmed = c.trim();
        if !trimmed.is_empty() {
            let p = PathBuf::from(trimmed);
            let _ = fs::create_dir_all(&p);
            return p;
        }
    }
    let date_tag = format!("OpenBox_{}", Local::now().format("%Y-%m-%d"));
    let base = input
        .and_then(|p| p.parent().map(|pp| pp.to_path_buf()))
        .or_else(dirs::download_dir)
        .unwrap_or_else(|| PathBuf::from("."));
    let out_dir = base.join(date_tag);
    let _ = fs::create_dir_all(&out_dir);
    out_dir
}

fn detect_gpu_encoders_sync(app: &AppHandle) -> Vec<String> {
    let Some((ffmpeg, _)) = find_binary_with_app(Some(app), "ffmpeg") else {
        return Vec::new();
    };
    let mut cmd = Command::new(&ffmpeg);
    no_window(&mut cmd);
    let Ok(out) = cmd.args(["-hide_banner", "-encoders"]).output() else {
        return Vec::new();
    };
    let text = String::from_utf8_lossy(&out.stdout);
    let candidates = [
        "h264_nvenc",
        "hevc_nvenc",
        "h264_amf",
        "hevc_amf",
        "h264_qsv",
        "hevc_qsv",
    ];
    candidates
        .iter()
        .filter(|enc| text.contains(*enc))
        .map(|s| (*s).to_string())
        .collect()
}

#[tauri::command]
async fn get_gpu_encoders(app: AppHandle) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || detect_gpu_encoders_sync(&app))
        .await
        .unwrap_or_default()
}

fn build_atempo_chain(mut speed: f32) -> String {
    let clamped = speed.clamp(0.25, 8.0);
    speed = clamped;
    let mut parts = Vec::new();
    while speed > 2.0 {
        parts.push("atempo=2.0".to_string());
        speed /= 2.0;
    }
    while speed < 0.5 {
        parts.push("atempo=0.5".to_string());
        speed /= 0.5;
    }
    parts.push(format!("atempo={speed:.3}"));
    parts.join(",")
}

fn escape_ffmpeg_filter_path(path: &str) -> String {
    clean_path_str(Path::new(path))
        .replace('\\', "/")
        .replace(':', r"\:")
        .replace('\'', r"\'")
}

#[tauri::command]
async fn check_sidecars(app: AppHandle) -> Vec<SidecarStatus> {
    tauri::async_runtime::spawn_blocking(move || check_sidecars_sync(&app))
        .await
        .unwrap_or_default()
}

fn check_sidecars_sync(app: &AppHandle) -> Vec<SidecarStatus> {
    let specs = [
        (
            "ffmpeg",
            "Video & Audio",
            "primary",
            "winget install Gyan.FFmpeg",
            "Video and audio compression, conversion, trimming, denoising, and GPU encoding",
        ),
        (
            "ffprobe",
            "Video & Audio",
            "primary",
            "winget install Gyan.FFmpeg",
            "Media metadata, codecs, resolution, bitrate, and duration inspection",
        ),
        (
            "HandBrakeCLI",
            "Video & Audio",
            "backup",
            "winget install HandBrake.HandBrake.CLI",
            "Backup video compressor/converter if FFmpeg is unavailable",
        ),
        (
            "yt-dlp",
            "Video Download",
            "primary",
            "winget install yt-dlp.yt-dlp",
            "Download 4K/8K videos and audio from links offline",
        ),
        (
            "gallery-dl",
            "Video Download",
            "backup",
            "winget install mikf.gallery-dl",
            "Backup downloader for social media videos and image galleries",
        ),
        (
            "qpdf",
            "PDF & Docs",
            "primary",
            "winget install QPDF.QPDF",
            "PDF encryption, decryption, linearization, and lossless optimization",
        ),
        (
            "gswin64c",
            "PDF & Docs",
            "backup",
            "https://github.com/ArtifexSoftware/ghostpdl-downloads/releases/latest",
            "High-ratio PDF compression, flattening, and backup rendering",
        ),
        (
            "tesseract",
            "OCR",
            "primary",
            "winget install UB-Mannheim.TesseractOCR",
            "Local OCR and searchable PDF generation (falls back to Windows.Media.Ocr)",
        ),
        (
            "magick",
            "Images",
            "backup",
            "winget install ImageMagick.ImageMagick",
            "Backup image engine for HEIC/RAW/exotic formats beyond built-in Canvas",
        ),
        (
            "soffice",
            "PDF & Docs",
            "primary",
            "winget install TheDocumentFoundation.LibreOffice",
            "Headless Office (DOCX/PPTX/XLSX) to PDF conversion",
        ),
        (
            "pandoc",
            "PDF & Docs",
            "backup",
            "winget install JohnMacFarlane.Pandoc",
            "Backup converter for Markdown, HTML, DOCX, RTF, and TXT documents",
        ),
    ];

    // Check latest versions in parallel so Recheck stays snappy
    let (latest_ytdlp, latest_ffmpeg, latest_gs, winget_upgrades) = std::thread::scope(|s| {
        let h_yt = s.spawn(fetch_latest_ytdlp_version);
        let h_ff = s.spawn(fetch_latest_ffmpeg_version);
        let h_gs = s.spawn(fetch_latest_ghostscript_tag);
        let h_wg = s.spawn(check_winget_upgrades);
        (
            h_yt.join().ok().flatten(),
            h_ff.join().ok().flatten(),
            h_gs.join().ok().flatten(),
            h_wg.join().unwrap_or_default(),
        )
    });

    specs
        .iter()
        .map(|(name, group, role, hint, purpose)| {
            let found = find_binary_with_app(Some(app), name);
            let source = found
                .as_ref()
                .map(|(_, s)| *s)
                .unwrap_or("missing")
                .to_string();
            let version = found
                .as_ref()
                .and_then(|(p, _)| get_binary_version(name, p));
            let installed = found.is_some();

            let (latest_version, update_available) = if !installed {
                (None, false)
            } else {
                match *name {
                    "yt-dlp" => {
                        let avail = match (&version, &latest_ytdlp) {
                            (Some(cur), Some(lat)) => !cur.trim().eq_ignore_ascii_case(lat.trim()),
                            _ => false,
                        };
                        (latest_ytdlp.clone(), avail)
                    }
                    "ffmpeg" | "ffprobe" => {
                        let avail = match (&version, &latest_ffmpeg) {
                            (Some(cur), Some(lat)) => !cur.starts_with(lat.as_str()),
                            _ => false,
                        };
                        (latest_ffmpeg.clone(), avail)
                    }
                    "gswin64c" => {
                        let avail = match (&version, &latest_gs) {
                            (Some(cur), Some(tag)) => {
                                let cur_d = digits_only(cur);
                                let tag_d = digits_only(tag);
                                !cur_d.is_empty() && !tag_d.is_empty() && cur_d != tag_d
                            }
                            _ => false,
                        };
                        (latest_gs.clone(), avail)
                    }
                    other => {
                        if let Some(pkg_id) = winget_package_id(other) {
                            if let Some(avail_ver) = winget_upgrades.get(pkg_id) {
                                (Some(avail_ver.clone()), true)
                            } else {
                                (None, false)
                            }
                        } else {
                            (None, false)
                        }
                    }
                }
            };

            SidecarStatus {
                name: (*name).to_string(),
                group: (*group).to_string(),
                role: (*role).to_string(),
                bundled: source == "bundled",
                source,
                installed,
                path: found.as_ref().map(|(p, _)| clean_path_str(p)),
                version,
                latest_version,
                update_available,
                install_hint: (*hint).to_string(),
                purpose: (*purpose).to_string(),
            }
        })
        .collect()
}

fn execute_ffmpeg_with_args(ffmpeg: &Path, args: &[String], out_path: &Path) -> Result<(), String> {
    ACTIVE_CANCELLED.store(false, Ordering::SeqCst);
    let mut cmd = Command::new(ffmpeg);
    no_window(&mut cmd);
    let mut child = cmd
        .args(args)
        .arg(out_path)
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to launch FFmpeg: {e}"))?;
    set_active_pid(Some(child.id()));
    let mut stderr_buf = String::new();
    if let Some(mut stderr) = child.stderr.take() {
        let _ = stderr.read_to_string(&mut stderr_buf);
    }
    let status = child.wait().map_err(|e| format!("FFmpeg wait failed: {e}"))?;
    set_active_pid(None);
    if ACTIVE_CANCELLED.load(Ordering::SeqCst) {
        return Err("Cancelled by user.".to_string());
    }
    if !status.success() {
        return Err(stderr_buf);
    }
    Ok(())
}

fn run_single_ffmpeg(
    app: &AppHandle,
    tool_id: &str,
    target: &str,
    hw_accel: bool,
    opts: &FfmpegOptions,
) -> Result<String, String> {
    let custom_out = opts.output_dir.as_deref();

    // Special case: merge-videos / merge-audio takes opts.merge_files
    if tool_id == "merge-videos" || tool_id == "merge-audio" {
        let Some((ffmpeg, _)) = find_binary_with_app(Some(app), "ffmpeg") else {
            return Err("FFmpeg is not installed or bundled.".to_string());
        };
        let files = opts.merge_files.clone().unwrap_or_default();
        if files.len() < 2 {
            return Err("Add at least 2 files to the queue to merge.".to_string());
        }
        let first = Path::new(&files[0]);
        let stem = first.file_stem().and_then(|s| s.to_str()).unwrap_or("merged");
        let ext = if tool_id == "merge-audio" {
            opts.format.as_deref().unwrap_or("mp3")
        } else {
            opts.format.as_deref().unwrap_or("mp4")
        };
        let out_dir = dated_output_dir(Some(first), custom_out);
        let out_path = out_dir.join(format!("{stem}_merged.{ext}"));
        let list_path = std::env::temp_dir().join(format!("openbox_concat_{}.txt", Local::now().timestamp_millis()));
        let list_content = files
            .iter()
            .map(|f| format!("file '{}'", clean_path_str(Path::new(f)).replace('\\', "/").replace('\'', r"'\''")))
            .collect::<Vec<_>>()
            .join("\n");
        fs::write(&list_path, list_content).map_err(|e| format!("Failed to write concat list: {e}"))?;
        let args = vec![
            "-y".into(),
            "-f".into(),
            "concat".into(),
            "-safe".into(),
            "0".into(),
            "-i".into(),
            clean_path_str(&list_path),
            "-c".into(),
            "copy".into(),
        ];
        let res = execute_ffmpeg_with_args(&ffmpeg, &args, &out_path);
        let _ = fs::remove_file(&list_path);
        res.map_err(|e| format!("FFmpeg merge failed (make sure clips share the same codec/resolution):\n{e}"))?;
        return Ok(format!("Merged {} files -> {}", files.len(), clean_path_str(&out_path)));
    }

    let input = Path::new(target);
    if !input.exists() {
        return Err(format!("File not found: {target}"));
    }
    let stem = input.file_stem().and_then(|s| s.to_str()).unwrap_or("output");
    let orig_ext = input.extension().and_then(|s| s.to_str()).unwrap_or("mp4");
    let out_dir = dated_output_dir(Some(input), custom_out);

    if let Some((ffmpeg, _)) = find_binary_with_app(Some(app), "ffmpeg") {
        let crf = opts.crf.unwrap_or(24).clamp(16, 36);
        let use_hevc = opts.codec.as_deref() == Some("hevc");

        let (out_name, base_args, uses_video_codec): (String, Vec<String>, bool) = match tool_id {
            "compress-video" => {
                let tag = if use_hevc { "hevc" } else { "compressed" };
                (
                    format!("{stem}_{tag}.mp4"),
                    vec!["-y".into(), "-i".into(), target.to_string()],
                    true,
                )
            }
            "convert-video" => {
                let fmt = opts.format.as_deref().unwrap_or("mp4").trim_start_matches('.');
                let is_webm = fmt == "webm";
                if is_webm {
                    (
                        format!("{stem}.webm"),
                        vec![
                            "-y".into(),
                            "-i".into(),
                            target.to_string(),
                            "-c:v".into(),
                            "libvpx-vp9".into(),
                            "-crf".into(),
                            crf.to_string(),
                            "-b:v".into(),
                            "0".into(),
                            "-c:a".into(),
                            "libopus".into(),
                        ],
                        false,
                    )
                } else {
                    (
                        format!("{stem}_converted.{fmt}"),
                        vec!["-y".into(), "-i".into(), target.to_string()],
                        true,
                    )
                }
            }
            "trim-video" | "trim-audio" => {
                let start = opts.start_time.as_deref().unwrap_or("00:00:00").trim();
                let end = opts.end_time.as_deref().unwrap_or("").trim();
                let copy = opts.stream_copy.unwrap_or(true);
                let mut args = vec!["-y".into()];
                if !start.is_empty() {
                    args.extend(["-ss".into(), start.to_string()]);
                }
                if !end.is_empty() {
                    args.extend(["-to".into(), end.to_string()]);
                }
                args.extend(["-i".into(), target.to_string()]);
                if copy {
                    args.extend(["-c".into(), "copy".into()]);
                }
                (
                    format!("{stem}_trimmed.{orig_ext}"),
                    args,
                    !copy && tool_id == "trim-video",
                )
            }
            "resize-video" => {
                let h = opts.resolution.as_deref().unwrap_or("1080");
                (
                    format!("{stem}_{h}p.mp4"),
                    vec![
                        "-y".into(),
                        "-i".into(),
                        target.to_string(),
                        "-vf".into(),
                        format!("scale=-2:{h}"),
                    ],
                    true,
                )
            }
            "crop-rotate-video" => {
                let mut filters = Vec::new();
                match opts.crop.as_deref().unwrap_or("none") {
                    "9:16" => filters.push("crop=min(iw\\,ih*9/16):min(ih\\,iw*16/9)".to_string()),
                    "1:1" => filters.push("crop=min(iw\\,ih):min(iw\\,ih)".to_string()),
                    "16:9" => filters.push("crop=min(iw\\,ih*16/9):min(ih\\,iw*9/16)".to_string()),
                    _ => {}
                }
                match opts.rotate.as_deref().unwrap_or("0") {
                    "90" => filters.push("transpose=1".to_string()),
                    "180" => filters.push("transpose=1,transpose=1".to_string()),
                    "270" => filters.push("transpose=2".to_string()),
                    "hflip" => filters.push("hflip".to_string()),
                    "vflip" => filters.push("vflip".to_string()),
                    _ => {}
                }
                let mut args = vec!["-y".into(), "-i".into(), target.to_string()];
                if !filters.is_empty() {
                    args.extend(["-vf".into(), filters.join(",")]);
                }
                (format!("{stem}_edited.mp4"), args, true)
            }
            "mute-video" => (
                format!("{stem}_muted.mp4"),
                vec!["-y".into(), "-i".into(), target.to_string(), "-c".into(), "copy".into(), "-an".into()],
                false,
            ),
            "reverse-video" => (
                format!("{stem}_reversed.mp4"),
                vec![
                    "-y".into(),
                    "-i".into(),
                    target.to_string(),
                    "-vf".into(),
                    "reverse".into(),
                    "-af".into(),
                    "areverse".into(),
                ],
                false,
            ),
            "change-speed" => {
                let spd = opts.speed.unwrap_or(2.0).clamp(0.25, 4.0);
                let pts = 1.0 / spd;
                let atempo = build_atempo_chain(spd);
                (
                    format!("{stem}_{spd}x.mp4"),
                    vec![
                        "-y".into(),
                        "-i".into(),
                        target.to_string(),
                        "-filter_complex".into(),
                        format!("[0:v]setpts={pts:.4}*PTS[v];[0:a]{atempo}[a]"),
                        "-map".into(),
                        "[v]".into(),
                        "-map".into(),
                        "[a]".into(),
                    ],
                    false,
                )
            }
            "extract-frames" => {
                let fps = opts.fps.unwrap_or(1.0).clamp(0.05, 60.0);
                let img_fmt = opts.format.as_deref().unwrap_or("png");
                (
                    format!("{stem}_frame_%04d.{img_fmt}"),
                    vec!["-y".into(), "-i".into(), target.to_string(), "-vf".into(), format!("fps={fps}")],
                    false,
                )
            }
            "burn-in-subtitles" => {
                let sub = opts.secondary_file.as_deref().unwrap_or("").trim();
                if sub.is_empty() || !Path::new(sub).exists() {
                    return Err("Please pick a valid .srt or .ass subtitle file first.".to_string());
                }
                let esc = escape_ffmpeg_filter_path(sub);
                (
                    format!("{stem}_subtitled.mp4"),
                    vec![
                        "-y".into(),
                        "-i".into(),
                        target.to_string(),
                        "-vf".into(),
                        format!("subtitles='{esc}'"),
                    ],
                    true,
                )
            }
            "replace-audio" => {
                let audio = opts.secondary_file.as_deref().unwrap_or("").trim();
                if audio.is_empty() || !Path::new(audio).exists() {
                    return Err("Please pick a valid replacement audio file first.".to_string());
                }
                (
                    format!("{stem}_newaudio.mp4"),
                    vec![
                        "-y".into(),
                        "-i".into(),
                        target.to_string(),
                        "-i".into(),
                        audio.to_string(),
                        "-c:v".into(),
                        "copy".into(),
                        "-c:a".into(),
                        "aac".into(),
                        "-map".into(),
                        "0:v:0".into(),
                        "-map".into(),
                        "1:a:0".into(),
                        "-shortest".into(),
                    ],
                    false,
                )
            }
            "extract-audio" | "convert-audio" => {
                let fmt = opts.format.as_deref().unwrap_or("mp3");
                let mut args = vec!["-y".into(), "-i".into(), target.to_string(), "-vn".into()];
                match fmt {
                    "wav" => args.extend(["-c:a".into(), "pcm_s16le".into()]),
                    "flac" => args.extend(["-c:a".into(), "flac".into()]),
                    "m4a" => args.extend(["-c:a".into(), "aac".into(), "-b:a".into(), "192k".into()]),
                    "ogg" => args.extend(["-c:a".into(), "libvorbis".into(), "-q:a".into(), "5".into()]),
                    _ => args.extend(["-c:a".into(), "libmp3lame".into(), "-q:a".into(), "2".into()]),
                }
                (format!("{stem}.{fmt}"), args, false)
            }
            "normalize-volume" => (
                format!("{stem}_normalized.mp3"),
                vec!["-y".into(), "-i".into(), target.to_string(), "-af".into(), "loudnorm=I=-16:TP=-1.5:LRA=11".into()],
                false,
            ),
            "change-volume" => {
                let db = opts.volume_db.unwrap_or(3.0).clamp(-24.0, 24.0);
                (
                    format!("{stem}_vol.mp3"),
                    vec!["-y".into(), "-i".into(), target.to_string(), "-af".into(), format!("volume={db:.1}dB")],
                    false,
                )
            }
            "change-audio-speed" => {
                let spd = opts.speed.unwrap_or(1.25).clamp(0.25, 4.0);
                let atempo = build_atempo_chain(spd);
                (
                    format!("{stem}_{spd}x.mp3"),
                    vec!["-y".into(), "-i".into(), target.to_string(), "-af".into(), atempo],
                    false,
                )
            }
            "clean-up-audio" => (
                format!("{stem}_clean.wav"),
                vec!["-y".into(), "-i".into(), target.to_string(), "-af".into(), "afftdn=nf=-25,loudnorm=I=-16:TP=-1.5:LRA=11".into()],
                false,
            ),
            "video-to-gif" => (
                format!("{stem}.gif"),
                vec![
                    "-y".into(),
                    "-i".into(),
                    target.to_string(),
                    "-vf".into(),
                    "fps=12,scale=640:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse".into(),
                ],
                false,
            ),
            _ => {
                return Err(format!(
                    "'{tool_id}' is not supported by the FFmpeg runner. Use the Local Command Equivalent below."
                ))
            }
        };

        let out_path = out_dir.join(out_name);
        if uses_video_codec && hw_accel {
            let avail = detect_gpu_encoders_sync(app);
            let preferred: Vec<&str> = if use_hevc {
                vec!["hevc_nvenc", "hevc_amf", "hevc_qsv"]
            } else {
                vec!["h264_nvenc", "h264_amf", "h264_qsv"]
            };
            for enc in preferred {
                if avail.iter().any(|a| a == enc) {
                    let mut gpu_args = base_args.clone();
                    gpu_args.extend(["-c:v".into(), enc.into(), "-c:a".into(), "aac".into(), "-b:a".into(), "128k".into()]);
                    if execute_ffmpeg_with_args(&ffmpeg, &gpu_args, &out_path).is_ok() {
                        return Ok(format!("Saved (GPU {enc}) -> {}", clean_path_str(&out_path)));
                    }
                    if ACTIVE_CANCELLED.load(Ordering::SeqCst) {
                        return Err("Cancelled by user.".to_string());
                    }
                }
            }
            let cpu_codec = if use_hevc { "libx265" } else { "libx264" };
            let mut cpu_args = base_args;
            cpu_args.extend(["-c:v".into(), cpu_codec.into(), "-crf".into(), crf.to_string(), "-c:a".into(), "aac".into(), "-b:a".into(), "128k".into()]);
            execute_ffmpeg_with_args(&ffmpeg, &cpu_args, &out_path)
                .map_err(|e| format!("FFmpeg CPU fallback failed:\n{e}"))?;
            return Ok(format!("Saved (CPU {cpu_codec}) -> {}", clean_path_str(&out_path)));
        } else {
            let mut final_args = base_args;
            if uses_video_codec {
                let cpu_codec = if use_hevc { "libx265" } else { "libx264" };
                final_args.extend(["-c:v".into(), cpu_codec.into(), "-crf".into(), crf.to_string(), "-c:a".into(), "aac".into(), "-b:a".into(), "128k".into()]);
            }
            execute_ffmpeg_with_args(&ffmpeg, &final_args, &out_path)
                .map_err(|e| format!("FFmpeg error:\n{e}"))?;
            return Ok(format!("Saved -> {}", clean_path_str(&out_path)));
        }
    }

    // Backup: HandBrakeCLI
    if tool_id == "compress-video" || tool_id == "convert-video" {
        if let Some((hb, _)) = find_binary_with_app(Some(app), "HandBrakeCLI") {
            let out_path = out_dir.join(format!("{stem}_hb.mp4"));
            let mut cmd = Command::new(&hb);
            no_window(&mut cmd);
            let output = cmd
                .args(["-i", target, "-o"])
                .arg(&out_path)
                .args(["-e", "x264", "-q", "22"])
                .output()
                .map_err(|e| format!("HandBrakeCLI failed: {e}"))?;
            if output.status.success() {
                return Ok(format!("Saved (backup HandBrakeCLI) -> {}", clean_path_str(&out_path)));
            }
        }
    }

    Err("FFmpeg is not installed or bundled. Install it in Settings -> Local Engine Sidecars.".to_string())
}

#[tauri::command]
async fn run_ffmpeg(
    app: AppHandle,
    tool_id: String,
    target: String,
    hw_accel: bool,
    options: Option<FfmpegOptions>,
) -> Result<String, String> {
    let opts = options.unwrap_or_default();
    let is_merge = tool_id == "merge-videos" || tool_id == "merge-audio";
    if !is_merge && target.trim().is_empty() {
        return Err("Please enter or drop an input file path first.".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || run_single_ffmpeg(&app, &tool_id, target.trim(), hw_accel, &opts))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
async fn run_ffmpeg_batch(
    app: AppHandle,
    tool_id: String,
    targets: Vec<String>,
    hw_accel: bool,
    options: Option<FfmpegOptions>,
) -> Result<String, String> {
    let total = targets.len();
    if total == 0 {
        return Err("Drop at least one file to run batch processing.".to_string());
    }
    let opts = options.unwrap_or_default();
    if tool_id == "merge-videos" || tool_id == "merge-audio" {
        let mut merge_opts = opts;
        merge_opts.merge_files = Some(targets);
        return tauri::async_runtime::spawn_blocking(move || run_single_ffmpeg(&app, &tool_id, "", hw_accel, &merge_opts))
            .await
            .map_err(|e| format!("Task join error: {e}"))?;
    }
    ACTIVE_CANCELLED.store(false, Ordering::SeqCst);
    tauri::async_runtime::spawn_blocking(move || {
        let mut results = Vec::new();
        for (idx, t) in targets.iter().enumerate() {
            if ACTIVE_CANCELLED.load(Ordering::SeqCst) {
                results.push("Cancelled remaining files.".to_string());
                break;
            }
            let current = idx + 1;
            let file_name = Path::new(t)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or(t)
                .to_string();
            let start_pct = ((idx * 100) / total) as u8;
            let _ = app.emit(
                "ffmpeg-progress",
                BatchProgressPayload {
                    current,
                    total,
                    percent: start_pct,
                    file: file_name.clone(),
                    status: format!("Processing {current}/{total}: {file_name}"),
                    done: false,
                },
            );
            match run_single_ffmpeg(&app, &tool_id, t, hw_accel, &opts) {
                Ok(msg) => results.push(msg),
                Err(err) => results.push(format!("FAILED ({file_name}): {err}")),
            }
            let end_pct = ((current * 100) / total) as u8;
            let _ = app.emit(
                "ffmpeg-progress",
                BatchProgressPayload {
                    current,
                    total,
                    percent: end_pct,
                    file: file_name.clone(),
                    status: format!("Completed {current}/{total}: {file_name}"),
                    done: current == total,
                },
            );
        }
        Ok(results.join("\n"))
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
async fn toggle_screen_record(
    app: AppHandle,
    output_dir: Option<String>,
) -> Result<String, String> {
    // If already recording, gracefully send 'q' to finalize file
    if let Ok(mut guard) = SCREEN_REC_STDIN.lock() {
        if let Some(mut stdin) = guard.take() {
            let _ = stdin.write_all(b"q\n");
            let _ = stdin.flush();
            let saved = SCREEN_REC_PATH
                .lock()
                .ok()
                .and_then(|mut g| g.take())
                .unwrap_or_default();
            return Ok(format!("Stopped screen recording! Saved -> {saved}"));
        }
    }

    let Some((ffmpeg, _)) = find_binary_with_app(Some(&app), "ffmpeg") else {
        return Err("FFmpeg is required for screen recording.".to_string());
    };
    let out_dir = dated_output_dir(None, output_dir.as_deref());
    let file_name = format!("OpenBox_Screen_{}.mkv", Local::now().format("%Y%m%d_%H%M%S"));
    let out_path = out_dir.join(file_name);
    let out_str = clean_path_str(&out_path);

    let mut cmd = Command::new(&ffmpeg);
    no_window(&mut cmd);
    let mut child = cmd
        .args(["-y", "-f", "gdigrab", "-framerate", "30", "-i", "desktop", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "23"])
        .arg(&out_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Failed to start screen recording: {e}"))?;

    if let Some(stdin) = child.stdin.take() {
        if let Ok(mut g) = SCREEN_REC_STDIN.lock() {
            *g = Some(stdin);
        }
        if let Ok(mut p) = SCREEN_REC_PATH.lock() {
            *p = Some(out_str.clone());
        }
    }
    // Wait in a background thread so no zombie process remains
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(format!("Recording desktop (30 fps) -> {out_str}\nClick Stop / Cancel when finished."))
}

#[tauri::command]
async fn run_pdf_cli(
    app: AppHandle,
    tool_id: String,
    target: String,
    password: Option<String>,
    preset: Option<String>,
    output_dir: Option<String>,
) -> Result<String, String> {
    let trimmed = target.trim().to_string();
    if trimmed.is_empty() || !Path::new(&trimmed).exists() {
        return Err("Please pick a valid PDF file first.".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let input = Path::new(&trimmed);
        let stem = input.file_stem().and_then(|s| s.to_str()).unwrap_or("doc");
        let out_dir = dated_output_dir(Some(input), output_dir.as_deref());

        match tool_id.as_str() {
            "compress-pdf" => {
                if let Some((gs, _)) = find_binary_with_app(Some(&app), "gswin64c") {
                    let level = match preset.as_deref().unwrap_or("ebook") {
                        "screen" => "/screen",
                        "printer" => "/printer",
                        _ => "/ebook",
                    };
                    let out_path = out_dir.join(format!("{stem}_compressed.pdf"));
                    let mut cmd = Command::new(&gs);
                    no_window(&mut cmd);
                    let out = cmd
                        .args([
                            "-sDEVICE=pdfwrite",
                            "-dCompatibilityLevel=1.4",
                            &format!("-dPDFSETTINGS={level}"),
                            "-dNOPAUSE",
                            "-dQUIET",
                            "-dBATCH",
                            &format!("-sOutputFile={}", clean_path_str(&out_path)),
                            &trimmed,
                        ])
                        .output()
                        .map_err(|e| format!("Ghostscript error: {e}"))?;
                    if out.status.success() {
                        return Ok(format!("Compressed via Ghostscript ({level}) -> {}", clean_path_str(&out_path)));
                    }
                    return Err(String::from_utf8_lossy(&out.stderr).to_string());
                }
                if let Some((qpdf, _)) = find_binary_with_app(Some(&app), "qpdf") {
                    let out_path = out_dir.join(format!("{stem}_optimized.pdf"));
                    let mut cmd = Command::new(&qpdf);
                    no_window(&mut cmd);
                    let out = cmd
                        .args(["--object-streams=generate", "--recompress-flate", "--compression-level=9", &trimmed])
                        .arg(&out_path)
                        .output()
                        .map_err(|e| format!("qpdf error: {e}"))?;
                    if out.status.success() {
                        return Ok(format!("Optimized via qpdf -> {}", clean_path_str(&out_path)));
                    }
                    return Err(String::from_utf8_lossy(&out.stderr).to_string());
                }
                Err("Install Ghostscript (gswin64c) or qpdf in Settings -> Local Engine Sidecars.".to_string())
            }
            "add-password" => {
                let pw = password.unwrap_or_default();
                if pw.is_empty() {
                    return Err("Please enter a password to encrypt the PDF.".to_string());
                }
                let (qpdf, _) = find_binary_with_app(Some(&app), "qpdf")
                    .ok_or_else(|| "Install qpdf in Settings -> Local Engine Sidecars to encrypt PDFs.".to_string())?;
                let out_path = out_dir.join(format!("{stem}_protected.pdf"));
                let mut cmd = Command::new(&qpdf);
                no_window(&mut cmd);
                let out = cmd
                    .args(["--encrypt", &pw, &pw, "256", "--", &trimmed])
                    .arg(&out_path)
                    .output()
                    .map_err(|e| format!("qpdf error: {e}"))?;
                if out.status.success() {
                    Ok(format!("Encrypted PDF (AES-256) -> {}", clean_path_str(&out_path)))
                } else {
                    Err(String::from_utf8_lossy(&out.stderr).to_string())
                }
            }
            "remove-password" => {
                let pw = password.unwrap_or_default();
                let (qpdf, _) = find_binary_with_app(Some(&app), "qpdf")
                    .ok_or_else(|| "Install qpdf in Settings -> Local Engine Sidecars to decrypt PDFs.".to_string())?;
                let out_path = out_dir.join(format!("{stem}_unlocked.pdf"));
                let mut cmd = Command::new(&qpdf);
                no_window(&mut cmd);
                let out = cmd
                    .args([&format!("--password={pw}"), "--decrypt", &trimmed])
                    .arg(&out_path)
                    .output()
                    .map_err(|e| format!("qpdf error: {e}"))?;
                if out.status.success() {
                    Ok(format!("Unlocked PDF -> {}", clean_path_str(&out_path)))
                } else {
                    Err(String::from_utf8_lossy(&out.stderr).to_string())
                }
            }
            "pdf-to-images" => {
                let (gs, _) = find_binary_with_app(Some(&app), "gswin64c")
                    .ok_or_else(|| "Install Ghostscript (gswin64c) in Settings -> Local Engine Sidecars.".to_string())?;
                let pattern = out_dir.join(format!("{stem}_page_%03d.png"));
                let mut cmd = Command::new(&gs);
                no_window(&mut cmd);
                let out = cmd
                    .args([
                        "-sDEVICE=png16m",
                        "-r150",
                        "-dNOPAUSE",
                        "-dQUIET",
                        "-dBATCH",
                        &format!("-sOutputFile={}", clean_path_str(&pattern)),
                        &trimmed,
                    ])
                    .output()
                    .map_err(|e| format!("Ghostscript error: {e}"))?;
                if out.status.success() {
                    Ok(format!("Exported PNG pages to {}", clean_path_str(&out_dir)))
                } else {
                    Err(String::from_utf8_lossy(&out.stderr).to_string())
                }
            }
            _ => Err(format!("'{tool_id}' is not wired to the PDF CLI runner yet.")),
        }
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
async fn probe_video(
    app: AppHandle,
    target: String,
    cookies_browser: Option<String>,
) -> Result<VideoProbeInfo, String> {
    let url = target.trim().to_string();
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("Please enter a valid http:// or https:// video URL.".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let (ytdlp, _) = find_binary_with_app(Some(&app), "yt-dlp")
            .ok_or_else(|| "yt-dlp is not installed or bundled.".to_string())?;
        let mut cmd = Command::new(&ytdlp);
        no_window(&mut cmd);
        cmd.args(["-J", "--no-playlist", "--no-warnings"]);
        if let Some(browser) = cookies_browser {
            let b = browser.trim().to_lowercase();
            if !b.is_empty() && b != "none" {
                cmd.args(["--cookies-from-browser", &b]);
            }
        }
        let out = cmd
            .arg("--")
            .arg(&url)
            .output()
            .map_err(|e| format!("Failed to probe URL: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        let json: serde_json::Value = serde_json::from_slice(&out.stdout)
            .map_err(|e| format!("Failed to parse video metadata: {e}"))?;
        let title = json.get("title").and_then(|v| v.as_str()).unwrap_or("Untitled").to_string();
        let uploader = json.get("uploader").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let duration = json.get("duration").and_then(|v| v.as_u64());

        let mut seen = std::collections::HashSet::new();
        let mut formats = Vec::new();
        let mut max_height = 0u32;

        if let Some(arr) = json.get("formats").and_then(|v| v.as_array()) {
            for f in arr {
                let vcodec = f.get("vcodec").and_then(|v| v.as_str()).unwrap_or("none");
                if vcodec == "none" {
                    continue;
                }
                let height = f.get("height").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                if height < 360 {
                    continue;
                }
                if height > max_height {
                    max_height = height;
                }
                let fps = f.get("fps").and_then(|v| v.as_f64());
                let dr = f.get("dynamic_range").and_then(|v| v.as_str()).unwrap_or("SDR");
                let hdr = dr != "SDR" && !dr.is_empty();
                let key = (height, fps.map(|x| x.round() as u32).unwrap_or(0), hdr);
                if !seen.insert(key) {
                    continue;
                }
                let ext = f.get("ext").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let resolution = f
                    .get("resolution")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| format!("{height}p"));
                let filesize = f
                    .get("filesize")
                    .or_else(|| f.get("filesize_approx"))
                    .and_then(|v| v.as_f64())
                    .map(|b| (b / (1024.0 * 1024.0) * 10.0).round() / 10.0);
                let format_id = f.get("format_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                formats.push(VideoFormatInfo {
                    format_id,
                    resolution,
                    height,
                    fps,
                    ext,
                    vcodec: vcodec.split('.').next().unwrap_or(vcodec).to_string(),
                    hdr,
                    filesize_mb: filesize,
                });
            }
        }
        formats.sort_by(|a, b| b.height.cmp(&a.height).then_with(|| b.hdr.cmp(&a.hdr)));
        formats.truncate(14);
        Ok(VideoProbeInfo {
            title,
            uploader,
            duration,
            max_height,
            formats,
        })
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
async fn inspect_media(app: AppHandle, target: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (ffprobe, _) = find_binary_with_app(Some(&app), "ffprobe")
            .ok_or_else(|| "FFprobe is not installed or bundled.".to_string())?;
        let trimmed = target.trim();
        if trimmed.is_empty() {
            return Err("Please enter a media file path.".to_string());
        }
        let mut cmd = Command::new(&ffprobe);
        no_window(&mut cmd);
        let output = cmd
            .args(["-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", trimmed])
            .output()
            .map_err(|e| e.to_string())?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).to_string());
        }
        Ok(String::from_utf8_lossy(&output.stdout).to_string())
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

fn parse_ytdlp_progress(line: &str) -> Option<DownloadProgressPayload> {
    // Example: "[download]  42.3% of  1.23GiB at  15.42MiB/s ETA 00:46"
    let rest = line.trim().strip_prefix("[download]")?.trim();
    let pct_end = rest.find('%')?;
    let pct_str = rest[..pct_end].trim();
    let percent: f32 = pct_str.parse().ok()?;
    let speed = rest
        .split(" at ")
        .nth(1)
        .and_then(|s| s.split(" ETA ").next())
        .unwrap_or("")
        .trim()
        .to_string();
    let eta = rest
        .split(" ETA ")
        .nth(1)
        .map(|s| s.split_whitespace().next().unwrap_or("").to_string())
        .unwrap_or_default();
    Some(DownloadProgressPayload {
        percent,
        speed,
        eta,
        status: line.trim().to_string(),
        done: percent >= 100.0,
    })
}

#[tauri::command]
async fn download_video(
    app: AppHandle,
    target: String,
    quality: Option<String>,
    container: Option<String>,
    playlist: Option<bool>,
    output_dir: Option<String>,
    cookies_browser: Option<String>,
    embed_subs: Option<bool>,
    embed_chapters: Option<bool>,
) -> Result<String, String> {
    let url = target.trim().to_string();
    if url.is_empty() {
        return Err("Please paste a video URL first.".to_string());
    }
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("Please enter a valid http:// or https:// video URL.".to_string());
    }

    ACTIVE_CANCELLED.store(false, Ordering::SeqCst);

    tauri::async_runtime::spawn_blocking(move || {
        let out_dir = dated_output_dir(None, output_dir.as_deref());
        let q = quality.unwrap_or_else(|| "4k".to_string());
        let merge_fmt = container.unwrap_or_else(|| {
            if q == "1080p" || q == "720p" {
                "mp4".to_string()
            } else {
                "mkv".to_string()
            }
        });
        let allow_playlist = playlist.unwrap_or(false);

        let mut ytdlp_err = None;
        if let Some((ytdlp, _)) = find_binary_with_app(Some(&app), "yt-dlp") {
            let mut cmd = Command::new(&ytdlp);
            no_window(&mut cmd);

            // Point yt-dlp at the directory containing ffmpeg.exe (and ffprobe.exe) for 4K/8K stream merging
            if let Some((ffmpeg, _)) = find_binary_with_app(Some(&app), "ffmpeg") {
                if let Some(parent) = ffmpeg.parent() {
                    cmd.arg("--ffmpeg-location").arg(clean_path_str(parent));
                } else {
                    cmd.arg("--ffmpeg-location").arg(clean_path_str(&ffmpeg));
                }
            }

            cmd.args(["--newline", "--progress"]);
            if !allow_playlist {
                cmd.arg("--no-playlist");
            }
            if let Some(browser) = cookies_browser {
                let b = browser.trim().to_lowercase();
                if !b.is_empty() && b != "none" {
                    cmd.args(["--cookies-from-browser", &b]);
                }
            }
            if embed_subs.unwrap_or(false) && q != "audio" {
                cmd.args(["--embed-subs", "--sub-langs", "en.*"]);
            }
            if embed_chapters.unwrap_or(false) && q != "audio" {
                cmd.arg("--embed-chapters");
            }

            match q.as_str() {
                "audio" => {
                    cmd.args(["-x", "--audio-format", "mp3", "--audio-quality", "0"]);
                }
                "720p" => {
                    cmd.args(["-f", "bv*[height<=720]+ba/b[height<=720]/b", "--merge-output-format", &merge_fmt]);
                }
                "1080p" => {
                    cmd.args(["-f", "bv*[height<=1080]+ba/b[height<=1080]/b", "--merge-output-format", &merge_fmt]);
                }
                "1440p" => {
                    cmd.args(["-f", "bv*[height<=1440]+ba/b[height<=1440]/b", "--merge-output-format", &merge_fmt]);
                }
                "4k" => {
                    cmd.args(["-f", "bv*[height<=2160]+ba/b[height<=2160]/b", "--merge-output-format", &merge_fmt]);
                }
                "8k" => {
                    cmd.args(["-f", "bv*[height<=4320]+ba/b[height<=4320]/b", "--merge-output-format", &merge_fmt]);
                }
                _ => {
                    cmd.args(["-f", "bv*+ba/b", "--merge-output-format", &merge_fmt]);
                }
            }

            let out_template = if q == "audio" {
                "%(title).180B.%(ext)s"
            } else {
                "%(title).180B [%(resolution)s].%(ext)s"
            };

            cmd.arg("-P")
                .arg(clean_path_str(&out_dir))
                .arg("-o")
                .arg(out_template)
                .arg("--")
                .arg(&url)
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());

            let _ = app.emit(
                "download-progress",
                DownloadProgressPayload {
                    percent: 0.0,
                    speed: String::new(),
                    eta: String::new(),
                    status: format!("Starting {q} download..."),
                    done: false,
                },
            );

            let mut child = cmd
                .spawn()
                .map_err(|e| format!("Failed to launch yt-dlp: {e}"))?;
            set_active_pid(Some(child.id()));

            let mut stdout_lines = Vec::new();
            if let Some(stdout) = child.stdout.take() {
                let reader = BufReader::new(stdout);
                for line in reader.lines().map_while(Result::ok) {
                    if let Some(payload) = parse_ytdlp_progress(&line) {
                        let _ = app.emit("download-progress", payload);
                    } else if line.contains("[Merger]") || line.contains("[ExtractAudio]") {
                        let _ = app.emit(
                            "download-progress",
                            DownloadProgressPayload {
                                percent: 99.0,
                                speed: String::new(),
                                eta: String::new(),
                                status: line.trim().to_string(),
                                done: false,
                            },
                        );
                    } else if !line.trim().is_empty() {
                        stdout_lines.push(line);
                    }
                }
            }

            let mut stderr_buf = String::new();
            if let Some(mut stderr) = child.stderr.take() {
                let _ = stderr.read_to_string(&mut stderr_buf);
            }

            let status = child.wait().map_err(|e| format!("yt-dlp wait failed: {e}"))?;
            set_active_pid(None);

            if ACTIVE_CANCELLED.load(Ordering::SeqCst) {
                return Err("Download cancelled by user.".to_string());
            }

            if status.success() {
                let _ = app.emit(
                    "download-progress",
                    DownloadProgressPayload {
                        percent: 100.0,
                        speed: String::new(),
                        eta: String::new(),
                        status: "Download complete!".to_string(),
                        done: true,
                    },
                );
                let tail: Vec<&str> = stdout_lines
                    .iter()
                    .rev()
                    .take(12)
                    .map(String::as_str)
                    .collect::<Vec<_>>()
                    .into_iter()
                    .rev()
                    .collect();
                return Ok(format!(
                    "Downloaded ({q}, {merge_fmt}) via yt-dlp to {}\n{}",
                    clean_path_str(&out_dir),
                    tail.join("\n")
                ));
            }
            ytdlp_err = Some(stderr_buf.trim().to_string());
        }

        if let Some((gdl, _)) = find_binary_with_app(Some(&app), "gallery-dl") {
            let mut cmd = Command::new(&gdl);
            no_window(&mut cmd);
            let output = cmd
                .arg("-d")
                .arg(clean_path_str(&out_dir))
                .arg("--")
                .arg(&url)
                .output()
                .map_err(|e| e.to_string())?;
            if output.status.success() {
                return Ok(format!(
                    "Downloaded via backup engine gallery-dl to {}!\n{}",
                    clean_path_str(&out_dir),
                    String::from_utf8_lossy(&output.stdout)
                ));
            }
        }

        if let Some(err) = ytdlp_err {
            Err(format!(
                "yt-dlp failed (click Update on yt-dlp in Settings to refresh site extractors):\n{err}"
            ))
        } else {
            Err("Neither yt-dlp nor backup gallery-dl is installed or bundled.".to_string())
        }
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

fn find_file_recursive(dir: &Path, target_name: &str) -> Option<PathBuf> {
    for entry in WalkDir::new(dir).into_iter().filter_map(Result::ok) {
        if entry.file_type().is_file()
            && entry
                .file_name()
                .to_str()
                .map(|n| n.eq_ignore_ascii_case(target_name))
                .unwrap_or(false)
        {
            return Some(entry.path().to_path_buf());
        }
    }
    None
}

static ENGINE_OP_LOCK: Mutex<()> = Mutex::new(());

fn fetch_latest_ytdlp_version() -> Option<String> {
    let mut cmd = Command::new("curl.exe");
    no_window(&mut cmd);
    let out = cmd
        .stdin(Stdio::null())
        .args([
            "-sI",
            "--connect-timeout",
            "8",
            "--max-time",
            "12",
            "https://github.com/yt-dlp/yt-dlp/releases/latest",
        ])
        .output()
        .ok()?;
    let headers = String::from_utf8_lossy(&out.stdout);
    for line in headers.lines() {
        let lower = line.to_ascii_lowercase();
        if lower.starts_with("location:") {
            let tag = line.split("/tag/").nth(1)?.trim();
            if !tag.is_empty() {
                return Some(tag.to_string());
            }
        }
    }
    None
}

fn fetch_latest_ffmpeg_version() -> Option<String> {
    let mut cmd = Command::new("curl.exe");
    no_window(&mut cmd);
    let out = cmd
        .stdin(Stdio::null())
        .args([
            "-fsSL",
            "--connect-timeout",
            "8",
            "--max-time",
            "12",
            "https://www.gyan.dev/ffmpeg/builds/release-version",
        ])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let ver = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if ver.is_empty() { None } else { Some(ver) }
}

fn download_ytdlp_update(current_version: Option<&str>) -> Result<String, String> {
    let _guard = ENGINE_OP_LOCK
        .try_lock()
        .map_err(|_| "Another engine install/update is already in progress. Please wait for it to finish.".to_string())?;

    if let (Some(cur), Some(latest)) = (current_version, fetch_latest_ytdlp_version()) {
        if cur.trim().eq_ignore_ascii_case(latest.trim()) {
            return Ok(format!("yt-dlp {latest} is already up to date."));
        }
    }

    let dir = user_binaries_dir()
        .ok_or_else(|| "Could not determine LocalAppData directory.".to_string())?;
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create binaries dir: {e}"))?;

    let tmp_path = dir.join(format!("yt-dlp-{}.exe.tmp", std::process::id()));
    let final_path = dir.join("yt-dlp.exe");
    let url = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe";

    let mut cmd = Command::new("curl.exe");
    no_window(&mut cmd);
    let out = cmd
        .stdin(Stdio::null())
        .args([
            "-fsSL",
            "--connect-timeout",
            "15",
            "--max-time",
            "120",
            "--retry",
            "1",
            "-o",
        ])
        .arg(&tmp_path)
        .arg(url)
        .output()
        .map_err(|e| format!("Failed to launch curl.exe: {e}"))?;

    if !out.status.success() {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!(
            "Failed to download latest yt-dlp.exe:\n{}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }

    let size = fs::metadata(&tmp_path).map(|m| m.len()).unwrap_or(0);
    if size < 1_000_000 {
        let _ = fs::remove_file(&tmp_path);
        return Err("Downloaded yt-dlp.exe appears incomplete.".to_string());
    }

    if final_path.exists() {
        let _ = fs::remove_file(&final_path);
    }
    fs::rename(&tmp_path, &final_path)
        .map_err(|e| format!("Failed to save updated yt-dlp.exe: {e}"))?;

    let ver = get_binary_version("yt-dlp", &final_path).unwrap_or_else(|| "latest".to_string());
    Ok(format!(
        "Updated yt-dlp to {ver} in {}",
        clean_path_str(&final_path)
    ))
}

fn download_ffmpeg_update(current_version: Option<&str>) -> Result<String, String> {
    let _guard = ENGINE_OP_LOCK
        .try_lock()
        .map_err(|_| "Another engine install/update is already in progress. Please wait for it to finish.".to_string())?;

    let latest_ver = fetch_latest_ffmpeg_version();
    if let (Some(cur), Some(latest)) = (current_version, latest_ver.as_deref()) {
        if cur.starts_with(latest) {
            return Ok(format!("ffmpeg & ffprobe {latest} are already up to date."));
        }
    }

    let dir = user_binaries_dir()
        .ok_or_else(|| "Could not determine LocalAppData directory.".to_string())?;
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create binaries dir: {e}"))?;

    let unique = format!(
        "openbox-ffmpeg-{}-{}",
        std::process::id(),
        Local::now().timestamp_millis()
    );
    let temp_root = std::env::temp_dir().join(unique);
    fs::create_dir_all(&temp_root).map_err(|e| format!("Failed to create temp dir: {e}"))?;

    let zip_path = temp_root.join("ffmpeg-release-essentials.zip");
    let mut urls = vec!["https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip".to_string()];
    if let Some(ref v) = latest_ver {
        urls.insert(
            0,
            format!("https://github.com/GyanD/codexffmpeg/releases/download/{v}/ffmpeg-{v}-essentials_build.zip"),
        );
    }

    let mut downloaded = false;
    let mut last_err = String::new();
    for url in &urls {
        let mut dl_cmd = Command::new("curl.exe");
        no_window(&mut dl_cmd);
        let dl = dl_cmd
            .stdin(Stdio::null())
            .args([
                "-fsSL",
                "--connect-timeout",
                "15",
                "--max-time",
                "180",
                "--retry",
                "1",
                "-o",
            ])
            .arg(&zip_path)
            .arg(url)
            .output();
        match dl {
            Ok(out) if out.status.success() => {
                let sz = fs::metadata(&zip_path).map(|m| m.len()).unwrap_or(0);
                if sz > 10_000_000 {
                    downloaded = true;
                    break;
                }
                last_err = format!("Downloaded archive was unexpectedly small ({sz} bytes) from {url}");
                let _ = fs::remove_file(&zip_path);
            }
            Ok(out) => {
                last_err = format!(
                    "Download failed from {url}: {}",
                    String::from_utf8_lossy(&out.stderr).trim()
                );
                let _ = fs::remove_file(&zip_path);
            }
            Err(e) => {
                last_err = format!("Failed to launch curl.exe: {e}");
            }
        }
    }

    if !downloaded {
        let _ = fs::remove_dir_all(&temp_root);
        return Err(format!("Failed to download FFmpeg release zip:\n{last_err}"));
    }

    let extract_dir = temp_root.join("extract");
    fs::create_dir_all(&extract_dir).map_err(|e| {
        let _ = fs::remove_dir_all(&temp_root);
        format!("Failed to create extract dir: {e}")
    })?;

    let mut tar_cmd = Command::new("tar.exe");
    no_window(&mut tar_cmd);
    let tar_out = tar_cmd
        .stdin(Stdio::null())
        .args(["-xf"])
        .arg(&zip_path)
        .arg("-C")
        .arg(&extract_dir)
        .output()
        .map_err(|e| {
            let _ = fs::remove_dir_all(&temp_root);
            format!("Failed to launch tar.exe: {e}")
        })?;

    if !tar_out.status.success() {
        let err = String::from_utf8_lossy(&tar_out.stderr).trim().to_string();
        let _ = fs::remove_dir_all(&temp_root);
        return Err(format!("Failed to extract FFmpeg zip:\n{err}"));
    }

    let ffmpeg_src = find_file_recursive(&extract_dir, "ffmpeg.exe");
    let ffprobe_src = find_file_recursive(&extract_dir, "ffprobe.exe");

    let (Some(ffmpeg_src), Some(ffprobe_src)) = (ffmpeg_src, ffprobe_src) else {
        let _ = fs::remove_dir_all(&temp_root);
        return Err("Extracted FFmpeg archive did not contain ffmpeg.exe and ffprobe.exe.".to_string());
    };

    let ffmpeg_dst = dir.join("ffmpeg.exe");
    let ffprobe_dst = dir.join("ffprobe.exe");

    fs::copy(&ffmpeg_src, &ffmpeg_dst).map_err(|e| {
        let _ = fs::remove_dir_all(&temp_root);
        format!("Failed to copy ffmpeg.exe: {e}")
    })?;
    fs::copy(&ffprobe_src, &ffprobe_dst).map_err(|e| {
        let _ = fs::remove_dir_all(&temp_root);
        format!("Failed to copy ffprobe.exe: {e}")
    })?;

    let _ = fs::remove_dir_all(&temp_root);

    let ver = get_binary_version("ffmpeg", &ffmpeg_dst).unwrap_or_else(|| "latest".to_string());
    Ok(format!(
        "Updated ffmpeg & ffprobe to {ver} in {}",
        clean_path_str(&dir)
    ))
}

fn download_ghostscript_install() -> Result<String, String> {
    let _guard = ENGINE_OP_LOCK
        .try_lock()
        .map_err(|_| "Another engine install/update is already in progress. Please wait for it to finish.".to_string())?;

    let tag = fetch_latest_ghostscript_tag()
        .ok_or_else(|| "Could not determine latest Ghostscript release from GitHub.".to_string())?;
    let exe_name = format!("{tag}w64.exe");
    let url = format!("https://github.com/ArtifexSoftware/ghostpdl-downloads/releases/download/{tag}/{exe_name}");
    let tmp_exe = std::env::temp_dir().join(format!("openbox-{exe_name}"));

    let mut dl = Command::new("curl.exe");
    no_window(&mut dl);
    let out = dl
        .stdin(Stdio::null())
        .args(["-fsSL", "--connect-timeout", "15", "--max-time", "180", "--retry", "1", "-o"])
        .arg(&tmp_exe)
        .arg(&url)
        .output()
        .map_err(|e| format!("Failed to launch curl.exe: {e}"))?;
    if !out.status.success() {
        let _ = fs::remove_file(&tmp_exe);
        return Err(format!(
            "Failed to download Ghostscript ({exe_name}):\n{}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }

    // Launch Ghostscript silent NSIS installer (elevates via UAC since it installs to Program Files)
    let ps_script = format!(
        "Start-Process -FilePath '{}' -ArgumentList '/S' -Verb RunAs -Wait",
        clean_path_str(&tmp_exe).replace('\'', "''")
    );
    let mut ps = Command::new("powershell");
    no_window(&mut ps);
    let run = ps
        .stdin(Stdio::null())
        .args(["-NoProfile", "-Command", &ps_script])
        .output()
        .map_err(|e| format!("Failed to launch Ghostscript installer: {e}"))?;
    let _ = fs::remove_file(&tmp_exe);

    if run.status.success() {
        Ok(format!("Installed Ghostscript ({tag})."))
    } else {
        Err(format!(
            "Ghostscript installer was cancelled or failed:\n{}",
            String::from_utf8_lossy(&run.stderr).trim()
        ))
    }
}

#[tauri::command]
async fn install_engine(name: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        // Direct user-space install for primary media engines (no admin / winget quirks needed)
        if name == "yt-dlp" {
            return download_ytdlp_update(None);
        }
        if name == "ffmpeg" || name == "ffprobe" {
            return download_ffmpeg_update(None);
        }
        if name == "gswin64c" {
            return download_ghostscript_install();
        }

        let winget_id = winget_package_id(&name)
            .ok_or_else(|| format!("No Winget package mapping for {name}"))?;
        let mut cmd = Command::new("winget");
        no_window(&mut cmd);
        let output = cmd
            .stdin(Stdio::null())
            .args([
                "install",
                "--id",
                winget_id,
                "--exact",
                "--silent",
                "--accept-package-agreements",
                "--accept-source-agreements",
            ])
            .output()
            .map_err(|e| format!("Failed to run winget install: {e}"))?;
        let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if output.status.success() || text.contains("already installed") {
            Ok(if text.is_empty() {
                format!("Installed {name}!")
            } else {
                text
            })
        } else {
            let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
            Err(format!("{text}\n{err}").trim().to_string())
        }
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
async fn update_engine(app: AppHandle, name: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let found = find_binary_with_app(Some(&app), &name);
        let source = found.as_ref().map(|(_, s)| *s).unwrap_or("missing");
        let cur_ver = found.as_ref().and_then(|(p, _)| get_binary_version(&name, p));

        // Always update bundled / user-managed yt-dlp, ffmpeg, and ffprobe directly into
        // %LOCALAPPDATA%\OpenBox\binaries so updates never fail with Winget "No installed package found"
        // or read-only Program Files permission errors.
        if name == "yt-dlp" {
            return download_ytdlp_update(cur_ver.as_deref());
        }
        if name == "gswin64c" {
            return download_ghostscript_install();
        }
        if name == "ffmpeg" || name == "ffprobe" {
            if source == "system" {
                let mut cmd = Command::new("winget");
                no_window(&mut cmd);
                let output = cmd
                    .stdin(Stdio::null())
                    .args([
                        "upgrade",
                        "--id",
                        "Gyan.FFmpeg",
                        "--exact",
                        "--silent",
                        "--accept-package-agreements",
                        "--accept-source-agreements",
                    ])
                    .output();
                if let Ok(out) = output {
                    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    if out.status.success()
                        || text.contains("No available upgrade found")
                        || text.contains("No newer package versions are available")
                    {
                        return Ok(if text.is_empty() {
                            format!("{name} is up to date.")
                        } else {
                            text
                        });
                    }
                    if !text.contains("No installed package found") {
                        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                        return Err(format!("{text}\n{err}").trim().to_string());
                    }
                }
            }
            return download_ffmpeg_update(cur_ver.as_deref());
        }

        let winget_id = winget_package_id(&name)
            .ok_or_else(|| format!("No Winget package mapping for {name}"))?;

        let mut cmd = Command::new("winget");
        no_window(&mut cmd);
        let output = cmd
            .stdin(Stdio::null())
            .args([
                "upgrade",
                "--id",
                winget_id,
                "--exact",
                "--silent",
                "--accept-package-agreements",
                "--accept-source-agreements",
            ])
            .output()
            .map_err(|e| format!("Failed to run winget upgrade: {e}"))?;

        let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if output.status.success()
            || text.contains("No available upgrade found")
            || text.contains("No newer package versions are available")
        {
            Ok(if text.is_empty() {
                format!("{name} is up to date.")
            } else {
                text
            })
        } else if text.contains("No installed package found") {
            Err(format!(
                "{name} was not installed via Winget ({winget_id}). Click Install to install a Winget-managed copy, or update it from where you installed it."
            ))
        } else {
            let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
            Err(format!("{text}\n{err}").trim().to_string())
        }
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
fn open_folder(path: Option<String>) -> Result<String, String> {
    let dir = match path {
        Some(p) if !p.trim().is_empty() => PathBuf::from(p.trim()),
        _ => {
            let dl = dirs::download_dir().unwrap_or_else(|| PathBuf::from("."));
            let dated = dl.join(format!("OpenBox_{}", Local::now().format("%Y-%m-%d")));
            if dated.exists() { dated } else { dl }
        }
    };
    let clean = clean_path_str(&dir);
    let mut cmd = Command::new("explorer.exe");
    cmd.arg(&clean)
        .spawn()
        .map_err(|e| format!("Failed to open folder {clean}: {e}"))?;
    Ok(format!("Opened {clean}"))
}

#[tauri::command]
fn get_context_menu_status() -> bool {
    let mut cmd = Command::new("reg");
    no_window(&mut cmd);
    let out = cmd
        .args(["query", r"HKCU\Software\Classes\*\shell\OpenBox"])
        .output();
    out.map(|o| o.status.success()).unwrap_or(false)
}

#[tauri::command]
fn install_context_menu() -> Result<String, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let exe_str = clean_path_str(&exe);
    let cmd_val = format!("\"{exe_str}\" \"%1\"");

    let mut c1 = Command::new("reg");
    no_window(&mut c1);
    let s1 = c1
        .args([
            "add",
            r"HKCU\Software\Classes\*\shell\OpenBox",
            "/ve",
            "/d",
            "Open with OpenBox",
            "/f",
        ])
        .output()
        .map_err(|e| e.to_string())?;
    let mut c2 = Command::new("reg");
    no_window(&mut c2);
    let s2 = c2
        .args([
            "add",
            r"HKCU\Software\Classes\*\shell\OpenBox",
            "/v",
            "Icon",
            "/d",
            &exe_str,
            "/f",
        ])
        .output()
        .map_err(|e| e.to_string())?;
    let mut c3 = Command::new("reg");
    no_window(&mut c3);
    let s3 = c3
        .args([
            "add",
            r"HKCU\Software\Classes\*\shell\OpenBox\command",
            "/ve",
            "/d",
            &cmd_val,
            "/f",
        ])
        .output()
        .map_err(|e| e.to_string())?;

    if s1.status.success() && s2.status.success() && s3.status.success() {
        Ok("Added 'Open with OpenBox' to Windows Explorer right-click menu.".to_string())
    } else {
        Err("Failed to register Explorer context menu.".to_string())
    }
}

#[tauri::command]
fn remove_context_menu() -> Result<String, String> {
    let mut cmd = Command::new("reg");
    no_window(&mut cmd);
    let _ = cmd
        .args(["delete", r"HKCU\Software\Classes\*\shell\OpenBox", "/f"])
        .output()
        .map_err(|e| e.to_string())?;
    Ok("Removed 'Open with OpenBox' from Explorer right-click menu.".to_string())
}

#[tauri::command]
fn open_windows_setting(tool_id: String) -> Result<String, String> {
    let uri = match tool_id.as_str() {
        "screenshot" | "capture-text" => "ms-screenclip:",
        "clipboard-history" => "ms-settings:clipboard",
        "storage-explorer" => "ms-settings:storagesense",
        "uninstall-app" => "ms-settings:appsfeatures",
        "startup-items" => "ms-settings:startupapps",
        "reset-permissions" => "ms-settings:privacy",
        "display-control" => "ms-settings:display",
        "network-speed-test" => "ms-settings:network-status",
        "presentation-mode" => "presentationsettings.exe",
        "mouse-tweaks" => "main.cpl",
        "scan-document" => "wiaacmgr",
        "hidden-settings" => "control.exe",
        _ => "ms-settings:home",
    };

    let mut cmd = Command::new("cmd");
    no_window(&mut cmd);
    cmd.args(["/C", "start", "", uri])
        .spawn()
        .map_err(|e| format!("Failed to open {uri}: {e}"))?;

    Ok(format!("Launched Windows utility: {uri}"))
}

#[tauri::command]
async fn get_battery_health() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let out = std::env::temp_dir().join("openbox-battery-report.html");
        let mut cmd = Command::new("powercfg");
        no_window(&mut cmd);
        let output = cmd
            .args(["/batteryreport", "/output"])
            .arg(&out)
            .output()
            .map_err(|e| e.to_string())?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).to_string());
        }
        Ok(format!("Battery report generated at:\n{}", clean_path_str(&out)))
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
async fn get_wifi_profiles(target: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let trimmed = target.trim().to_string();
        let args = if trimmed.is_empty() {
            vec!["wlan".to_string(), "show".to_string(), "profiles".to_string()]
        } else {
            vec![
                "wlan".to_string(),
                "show".to_string(),
                "profile".to_string(),
                format!("name={trimmed}"),
                "key=clear".to_string(),
            ]
        };
        let mut cmd = Command::new("netsh");
        no_window(&mut cmd);
        let output = cmd.args(&args).output().map_err(|e| e.to_string())?;
        Ok(String::from_utf8_lossy(&output.stdout).to_string())
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
fn set_keep_awake() -> Result<String, String> {
    let next = !KEEP_AWAKE.load(Ordering::SeqCst);
    KEEP_AWAKE.store(next, Ordering::SeqCst);
    #[cfg(windows)]
    {
        extern "system" {
            fn SetThreadExecutionState(es_flags: u32) -> u32;
        }
        const ES_CONTINUOUS: u32 = 0x80000000;
        const ES_SYSTEM_REQUIRED: u32 = 0x00000001;
        const ES_DISPLAY_REQUIRED: u32 = 0x00000002;
        unsafe {
            if next {
                SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED);
            } else {
                SetThreadExecutionState(ES_CONTINUOUS);
            }
        }
    }
    Ok(if next {
        "Keep Awake is ON. Windows will not sleep or turn off the display.".to_string()
    } else {
        "Keep Awake is OFF. Normal Windows sleep settings restored.".to_string()
    })
}

#[tauri::command]
async fn eject_all_disks() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let script = "$s=New-Object -ComObject Shell.Application; $s.Namespace(17).Items() | Where-Object { $_.Type -match 'USB|Removable' } | ForEach-Object { $_.InvokeVerb('Eject'); $_.Name }";
        let mut cmd = Command::new("powershell");
        no_window(&mut cmd);
        let output = cmd
            .args(["-NoProfile", "-Command", script])
            .output()
            .map_err(|e| e.to_string())?;
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if stdout.is_empty() {
            Ok("No removable USB drives detected to eject.".to_string())
        } else {
            Ok(format!("Ejected:\n{stdout}"))
        }
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
async fn find_duplicates(target: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = if target.trim().is_empty() {
            dirs::download_dir().unwrap_or_else(|| PathBuf::from("."))
        } else {
            PathBuf::from(target.trim())
        };
        if !root.exists() {
            return Err(format!("Folder not found: {}", clean_path_str(&root)));
        }
        let mut by_size: HashMap<u64, Vec<PathBuf>> = HashMap::new();
        for entry in WalkDir::new(&root).max_depth(3).into_iter().filter_map(Result::ok) {
            if entry.file_type().is_file() {
                if let Ok(meta) = entry.metadata() {
                    if meta.len() > 0 {
                        by_size.entry(meta.len()).or_default().push(entry.path().to_path_buf());
                    }
                }
            }
        }
        let mut by_hash: HashMap<String, Vec<String>> = HashMap::new();
        for (_sz, group) in by_size.into_iter().filter(|(_, v)| v.len() > 1) {
            for p in group {
                if let Ok(mut f) = fs::File::open(&p) {
                    let mut hasher = Sha256::new();
                    let mut buf = [0u8; 8192];
                    loop {
                        match f.read(&mut buf) {
                            Ok(0) => break,
                            Ok(n) => hasher.update(&buf[..n]),
                            Err(_) => break,
                        }
                    }
                    let hash = format!("{:x}", hasher.finalize());
                    by_hash.entry(hash).or_default().push(clean_path_str(&p));
                }
            }
        }
        let dupes: Vec<String> = by_hash
            .into_values()
            .filter(|v| v.len() > 1)
            .map(|v| v.join("\n  = "))
            .collect();
        if dupes.is_empty() {
            Ok(format!("No duplicate files found in {}", clean_path_str(&root)))
        } else {
            Ok(format!("Found {} duplicate group(s):\n\n{}", dupes.len(), dupes.join("\n\n")))
        }
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
async fn organize_downloads() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let downloads = dirs::download_dir()
            .ok_or_else(|| "Could not locate Downloads folder.".to_string())?;
        let mut moved = 0usize;
        for entry in fs::read_dir(&downloads).map_err(|e| e.to_string())?.filter_map(Result::ok) {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();
            let folder = match ext.as_str() {
                "png" | "jpg" | "jpeg" | "webp" | "gif" | "svg" => "Images",
                "mp4" | "mov" | "mkv" | "webm" | "avi" => "Videos",
                "mp3" | "wav" | "flac" | "m4a" | "ogg" => "Audio",
                "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "txt" | "md" => "Docs",
                "zip" | "7z" | "rar" | "tar" | "gz" => "Archives",
                "exe" | "msi" | "msix" => "Installers",
                _ => continue,
            };
            let dest_dir = downloads.join(folder);
            fs::create_dir_all(&dest_dir).map_err(|e| e.to_string())?;
            if let Some(name) = path.file_name() {
                let dest = dest_dir.join(name);
                if !dest.exists() {
                    fs::rename(&path, &dest).map_err(|e| e.to_string())?;
                    moved += 1;
                }
            }
        }
        Ok(format!("Organized {moved} file(s) inside {}", clean_path_str(&downloads)))
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let show_i = MenuItem::with_id(app, "show", "Open OpenBox", true, None::<&str>)?;
            let awake_i = MenuItem::with_id(app, "awake", "Toggle Keep Awake", true, None::<&str>)?;
            let shot_i = MenuItem::with_id(app, "screenshot", "Screenshot (Snip)", true, None::<&str>)?;
            let quit_i = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_i, &awake_i, &shot_i, &quit_i])?;

            let _tray = TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("OpenBox")
                .menu(&menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                    }
                    "awake" => {
                        let _ = set_keep_awake();
                    }
                    "screenshot" => {
                        let _ = open_windows_setting("screenshot".to_string());
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        if let Some(win) = tray.app_handle().get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                    }
                })
                .build(app)?;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            check_sidecars,
            get_gpu_encoders,
            cancel_active_task,
            run_ffmpeg,
            run_ffmpeg_batch,
            toggle_screen_record,
            run_pdf_cli,
            inspect_media,
            probe_video,
            download_video,
            install_engine,
            update_engine,
            open_folder,
            get_context_menu_status,
            install_context_menu,
            remove_context_menu,
            open_windows_setting,
            get_battery_health,
            get_wifi_profiles,
            set_keep_awake,
            eject_all_disks,
            find_duplicates,
            organize_downloads
        ])
        .run(tauri::generate_context!())
        .expect("error while running OpenBox");
}
