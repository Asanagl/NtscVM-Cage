import React, { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowUpCircle,
  Clipboard,
  ExternalLink,
  Globe,
  Keyboard,
  Maximize2,
  Play,
  ShieldCheck,
  Square,
  Waves,
  X,
} from 'lucide-react';
import { NoVncCanvas, type NoVncCanvasHandle } from '../components/NoVncCanvas';
import { useSafeTimeout } from '../hooks/useSafeTimeout';
import { formatBytes, ipc } from '../lib/ipc';
import type { AppSnapshot, DownloadProgress } from '../lib/types';

interface DesktopPageProps {
  snapshot: AppSnapshot;
  onRefresh: () => Promise<void>;
}

export const DesktopPage: React.FC<DesktopPageProps> = ({ snapshot, onRefresh }) => {
  const { t } = useTranslation();
  const canvasRef = useRef<NoVncCanvasHandle | null>(null);
  const { schedule: scheduleNoticeClear, clear: clearNoticeTimer } = useSafeTimeout();

  const [scaleViewport, setScaleViewport] = useState(true);
  const [clipboardText, setClipboardText] = useState('');
  const [showClipboard, setShowClipboard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [upgradeProgress, setUpgradeProgress] = useState<DownloadProgress | null>(null);

  const isDesktopTier =
    snapshot.config.tier === 'desktop' || snapshot.runtime.tier === 'desktop';
  const running = snapshot.runtime.state === 'Running';
  const desktopActive = Boolean(snapshot.health?.desktop_running);
  const vncActive = Boolean(
    snapshot.health?.desktop_running && snapshot.health?.desktop_mode === 'vnc'
  );
  const novncUrl = ipc.getNoVncWsUrl(snapshot.runtime);

  const flashNotice = useCallback(
    (kind: 'ok' | 'error', text: string) => {
      setNotice({ kind, text });
      if (kind === 'ok') {
        scheduleNoticeClear(() => setNotice(null), 5000);
      } else {
        clearNoticeTimer();
      }
    },
    [scheduleNoticeClear, clearNoticeTimer]
  );

  const handleUpgrade = async () => {
    setBusy(true);
    setNotice(null);
    setUpgradeProgress(null);
    try {
      await ipc.upgradeToDesktop((p) => setUpgradeProgress(p));
      await onRefresh();
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStartVnc = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await ipc.startDesktop('vnc');
      await onRefresh();
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStopDesktop = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await ipc.stopDesktop();
      await onRefresh();
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleOpenRdp = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const cmd = await ipc.openNativeRdp();
      await onRefresh();
      flashNotice('ok', `Launched RDP: ${cmd} (Login as user "ntsc" in xrdp dialog)`);
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleQuickLaunch = async (app: 'wireshark' | 'firefox') => {
    setNotice(null);
    const cmd =
      app === 'wireshark'
        ? 'nohup wireshark >/dev/null 2>&1 &'
        : 'nohup firefox-esr >/dev/null 2>&1 &';
    try {
      await ipc.execInGuest(cmd);
      flashNotice('ok', `Launched ${app} (as non-root user ntsc)`);
    } catch (err) {
      flashNotice('error', err instanceof Error ? err.message : String(err));
    }
  };

  const upgradePct =
    upgradeProgress && upgradeProgress.total_bytes > 0
      ? Math.min(
          100,
          Math.round((upgradeProgress.downloaded_bytes / upgradeProgress.total_bytes) * 100)
        )
      : 0;

  // Base Tier -> Seamless Upgrade CTA View
  if (!isDesktopTier) {
    return (
      <div className="card" style={{ maxWidth: 740, margin: '0 auto' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
          <div className="empty-state-icon" style={{ flexShrink: 0 }}>
            <ArrowUpCircle size={20} style={{ color: 'var(--text-primary)' }} />
          </div>
          <div style={{ minWidth: 0 }}>
            <h1 className="page-title" style={{ fontSize: 20 }}>
              {t('desktop.upgradeTitle')}
            </h1>
            <p className="page-subtitle" style={{ marginTop: 10, lineHeight: 1.7 }}>
              {t('desktop.upgradeDesc')}
            </p>
            <div style={{ marginTop: 12 }}>
              <span className="tag-subtle tag-ok">
                <ShieldCheck size={13} />
                {t('desktop.upgradeSafeNote')}
              </span>
            </div>
          </div>
        </div>

        <div className="compare-table table-scroll" style={{ margin: '24px 0' }}>
          <table className="clean-table">
            <thead>
              <tr>
                <th>{t('desktop.compareFeature')}</th>
                <th>{t('desktop.compareBase')}</th>
                <th>{t('desktop.compareDesktop')}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>CLI Toolkit (nc / tcpdump / nmap / netns)</td>
                <td className="mono">✓</td>
                <td className="mono">✓</td>
              </tr>
              <tr>
                <td>XFCE4 + TigerVNC / noVNC + xrdp (mstsc)</td>
                <td className="mono text-muted">—</td>
                <td className="mono">✓</td>
              </tr>
              <tr>
                <td>Non-root Wireshark + Firefox ESR</td>
                <td className="mono text-muted">—</td>
                <td className="mono">✓</td>
              </tr>
              <tr>
                <td>/home/ntsc Data Disk</td>
                <td>100% Preserved</td>
                <td>100% Preserved</td>
              </tr>
            </tbody>
          </table>
        </div>

        {notice && (
          <div className={`notice-banner ${notice.kind}`} style={{ marginBottom: 16 }}>
            <span>{notice.text}</span>
          </div>
        )}

        {upgradeProgress && (
          <div style={{ marginBottom: 16 }}>
            <div className="row-between" style={{ fontSize: 12, marginBottom: 6 }}>
              <span>{upgradeProgress.mirror_name || upgradeProgress.phase}</span>
              <span className="mono">
                {upgradePct}% · {formatBytes(upgradeProgress.downloaded_bytes)} /{' '}
                {formatBytes(upgradeProgress.total_bytes)}
              </span>
            </div>
            <div className="hairline-track">
              <div
                className="hairline-fill"
                style={{ width: `${upgradePct}%`, background: 'var(--accent-primary)' }}
              />
            </div>
          </div>
        )}

        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={handleUpgrade}
        >
          <ArrowUpCircle size={15} />
          {busy ? t('desktop.upgrading') : t('desktop.upgradeBtn')}
        </button>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {snapshot.runtime.accel === 'tcg' && (
        <div className="notice-banner warn">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={15} style={{ flexShrink: 0 }} />
            {t('desktop.tcgNotice')}
          </span>
        </div>
      )}

      <div className="workspace-frame">
        {/* Desktop Control Toolbar */}
        <div className="workspace-bar">
          <div className="btn-group">
            {!desktopActive ? (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={!running || busy}
                onClick={handleStartVnc}
              >
                <Play size={12} fill="currentColor" />
                {t('desktop.startDesktop')}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-sm btn-danger-outline"
                disabled={busy}
                onClick={handleStopDesktop}
              >
                <Square size={12} fill="currentColor" />
                {t('desktop.stopDesktop')}
              </button>
            )}

            <button
              type="button"
              className="btn btn-sm"
              disabled={!running || busy}
              onClick={handleOpenRdp}
            >
              <ExternalLink size={13} />
              {t('desktop.openRdp')}
            </button>
          </div>

          <div className="btn-group">
            <button
              type="button"
              className="btn btn-sm"
              disabled={!running}
              onClick={() => handleQuickLaunch('wireshark')}
            >
              <Waves size={13} />
              {t('desktop.launchWireshark')}
            </button>

            <button
              type="button"
              className="btn btn-sm"
              disabled={!running}
              onClick={() => handleQuickLaunch('firefox')}
            >
              <Globe size={13} />
              {t('desktop.launchFirefox')}
            </button>

            <button
              type="button"
              className={`btn btn-sm${scaleViewport ? ' btn-primary' : ''}`}
              onClick={() => setScaleViewport((v) => !v)}
            >
              <Maximize2 size={13} />
              {t('desktop.resizeFit')}
            </button>

            <button
              type="button"
              className={`btn btn-sm${showClipboard ? ' btn-primary' : ''}`}
              onClick={() => setShowClipboard((v) => !v)}
            >
              <Clipboard size={13} />
              {t('desktop.clipboardSync')}
            </button>

            <button
              type="button"
              className="btn btn-sm"
              onClick={() => canvasRef.current?.sendCtrlAltDel()}
            >
              <Keyboard size={13} />
              {t('desktop.sendCtrlAltDel')}
            </button>
          </div>
        </div>

        {showClipboard && (
          <div
            className="workspace-strip"
            style={{ display: 'flex', gap: 8, alignItems: 'center' }}
          >
            <input
              type="text"
              className="field-input"
              value={clipboardText}
              onChange={(e) => setClipboardText(e.target.value)}
              placeholder={t('desktop.clipboardPlaceholder')}
            />
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                canvasRef.current?.sendClipboard(clipboardText);
                setClipboardText('');
              }}
            >
              {t('desktop.sendClipboard')}
            </button>
          </div>
        )}

        {notice && (
          <div
            className="workspace-strip row-between"
            role="status"
            style={{
              color:
                notice.kind === 'error' ? 'var(--status-err-text)' : 'var(--status-ok-text)',
            }}
          >
            <span className="mono">{notice.text}</span>
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              onClick={() => setNotice(null)}
              aria-label={t('app.dismiss')}
            >
              <X size={12} />
            </button>
          </div>
        )}

        {/* Embedded noVNC Canvas */}
        <NoVncCanvas
          ref={canvasRef}
          wsUrl={novncUrl}
          connected={running && vncActive}
          scaleViewport={scaleViewport}
        />
      </div>
    </div>
  );
};
