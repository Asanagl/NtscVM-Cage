import React, { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BookOpen, ExternalLink, Plus, RefreshCw, X } from 'lucide-react';
import { CheatSheetDrawer } from '../components/CheatSheetDrawer';
import { XtermPane, type XtermPaneHandle } from '../components/XtermTabs';
import { useSafeTimeout } from '../hooks/useSafeTimeout';
import { ipc } from '../lib/ipc';
import type { AppSnapshot } from '../lib/types';

interface TerminalPageProps {
  snapshot: AppSnapshot;
}

interface TermTab {
  id: string;
  title: string;
  connected: boolean;
}

function initialDrawerOpen(): boolean {
  if (typeof window === 'undefined') return true;
  return window.innerWidth >= 1024;
}

export const TerminalPage: React.FC<TerminalPageProps> = ({ snapshot }) => {
  const { t } = useTranslation();
  const [tabs, setTabs] = useState<TermTab[]>([
    { id: 'tab-1', title: 'bash #1', connected: false },
  ]);
  const [activeTabId, setActiveTabId] = useState('tab-1');
  const [drawerOpen, setDrawerOpen] = useState<boolean>(initialDrawerOpen);
  const [sshNotice, setSshNotice] = useState<string | null>(null);
  const paneRefs = useRef<Record<string, XtermPaneHandle | null>>({});
  const nextTabNumRef = useRef(2);
  const { schedule: scheduleNoticeClear } = useSafeTimeout();

  const running = snapshot.runtime.state === 'Running';
  const wsUrl = running ? ipc.getPtyWsUrl(snapshot.runtime) : null;

  const addTab = useCallback(() => {
    const num = nextTabNumRef.current++;
    const id = `tab-${num}-${Date.now()}`;
    setTabs((prev) => [...prev, { id, title: `bash #${num}`, connected: false }]);
    setActiveTabId(id);
  }, []);

  const closeTab = useCallback((id: string) => {
    setTabs((prev) => {
      if (prev.length <= 1) return prev;
      const remaining = prev.filter((tb) => tb.id !== id);
      setActiveTabId((curr) => (curr === id ? remaining[remaining.length - 1].id : curr));
      return remaining;
    });
    delete paneRefs.current[id];
  }, []);

  const handleOpenWt = useCallback(async () => {
    try {
      const cmd = await ipc.openExternalTerminal();
      setSshNotice(cmd);
      scheduleNoticeClear(() => setSshNotice(null), 4000);
    } catch (err) {
      setSshNotice(err instanceof Error ? err.message : String(err));
    }
  }, [scheduleNoticeClear]);

  const handlePasteCommand = useCallback(
    (cmd: string) => {
      paneRefs.current[activeTabId]?.sendCommand(cmd);
    },
    [activeTabId]
  );

  const handleTabStatus = useCallback((tabId: string, connected: boolean) => {
    setTabs((prev) =>
      prev.map((tb) => (tb.id === tabId && tb.connected !== connected ? { ...tb, connected } : tb))
    );
  }, []);

  return (
    <div className="workspace-frame">
      {/* Top Toolbar & Tab Strip */}
      <div className="workspace-bar">
        <div className="tab-strip" role="tablist" aria-label={t('terminal.title')}>
          {tabs.map((tab) => {
            const active = tab.id === activeTabId;
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                onClick={() => setActiveTabId(tab.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setActiveTabId(tab.id);
                  }
                }}
                className={`term-tab${active ? ' active' : ''}`}
              >
                <span className={`status-dot${tab.connected ? ' running' : ''}`} />
                <span className="mono">{tab.title}</span>
                {tabs.length > 1 && (
                  <button
                    type="button"
                    className="term-tab-close"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(tab.id);
                    }}
                    aria-label={`Close ${tab.title}`}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            className="btn btn-sm"
            onClick={addTab}
            title={t('terminal.newTab')}
            aria-label={t('terminal.newTab')}
          >
            <Plus size={13} />
          </button>
        </div>

        <div className="btn-group">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => paneRefs.current[activeTabId]?.reconnect()}
          >
            <RefreshCw size={13} />
            {t('terminal.reconnect')}
          </button>

          <button type="button" className="btn btn-sm" onClick={handleOpenWt}>
            <ExternalLink size={13} />
            {t('terminal.openWt')}
          </button>

          <button
            type="button"
            className={`btn btn-sm${drawerOpen ? ' btn-primary' : ''}`}
            onClick={() => setDrawerOpen((v) => !v)}
          >
            <BookOpen size={13} />
            {t('terminal.toggleCheatSheet')}
          </button>
        </div>
      </div>

      {sshNotice && (
        <div className="workspace-strip mono" role="status">
          {sshNotice}
        </div>
      )}

      {/* Main Split: Xterm + Collapsible Cheat Sheet Drawer */}
      <div className="term-split">
        <div className="xterm-stage">
          {!running ? (
            <div className="stage-message">{t('terminal.vmNotRunning')}</div>
          ) : (
            tabs.map((tab) => (
              <XtermPane
                key={tab.id}
                ref={(el) => {
                  paneRefs.current[tab.id] = el;
                }}
                wsUrl={wsUrl}
                active={tab.id === activeTabId}
                onStatusChange={(connected) => handleTabStatus(tab.id, connected)}
              />
            ))
          )}
        </div>

        <CheatSheetDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          onPasteCommand={handlePasteCommand}
        />
      </div>
    </div>
  );
};
