import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BookOpen,
  ExternalLink,
  Plus,
  RefreshCw,
  Terminal as TerminalIcon,
  X,
} from 'lucide-react';
import { CheatSheetDrawer } from '../components/CheatSheetDrawer';
import { XtermPane, type XtermPaneHandle } from '../components/XtermTabs';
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

export const TerminalPage: React.FC<TerminalPageProps> = ({ snapshot }) => {
  const { t } = useTranslation();
  const [tabs, setTabs] = useState<TermTab[]>([
    { id: 'tab-1', title: 'bash #1', connected: false },
  ]);
  const [activeTabId, setActiveTabId] = useState('tab-1');
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [sshNotice, setSshNotice] = useState<string | null>(null);
  const paneRefs = useRef<Record<string, XtermPaneHandle | null>>({});

  const running = snapshot.runtime.state === 'Running';
  const wsUrl = running ? ipc.getPtyWsUrl(snapshot.runtime) : null;

  const addTab = () => {
    const num = tabs.length + 1;
    const id = `tab-${Date.now()}`;
    setTabs((prev) => [...prev, { id, title: `bash #${num}`, connected: false }]);
    setActiveTabId(id);
  };

  const closeTab = (id: string) => {
    if (tabs.length <= 1) return;
    const remaining = tabs.filter((tb) => tb.id !== id);
    setTabs(remaining);
    if (activeTabId === id) {
      setActiveTabId(remaining[remaining.length - 1].id);
    }
  };

  const handleOpenWt = async () => {
    try {
      const cmd = await ipc.openExternalTerminal();
      setSshNotice(cmd);
      setTimeout(() => setSshNotice(null), 4000);
    } catch (err) {
      setSshNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePasteCommand = (cmd: string) => {
    paneRefs.current[activeTabId]?.sendCommand(cmd);
  };

  return (
    <div className="flex h-[calc(100vh-5rem)] flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
      {/* Top Toolbar & Tab Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-3 py-2">
        <div className="flex items-center gap-1 overflow-x-auto">
          {tabs.map((tab) => (
            <div
              key={tab.id}
              onClick={() => setActiveTabId(tab.id)}
              className={`group flex cursor-pointer items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab.id === activeTabId
                  ? 'bg-slate-800 text-cyan-300'
                  : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  tab.connected ? 'bg-emerald-400' : 'bg-slate-600'
                }`}
              />
              <TerminalIcon className="h-3.5 w-3.5" />
              <span>{tab.title}</span>
              {tabs.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.id);
                  }}
                  className="rounded p-0.5 text-slate-500 hover:bg-slate-700 hover:text-slate-200"
                  aria-label={`Close ${tab.title}`}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            onClick={addTab}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-slate-400 hover:bg-slate-800 hover:text-cyan-300"
            title={t('terminal.newTab')}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => paneRefs.current[activeTabId]?.reconnect()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t('terminal.reconnect')}
          </button>

          <button
            type="button"
            onClick={handleOpenWt}
            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-500/25"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            {t('terminal.openWt')}
          </button>

          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              drawerOpen
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                : 'border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            {t('terminal.toggleCheatSheet')}
          </button>
        </div>
      </div>

      {sshNotice && (
        <div className="border-b border-cyan-500/30 bg-cyan-950/40 px-4 py-1.5 text-xs font-mono-code text-cyan-200">
          {sshNotice}
        </div>
      )}

      {/* Main Split: Xterm + Collapsible Cheat Sheet Drawer */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="relative min-w-0 flex-1">
          {!running ? (
            <div className="flex h-full items-center justify-center p-6 text-sm text-slate-400">
              {t('terminal.vmNotRunning')}
            </div>
          ) : (
            tabs.map((tab) => (
              <XtermPane
                key={tab.id}
                ref={(el) => {
                  paneRefs.current[tab.id] = el;
                }}
                wsUrl={wsUrl}
                active={tab.id === activeTabId}
                onStatusChange={(connected) => {
                  setTabs((prev) =>
                    prev.map((tb) => (tb.id === tab.id ? { ...tb, connected } : tb))
                  );
                }}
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
