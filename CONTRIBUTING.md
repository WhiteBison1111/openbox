# Contributing to OpenBox

Thanks for helping make OpenBox better!

## Local Development

1. Install dependencies:
   ```powershell
   npm install
   ```
2. (Optional) Download bundled sidecars (`ffmpeg.exe`, `ffprobe.exe`, `yt-dlp.exe`) for media tools and 4K/8K downloading:
   ```powershell
   ./scripts/fetch_sidecars.ps1
   ```
   Do **not** commit `.exe` binaries (`src-tauri/binaries/*.exe` is gitignored because FFmpeg exceeds GitHub's 100 MB limit).
3. Run in desktop dev mode:
   ```powershell
   npm run tauri dev
   ```
4. Verify your changes before opening a pull request:
   ```powershell
   npm run build
   node --check mcp/openbox-mcp.mjs
   cargo check --manifest-path src-tauri/Cargo.toml
   ```

## Guidelines

- Keep all tools **100% local** — no analytics, telemetry, or cloud uploads.
- Prefer non-blocking `async fn` + `spawn_blocking` for long-running Rust commands and apply `no_window(&mut cmd)` on Windows to avoid console flashes.
- Use `clean_path_str` when displaying or forwarding Windows paths to CLI tools.
- Open an issue first for large architectural changes or new bundled binaries.
