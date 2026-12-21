import React, { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Download, Mic, Square, Volume2 } from 'lucide-react';

const inputCls =
  'w-full rounded-xl border border-border-subtle px-3.5 py-2.5 text-[13px] outline-none focus:border-accent/60 transition-colors';
const btnPrimary =
  'px-3.5 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-white text-[12.5px] font-medium transition-colors';
const btnSecondary =
  'px-3 py-1.5 rounded-lg border border-border-strong hover:bg-white/[0.06] text-[12.5px] font-medium transition-colors';
const surfaceStyle = { backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' };

export const TextAndUtilityPanel: React.FC<{ toolId: string }> = ({ toolId }) => {
  switch (toolId) {
    case 'word-counter':
      return <WordCounter />;
    case 'case-converter':
      return <CaseConverter />;
    case 'text-to-speech':
      return <TextToSpeech />;
    case 'qr-code':
      return <QrGenerator />;
    case 'batch-rename':
      return <BatchRenamePreview />;
    case 'dead-pixel-test':
      return <DeadPixelTest />;
    case 'clean-keyboard':
      return <CleanKeyboard />;
    case 'record-audio':
      return <RecordAudio />;
    default:
      return null;
  }
};

function WordCounter() {
  const [text, setText] = useState('OpenBox gives you 107 fast, local tools with zero cloud uploads.');
  const stats = useMemo(() => {
    const trimmed = text.trim();
    const words = trimmed ? trimmed.split(/\s+/).length : 0;
    const chars = text.length;
    const charsNoSpace = text.replace(/\s/g, '').length;
    const sentences = trimmed ? trimmed.split(/[.!?]+/).filter(Boolean).length : 0;
    const paragraphs = trimmed ? trimmed.split(/\n\s*\n/).filter(Boolean).length : 0;
    const readMin = Math.max(1, Math.ceil(words / 225));
    return { words, chars, charsNoSpace, sentences, paragraphs, readMin };
  }, [text]);

  return (
    <div className="space-y-4">
      <textarea rows={7} value={text} onChange={(e) => setText(e.target.value)} className={inputCls} style={surfaceStyle} />
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {[
          ['Words', stats.words],
          ['Characters', stats.chars],
          ['No Spaces', stats.charsNoSpace],
          ['Sentences', stats.sentences],
          ['Paragraphs', stats.paragraphs],
          ['Read Time', `${stats.readMin}m`],
        ].map(([label, val]) => (
          <div key={String(label)} className="rounded-xl border border-border-subtle p-3" style={surfaceStyle}>
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{label}</div>
            <div className="text-lg font-semibold mt-0.5">{val}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function CaseConverter() {
  const [text, setText] = useState('hello open box utilities');
  const transform = (mode: string) => {
    if (mode === 'upper') setText(text.toUpperCase());
    if (mode === 'lower') setText(text.toLowerCase());
    if (mode === 'title') setText(text.replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase()));
    if (mode === 'snake') setText(text.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_'));
    if (mode === 'kebab') setText(text.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-'));
    if (mode === 'camel') {
      const words = text.trim().toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
      setText(words.map((w, i) => (i === 0 ? w : w[0].toUpperCase() + w.slice(1))).join(''));
    }
  };

  return (
    <div className="space-y-3">
      <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} className={inputCls} style={surfaceStyle} />
      <div className="flex flex-wrap gap-2">
        {['upper', 'lower', 'title', 'camel', 'snake', 'kebab'].map((m) => (
          <button key={m} onClick={() => transform(m)} className={btnSecondary} style={{ color: 'var(--text-primary)' }}>
            {m}
          </button>
        ))}
      </div>
    </div>
  );
}

function TextToSpeech() {
  const [text, setText] = useState('Welcome to OpenBox. Everything runs locally on your Windows PC.');
  const [rate, setRate] = useState(1);

  const speak = () => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = rate;
    window.speechSynthesis.speak(u);
  };

  return (
    <div className="space-y-3">
      <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} className={inputCls} style={surfaceStyle} />
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={speak} className={btnPrimary + ' flex items-center gap-1.5'}>
          <Volume2 className="w-4 h-4" /> Speak
        </button>
        <button onClick={() => window.speechSynthesis?.cancel()} className={btnSecondary} style={{ color: 'var(--text-primary)' }}>
          Stop
        </button>
        <label className="text-[12.5px] flex items-center gap-2">
          Speed {rate.toFixed(1)}x
          <input type="range" min={0.5} max={2} step={0.1} value={rate} onChange={(e) => setRate(Number(e.target.value))} />
        </label>
      </div>
    </div>
  );
}

function QrGenerator() {
  const [value, setValue] = useState('https://github.com/');
  const [dataUrl, setDataUrl] = useState('');

  useEffect(() => {
    void QRCode.toDataURL(value || ' ', { width: 320, margin: 2 }).then(setDataUrl).catch(() => setDataUrl(''));
  }, [value]);

  return (
    <div className="grid sm:grid-cols-[1fr_240px] gap-4 items-start">
      <div className="space-y-3">
        <textarea rows={5} value={value} onChange={(e) => setValue(e.target.value)} placeholder="URL, text, or WIFI:T:WPA;S:MyNet;P:Pass;;" className={inputCls} style={surfaceStyle} />
        {dataUrl && (
          <a href={dataUrl} download="openbox-qr.png" className={btnPrimary + ' inline-flex items-center gap-1.5'}>
            <Download className="w-3.5 h-3.5" /> Download PNG
          </a>
        )}
      </div>
      <div className="rounded-2xl border border-border-subtle p-4 flex items-center justify-center bg-white">
        {dataUrl && <img src={dataUrl} alt="QR code" className="w-48 h-48" />}
      </div>
    </div>
  );
}

function BatchRenamePreview() {
  const [files, setFiles] = useState<string[]>([
    'IMG_001.jpg',
    'IMG_002.jpg',
    'vacation_photo.png',
  ]);
  const [find, setFind] = useState('IMG_');
  const [replace, setReplace] = useState('Trip_');
  const [prefix, setPrefix] = useState('');
  const [numbered, setNumbered] = useState(false);

  const preview = files.map((name, i) => {
    const extIdx = name.lastIndexOf('.');
    const base = extIdx > 0 ? name.slice(0, extIdx) : name;
    const ext = extIdx > 0 ? name.slice(extIdx) : '';
    let nextBase = find ? base.split(find).join(replace) : base;
    if (prefix) nextBase = prefix + nextBase;
    if (numbered) nextBase = `${String(i + 1).padStart(2, '0')}_${nextBase}`;
    return { from: name, to: nextBase + ext };
  });

  const psScript = preview
    .map((p) => `Rename-Item -LiteralPath "${p.from}" -NewName "${p.to}"`)
    .join('\n');

  return (
    <div className="space-y-3">
      <div className="grid sm:grid-cols-3 gap-2.5">
        <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find text" className={inputCls} style={surfaceStyle} />
        <input value={replace} onChange={(e) => setReplace(e.target.value)} placeholder="Replace with" className={inputCls} style={surfaceStyle} />
        <input value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="Add prefix" className={inputCls} style={surfaceStyle} />
      </div>
      <div className="flex flex-wrap items-center gap-4 text-[12.5px]">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={numbered} onChange={(e) => setNumbered(e.target.checked)} />
          Add sequential numbers
        </label>
        <label className={btnSecondary + ' cursor-pointer'} style={{ color: 'var(--text-primary)' }}>
          Load filenames
          <input
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              const list = Array.from(e.target.files ?? []).map((f) => f.name);
              if (list.length) setFiles(list);
            }}
          />
        </label>
      </div>
      <div className="rounded-xl border border-border-subtle divide-y divide-border-subtle font-mono text-[12px]" style={surfaceStyle}>
        {preview.map((p, i) => (
          <div key={i} className="px-3 py-2 flex items-center justify-between gap-2">
            <span className="opacity-60 truncate">{p.from}</span>
            <span className="text-blue-400">→</span>
            <span className="text-emerald-300 truncate">{p.to}</span>
          </div>
        ))}
      </div>
      <textarea rows={3} readOnly value={psScript} className={inputCls + ' font-mono text-[11.5px]'} style={surfaceStyle} />
    </div>
  );
}

function DeadPixelTest() {
  const colors = ['#000000', '#FFFFFF', '#FF0000', '#00FF00', '#0000FF', '#FFFF00', '#00FFFF', '#FF00FF'];
  const [idx, setIdx] = useState<number | null>(null);

  useEffect(() => {
    if (idx === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIdx(null);
      if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        setIdx((i) => (i === null ? null : (i + 1) % colors.length));
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setIdx((i) => (i === null ? null : (i - 1 + colors.length) % colors.length));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [idx, colors.length]);

  return (
    <div className="space-y-3">
      <p className="text-[13px]" style={{ color: 'var(--text-secondary)' }}>
        Click a swatch below to launch a full-screen color check. Click anywhere to advance, press Escape to exit.
      </p>
      <div className="flex flex-wrap gap-2">
        {colors.map((c, i) => (
          <button
            key={c}
            onClick={() => setIdx(i)}
            className="w-14 h-14 rounded-xl border border-border-strong shadow-sm"
            style={{ backgroundColor: c }}
            title={c}
          />
        ))}
      </div>
      {idx !== null && (
        <div
          className="fixed inset-0 z-50 cursor-pointer flex items-end justify-center pb-8"
          style={{ backgroundColor: colors[idx] }}
          onClick={() => setIdx((idx + 1) % colors.length)}
        >
          <button
            onClick={(e) => {
              e.stopPropagation();
              setIdx(null);
            }}
            className="px-4 py-2 rounded-full bg-black/60 text-white text-[12.5px] backdrop-blur"
          >
            Click to cycle · Close test
          </button>
        </div>
      )}
    </div>
  );
}

function CleanKeyboard() {
  const [active, setActive] = useState(false);
  const [lastKey, setLastKey] = useState('—');

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      setLastKey(e.key === ' ' ? 'Space' : e.key);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);

  return (
    <div className="space-y-3">
      <button onClick={() => setActive(true)} className={btnPrimary}>
        Start Keyboard Cleaning Overlay
      </button>
      {active && (
        <div className="fixed inset-0 z-50 bg-[#0d0f12] flex flex-col items-center justify-center gap-4 text-center p-6">
          <div className="text-[13px] uppercase tracking-widest text-blue-400">Keyboard Clean Mode</div>
          <div className="text-4xl font-semibold text-white font-mono">{lastKey}</div>
          <p className="text-[13px] text-slate-400">Wipe your keys safely. Click below with your mouse when done.</p>
          <button onClick={() => setActive(false)} className={btnSecondary + ' text-white'}>
            Exit Clean Mode
          </button>
        </div>
      )}
    </div>
  );
}

function RecordAudio() {
  const [recording, setRecording] = useState(false);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [error, setError] = useState('');
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => chunksRef.current.push(e.data);
      rec.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
        setAudioUrl(URL.createObjectURL(blob));
        stream.getTracks().forEach((t) => t.stop());
      };
      rec.start();
      recorderRef.current = rec;
      setRecording(true);
      setError('');
    } catch {
      setError('Microphone permission denied or no microphone detected.');
    }
  };

  const stop = () => {
    recorderRef.current?.stop();
    setRecording(false);
  };

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        {!recording ? (
          <button onClick={start} className={btnPrimary + ' flex items-center gap-1.5'}>
            <Mic className="w-4 h-4" /> Start Recording
          </button>
        ) : (
          <button onClick={stop} className="px-3.5 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-600 text-white text-[12.5px] font-medium flex items-center gap-1.5">
            <Square className="w-3.5 h-3.5" /> Stop
          </button>
        )}
      </div>
      {error && <p className="text-[12.5px] text-rose-400">{error}</p>}
      {audioUrl && (
        <div className="space-y-2">
          <audio controls src={audioUrl} className="w-full" />
          <a href={audioUrl} download="openbox-recording.webm" className={btnSecondary + ' inline-flex items-center gap-1.5'} style={{ color: 'var(--text-primary)' }}>
            <Download className="w-3.5 h-3.5" /> Download Recording
          </a>
        </div>
      )}
    </div>
  );
}
