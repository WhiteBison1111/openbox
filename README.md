# OpenBox

Open-source, local-first Windows utility suite bundling **107 everyday tools** inside a clean, dark macOS/iOS-inspired desktop shell built with **Tauri v2**, **React**, **TypeScript**, **Tailwind CSS**, and **Rust**.

No accounts. No analytics. No cloud uploads.

## Categories (107 Tools)

* **Video (16):** Download Video, Compress, Convert, Trim, Resize, Crop & Rotate, Mute, Video to GIF, Change Speed, Merge, Extract Frames, Burn In Subtitles, Replace Audio, Reverse Video, Record Screen, Media Info
* **Audio (9):** Clean Up Audio, Record Audio, Trim, Extract, Convert, Normalize Volume, Change Volume, Change Audio Speed, Merge Audio
* **Images (13):** Beautify Screenshot, Convert, Compress, Resize, Rotate, Remove Metadata, Watermark, Color Picker, Screenshot, Annotate Screenshot, Blur Faces, Remove Background, Favicon Generator
* **Docs (23):** Merge PDFs, Split PDF, Organize PDF, Delete Pages, Extract Pages, Images to PDF, Compress PDF, Add/Remove Password, Crop PDF, Redact PDF, Make PDF Searchable, Scan Document, Fill & Flatten Forms, Sign PDF, PDF to Word, PDF to Images, Convert Documents, Word/PowerPoint/Excel to PDF, Web Page to PDF, Markdown to PDF
* **Text & Speech (9):** Word Counter, Case Converter, Text to Speech, Transcribe, Summarize, Extract Text, Capture Text, Translate, Ask a Document
* **Files (5):** QR Code, Batch Rename, Find Duplicates, Zip & Unzip, Organize Downloads
* **System (18):** Dead Pixel Test, Clean Keyboard, Network Speed Test, Disk Speed Test, Battery Health, Wi-Fi Password & QR, Keep Awake, Clipboard History, Storage Explorer, Uninstall App, Presentation Mode, Eject All Disks, Startup Apps, Unblock Files, App Permissions, Hidden Settings, Display Control, Mouse Tweaks
* **Developer (14):** JSON Formatter, Base64, Hash Generator, UUID Generator, JWT Decoder, Timestamp Converter, Diff Checker, Regex Tester, Clean Links, Coordinate Picker, Unicode Inspector, Lorem Ipsum, Password Generator, CSV ↔ JSON

## Quick Start

### Download the Windows Installer (`.exe`)

Grab the latest release from **GitHub Releases**:
- **Full (`OpenBox_*_x64-setup.exe`, ~84 MB):** bundles `ffmpeg`, `ffprobe`, and `yt-dlp` so 4K/8K video downloads and media tools work out of the box with zero setup.
- **Lite (`OpenBox-Lite_*_x64-setup.exe`, ~5 MB):** lightweight installer; click **Install** inside Settings to fetch `ffmpeg`, `ffprobe`, and `yt-dlp` directly into `%LOCALAPPDATA%\OpenBox\binaries`.

> **Windows SmartScreen note:** Open-source builds are currently unsigned. On first launch, click **More info → Run anyway** in SmartScreen (or build from source below). Contributors can apply for free OSS code signing via SignPath Foundation.

To publish both Full and Lite `.exe`/`.msi` installers from GitHub Actions, push a version tag:

```powershell
git tag v0.1.0
git push origin v0.1.0
```

### Build from Source

1. Install frontend dependencies:
   ```powershell
   npm install
   ```
2. Fetch bundled sidecar engines (`ffmpeg.exe`, `ffprobe.exe`, `yt-dlp.exe` — excluded from git because FFmpeg exceeds GitHub's 100 MB file limit):
   ```powershell
   ./scripts/fetch_sidecars.ps1
   ```
3. Run the UI in browser preview mode (all instant browser, Canvas, QR, PDF, and Developer tools work immediately):
   ```powershell
   npm run dev
   ```
4. Run the full native Windows desktop app (requires Rust and WebView2):
   ```powershell
   npm run tauri dev
   ```
5. Build Windows installers (`.exe` / `.msi`):
   ```powershell
   npm run tauri build
   ```
   Output installers are generated at:
   - `src-tauri/target/release/bundle/nsis/OpenBox_<version>_x64-setup.exe`
   - `src-tauri/target/release/bundle/msi/OpenBox_<version>_x64_en-US.msi`

## Local Engine Sidecars

Open **Settings** inside OpenBox to check detected engines, see installed versions, and update them in one click. Updates for `yt-dlp`, `ffmpeg`, and `ffprobe` download directly to `%LOCALAPPDATA%\OpenBox\binaries` (no admin prompt or Winget required), and override bundled copies automatically. Optional engines can be installed right from Settings or via Winget:

```powershell
winget install Gyan.FFmpeg
winget install yt-dlp.yt-dlp
winget install qpdf.qpdf
winget install UB-Mannheim.TesseractOCR
winget install ArtifexSoftware.Ghostscript
```

## License

MIT License. See `LICENSE` for details.
