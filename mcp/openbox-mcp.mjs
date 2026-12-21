#!/usr/bin/env node
/**
 * OpenBox MCP Server (Model Context Protocol, JSON-RPC 2.0 over stdio)
 * Zero external dependencies. Lets AI tools invoke OpenBox local utilities directly.
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const ROOT_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..');
const BUNDLED_DIR = path.join(ROOT_DIR, 'src-tauri', 'binaries');

function findBin(name) {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const bundled = path.join(BUNDLED_DIR, exe);
  if (fs.existsSync(bundled)) return bundled;
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', [name], { encoding: 'utf8' });
    const first = out.split(/\r?\n/).find(Boolean);
    if (first && fs.existsSync(first)) return first.trim();
  } catch {
    // not on PATH
  }
  return null;
}

function datedDir(base) {
  const d = new Date().toISOString().slice(0, 10);
  const out = path.join(base, `OpenBox_${d}`);
  fs.mkdirSync(out, { recursive: true });
  return out;
}

const TOOLS = [
  {
    name: 'openbox_check_engines',
    description: 'Check which OpenBox local CLI engines (primary and backup) are bundled or installed on PATH.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'openbox_media_info',
    description: 'Inspect codecs, resolution, duration, and bitrate of a local media file via ffprobe.',
    inputSchema: {
      type: 'object',
      properties: { filePath: { type: 'string', description: 'Absolute path to video or audio file.' } },
      required: ['filePath'],
    },
  },
  {
    name: 'openbox_download_video',
    description: 'Download video or audio locally using yt-dlp (with ffmpeg for 4K/8K merging and gallery-dl fallback).',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Video URL to download.' },
        quality: { type: 'string', enum: ['best', '8k', '4k', '1440p', '1080p', '720p', 'audio'], default: '4k' },
        container: { type: 'string', enum: ['mkv', 'mp4'] },
        playlist: { type: 'boolean', default: false },
      },
      required: ['url'],
    },
  },
  {
    name: 'openbox_compress_video',
    description: 'Compress a local video via FFmpeg (tries NVENC GPU first, auto-falls back to CPU libx264).',
    inputSchema: {
      type: 'object',
      properties: { filePath: { type: 'string', description: 'Absolute path to input video.' } },
      required: ['filePath'],
    },
  },
  {
    name: 'openbox_extract_audio',
    description: 'Extract audio track from a local video as high-quality MP3 via FFmpeg.',
    inputSchema: {
      type: 'object',
      properties: { filePath: { type: 'string', description: 'Absolute path to input video.' } },
      required: ['filePath'],
    },
  },
  {
    name: 'openbox_find_duplicates',
    description: 'Scan a folder for byte-identical duplicate files using SHA-256 hashing.',
    inputSchema: {
      type: 'object',
      properties: { folderPath: { type: 'string', description: 'Folder path (defaults to Downloads).' } },
    },
  },
  {
    name: 'openbox_organize_downloads',
    description: 'Sort loose files in the user Downloads folder into Images, Videos, Audio, Docs, Archives, and Installers.',
    inputSchema: { type: 'object', properties: {} },
  },
];

function handleCall(name, args = {}) {
  switch (name) {
    case 'openbox_check_engines': {
      const names = ['ffmpeg', 'ffprobe', 'yt-dlp', 'gallery-dl', 'HandBrakeCLI', 'qpdf', 'gswin64c', 'tesseract', 'magick', 'soffice', 'pandoc'];
      const status = names.map((n) => ({ name: n, path: findBin(n) }));
      return JSON.stringify(status, null, 2);
    }
    case 'openbox_media_info': {
      const ffprobe = findBin('ffprobe');
      if (!ffprobe) throw new Error('ffprobe not found.');
      return execFileSync(ffprobe, ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', args.filePath], { encoding: 'utf8' });
    }
    case 'openbox_download_video': {
      const downloads = path.join(os.homedir(), 'Downloads');
      const outDir = datedDir(downloads);
      const q = args.quality || '4k';
      const mergeFmt = args.container || ((q === '1080p' || q === '720p') ? 'mp4' : 'mkv');
      const ytdlp = findBin('yt-dlp');
      if (ytdlp) {
        const yArgs = [];
        const ffmpeg = findBin('ffmpeg');
        if (ffmpeg) yArgs.push('--ffmpeg-location', path.dirname(ffmpeg));
        if (!args.playlist) yArgs.push('--no-playlist');
        if (q === 'audio') yArgs.push('-x', '--audio-format', 'mp3', '--audio-quality', '0');
        else if (q === '720p') yArgs.push('-f', 'bv*[height<=720]+ba/b[height<=720]/b', '--merge-output-format', mergeFmt);
        else if (q === '1080p') yArgs.push('-f', 'bv*[height<=1080]+ba/b[height<=1080]/b', '--merge-output-format', mergeFmt);
        else if (q === '1440p') yArgs.push('-f', 'bv*[height<=1440]+ba/b[height<=1440]/b', '--merge-output-format', mergeFmt);
        else if (q === '4k') yArgs.push('-f', 'bv*[height<=2160]+ba/b[height<=2160]/b', '--merge-output-format', mergeFmt);
        else if (q === '8k') yArgs.push('-f', 'bv*[height<=4320]+ba/b[height<=4320]/b', '--merge-output-format', mergeFmt);
        else yArgs.push('-f', 'bv*+ba/b', '--merge-output-format', mergeFmt);
        const template = q === 'audio' ? '%(title).180B.%(ext)s' : '%(title).180B [%(resolution)s].%(ext)s';
        yArgs.push('-P', outDir, '-o', template, '--', args.url);
        const out = execFileSync(ytdlp, yArgs, { encoding: 'utf8' });
        return `Downloaded (${q}, ${mergeFmt}) to ${outDir}\n${out}`;
      }
      const gdl = findBin('gallery-dl');
      if (gdl) {
        const out = execFileSync(gdl, ['-d', outDir, '--', args.url], { encoding: 'utf8' });
        return `Downloaded via backup gallery-dl to ${outDir}\n${out}`;
      }
      throw new Error('Neither yt-dlp nor gallery-dl is available.');
    }
    case 'openbox_compress_video': {
      const ffmpeg = findBin('ffmpeg');
      if (!ffmpeg) throw new Error('ffmpeg not found.');
      const input = args.filePath;
      const stem = path.basename(input, path.extname(input));
      const outPath = path.join(datedDir(path.dirname(input)), `${stem}_compressed.mp4`);
      try {
        execFileSync(ffmpeg, ['-y', '-i', input, '-c:v', 'h264_nvenc', '-c:a', 'aac', '-b:a', '128k', outPath], { stdio: 'pipe' });
        return `Saved (GPU h264_nvenc) -> ${outPath}`;
      } catch {
        execFileSync(ffmpeg, ['-y', '-i', input, '-c:v', 'libx264', '-crf', '24', '-c:a', 'aac', '-b:a', '128k', outPath], { stdio: 'pipe' });
        return `Saved (CPU libx264 fallback) -> ${outPath}`;
      }
    }
    case 'openbox_extract_audio': {
      const ffmpeg = findBin('ffmpeg');
      if (!ffmpeg) throw new Error('ffmpeg not found.');
      const input = args.filePath;
      const stem = path.basename(input, path.extname(input));
      const outPath = path.join(datedDir(path.dirname(input)), `${stem}.mp3`);
      execFileSync(ffmpeg, ['-y', '-i', input, '-vn', '-c:a', 'libmp3lame', '-q:a', '2', outPath], { stdio: 'pipe' });
      return `Saved -> ${outPath}`;
    }
    case 'openbox_find_duplicates': {
      const root = args.folderPath || path.join(os.homedir(), 'Downloads');
      const byHash = new Map();
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const full = path.join(root, entry.name);
        const h = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
        const list = byHash.get(h) || [];
        list.push(full);
        byHash.set(h, list);
      }
      const dupes = [...byHash.values()].filter((g) => g.length > 1);
      return dupes.length ? JSON.stringify(dupes, null, 2) : `No duplicates found in ${root}`;
    }
    case 'openbox_organize_downloads': {
      const dl = path.join(os.homedir(), 'Downloads');
      const map = {
        png: 'Images', jpg: 'Images', jpeg: 'Images', webp: 'Images', gif: 'Images', svg: 'Images',
        mp4: 'Videos', mov: 'Videos', mkv: 'Videos', webm: 'Videos', avi: 'Videos',
        mp3: 'Audio', wav: 'Audio', flac: 'Audio', m4a: 'Audio', ogg: 'Audio',
        pdf: 'Docs', doc: 'Docs', docx: 'Docs', xls: 'Docs', xlsx: 'Docs', ppt: 'Docs', pptx: 'Docs', txt: 'Docs', md: 'Docs',
        zip: 'Archives', '7z': 'Archives', rar: 'Archives', tar: 'Archives', gz: 'Archives',
        exe: 'Installers', msi: 'Installers', msix: 'Installers',
      };
      let moved = 0;
      for (const entry of fs.readdirSync(dl, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const ext = path.extname(entry.name).slice(1).toLowerCase();
        const folder = map[ext];
        if (!folder) continue;
        const destDir = path.join(dl, folder);
        fs.mkdirSync(destDir, { recursive: true });
        const dest = path.join(destDir, entry.name);
        if (!fs.existsSync(dest)) {
          fs.renameSync(path.join(dl, entry.name), dest);
          moved++;
        }
      }
      return `Organized ${moved} file(s) inside ${dl}`;
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params } = req;
  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'openbox-mcp', version: '0.1.0' },
      },
    });
  } else if (method === 'tools/list') {
    send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
  } else if (method === 'tools/call') {
    try {
      const text = handleCall(params?.name, params?.arguments);
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } });
    } catch (err) {
      send({
        jsonrpc: '2.0',
        id,
        result: { isError: true, content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }] },
      });
    }
  } else if (id !== undefined) {
    send({ jsonrpc: '2.0', id, result: {} });
  }
});
