import React, { useEffect, useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';

const btnPrimary =
  'px-3.5 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-white text-[12.5px] font-medium transition-colors inline-flex items-center gap-1.5';
const btnSecondary =
  'px-3 py-1.5 rounded-lg border border-border-strong hover:bg-white/[0.06] text-[12.5px] font-medium transition-colors';
const surfaceStyle = { backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' };

export const ImageToolPanel: React.FC<{ toolId: string }> = ({ toolId }) => {
  const [imgSrc, setImgSrc] = useState<string | null>(null);
  const [fileName, setFileName] = useState('image.png');
  const [format, setFormat] = useState<'image/png' | 'image/jpeg' | 'image/webp'>('image/png');
  const [quality, setQuality] = useState(0.85);
  const [scale, setScale] = useState(100);
  const [rotation, setRotation] = useState(0);
  const [padding, setPadding] = useState(48);
  const [radius, setRadius] = useState(18);
  const [watermark, setWatermark] = useState('OpenBox');
  const [pickedColor, setPickedColor] = useState('#4F9CF9');
  const [outputUrl, setOutputUrl] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const onFile = (file?: File) => {
    if (!file) return;
    setFileName(file.name.replace(/\.[^.]+$/, ''));
    const reader = new FileReader();
    reader.onload = () => setImgSrc(String(reader.result));
    reader.readAsDataURL(file);
  };

  useEffect(() => {
    if (!imgSrc || !canvasRef.current) return;
    const img = new Image();
    img.onload = () => {
      const canvas = canvasRef.current!;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const s = scale / 100;
      const w = Math.max(1, Math.round(img.width * s));
      const h = Math.max(1, Math.round(img.height * s));

      if (toolId === 'beautify-screenshot') {
        canvas.width = w + padding * 2;
        canvas.height = h + padding * 2;
        const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
        grad.addColorStop(0, '#1e3a8a');
        grad.addColorStop(0.5, '#3b82f6');
        grad.addColorStop(1, '#6366f1');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.45)';
        ctx.shadowBlur = 40;
        ctx.shadowOffsetY = 18;
        ctx.beginPath();
        ctx.roundRect(padding, padding, w, h, radius);
        ctx.fillStyle = '#000';
        ctx.fill();
        ctx.restore();

        ctx.save();
        ctx.beginPath();
        ctx.roundRect(padding, padding, w, h, radius);
        ctx.clip();
        ctx.drawImage(img, padding, padding, w, h);
        ctx.restore();
      } else if (toolId === 'rotate-images') {
        const swap = rotation % 180 !== 0;
        canvas.width = swap ? h : w;
        canvas.height = swap ? w : h;
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((rotation * Math.PI) / 180);
        ctx.drawImage(img, -w / 2, -h / 2, w, h);
      } else if (toolId === 'favicon-generator') {
        canvas.width = 512;
        canvas.height = 512;
        ctx.drawImage(img, 0, 0, 512, 512);
      } else {
        canvas.width = w;
        canvas.height = h;
        ctx.drawImage(img, 0, 0, w, h);
        if (toolId === 'watermark' && watermark.trim()) {
          ctx.font = `600 ${Math.max(18, Math.round(w * 0.04))}px sans-serif`;
          ctx.fillStyle = 'rgba(255,255,255,0.6)';
          ctx.textAlign = 'right';
          ctx.fillText(watermark, w - 24, h - 24);
        }
      }

      const outMime = toolId === 'compress-images' ? 'image/jpeg' : format;
      setOutputUrl(canvas.toDataURL(outMime, quality));
    };
    img.src = imgSrc;
  }, [imgSrc, format, quality, scale, rotation, padding, radius, watermark, toolId]);

  const ext = (toolId === 'compress-images' ? 'image/jpeg' : format).split('/')[1];

  if (toolId === 'color-picker') {
    const tryEyeDropper = async () => {
      if ('EyeDropper' in window) {
        try {
          const res = await new (window as any).EyeDropper().open();
          setPickedColor(res.sRGBHex);
        } catch {
          // cancelled
        }
      }
    };
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="color"
            value={pickedColor}
            onChange={(e) => setPickedColor(e.target.value)}
            className="w-12 h-10 rounded cursor-pointer bg-transparent border-0"
          />
          <span className="font-mono text-[15px]">{pickedColor.toUpperCase()}</span>
          <button onClick={tryEyeDropper} className={btnPrimary}>Pick from Screen</button>
          <button
            onClick={() => void navigator.clipboard.writeText(pickedColor.toUpperCase())}
            className={btnSecondary}
            style={{ color: 'var(--text-primary)' }}
          >
            Copy HEX
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <label
        className="flex flex-col items-center justify-center gap-2 p-8 rounded-2xl border border-dashed border-border-strong cursor-pointer hover:border-accent/70 transition-colors"
        style={surfaceStyle}
      >
        <Upload className="w-6 h-6 text-blue-400" />
        <span className="text-[13px] font-medium">Drop or choose an image (stays 100% local)</span>
        <input type="file" accept="image/*" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
      </label>

      {imgSrc && (
        <>
          <div className="flex flex-wrap items-center gap-4 text-[12.5px]">
            {(toolId === 'convert-images' || toolId === 'remove-metadata') && (
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value as any)}
                className="rounded-lg border border-border-subtle px-2.5 py-1.5"
                style={surfaceStyle}
              >
                <option value="image/png">PNG</option>
                <option value="image/jpeg">JPG</option>
                <option value="image/webp">WebP</option>
              </select>
            )}
            {(toolId === 'compress-images' || toolId === 'convert-images') && (
              <label className="flex items-center gap-2">
                Quality {Math.round(quality * 100)}%
                <input type="range" min={0.2} max={1} step={0.05} value={quality} onChange={(e) => setQuality(Number(e.target.value))} />
              </label>
            )}
            {toolId === 'resize-images' && (
              <label className="flex items-center gap-2">
                Scale {scale}%
                <input type="range" min={10} max={200} step={5} value={scale} onChange={(e) => setScale(Number(e.target.value))} />
              </label>
            )}
            {toolId === 'rotate-images' && (
              <button onClick={() => setRotation((r) => (r + 90) % 360)} className={btnSecondary} style={{ color: 'var(--text-primary)' }}>
                Rotate +90° ({rotation}°)
              </button>
            )}
            {toolId === 'beautify-screenshot' && (
              <>
                <label className="flex items-center gap-2">
                  Padding {padding}px
                  <input type="range" min={16} max={120} value={padding} onChange={(e) => setPadding(Number(e.target.value))} />
                </label>
                <label className="flex items-center gap-2">
                  Radius {radius}px
                  <input type="range" min={0} max={40} value={radius} onChange={(e) => setRadius(Number(e.target.value))} />
                </label>
              </>
            )}
            {toolId === 'watermark' && (
              <input
                value={watermark}
                onChange={(e) => setWatermark(e.target.value)}
                placeholder="Watermark text"
                className="rounded-lg border border-border-subtle px-2.5 py-1.5"
                style={surfaceStyle}
              />
            )}
            {outputUrl && (
              <a href={outputUrl} download={`${fileName}-openbox.${ext}`} className={btnPrimary}>
                <Download className="w-3.5 h-3.5" /> Save {ext.toUpperCase()}
              </a>
            )}
          </div>

          <div className="rounded-xl border border-border-subtle p-3 overflow-auto max-h-[420px] flex justify-center" style={surfaceStyle}>
            <canvas ref={canvasRef} className="max-w-full h-auto rounded" />
          </div>
        </>
      )}
    </div>
  );
};
