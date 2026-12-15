import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BookOpen, ExternalLink, Play, Plus, RefreshCw, Rocket, X } from 'lucide-react';
import type { AppSnapshot } from '../lib/types';
import { ipc } from '../lib/ipc';
import { XtermPane, type XtermPaneHandle } from '../components/XtermTabs';
import { CheatSheetDrawer } from '../components/CheatSheetDrawer';
import type { PageId } from '../components/Sidebar';

interface TerminalPageProps {
  snapshot: AppSnapshot;
  visible?: boolean;
  onNavigate: (page: PageId) => void;
}

interface TermTab {
  id: string;
  label: string;
}

export const TerminalPage: React.FC<TerminalPageProps> = React.memo(({
  snapshot,
  visible = true,
  onNavigate,
}) => {
  const { t } = useTranslation();
  const running = snapshot.runtime.state === 'Running';
  const activeInstanceId =
    snapshot.config.active_instance_id ?? snapshot.runtime.instance_id ?? 'default';
  const wsUrl = running ? ipc.getPtyWsUrl(snapshot.runtime) : null;

  const [tabs, setTabs] = useState<TermTab[]>([{ id: 'tab-1', label: 'SSH #1' }]);
  const [activeTabId, setActiveTabId] = useState('tab-1');
  const [tabConnected, setTabConnected] = useState<Record<string, boolean>>({});
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [quickCmd, setQuickCmd] = useState('');
  const [quickOutput, setQuickOutput] = useState<string | null>(null);
  const [execBusy, setExecBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const paneRefs = useRef<Record<string, XtermPaneHandle | null>>({});
  const nextSeqRef = useRef(2);

  useEffect(() => {
    setTabs([{ id: 'tab-1', label: 'SSH #1' }]);
    setActiveTabId('tab-1');
    setTabConnected({});
    setQuickOutput(null);
    setErrorMsg(null);
    nextSeqRef.current = 2;
  }, [activeInstanceId]);

  const handleAddTab = () => {
    const seq = nextSeqRef.current++;
    const id = `tab-${seq}`;
    setTabs((prev) => [...prev, { id, label: `SSH #${seq}` }]);
    setActiveTabId(id);
  };

  const handleCloseTab = (id: string) => {
    if (tabs.length <= 1) return;
    const filtered = tabs.filter((tb) => tb.id !== id);
    setTabs(filtered);
    if (activeTabId === id && filtered.length > 0) {
      setActiveTabId(filtered[0].id);
    }
  };

  const handleOpenExternal = async () => {
    setErrorMsg(null);
    try {
      await ipc.openExternalTerminal();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const handleSendCmd = (cmd: string) => {
    paneRefs.current[activeTabId]?.sendCommand(cmd);
  };

  const handleReconnect = () => {
    paneRefs.current[activeTabId]?.reconnect();
  };

  const handleRunQuickCmd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickCmd.trim()) return;
    setExecBusy(true);
    setErrorMsg(null);
    try {
      const res = await ipc.execInGuest(quickCmd.trim());
      const parts: string[] = [];
      if (res.stdout) parts.push(res.stdout.trimEnd());
      if (res.stderr) parts.push(`[stderr]\n${res.stderr.trimEnd()}`);
      if (res.exit_code !== 0 || parts.length === 0) {
        parts.push(`(exit ${res.exit_code})`);
      }
      setQuickOutput(parts.join('\n'));
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setExecBusy(false);
    }
  };

  if (!running) {
    return (
      <div className="section-gap">
        <div className="page-header">
          <h1 className="page-title">{t('terminal.title')}</h1>
        </div>
        <div className="card" style={{ padding: 24 }}>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 12 }}>
            {t('terminal.notRunning')}
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate('overview')}>
            <Rocket size={14} />
            <span>{t('terminal.goOverview')}</span>
          </button>
        </div>
      </div>
    );
  }

  const currentConnected = tabConnected[activeTabId] ?? false;

  return (
    <div className="section-gap">
      <div className="page-header">
        <h1 className="page-title">{t('terminal.title')}</h1>
        <div className="btn-group">
          <button type="button" className="btn btn-sm" onClick={handleAddTab}>
            <Plus size={14} />
            <span>{t('terminal.newTab')}</span>
          </button>
          <button type="button" className="btn btn-sm" onClick={handleReconnect}>
            <RefreshCw size={13} />
            <span>{t('terminal.reconnect')}</span>
          </button>
          <button type="button" className="btn btn-sm" onClick={handleOpenExternal}>
            <ExternalLink size={14} />
            <span>{t('terminal.extTerminal')}</span>
          </button>
          <button
            type="button"
            className={`btn btn-sm ${drawerOpen ? 'btn-primary' : ''}`}
            onClick={() => setDrawerOpen((o) => !o)}
          >
            <BookOpen size={14} />
            <span>{t('terminal.cheatSheet')}</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="notice-banner error" role="alert">
          {errorMsg}
        </div>
      )}

      <div className="workspace-frame">
        <div className="workspace-bar">
          <div className="tab-strip">
            {tabs.map((tab) => {
              const active = tab.id === activeTabId;
              return (
                <div key={tab.id} className={`term-tab${active ? ' active' : ''}`}>
                  <button
                    type="button"
                    style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0 }}
                    onClick={() => setActiveTabId(tab.id)}
                  >
                    {tab.label}
                  </button>
                  {tabs.length > 1 && (
                    <button
                      type="button"
                      className="term-tab-close"
                      onClick={() => handleCloseTab(tab.id)}
                      aria-label={t('terminal.closeTab', { label: tab.label })}
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          <span className={`tag ${currentConnected ? 'tag-ok' : 'tag-warn'}`}>
            {currentConnected ? t('status.Running') : t('terminal.disconnected')}
          </span>
        </div>

        <div className="term-split">
          <div className="xterm-stage">
            {tabs.map((tab) => (
              <XtermPane
                key={tab.id}
                ref={(el) => {
                  paneRefs.current[tab.id] = el;
                }}
                wsUrl={wsUrl}
                active={tab.id === activeTabId}
                visible={visible}
                onStatusChange={(ok) =>
                  setTabConnected((prev) =>
                    prev[tab.id] === ok ? prev : { ...prev, [tab.id]: ok }
                  )
                }
              />
            ))}
          </div>

          <CheatSheetDrawer
            open={drawerOpen}
            onClose={() => setDrawerOpen(false)}
            onSendToTerminal={handleSendCmd}
          />
        </div>
      </div>

      <section className="card">
        <form onSubmit={handleRunQuickCmd} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input
            type="text"
            className="field-input font-mono-code"
            style={{ flex: 1 }}
            value={quickCmd}
            onChange={(e) => setQuickCmd(e.target.value)}
            placeholder={t('terminal.guestExecPlaceholder')}
            aria-label={t('terminal.guestExecTitle')}
          />
          <button type="submit" className="btn btn-primary btn-sm" disabled={execBusy || !quickCmd.trim()}>
            <Play size={13} />
            <span>{t('terminal.runInGuest')}</span>
          </button>
        </form>
        {quickOutput !== null && (
          <pre className="cheat-code" style={{ marginTop: 10, maxHeight: 180, overflow: 'auto' }}>
            {quickOutput}
          </pre>
        )}
      </section>
    </div>
  );
});

TerminalPage.displayName = 'TerminalPage';
