import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { setAppLanguage } from './i18n';
import { useTheme } from './hooks/useTheme';
import { useTelemetryHistory } from './hooks/useTelemetryHistory';
import { useVmSnapshot } from './hooks/useVmSnapshot';
import { ipc } from './lib/ipc';
import type { PageId } from './components/Sidebar';
import { MobileBottomNav, MobileTopbar, Sidebar } from './components/Sidebar';
import { OverviewPage } from './pages/OverviewPage';
import { WizardPage } from './pages/WizardPage';
import { TerminalPage } from './pages/TerminalPage';
import { DesktopPage } from './pages/DesktopPage';
import { ToolsPage } from './pages/ToolsPage';
import { PortsPage } from './pages/PortsPage';
import { FilesPage } from './pages/FilesPage';
import { SettingsPage } from './pages/SettingsPage';

export function App({ initialPage }: { initialPage?: PageId } = {}) {
  const { t, i18n } = useTranslation();
  const { theme, toggleTheme } = useTheme();
  const { snapshot, error, refresh } = useVmSnapshot(2000);
  const [page, setPage] = useState<PageId>(initialPage ?? 'overview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const didAutoRouteRef = useRef(Boolean(initialPage));

  useEffect(() => {
    if (!didAutoRouteRef.current && snapshot) {
      didAutoRouteRef.current = true;
      if (snapshot.runtime.state === 'Uninitialized') {
        setPage('wizard');
      }
    }
  }, [snapshot]);

  useEffect(() => {
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0 });
    }
  }, [page]);

  const running = snapshot?.runtime.state === 'Running';
  const telemetrySamples = useTelemetryHistory(snapshot?.health ?? null, Boolean(running));

  const lang: 'zh-CN' | 'en-US' = i18n.language === 'en-US' ? 'en-US' : 'zh-CN';

  const handleToggleLang = useCallback(() => {
    setAppLanguage(lang === 'zh-CN' ? 'en-US' : 'zh-CN');
  }, [lang]);

  const handleSwitchInstance = useCallback(
    async (id: string) => {
      setSwitchError(null);
      try {
        await ipc.switchInstance(id);
      } catch (e) {
        setSwitchError(e instanceof Error ? e.message : String(e));
      } finally {
        await refresh();
      }
    },
    [refresh]
  );

  const vmState = snapshot?.runtime.state ?? 'Uninitialized';
  const widePage = page === 'terminal' || page === 'desktop';
  const activeBannerError = switchError || error;

  return (
    <div className="app-shell">
      <Sidebar
        page={page}
        onSelect={setPage}
        vmState={vmState}
        snapshot={snapshot}
        onSwitchInstance={handleSwitchInstance}
        onNewInstance={() => setPage('wizard')}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        theme={theme}
        onToggleTheme={toggleTheme}
        lang={lang}
        onToggleLang={handleToggleLang}
      />

      <div className="content-column">
        <MobileTopbar
          page={page}
          vmState={vmState}
          onOpenMenu={() => setMobileOpen(true)}
          onSelect={setPage}
        />

        <main className={`main-container${widePage ? ' wide' : ''}`}>
          {activeBannerError && (
            <div className="notice-banner error" role="alert" style={{ marginBottom: 16 }}>
              {activeBannerError}
            </div>
          )}

          {!snapshot ? (
            <div className="card" style={{ padding: 24 }}>
              <div className="text-muted" style={{ fontSize: 13 }}>
                {t('wizard.phaseInitializing')}
              </div>
            </div>
          ) : (
            <>
              {page === 'overview' && snapshot && (
                <OverviewPage
                  snapshot={snapshot}
                  telemetrySamples={telemetrySamples}
                  onRefresh={refresh}
                  onNavigate={setPage}
                />
              )}

              {page === 'wizard' && (
                <WizardPage
                  snapshot={snapshot}
                  onRefresh={refresh}
                  onComplete={() => setPage('overview')}
                />
              )}

              {/* Persistent Terminal & Desktop keep WebSocket/noVNC sessions alive across tabs */}
              {snapshot && (
                <div style={{ display: page === 'terminal' ? 'block' : 'none' }}>
                  <TerminalPage
                    snapshot={snapshot}
                    visible={page === 'terminal'}
                    onNavigate={setPage}
                  />
                </div>
              )}

              {snapshot && (
                <div style={{ display: page === 'desktop' ? 'block' : 'none' }}>
                  <DesktopPage
                    snapshot={snapshot}
                    onRefresh={refresh}
                    onNavigate={setPage}
                  />
                </div>
              )}

              {page === 'tools' && snapshot && (
                <ToolsPage
                  snapshot={snapshot}
                  onRefresh={refresh}
                  onNavigate={setPage}
                />
              )}

              {page === 'ports' && snapshot && (
                <PortsPage
                  snapshot={snapshot}
                  onRefresh={refresh}
                />
              )}

              {page === 'files' && snapshot && (
                <FilesPage snapshot={snapshot} />
              )}

              {page === 'settings' && snapshot && (
                <SettingsPage
                  snapshot={snapshot}
                  onRefresh={refresh}
                  onNavigate={setPage}
                />
              )}
            </>
          )}
        </main>

        <MobileBottomNav page={page} onSelect={setPage} />
      </div>
    </div>
  );
}

export default App;
