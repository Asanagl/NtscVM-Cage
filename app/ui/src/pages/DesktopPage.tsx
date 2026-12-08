import React, { useRef, useState } from 'react';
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
} from 'lucide-react';
import { NoVncCanvas, type NoVncCanvasHandle } from '../components/NoVncCanvas';
import { formatBytes, ipc } from '../lib/ipc';
import type { AppSnapshot, DownloadProgress } from '../lib/types';

interface DesktopPageProps {
  snapshot: AppSnapshot;
  onRefresh: () => Promise<void>;
}

export const DesktopPage: React.FC<DesktopPageProps> = ({ snapshot, onRefresh }) => {
  const { t } = useTranslation();
  const canvasRef = useRef<NoVncCanvasHandle | null>(null);

  const [scaleViewport, setScaleViewport] = useState(true);
  const [clipboardText, setClipboardText] = useState('');
  const [showClipboard, setShowClipboard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [upgradeProgress, setUpgradeProgress] = useState<DownloadProgress | null>(null);

  const isDesktopTier =
    snapshot.config.tier === 'desktop' || snapshot.runtime.tier === 'desktop';
  const running = snapshot.runtime.state === 'Running';
  const desktopActive = Boolean(snapshot.health?.desktop_running);
  const vncActive = Boolean(
    snapshot.health?.desktop_running && snapshot.health?.desktop_mode === 'vnc'
  );
  const novncUrl = ipc.getNoVncWsUrl(snapshot.runtime);

  const handleUpgrade = async () => {
    setBusy(true);
    setNotice(null);
    setUpgradeProgress(null);
    try {
      await ipc.upgradeToDesktop((p) => setUpgradeProgress(p));
      await onRefresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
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
      setNotice(err instanceof Error ? err.message : String(err));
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
      setNotice(err instanceof Error ? err.message : String(err));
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
      setNotice(`Launched RDP: ${cmd} (Login as user "ntsc" in xrdp dialog)`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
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
      setNotice(`Launched ${app} (as non-root user ntsc)`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  // Base Tier -> Seamless Upgrade CTA View
  if (!isDesktopTier) {
    return (
      <div className="mx-auto max-w-3xl space-y-5 py-4">
        <div className="rounded-2xl border border-cyan-500/30 bg-slate-900/90 p-6 shadow-xl">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
              <ArrowUpCircle className="h-6 w-6" />
            </div>
            <div className="space-y-2">
              <h1 className="text-lg font-bold text-slate-100">{t('desktop.upgradeTitle')}</h1>
              <p className="text-sm leading-relaxed text-slate-400">
                {t('desktop.upgradeDesc')}
              </p>
              <div className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-950/40 px-3 py-1.5 text-xs font-medium text-emerald-300">
                <ShieldCheck className="h-4 w-4" />
                {t('desktop.upgradeSafeNote')}
              </div>
            </div>
          </div>

          <div className="mt-6 overflow-hidden rounded-xl border border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 text-slate-400">
                <tr>
                  <th className="px-4 py-2.5">{t('desktop.compareFeature')}</th>
                  <th className="px-4 py-2.5">{t('desktop.compareBase')}</th>
                  <th className="px-4 py-2.5 text-cyan-300">{t('desktop.compareDesktop')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800 bg-slate-900/50 text-slate-300">
                <tr>
                  <td className="px-4 py-2">CLI Toolkit (nc / tcpdump / nmap / netns)</td>
                  <td className="px-4 py-2 text-emerald-400">✓</td>
                  <td className="px-4 py-2 text-emerald-400">✓</td>
                </tr>
                <tr>
                  <td className="px-4 py-2">XFCE4 + TigerVNC / noVNC + xrdp (mstsc)</td>
                  <td className="px-4 py-2 text-slate-500">—</td>
                  <td className="px-4 py-2 text-emerald-400">✓</td>
                </tr>
                <tr>
                  <td className="px-4 py-2">Non-root Wireshark + Firefox ESR</td>
                  <td className="px-4 py-2 text-slate-500">—</td>
                  <td className="px-4 py-2 text-emerald-400">✓</td>
                </tr>
                <tr>
                  <td className="px-4 py-2">/home/ntsc Data Disk</td>
                  <td className="px-4 py-2 text-emerald-400">Preserved</td>
                  <td className="px-4 py-2 text-emerald-400">100% Preserved</td>
                </tr>
              </tbody>
            </table>
          </div>

          {notice && (
            <div className="mt-4 rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
              {notice}
            </div>
          )}

          {upgradeProgress && (
            <div className="mt-4 space-y-1.5 rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs">
              <div className="flex justify-between text-slate-300">
                <span>{upgradeProgress.mirror_name || upgradeProgress.phase}</span>
                <span className="font-mono-code text-cyan-300">
                  {formatBytes(upgradeProgress.downloaded_bytes)} /{' '}
                  {formatBytes(upgradeProgress.total_bytes)}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-cyan-400 transition-all"
                  style={{
                    width: `${
                      upgradeProgress.total_bytes > 0
                        ? Math.min(
                            100,
                            Math.round(
                              (upgradeProgress.downloaded_bytes /
                                upgradeProgress.total_bytes) *
                                100
                            )
                          )
                        : 0
                    }%`,
                  }}
                />
              </div>
            </div>
          )}

          <div className="mt-6">
            <button
              type="button"
              disabled={busy}
              onClick={handleUpgrade}
              className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
            >
              <ArrowUpCircle className="h-4 w-4" />
              {busy ? t('desktop.upgrading') : t('desktop.upgradeBtn')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100vh-5rem)] flex-col gap-3">
      {snapshot.runtime.accel === 'tcg' && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-950/30 px-3.5 py-2 text-xs text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
          {t('desktop.tcgNotice')}
        </div>
      )}

      {/* Desktop Control Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          {!desktopActive ? (
            <button
              type="button"
              disabled={!running || busy}
              onClick={handleStartVnc}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              {t('desktop.startDesktop')}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={handleStopDesktop}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/25"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              {t('desktop.stopDesktop')}
            </button>
          )}

          <button
            type="button"
            disabled={!running || busy}
            onClick={handleOpenRdp}
            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-40"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            {t('desktop.openRdp')}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={!running}
            onClick={() => handleQuickLaunch('wireshark')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-sky-300 hover:bg-slate-800 disabled:opacity-40"
          >
            <Waves className="h-3.5 w-3.5" />
            {t('desktop.launchWireshark')}
          </button>

          <button
            type="button"
            disabled={!running}
            onClick={() => handleQuickLaunch('firefox')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-orange-300 hover:bg-slate-800 disabled:opacity-40"
          >
            <Globe className="h-3.5 w-3.5" />
            {t('desktop.launchFirefox')}
          </button>

          <button
            type="button"
            onClick={() => setScaleViewport((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs ${
              scaleViewport
                ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                : 'border-slate-700 bg-slate-950 text-slate-300'
            }`}
          >
            <Maximize2 className="h-3.5 w-3.5" />
            {t('desktop.resizeFit')}
          </button>

          <button
            type="button"
            onClick={() => setShowClipboard((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
          >
            <Clipboard className="h-3.5 w-3.5" />
            {t('desktop.clipboardSync')}
          </button>

          <button
            type="button"
            onClick={() => canvasRef.current?.sendCtrlAltDel()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
          >
            <Keyboard className="h-3.5 w-3.5" />
            {t('desktop.sendCtrlAltDel')}
          </button>
        </div>
      </div>

      {showClipboard && (
        <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 p-2.5">
          <input
            type="text"
            value={clipboardText}
            onChange={(e) => setClipboardText(e.target.value)}
            placeholder={t('desktop.clipboardPlaceholder')}
            className="flex-1 rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => {
              canvasRef.current?.sendClipboard(clipboardText);
              setClipboardText('');
            }}
            className="rounded-md bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
          >
            {t('desktop.sendClipboard')}
          </button>
        </div>
      )}

      {notice && (
        <div className="rounded-lg border border-cyan-500/30 bg-cyan-950/40 px-3 py-1.5 text-xs text-cyan-200">
          {notice}
        </div>
      )}

      {/* Embedded noVNC Canvas */}
      <div className="min-h-0 flex-1">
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
