import React, { useMemo, useState } from 'react';
import { Check, Copy, RefreshCw } from 'lucide-react';

const inputCls =
  'w-full rounded-xl border border-border-subtle px-3.5 py-2.5 text-[13px] font-mono outline-none focus:border-accent/60 transition-colors';
const btnPrimary =
  'px-3.5 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-white text-[12.5px] font-medium transition-colors';
const btnSecondary =
  'px-3 py-1.5 rounded-lg border border-border-strong hover:bg-white/[0.06] text-[12.5px] font-medium transition-colors';

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={() => {
        void navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      }}
      className={btnSecondary + ' flex items-center gap-1.5'}
      style={{ color: 'var(--text-primary)' }}
    >
      {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

const surfaceStyle = { backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' };

export const DevToolPanel: React.FC<{ toolId: string }> = ({ toolId }) => {
  switch (toolId) {
    case 'json-formatter':
      return <JsonFormatter />;
    case 'base64':
      return <Base64Tool />;
    case 'hash-generator':
      return <HashGenerator />;
    case 'uuid-generator':
      return <UuidGenerator />;
    case 'jwt-decoder':
      return <JwtDecoder />;
    case 'timestamp-converter':
      return <TimestampConverter />;
    case 'diff-checker':
      return <DiffChecker />;
    case 'regex-tester':
      return <RegexTester />;
    case 'clean-links':
      return <CleanLinks />;
    case 'coordinate-picker':
      return <CoordinatePicker />;
    case 'unicode-inspector':
      return <UnicodeInspector />;
    case 'lorem-ipsum':
      return <LoremIpsum />;
    case 'password-generator':
      return <PasswordGenerator />;
    case 'csv-to-json':
      return <CsvJsonConverter />;
    default:
      return null;
  }
};

function JsonFormatter() {
  const [input, setInput] = useState('{"app":"OpenBox","local":true,"tools":107}');
  const [output, setOutput] = useState('');
  const [error, setError] = useState('');

  const run = (indent: number | 'sort') => {
    try {
      const parsed = JSON.parse(input);
      if (indent === 'sort') {
        const sortObj = (v: any): any => {
          if (Array.isArray(v)) return v.map(sortObj);
          if (v && typeof v === 'object') {
            return Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, sortObj(v[k])]),
            );
          }
          return v;
        };
        setOutput(JSON.stringify(sortObj(parsed), null, 2));
      } else {
        setOutput(JSON.stringify(parsed, null, indent));
      }
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Invalid JSON');
    }
  };

  return (
    <div className="space-y-3">
      <textarea
        rows={8}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        placeholder="Paste JSON here..."
        className={inputCls}
        style={surfaceStyle}
      />
      <div className="flex flex-wrap gap-2">
        <button className={btnPrimary} onClick={() => run(2)}>Format (2 spaces)</button>
        <button className={btnSecondary} style={{ color: 'var(--text-primary)' }} onClick={() => run(0)}>Minify</button>
        <button className={btnSecondary} style={{ color: 'var(--text-primary)' }} onClick={() => run('sort')}>Sort Keys</button>
        {output && <CopyButton text={output} />}
      </div>
      {error && <p className="text-[12.5px] text-rose-400">{error}</p>}
      {output && (
        <textarea rows={9} readOnly value={output} className={inputCls} style={surfaceStyle} />
      )}
    </div>
  );
}

function Base64Tool() {
  const [input, setInput] = useState('Hello OpenBox!');
  const [output, setOutput] = useState('');
  const [error, setError] = useState('');

  const encode = () => {
    try {
      const bytes = new TextEncoder().encode(input);
      let bin = '';
      bytes.forEach((b) => (bin += String.fromCharCode(b)));
      setOutput(btoa(bin));
      setError('');
    } catch (e) {
      setError(String(e));
    }
  };

  const decode = () => {
    try {
      const bin = atob(input.trim());
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      setOutput(new TextDecoder().decode(bytes));
      setError('');
    } catch {
      setError('Invalid Base64 input');
    }
  };

  return (
    <div className="space-y-3">
      <textarea rows={5} value={input} onChange={(e) => setInput(e.target.value)} className={inputCls} style={surfaceStyle} />
      <div className="flex gap-2">
        <button className={btnPrimary} onClick={encode}>Encode</button>
        <button className={btnSecondary} style={{ color: 'var(--text-primary)' }} onClick={decode}>Decode</button>
        {output && <CopyButton text={output} />}
      </div>
      {error && <p className="text-[12.5px] text-rose-400">{error}</p>}
      {output && <textarea rows={5} readOnly value={output} className={inputCls} style={surfaceStyle} />}
    </div>
  );
}

