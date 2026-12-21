import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { Clock, Minus, Square, Star, X } from 'lucide-react';
import { Sidebar } from './components/Sidebar';
import { ToolGrid } from './components/ToolGrid';
import { ToolWorkspace } from './components/ToolWorkspace';
import { CommandPalette } from './components/CommandPalette';
import { DynamicIcon } from './components/Icon';
import { CATEGORY_BY_ID, TOOL_BY_ID, TOOLS, ToolCategory, ToolDef } from './data/tools';
import { loadFavorites, loadRecent, loadSettings, pushRecent, saveFavorites, saveSettings } from './lib/prefs';
import { isTauri, windowAction } from './lib/tauri';

const SettingsView = React.lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView })),
);

export function App() {
  const initialSettings = useMemo(() => loadSettings(), []);
  const [activeView, setActiveView] = useState<'home' | 'settings' | ToolCategory>('home');
  const [activeTool, setActiveTool] = useState<ToolDef | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(initialSettings.theme);
  const [hwAccel, setHwAccel] = useState(initialSettings.hwAccel);
  const [outputDir, setOutputDir] = useState(initialSettings.outputDir);
  const [favorites, setFavorites] = useState<string[]>(() => loadFavorites());
  const [recent, setRecent] = useState<string[]>(() => loadRecent());

  useEffect(() => {
    saveSettings({ theme, hwAccel, outputDir });
  }, [theme, hwAccel, outputDir]);

  useEffect(() => {
    const html = document.documentElement;
    if (theme === 'light') {
      html.classList.add('light');
      html.classList.remove('dark');
    } else {
      html.classList.add('dark');
      html.classList.remove('light');
    }
  }, [theme]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const filteredTools = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return TOOLS.filter((t) => {
      if (activeView !== 'home' && activeView !== 'settings' && t.category !== activeView) {
        return false;
      }
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.engine.toLowerCase().includes(q)
      );
    });
  }, [activeView, searchQuery]);

  const handleSelectView = (view: 'home' | 'settings' | ToolCategory) => {
    setActiveView(view);
    setActiveTool(null);
  };

  const handleSelectTool = (tool: ToolDef) => {
    setActiveTool(tool);
    setRecent(pushRecent(tool.id));
  };

  const handleToggleFavorite = (id: string) => {
    setFavorites((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [id, ...prev];
      saveFavorites(next);
      return next;
    });
  };

  const favTools = favorites.map((id) => TOOL_BY_ID[id]).filter(Boolean);
  const recentTools = recent
    .map((id) => TOOL_BY_ID[id])
    .filter((t): t is ToolDef => Boolean(t) && !favorites.includes(t.id));

  const heading =
    activeView === 'home'
      ? 'Home'
      : activeView === 'settings'
        ? 'Settings'
        : CATEGORY_BY_ID[activeView].label;

  return (
    <div className="h-screen w-screen flex overflow-hidden" style={{ backgroundColor: 'var(--bg-canvas)' }}>
      <Sidebar
        activeView={activeView}
        searchQuery={searchQuery}
        onSearchChange={(q) => {
          setSearchQuery(q);
          if (activeTool) setActiveTool(null);
          if (activeView === 'settings') setActiveView('home');
        }}
        onSelectView={handleSelectView}
        onOpenPalette={() => setPaletteOpen(true)}
      />

      <div className="flex-1 flex flex-col min-w-0 h-screen">
        {/* Minimal custom titlebar */}
        <header
          className="h-10 shrink-0 flex items-center justify-end px-2 border-b border-border-subtle/50 select-none"
          data-tauri-drag-region
        >
          {isTauri() && (
            <div className="flex items-center no-drag">
              <button
                onClick={() => void windowAction('minimize')}
                className="w-9 h-8 flex items-center justify-center rounded hover:bg-white/[0.08] transition-colors"
                style={{ color: 'var(--text-secondary)' }}
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => void windowAction('toggleMaximize')}
                className="w-9 h-8 flex items-center justify-center rounded hover:bg-white/[0.08] transition-colors"
                style={{ color: 'var(--text-secondary)' }}
              >
                <Square className="w-3 h-3" />
              </button>
              <button
                onClick={() => void windowAction('close')}
                className="w-9 h-8 flex items-center justify-center rounded hover:bg-rose-600 hover:text-white transition-colors"
                style={{ color: 'var(--text-secondary)' }}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </header>

        {/* Scrollable main canvas */}
        <main className="flex-1 overflow-y-auto px-7 pt-6">
          {activeTool ? (
            <ToolWorkspace
              key={activeTool.id}
              tool={activeTool}
              hwAccel={hwAccel}
              outputDir={outputDir}
              onBack={() => setActiveTool(null)}
            />
          ) : activeView === 'settings' ? (
            <Suspense
              fallback={
                <div className="py-12 text-[13px]" style={{ color: 'var(--text-muted)' }}>
                  Loading settings...
                </div>
              }
            >
              <SettingsView
                theme={theme}
                onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
                hwAccel={hwAccel}
                onToggleHwAccel={() => setHwAccel((v) => !v)}
                outputDir={outputDir}
                onChangeOutputDir={setOutputDir}
              />
            </Suspense>
          ) : (
            <div>
              <div className="mb-6">
                <h1
                  className="text-[28px] font-bold tracking-tight"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {heading}
                </h1>
              </div>

              {activeView === 'home' && !searchQuery.trim() && (favTools.length > 0 || recentTools.length > 0) && (
                <div className="space-y-5 mb-8">
                  {favTools.length > 0 && (
                    <section>
                      <div className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wider mb-2.5 text-amber-400/90">
                        <Star className="w-3.5 h-3.5 fill-amber-400" />
                        Pinned Favorites
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {favTools.map((tool) => (
                          <button
                            key={tool.id}
                            onClick={() => handleSelectTool(tool)}
                            className="tool-card rounded-xl px-3.5 py-2 flex items-center gap-2 text-[13px] font-medium"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            <DynamicIcon name={tool.icon} className="w-4 h-4 text-blue-400" />
                            {tool.name}
                          </button>
                        ))}
                      </div>
                    </section>
                  )}

                  {recentTools.length > 0 && (
                    <section>
                      <div
                        className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wider mb-2.5"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <Clock className="w-3.5 h-3.5" />
                        Recently Used
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {recentTools.map((tool) => (
                          <button
                            key={tool.id}
                            onClick={() => handleSelectTool(tool)}
                            className="tool-card rounded-xl px-3 py-1.5 flex items-center gap-2 text-[12.5px]"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            <DynamicIcon name={tool.icon} className="w-3.5 h-3.5 text-blue-400" />
                            {tool.name}
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                </div>
              )}

              <ToolGrid
                tools={filteredTools}
                activeCategory={activeView}
                searchQuery={searchQuery}
                favorites={favorites}
                onToggleFavorite={handleToggleFavorite}
                onSelectTool={handleSelectTool}
              />
            </div>
          )}
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSelectTool={handleSelectTool}
      />
    </div>
  );
}

export default App;
