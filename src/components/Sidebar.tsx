import React from 'react';
import { Home, Search, Settings, Command, Box } from 'lucide-react';
import { CATEGORIES, TOOLS, ToolCategory } from '../data/tools';
import { DynamicIcon } from './Icon';

interface SidebarProps {
  activeView: 'home' | 'settings' | ToolCategory;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSelectView: (view: 'home' | 'settings' | ToolCategory) => void;
  onOpenPalette: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeView,
  searchQuery,
  onSearchChange,
  onSelectView,
  onOpenPalette,
}) => {
  const counts = React.useMemo(() => {
    const map: Record<string, number> = {};
    for (const t of TOOLS) {
      map[t.category] = (map[t.category] ?? 0) + 1;
    }
    return map;
  }, []);

  return (
    <aside
      className="w-[236px] shrink-0 h-screen flex flex-col border-r border-border-subtle select-none"
      style={{ backgroundColor: 'var(--bg-sidebar)' }}
    >
      {/* Brand header */}
      <div className="px-4 pt-4 pb-3 flex items-center gap-2.5" data-tauri-drag-region>
        <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center shadow-sm shadow-blue-900/40 shrink-0 no-drag">
          <Box className="w-4 h-4 text-white" strokeWidth={2.2} />
        </div>
        <div className="leading-tight no-drag">
          <div className="text-[15px] font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            OpenBox
          </div>
          <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
            {TOOLS.length} local tools
          </div>
        </div>
      </div>

      {/* Search bar */}
      <div className="px-3 pb-3">
        <div
          className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-border-subtle focus-within:border-accent/60 transition-colors"
          style={{ backgroundColor: 'var(--bg-card)' }}
        >
          <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search tools"
            className="w-full bg-transparent text-[13px] outline-none placeholder:opacity-60"
            style={{ color: 'var(--text-primary)' }}
          />
          <button
            onClick={onOpenPalette}
            title="Command Palette (Ctrl+K)"
            className="hidden sm:flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] border border-border-subtle hover:border-border-strong transition-colors shrink-0"
            style={{ color: 'var(--text-muted)' }}
          >
            <Command className="w-2.5 h-2.5" />
            <span>K</span>
          </button>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-2.5 space-y-0.5">
        <button
          onClick={() => onSelectView('home')}
          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[13px] font-medium transition-colors ${
            activeView === 'home'
              ? 'bg-accent/15 text-blue-400'
              : 'hover:bg-white/[0.04]'
          }`}
          style={activeView === 'home' ? undefined : { color: 'var(--text-secondary)' }}
        >
          <span className="flex items-center gap-2.5">
            <Home className="w-4 h-4" strokeWidth={1.85} />
            Home
          </span>
          <span className="text-[11px] opacity-60">{TOOLS.length}</span>
        </button>

        <div
          className="px-2.5 pt-4 pb-1.5 text-[11px] font-semibold uppercase tracking-wider"
          style={{ color: 'var(--text-muted)' }}
        >
          Categories
        </div>

        {CATEGORIES.map((cat) => {
          const isActive = activeView === cat.id;
          return (
            <button
              key={cat.id}
              onClick={() => onSelectView(cat.id)}
              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[13px] font-medium transition-colors ${
                isActive ? 'bg-accent/15 text-blue-400' : 'hover:bg-white/[0.04]'
              }`}
              style={isActive ? undefined : { color: 'var(--text-secondary)' }}
            >
              <span className="flex items-center gap-2.5">
                <DynamicIcon name={cat.icon} className="w-4 h-4" strokeWidth={1.85} />
                {cat.label}
              </span>
              <span className="text-[11px] opacity-55">{counts[cat.id] ?? 0}</span>
            </button>
          );
        })}

        <div className="pt-3">
          <button
            onClick={() => onSelectView('settings')}
            className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13px] font-medium transition-colors ${
              activeView === 'settings'
                ? 'bg-accent/15 text-blue-400'
                : 'hover:bg-white/[0.04]'
            }`}
            style={activeView === 'settings' ? undefined : { color: 'var(--text-secondary)' }}
          >
            <Settings className="w-4 h-4" strokeWidth={1.85} />
            Settings
          </button>
        </div>
      </nav>

      {/* Open-source footer */}
      <div className="px-4 py-3 border-t border-border-subtle flex items-center justify-between text-[11px]">
        <span style={{ color: 'var(--text-muted)' }}>Open Source · MIT</span>
        <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 font-medium">
          100% Local
        </span>
      </div>
    </aside>
  );
};
