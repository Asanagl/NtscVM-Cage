import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  FolderOpen,
  LayoutDashboard,
  Monitor,
  Network,
  Settings,
  Shield,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { setAppLanguage } from './i18n';
import { ipc, isTauriRuntime } from './lib/ipc';
import type { AppSnapshot } from './lib/types';
import { WizardPage } from './pages/WizardPage';
import { OverviewPage } from './pages/OverviewPage';
import { TerminalPage } from './pages/TerminalPage';
import { DesktopPage } from './pages/DesktopPage';
import { PortsPage } from './pages/PortsPage';
import { FilesPage } from './pages/FilesPage';
import { SettingsPage } from './pages/SettingsPage';

export type NavPage =
  | 'wizard'
  | 'overview'
  | 'terminal'
  | 'desktop'
  | 'ports'
  | 'files'
  | 'settings';

export const App: React.FC<{ initialPage?: NavPage }> = ({ initialPage }) => {
  const { t, i18n } = useTranslation();
  const [page, setPage] = useState<NavPage>(initialPage ?? 'overview');
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const snap = await ipc.getSnapshot();
      setSnapshot(snap);
      setLoadError(null);
      if (!initialPage && snap.runtime.state === 'Uninitialized') {
        setPage('wizard');
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }, [initialPage]);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(() => {
      ipc.getSnapshot().then(setSnapshot).catch(() => {});
    }, 3000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const navItems: { id: NavPage; label: string; icon: React.ReactNode }[] = [
    { id: 'overview', label: t('nav.overview'), icon: <LayoutDashboard className="h-4 w-4" /> },
    { id: 'terminal', label: t('nav.terminal'), icon: <Terminal className="h-4 w-4" /> },
    { id: 'desktop', label: t('nav.desktop'), icon: <Monitor className="h-4 w-4" /> },
    { id: 'ports', label: t('nav.ports'), icon: <Network className="h-4 w-4" /> },
    { id: 'files', label: t('nav.files'), icon: <FolderOpen className="h-4 w-4" /> },
    { id: 'settings', label: t('nav.settings'), icon: <Settings className="h-4 w-4" /> },
    { id: 'wizard', label: t('nav.wizard'), icon: <Sparkles className="h-4 w-4" /> },
  ];

  const state = snapshot?.runtime.state ?? 'Stopped';
  const badgeColor =
    state === 'Running'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
      : state === 'Error'
      ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
      : 'bg-slate-800 text-slate-300 border-slate-700';

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-950 text-slate-100">
      {/* Left Navigation Sidebar */}
      <aside className="flex w-60 shrink-0 flex-col border-r border-slate-800/90 bg-slate-900/90">
        <div className="flex items-center gap-2.5 border-b border-slate-800 px-4 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600 text-slate-950 shadow-lg shadow-cyan-500/20">
            <Shield className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-bold tracking-tight text-slate-100">
              {t('app.name')}
            </div>
            <div className="truncate text-[11px] text-slate-400">{t('app.subtitle')}</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Main Navigation">
          {navItems.map((item) => {
            const active = page === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setPage(item.id)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition ${
                  active
                    ? 'bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-500/30'
                    : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Bottom Status & Language Switcher */}
        <div className="space-y-2.5 border-t border-slate-800 p-3">
          <div
            className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${badgeColor}`}
          >
            <span className="flex items-center gap-1.5">
              <span
                className={`h-2 w-2 rounded-full ${
                  state === 'Running' ? 'bg-emerald-400' : 'bg-slate-500'
                }`}
              />
              {t(`status.${state}`)}
            </span>
            <span className="font-mono-code text-[10px] uppercase">
              {snapshot?.runtime.accel ?? 'whpx'}
            </span>
          </div>

          <div className="flex items-center justify-between px-1 text-[11px] text-slate-500">
            <span>{t('app.version')}</span>
            <button
              type="button"
              onClick={() =>
                setAppLanguage(i18n.language === 'zh-CN' ? 'en-US' : 'zh-CN')
              }
              className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-[11px] font-medium text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300"
            >
              {t('app.langSwitch')}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {!isTauriRuntime() && (
          <div className="border-b border-slate-800 bg-slate-900/60 px-5 py-1 text-[11px] text-slate-400">
            {t('app.mockMode')}
          </div>
        )}
        <div className="flex-1 overflow-y-auto p-6">
          {loadError && !snapshot && (
            <div className="mx-auto max-w-lg rounded-xl border border-rose-500/40 bg-rose-950/30 p-5 text-sm text-rose-200 space-y-3">
              <div className="font-semibold">Failed to load VM state</div>
              <div className="font-mono-code text-xs text-rose-300/90">{loadError}</div>
              <button
                type="button"
                onClick={refresh}
                className="rounded-lg bg-rose-500/20 px-3 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-500/30"
              >
                Retry
              </button>
            </div>
          )}
          {page === 'wizard' && (
            <WizardPage
              onComplete={async () => {
                await refresh();
                setPage('overview');
              }}
            />
          )}
          {page === 'overview' && snapshot && (
            <OverviewPage
              snapshot={snapshot}
              onRefresh={refresh}
              onNavigatePorts={() => setPage('ports')}
            />
          )}
          {snapshot && (
            <div className={page === 'terminal' ? 'block' : 'hidden'}>
              <TerminalPage snapshot={snapshot} />
            </div>
          )}
          {snapshot && (
            <div className={page === 'desktop' ? 'block' : 'hidden'}>
              <DesktopPage snapshot={snapshot} onRefresh={refresh} />
            </div>
          )}
          {page === 'ports' && snapshot && (
            <PortsPage snapshot={snapshot} onRefresh={refresh} />
          )}
          {page === 'files' && <FilesPage />}
          {page === 'settings' && snapshot && (
            <SettingsPage snapshot={snapshot} onRefresh={refresh} />
          )}
        </div>
      </main>
    </div>
  );
};

export default App;