function HashGenerator() {
  const [input, setInput] = useState('OpenBox');
  const [hashes, setHashes] = useState<Record<string, string>>({});

  const compute = async () => {
    const data = new TextEncoder().encode(input);
    const algos = ['SHA-1', 'SHA-256', 'SHA-512'];
    const out: Record<string, string> = {};
    for (const algo of algos) {
      const buf = await crypto.subtle.digest(algo, data);
      out[algo] = Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
    setHashes(out);
  };

  return (
    <div className="space-y-3">
      <textarea rows={4} value={input} onChange={(e) => setInput(e.target.value)} className={inputCls} style={surfaceStyle} />
      <button className={btnPrimary} onClick={compute}>Generate Hashes</button>
      <div className="space-y-2">
        {Object.entries(hashes).map(([algo, val]) => (
          <div key={algo} className="rounded-xl border border-border-subtle p-3" style={surfaceStyle}>
            <div className="flex items-center justify-between mb-1">
              <span className="text-[11.5px] font-semibold text-blue-400">{algo}</span>
              <CopyButton text={val} />
            </div>
            <div className="text-[12px] font-mono break-all" style={{ color: 'var(--text-secondary)' }}>{val}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function UuidGenerator() {
  const [count, setCount] = useState(5);
  const [upper, setUpper] = useState(false);
  const [noDash, setNoDash] = useState(false);
  const [uuids, setUuids] = useState<string[]>(() => Array.from({ length: 5 }, () => crypto.randomUUID()));

  const generate = () => {
    const next = Array.from({ length: Math.min(Math.max(1, count), 50) }, () => {
      let id: string = crypto.randomUUID();
      if (noDash) id = id.replaceAll('-', '');
      if (upper) id = id.toUpperCase();
      return id;
    });
    setUuids(next);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 text-[13px]">
        <label className="flex items-center gap-2">
          Count
          <input
            type="number"
            min={1}
            max={50}
            value={count}
            onChange={(e) => setCount(Number(e.target.value))}
            className="w-20 rounded-lg border border-border-subtle px-2 py-1 text-[13px]"
            style={surfaceStyle}
          />
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={upper} onChange={(e) => setUpper(e.target.checked)} />
          Uppercase
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={noDash} onChange={(e) => setNoDash(e.target.checked)} />
          No dashes
        </label>
        <button className={btnPrimary + ' flex items-center gap-1.5'} onClick={generate}>
          <RefreshCw className="w-3.5 h-3.5" /> Generate
        </button>
        <CopyButton text={uuids.join('\n')} />
      </div>
      <textarea rows={Math.min(uuids.length + 1, 12)} readOnly value={uuids.join('\n')} className={inputCls} style={surfaceStyle} />
    </div>
  );
}

function JwtDecoder() {
  const [token, setToken] = useState('');
  const decoded = useMemo(() => {
    const parts = token.trim().split('.');
    if (parts.length < 2) return null;
    try {
      const parsePart = (p: string) => {
        const b64 = p.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(p.length / 4) * 4, '=');
        const bin = atob(b64);
        const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
        return JSON.parse(new TextDecoder().decode(bytes));
      };
      return { header: parsePart(parts[0]), payload: parsePart(parts[1]) };
    } catch {
      return { error: 'Could not decode JWT payload.' };
    }
  }, [token]);

  return (
    <div className="space-y-3">
      <textarea
        rows={4}
        value={token}
        onChange={(e) => setToken(e.target.value)}
        placeholder="Paste JWT token (header.payload.signature)..."
        className={inputCls}
        style={surfaceStyle}
      />
      {decoded && 'error' in decoded && <p className="text-[12.5px] text-rose-400">{decoded.error}</p>}
      {decoded && !('error' in decoded) && (
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <div className="text-[11.5px] font-semibold text-blue-400 mb-1">Header</div>
            <pre className={inputCls + ' overflow-auto'} style={surfaceStyle}>
              {JSON.stringify(decoded.header, null, 2)}
            </pre>
          </div>
          <div>
            <div className="text-[11.5px] font-semibold text-emerald-400 mb-1">Payload</div>
            <pre className={inputCls + ' overflow-auto'} style={surfaceStyle}>
              {JSON.stringify(decoded.payload, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}

function TimestampConverter() {
  const [ts, setTs] = useState(String(Math.floor(Date.now() / 1000)));
  const parsed = useMemo(() => {
    const n = Number(ts.trim());
    if (!Number.isFinite(n)) return null;
    const ms = Math.abs(n) > 1e12 ? n : n * 1000;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return null;
    return {
      iso: d.toISOString(),
      local: d.toLocaleString(),
      utc: d.toUTCString(),
      seconds: Math.floor(ms / 1000),
      millis: ms,
    };
  }, [ts]);

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input value={ts} onChange={(e) => setTs(e.target.value)} className={inputCls} style={surfaceStyle} />
        <button className={btnPrimary + ' shrink-0'} onClick={() => setTs(String(Math.floor(Date.now() / 1000)))}>
          Now
        </button>
      </div>
      {parsed && (
        <div className="grid sm:grid-cols-2 gap-2.5 text-[13px]">
          {Object.entries(parsed).map(([k, v]) => (
            <div key={k} className="rounded-xl border border-border-subtle p-3 flex items-center justify-between gap-2" style={surfaceStyle}>
              <div className="min-w-0">
                <div className="text-[11px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{k}</div>
                <div className="font-mono text-[12.5px] truncate">{String(v)}</div>
              </div>
              <CopyButton text={String(v)} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function DiffChecker() {
  const [a, setA] = useState('line one\nline two\nline three');
  const [b, setB] = useState('line one\nline TWO\nline three\nline four');

  const lines = useMemo(() => {
    const la = a.split('\n');
    const lb = b.split('\n');
    const max = Math.max(la.length, lb.length);
    return Array.from({ length: max }, (_, i) => ({
      line: i + 1,
      left: la[i] ?? '',
      right: lb[i] ?? '',
      same: la[i] === lb[i],
    }));
  }, [a, b]);

  return (
    <div className="space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <textarea rows={6} value={a} onChange={(e) => setA(e.target.value)} className={inputCls} style={surfaceStyle} />
        <textarea rows={6} value={b} onChange={(e) => setB(e.target.value)} className={inputCls} style={surfaceStyle} />
      </div>
      <div className="rounded-xl border border-border-subtle overflow-hidden font-mono text-[12px]">
        {lines.map((row) => (
          <div
            key={row.line}
            className={`grid grid-cols-[40px_1fr_1fr] border-b border-border-subtle last:border-b-0 ${
              row.same ? '' : 'bg-amber-500/10'
            }`}
          >
            <div className="px-2 py-1 text-right opacity-50">{row.line}</div>
            <div className={`px-2 py-1 ${row.same ? '' : 'text-rose-300'}`}>{row.left}</div>
            <div className={`px-2 py-1 ${row.same ? '' : 'text-emerald-300'}`}>{row.right}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function RegexTester() {
  const [pattern, setPattern] = useState('\\b[A-Z][a-z]+\\b');
  const [flags, setFlags] = useState('g');
  const [text, setText] = useState('OpenBox runs 107 local Tools on Windows.');

  const result = useMemo(() => {
    try {
      const re = new RegExp(pattern, flags);
      const matches = [...text.matchAll(flags.includes('g') ? re : new RegExp(pattern, flags + 'g'))];
      return { matches: matches.map((m) => m[0]), error: '' };
    } catch (e) {
      return { matches: [], error: e instanceof Error ? e.message : 'Invalid regex' };
    }
  }, [pattern, flags, text]);

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="Regex pattern" className={inputCls} style={surfaceStyle} />
        <input value={flags} onChange={(e) => setFlags(e.target.value)} placeholder="flags" className="w-20 rounded-xl border border-border-subtle px-3 py-2 text-[13px] font-mono outline-none" style={surfaceStyle} />
      </div>
      <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} className={inputCls} style={surfaceStyle} />
      {result.error ? (
        <p className="text-[12.5px] text-rose-400">{result.error}</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          <span className="text-[12px] mr-1" style={{ color: 'var(--text-muted)' }}>
            {result.matches.length} matches:
          </span>
          {result.matches.map((m, i) => (
            <span key={i} className="px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 text-[12px] font-mono">
              {m}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function CleanLinks() {
  const [url, setUrl] = useState('');
  const cleaned = useMemo(() => {
    try {
      const u = new URL(url.trim());
      const dropPrefixes = ['utm_', 'mc_', 'pk_'];
      const dropKeys = new Set(['fbclid', 'gclid', 'twclid', 'ref', 'igshid', 'si', 'spm']);
      [...u.searchParams.keys()].forEach((k) => {
        const lower = k.toLowerCase();
        if (dropKeys.has(lower) || dropPrefixes.some((p) => lower.startsWith(p))) {
          u.searchParams.delete(k);
        }
      });
      return u.toString();
    } catch {
      return '';
    }
  }, [url]);

  return (
    <div className="space-y-3">
      <textarea
        rows={3}
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="Paste any URL with tracking parameters (utm_*, fbclid, gclid, twclid, ref)..."
        className={inputCls}
        style={surfaceStyle}
      />
      {cleaned && (
        <div className="rounded-xl border border-border-subtle p-3 space-y-2" style={surfaceStyle}>
          <div className="text-[12.5px] font-mono break-all text-emerald-300">{cleaned}</div>
          <CopyButton text={cleaned} />
        </div>
      )}
    </div>
  );
}

function CoordinatePicker() {
  const [lat, setLat] = useState('41.2459');
  const [lng, setLng] = useState('-75.8813');
  const toDms = (val: number, pos: string, neg: string) => {
    const abs = Math.abs(val);
    const d = Math.floor(abs);
    const m = Math.floor((abs - d) * 60);
    const s = ((abs - d - m / 60) * 3600).toFixed(2);
    return `${d}° ${m}' ${s}" ${val >= 0 ? pos : neg}`;
  };
  const nLat = Number(lat);
  const nLng = Number(lng);
  const valid = Number.isFinite(nLat) && Number.isFinite(nLng);
  const decimalStr = `${nLat.toFixed(6)}, ${nLng.toFixed(6)}`;
  const dmsStr = valid ? `${toDms(nLat, 'N', 'S')}, ${toDms(nLng, 'E', 'W')}` : '';

  return (
    <div className="space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <input value={lat} onChange={(e) => setLat(e.target.value)} placeholder="Latitude" className={inputCls} style={surfaceStyle} />
        <input value={lng} onChange={(e) => setLng(e.target.value)} placeholder="Longitude" className={inputCls} style={surfaceStyle} />
      </div>
      {valid && (
        <div className="space-y-2 text-[12.5px] font-mono">
          <div className="rounded-xl border border-border-subtle p-3 flex justify-between items-center gap-2" style={surfaceStyle}>
            <span>Decimal: {decimalStr}</span>
            <CopyButton text={decimalStr} />
          </div>
          <div className="rounded-xl border border-border-subtle p-3 flex justify-between items-center gap-2" style={surfaceStyle}>
            <span>DMS: {dmsStr}</span>
            <CopyButton text={dmsStr} />
          </div>
        </div>
      )}
    </div>
  );
}

function UnicodeInspector() {
  const [text, setText] = useState('OpenBox 🚀');
  const chars = Array.from(text);

  return (
    <div className="space-y-3">
      <input value={text} onChange={(e) => setText(e.target.value)} className={inputCls} style={surfaceStyle} />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {chars.map((ch, idx) => {
          const cp = ch.codePointAt(0) ?? 0;
          const hex = 'U+' + cp.toString(16).toUpperCase().padStart(4, '0');
          return (
            <div key={idx} className="rounded-xl border border-border-subtle p-2.5 text-center" style={surfaceStyle}>
              <div className="text-xl">{ch === ' ' ? '␣' : ch}</div>
              <div className="text-[11px] font-mono text-blue-400 mt-1">{hex}</div>
              <div className="text-[10.5px] font-mono" style={{ color: 'var(--text-muted)' }}>&#{cp};</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function LoremIpsum() {
  const [paragraphs, setParagraphs] = useState(2);
  const sample =
    'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.';
  const text = Array.from({ length: Math.min(Math.max(1, paragraphs), 10) }, () => sample).join('\n\n');

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 text-[13px]">
        <label className="flex items-center gap-2">
          Paragraphs
          <input
            type="number"
            min={1}
            max={10}
            value={paragraphs}
            onChange={(e) => setParagraphs(Number(e.target.value))}
            className="w-20 rounded-lg border border-border-subtle px-2 py-1"
            style={surfaceStyle}
          />
        </label>
        <CopyButton text={text} />
      </div>
      <textarea rows={7} readOnly value={text} className={inputCls} style={surfaceStyle} />
    </div>
  );
}

function PasswordGenerator() {
  const [length, setLength] = useState(20);
  const [symbols, setSymbols] = useState(true);
  const [password, setPassword] = useState('');

  const generate = () => {
    const chars =
      'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789' +
      (symbols ? '!@#$%^&*()-_=+[]{}?' : '');
    const arr = new Uint32Array(length);
    crypto.getRandomValues(arr);
    setPassword(Array.from(arr, (n) => chars[n % chars.length]).join(''));
  };

  React.useEffect(() => {
    generate();
  }, []);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-4 text-[13px]">
        <label className="flex items-center gap-2">
          Length: <span className="font-mono">{length}</span>
          <input type="range" min={8} max={64} value={length} onChange={(e) => setLength(Number(e.target.value))} />
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={symbols} onChange={(e) => setSymbols(e.target.checked)} />
          Include symbols
        </label>
        <button className={btnPrimary} onClick={generate}>Regenerate</button>
      </div>
      <div className="rounded-xl border border-border-subtle p-3.5 flex items-center justify-between gap-3" style={surfaceStyle}>
        <span className="font-mono text-[14px] break-all text-emerald-300">{password}</span>
        <CopyButton text={password} />
      </div>
    </div>
  );
}

function CsvJsonConverter() {
  const [input, setInput] = useState('name,category,local\nOpenBox,Desktop,true\nFFmpeg,Video,true');
  const [output, setOutput] = useState('');
  const [error, setError] = useState('');

  const parseCsvLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const escapeCsvCell = (v: string): string => {
    if (/[",\n\r]/.test(v)) return `"${v.replace(/"/g, '""')}"`;
    return v;
  };

  const csvToJson = () => {
    try {
      const lines = input.trim().split(/\r?\n/).filter(Boolean);
      if (lines.length === 0) throw new Error('Enter at least a header row.');
      const headers = parseCsvLine(lines[0]);
      const rows = lines.slice(1).map((line) => {
        const vals = parseCsvLine(line);
        return Object.fromEntries(headers.map((h, i) => [h, vals[i] ?? '']));
      });
      setOutput(JSON.stringify(rows, null, 2));
      setError('');
    } catch (e) {
      setError(String(e));
    }
  };

  const jsonToCsv = () => {
    try {
      const rows = JSON.parse(input) as Record<string, any>[];
      if (!Array.isArray(rows) || rows.length === 0) throw new Error('Expected non-empty JSON array.');
      const headers = Object.keys(rows[0]);
      const csv = [
        headers.map(escapeCsvCell).join(','),
        ...rows.map((r) => headers.map((h) => escapeCsvCell(String(r[h] ?? ''))).join(',')),
      ].join('\n');
      setOutput(csv);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Invalid JSON array');
    }
  };

  return (
    <div className="space-y-3">
      <textarea rows={6} value={input} onChange={(e) => setInput(e.target.value)} className={inputCls} style={surfaceStyle} />
      <div className="flex gap-2">
        <button className={btnPrimary} onClick={csvToJson}>CSV → JSON</button>
        <button className={btnSecondary} style={{ color: 'var(--text-primary)' }} onClick={jsonToCsv}>JSON → CSV</button>
        {output && <CopyButton text={output} />}
      </div>
      {error && <p className="text-[12.5px] text-rose-400">{error}</p>}
      {output && <textarea rows={7} readOnly value={output} className={inputCls} style={surfaceStyle} />}
    </div>
  );
}
