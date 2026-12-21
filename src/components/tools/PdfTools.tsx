import React, { useState } from 'react';
import { PDFDocument, degrees } from 'pdf-lib';
import { Download, Upload } from 'lucide-react';

const btnPrimary =
  'px-3.5 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-white text-[12.5px] font-medium transition-colors inline-flex items-center gap-1.5';
const inputCls =
  'w-full rounded-xl border border-border-subtle px-3.5 py-2 text-[13px] outline-none focus:border-accent/60';
const surfaceStyle = { backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' };

function parsePageRange(input: string, maxPages: number): number[] {
  const out = new Set<number>();
  for (const part of input.split(',')) {
    const p = part.trim();
    if (!p) continue;
    if (p.includes('-')) {
      const [a, b] = p.split('-').map((n) => parseInt(n.trim(), 10));
      if (Number.isFinite(a) && Number.isFinite(b)) {
        for (let i = Math.max(1, a); i <= Math.min(maxPages, b); i++) out.add(i - 1);
      }
    } else {
      const n = parseInt(p, 10);
      if (Number.isFinite(n) && n >= 1 && n <= maxPages) out.add(n - 1);
    }
  }
  return Array.from(out).sort((a, b) => a - b);
}

function downloadBytes(bytes: Uint8Array, name: string) {
  const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const PdfToolPanel: React.FC<{ toolId: string }> = ({ toolId }) => {
  const [files, setFiles] = useState<File[]>([]);
  const [range, setRange] = useState('1');
  const [rotateDeg, setRotateDeg] = useState(90);
  const [markdown, setMarkdown] = useState('# OpenBox Note\n\nWrite Markdown here and print to PDF cleanly.');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  if (toolId === 'markdown-to-pdf') {
    return (
      <div className="space-y-3">
        <textarea rows={10} value={markdown} onChange={(e) => setMarkdown(e.target.value)} className={inputCls + ' font-mono'} style={surfaceStyle} />
        <button
          className={btnPrimary}
          onClick={() => {
            const escaped = markdown.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            const iframe = document.createElement('iframe');
            iframe.style.position = 'fixed';
            iframe.style.right = '0';
            iframe.style.bottom = '0';
            iframe.style.width = '0';
            iframe.style.height = '0';
            iframe.style.border = '0';
            document.body.appendChild(iframe);
            const doc = iframe.contentWindow?.document;
            if (!doc) {
              document.body.removeChild(iframe);
              setStatus('Error: Could not open print preview.');
              return;
            }
            doc.open();
            doc.write(`<pre style="font-family:Segoe UI,sans-serif;white-space:pre-wrap;padding:32px;line-height:1.6">${escaped}</pre>`);
            doc.close();
            iframe.contentWindow?.focus();
            iframe.contentWindow?.print();
            setTimeout(() => iframe.remove(), 2000);
          }}
        >
          <Download className="w-3.5 h-3.5" /> Open Print to PDF
        </button>
        {status && <p className="text-[12.5px] text-rose-400">{status}</p>}
      </div>
    );
  }

  const run = async () => {
    if (!files.length) return;
    setBusy(true);
    setStatus('');
    try {
      if (toolId === 'merge-pdfs') {
        const merged = await PDFDocument.create();
        for (const f of files) {
          const doc = await PDFDocument.load(await f.arrayBuffer());
          const pages = await merged.copyPages(doc, doc.getPageIndices());
          pages.forEach((p) => merged.addPage(p));
        }
        downloadBytes(await merged.save(), 'openbox-merged.pdf');
        setStatus(`Merged ${files.length} PDFs successfully.`);
      } else if (toolId === 'images-to-pdf') {
        const pdf = await PDFDocument.create();
        for (const f of files) {
          const buf = await f.arrayBuffer();
          const isPng = f.type === 'image/png' || f.name.toLowerCase().endsWith('.png');
          const img = isPng ? await pdf.embedPng(buf) : await pdf.embedJpg(buf);
          const page = pdf.addPage([img.width, img.height]);
          page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
        }
        downloadBytes(await pdf.save(), 'openbox-images.pdf');
        setStatus(`Converted ${files.length} image(s) to PDF.`);
      } else {
        const src = await PDFDocument.load(await files[0].arrayBuffer());
        const total = src.getPageCount();
        const selected = parsePageRange(range, total);

        if (toolId === 'split-pdf' || toolId === 'extract-pages') {
          const out = await PDFDocument.create();
          const pages = await out.copyPages(src, selected.length ? selected : [0]);
          pages.forEach((p) => out.addPage(p));
          downloadBytes(await out.save(), 'openbox-extracted.pdf');
          setStatus(`Saved ${pages.length} page(s).`);
        } else if (toolId === 'delete-pages') {
          const drop = new Set(selected);
          const keep = src.getPageIndices().filter((i) => !drop.has(i));
          if (keep.length === 0) {
            setStatus('Error: Cannot delete all pages from a PDF.');
            return;
          }
          const out = await PDFDocument.create();
          const pages = await out.copyPages(src, keep);
          pages.forEach((p) => out.addPage(p));
          downloadBytes(await out.save(), 'openbox-trimmed.pdf');
          setStatus(`Removed ${drop.size} page(s); ${keep.length} remaining.`);
        } else if (toolId === 'organize-pdf') {
          src.getPages().forEach((p) => p.setRotation(degrees((p.getRotation().angle + rotateDeg) % 360)));
          downloadBytes(await src.save(), 'openbox-rotated.pdf');
          setStatus(`Rotated all ${total} page(s) by ${rotateDeg}°.`);
        }
      }
    } catch (e) {
      setStatus(`Error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const accept = toolId === 'images-to-pdf' ? 'image/png,image/jpeg' : '.pdf';
  const multiple = toolId === 'merge-pdfs' || toolId === 'images-to-pdf';

  return (
    <div className="space-y-4">
      <label
        className="flex flex-col items-center justify-center gap-2 p-8 rounded-2xl border border-dashed border-border-strong cursor-pointer hover:border-accent/70 transition-colors"
        style={surfaceStyle}
      >
        <Upload className="w-6 h-6 text-indigo-400" />
        <span className="text-[13px] font-medium">
          {files.length ? `${files.length} file(s) selected` : `Choose ${multiple ? 'files' : 'a PDF'} (runs offline with pdf-lib)`}
        </span>
        <input
          type="file"
          accept={accept}
          multiple={multiple}
          className="hidden"
          onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
        />
      </label>

      {(toolId === 'split-pdf' || toolId === 'extract-pages' || toolId === 'delete-pages') && (
        <input
          value={range}
          onChange={(e) => setRange(e.target.value)}
          placeholder="Page range (e.g. 1, 3-5)"
          className={inputCls}
          style={surfaceStyle}
        />
      )}

      {toolId === 'organize-pdf' && (
        <select
          value={rotateDeg}
          onChange={(e) => setRotateDeg(Number(e.target.value))}
          className="rounded-lg border border-border-subtle px-3 py-2 text-[13px]"
          style={surfaceStyle}
        >
          <option value={90}>Rotate 90° clockwise</option>
          <option value={180}>Rotate 180°</option>
          <option value={270}>Rotate 270° clockwise</option>
        </select>
      )}

      <div className="flex items-center gap-3">
        <button disabled={busy || !files.length} onClick={run} className={btnPrimary + ' disabled:opacity-40'}>
          <Download className="w-3.5 h-3.5" />
          {busy ? 'Processing...' : 'Process & Save PDF'}
        </button>
        {status && (
          <span className={`text-[12.5px] ${status.startsWith('Error:') ? 'text-rose-400' : 'text-emerald-400'}`}>
            {status}
          </span>
        )}
      </div>
    </div>
  );
};
