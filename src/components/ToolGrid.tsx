import React from 'react';
import { Star } from 'lucide-react';
import { CATEGORIES, CATEGORY_BY_ID, ToolCategory, ToolDef } from '../data/tools';
import { DynamicIcon } from './Icon';

interface ToolGridProps {
  tools: ToolDef[];
  activeCategory: 'home' | ToolCategory;
  searchQuery: string;
  favorites: string[];
  onToggleFavorite: (id: string) => void;
  onSelectTool: (tool: ToolDef) => void;
}

const ENGINE_BADGE: Record<string, string> = {
  browser: 'Instant',
  'pdf-lib': 'Instant',
  ffmpeg: 'FFmpeg',
  'yt-dlp': 'yt-dlp',
  qpdf: 'qpdf',
  ghostscript: 'Ghostscript',
  tesseract: 'OCR',
  whisper: 'Whisper',
  'windows-api': 'Windows',
  'rust-native': 'Native',
  onnx: 'ONNX AI',
  libreoffice: 'LibreOffice',
};

export const ToolGrid: React.FC<ToolGridProps> = ({
  tools,
  activeCategory,
  searchQuery,
  favorites,
  onToggleFavorite,
  onSelectTool,
}) => {
  const favSet = React.useMemo(() => new Set(favorites), [favorites]);

  const grouped = React.useMemo(() => {
    const order = activeCategory === 'home' ? CATEGORIES.map((c) => c.id) : [activeCategory];
    return order
      .map((catId) => ({
        meta: CATEGORY_BY_ID[catId],
        items: tools.filter((t) => t.category === catId),
      }))
      .filter((g) => g.items.length > 0);
  }, [tools, activeCategory]);

  if (tools.length === 0) {
    return (
      <div className="py-24 text-center">
        <p className="text-[15px] font-medium" style={{ color: 'var(--text-primary)' }}>
          No tools matched "{searchQuery}"
        </p>
        <p className="text-[13px] mt-1" style={{ color: 'var(--text-muted)' }}>
          Try searching for "pdf", "video", "qr", "json", or "wifi".
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-12">
      {grouped.map((group) => (
        <section key={group.meta.id}>
          <div className="flex items-baseline justify-between mb-3.5">
            <div>
              <h2
                className="text-[15px] font-semibold tracking-tight"
                style={{ color: 'var(--text-primary)' }}
              >
                {group.meta.label}
              </h2>
              {activeCategory !== 'home' && (
                <p className="text-[12.5px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  {group.meta.description}
                </p>
              )}
            </div>
            <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
              {group.items.length} tools
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {group.items.map((tool) => {
              const isFav = favSet.has(tool.id);
              return (
                <div
                  key={tool.id}
                  onClick={() => onSelectTool(tool)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') onSelectTool(tool);
                  }}
                  className="tool-card rounded-card p-3.5 text-left flex items-start gap-3 group cursor-pointer relative"
                >
                  <div
                    className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 transition-transform group-hover:scale-105"
                    style={{
                      backgroundColor: 'rgba(79, 156, 249, 0.10)',
                      color: group.meta.accent,
                    }}
                  >
                    <DynamicIcon name={tool.icon} className="w-[17px] h-[17px]" strokeWidth={1.85} />
                  </div>

                  <div className="min-w-0 flex-1 pr-5">
                    <div className="flex items-center gap-2">
                      <span
                        className="text-[13.5px] font-semibold truncate"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {tool.name}
                      </span>
                      {tool.isNew && (
                        <span className="px-1.5 py-0.5 text-[9.5px] font-semibold rounded bg-blue-500/20 text-blue-400 shrink-0">
                          New
                        </span>
                      )}
                    </div>
                    <p
                      className="text-[12px] leading-[1.45] mt-0.5 line-clamp-2"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {tool.description}
                    </p>
                    <div className="mt-2 flex items-center gap-1.5">
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                          tool.mode === 'interactive'
                            ? 'bg-emerald-500/10 text-emerald-400'
                            : 'bg-white/[0.05] text-slate-400'
                        }`}
                      >
                        {ENGINE_BADGE[tool.engine] ?? tool.engine}
                      </span>
                    </div>
                  </div>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleFavorite(tool.id);
                    }}
                    title={isFav ? 'Remove from Favorites' : 'Pin to Favorites'}
                    className={`absolute top-2.5 right-2.5 p-1 rounded transition-opacity ${
                      isFav ? 'opacity-100 text-amber-400' : 'opacity-0 group-hover:opacity-60 hover:!opacity-100 text-slate-400'
                    }`}
                  >
                    <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-amber-400' : ''}`} />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
};
