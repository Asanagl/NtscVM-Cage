import React, { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ChevronRight,
  FolderOpen,
  LayoutGrid,
  Menu,
  Monitor,
  Moon,
  Network,
  PanelLeftClose,
  Settings,
  Sparkles,
  Sun,
  Terminal,
  X,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import type { AccelMode, ThemeMode, VmState } from '../lib/types';

export type NavPage =
  | 'wizard'
  | 'overview'
  | 'terminal'
  | 'desktop'
  | 'ports'
  | 'files'
  | 'settings';

const PRIMARY_NAV: { id: NavPage; Icon: React.FC<{ size?: number }> }[] = [
  { id: 'overview', Icon: LayoutGrid },
  { id: 'terminal', Icon: Terminal },
  { id: 'desktop', Icon: Monitor },
  { id: 'ports', Icon: Network },
  { id: 'files', Icon: FolderOpen },
];

const SECONDARY_NAV: { id: NavPage; Icon: React.FC<{ size?: number }> }[] = [
  { id: 'settings', Icon: Settings },
  { id: 'wizard', Icon: Sparkles },
];

export function statusDotClass(state: VmState): string {
  if (state === 'Running') return 'running';
  if (state === 'Error') return 'error';
  if (
    state === 'Starting' ||
    state === 'Stopping' ||
    state === 'Downloading' ||
    state === 'Resetting'
  ) {
    return 'busy';
  }
  return '';
}

interface SidebarProps {
  activePage: NavPage;
  onNavigate: (page: NavPage) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  vmState: VmState;
  accel: AccelMode;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onToggleLang: () => void;
}

export const Sidebar: React.FC<SidebarProps> = React.memo(
  ({
    activePage,
    onNavigate,
    collapsed,
    onToggleCollapse,
    mobileOpen,
    onCloseMobile,
    vmState,
    accel,
    theme,
    onToggleTheme,
    onToggleLang,
  }) => {
    const { t } = useTranslation();

    useEffect(() => {
      if (!mobileOpen) return;
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') onCloseMobile();
      };
      document.addEventListener('keydown', onKey);
      return () => document.removeEventListener('keydown', onKey);
    }, [mobileOpen, onCloseMobile]);

    const dotClass = statusDotClass(vmState);
    const statusLabel = t(`status.${vmState}`);
    const collapseLabel = collapsed ? t('app.expandSidebar') : t('app.collapseSidebar');
    const nextThemeLabel = theme === 'light' ? t('app.themeDark') : t('app.themeLight');

    const handleSelect = (id: NavPage) => {
      onNavigate(id);
      onCloseMobile();
    };

    const renderNavButton = ({ id, Icon }: { id: NavPage; Icon: React.FC<{ size?: number }> }) => {
      const label = t(`nav.${id}`);
      const active = activePage === id;
      return (
        <button
          key={id}
          type="button"
          className={`nav-tab${active ? ' active' : ''}`}
          data-tooltip={label}
          title={label}
          aria-current={active ? 'page' : undefined}
          onClick={() => handleSelect(id)}
        >
          <Icon size={15} />
          <span className="nav-label">{label}</span>
        </button>
      );
    };

    return (
      <>
        <button
          type="button"
          tabIndex={-1}
          aria-label={t('app.closeMenu')}
          className={`sidebar-backdrop${mobileOpen ? ' open' : ''}`}
          onClick={onCloseMobile}
        />

        <aside
          aria-label={t('app.sidebarNav')}
          data-collapsed={collapsed ? 'true' : 'false'}
          className={`sidebar${collapsed ? ' collapsed' : ''}${mobileOpen ? ' mobile-open' : ''}`}
        >
          <div className="sidebar-header">
            <div className="brand-group">
              <BrandLogo size="md" />
              <div className="brand-text">
                <div className="brand-name">{t('app.name')}</div>
                <div className="brand-sub mono">{t('app.version')}</div>
              </div>
            </div>

            <button
              type="button"
              className="icon-btn square sidebar-collapse-btn"
              onClick={onToggleCollapse}
              title={collapseLabel}
              aria-label={collapseLabel}
              aria-expanded={!collapsed}
            >
              {collapsed ? <ChevronRight size={14} /> : <PanelLeftClose size={14} />}
            </button>

            <button
              type="button"
              className="icon-btn square sidebar-close-btn"
              onClick={onCloseMobile}
              aria-label={t('app.closeMenu')}
            >
              <X size={14} />
            </button>
          </div>

          <nav className="sidebar-nav" aria-label="Main Navigation">
            {PRIMARY_NAV.map(renderNavButton)}
            <div className="nav-divider" role="separator" />
            {SECONDARY_NAV.map(renderNavButton)}
          </nav>

          <div className="sidebar-footer">
            <div
              className="status-pill"
              title={`${statusLabel} · ${accel.toUpperCase()}`}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                <span className={`status-dot ${dotClass}`} />
                <span className="status-text-wrap">{statusLabel}</span>
              </span>
              <span
                className="mono status-accel-wrap"
                style={{ color: 'var(--text-muted)', fontSize: 11 }}
              >
                {accel.toUpperCase()}
              </span>
            </div>

            <div className="sidebar-controls">
              <button
                type="button"
                className="icon-btn"
                style={{ flex: 1 }}
                onClick={onToggleTheme}
                title={t('app.toggleTheme')}
                aria-label={t('app.toggleTheme')}
              >
                {theme === 'light' ? <Moon size={13} /> : <Sun size={13} />}
                <span className="theme-label">{nextThemeLabel}</span>
              </button>

              <button
                type="button"
                className="icon-btn"
                style={collapsed ? undefined : { width: 54 }}
                onClick={onToggleLang}
                title={t('app.switchLang')}
              >
                {t('app.langSwitch')}
              </button>
            </div>
          </div>
        </aside>
      </>
    );
  }
);

Sidebar.displayName = 'Sidebar';

interface MobileTopbarProps {
  vmState: VmState;
  onOpenMenu: () => void;
}

export const MobileTopbar: React.FC<MobileTopbarProps> = React.memo(({ vmState, onOpenMenu }) => {
  const { t } = useTranslation();
  const dotClass = statusDotClass(vmState);

  return (
    <header className="mobile-topbar">
      <div className="brand-group">
        <button
          type="button"
          className="icon-btn square"
          onClick={onOpenMenu}
          aria-label={t('app.openMenu')}
        >
          <Menu size={15} />
        </button>
        <BrandLogo size="sm" />
        <span className="brand-name">{t('app.name')}</span>
      </div>
      <span className="status-pill">
        <span className={`status-dot ${dotClass}`} />
        <span>{t(`status.${vmState}`)}</span>
      </span>
    </header>
  );
});

MobileTopbar.displayName = 'MobileTopbar';

interface MobileBottomNavProps {
  activePage: NavPage;
  onNavigate: (page: NavPage) => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = React.memo(
  ({ activePage, onNavigate }) => {
    const { t } = useTranslation();

    return (
      <nav className="mobile-bottom-nav" aria-label="Mobile Navigation">
        {PRIMARY_NAV.map(({ id, Icon }) => {
          const active = activePage === id;
          return (
            <button
              key={id}
              type="button"
              className={`mobile-bottom-item${active ? ' active' : ''}`}
              aria-current={active ? 'page' : undefined}
              onClick={() => onNavigate(id)}
            >
              <Icon size={15} />
              <span>{t(`navShort.${id}`)}</span>
            </button>
          );
        })}
      </nav>
    );
  }
);

MobileBottomNav.displayName = 'MobileBottomNav';
