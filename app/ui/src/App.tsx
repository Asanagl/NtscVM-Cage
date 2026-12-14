import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MobileBottomNav,
  MobileTopbar,
  Sidebar,
  type NavPage,
} from './components/Sidebar';
import { useTheme } from './hooks/useTheme';
import { useVmSnapshot } from './hooks/useVmSnapshot';
import { setAppLanguage } from './i18n';
import { isTauriRuntime } from './lib/ipc';
import { DesktopPage } from './pages/DesktopPage';
import { FilesPage } from './pages/FilesPage';
import { OverviewPage } from './pages/OverviewPage';
import { PortsPage } from './pages/PortsPage';
import { SettingsPage } from './pages/SettingsPage';
import { TerminalPage } from './pages/TerminalPage';
import { WizardPage } from './pages/WizardPage';

export type { NavPage };

export const App: React.FC<{ initialPage?: NavPage }> = ({ initialPage }) => {
  const { t, i18n } = useTranslation();
  const [page, setPage] = useState<NavPage>(initialPage ?? 'overview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const autoRoutedRef = useRef(false);

  const { theme, toggleTheme } = useTheme();
  const { snapshot, error: loadError, refresh } = useVmSnapshot(3000);

  // Sync <html lang> when user toggles zh-CN / en-US.
  useEffect(() => {
    document.documentElement.lang = i18n.language === 'en-US' ? 'en' : 'zh-CN';
  }, [i18n.language]);

  // First launch with an uninitialized VM automatically lands on Setup Wizard once.
  useEffect(() => {
    if (
      !initialPage &&
      !autoRoutedRef.current &&
      snapshot?.runtime.state === 'Uninitialized'
    ) {
      autoRoutedRef.current = true;
      setPage('wizard');
    }
  }, [initialPage, snapshot?.runtime.state]);

  const handleToggleCollapse = useCallback(() => {
    setSidebarCollapsed((v) => !v);
  }, []);

  const handleOpenMobile = useCallback(() => {
    setMobileMenuOpen(true);
  }, []);

  const handleCloseMobile = useCallback(() => {
    setMobileMenuOpen(false);
  }, []);

  const handleToggleLang = useCallback(() => {
    setAppLanguage(i18n.language === 'zh-CN' ? 'en-US' : 'zh-CN');
  }, [i18n.language]);

  const handleNavigatePorts = useCallback(() => setPage('ports'), []);
  const handleNavigateOverview = useCallback(() => setPage('overview'), []);

  const handleWizardComplete = useCallback(async () => {
    await refresh();
    setPage('overview');
  }, [refresh]);

  const vmState = snapshot?.runtime.state ?? 'Stopped';
  const accel = snapshot?.runtime.accel ?? 'whpx';
  const isWide = page === 'terminal' || page === 'desktop';
  const isNarrow = page === 'settings' || page === 'wizard';
  const mainClass = `main-container${isWide ? ' wide' : ''}${isNarrow ? ' narrow' : ''}`;

  return (
    <div className="app-shell">
      <Sidebar
        activePage={page}
        onNavigate={setPage}
        collapsed={sidebarCollapsed}
        onToggleCollapse={handleToggleCollapse}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={handleCloseMobile}
        vmState={vmState}
        accel={accel}
        theme={theme}
        onToggleTheme={toggleTheme}
        onToggleLang={handleToggleLang}
      />

      <div className="content-column">
        <MobileTopbar vmState={vmState} onOpenMenu={handleOpenMobile} />

        {!isTauriRuntime() && <div className="mock-strip">{t('app.mockMode')}</div>}

        <main className={mainClass}>
          {loadError && !snapshot && (
            <div className="notice-banner error" role="alert" style={{ maxWidth: 520, margin: '0 auto' }}>
              <div>
                <div style={{ fontWeight: 600 }}>{t('app.loadFailed')}</div>
                <div className="mono" style={{ fontSize: 12, marginTop: 4 }}>
                  {loadError}
                </div>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => void refresh()}>
                {t('app.retry')}
              </button>
            </div>
          )}

          {page === 'wizard' && <WizardPage onComplete={() => void handleWizardComplete()} />}

          {page === 'overview' && snapshot && (
            <OverviewPage
              snapshot={snapshot}
              onRefresh={refresh}
              onNavigatePorts={handleNavigatePorts}
            />
          )}

          {snapshot && (
            <div style={{ display: page === 'terminal' ? 'block' : 'none' }}>
              <TerminalPage snapshot={snapshot} />
            </div>
          )}

          {snapshot && (
            <div style={{ display: page === 'desktop' ? 'block' : 'none' }}>
              <DesktopPage snapshot={snapshot} onRefresh={refresh} />
            </div>
          )}

          {page === 'ports' && snapshot && (
            <PortsPage snapshot={snapshot} onRefresh={refresh} />
          )}

          {page === 'files' && (
            <FilesPage
              running={vmState === 'Running'}
              onNavigateOverview={handleNavigateOverview}
            />
          )}

          {page === 'settings' && snapshot && (
            <SettingsPage
              snapshot={snapshot}
              onRefresh={refresh}
              theme={theme}
              onToggleTheme={toggleTheme}
            />
          )}
        </main>

        <MobileBottomNav activePage={page} onNavigate={setPage} />
      </div>
    </div>
  );
};

export default App;
