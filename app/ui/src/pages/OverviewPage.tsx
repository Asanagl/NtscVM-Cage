import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Play, RefreshCw, RotateCcw, Square, X } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { HostFootprintCard } from '../components/HostFootprintCard';
import { NetworkMap } from '../components/NetworkMap';
import { statusDotClass } from '../components/Sidebar';
import { DualSparkline, Sparkline } from '../components/Sparkline';
import { useTelemetryHistory } from '../hooks/useTelemetryHistory';
import { formatBps, formatBytes, formatUptime, ipc } from '../lib/ipc';
import type { AppSnapshot } from '../lib/types';

interface OverviewPageProps {
  snapshot: AppSnapshot;
  onRefresh: () => Promise<void>;
  onNavigatePorts: () => void;
}

interface BannerState {
  kind: 'ok' | 'error';
  text: string;
}

export const OverviewPage: React.FC<OverviewPageProps> = ({
  snapshot,
  onRefresh,
  onNavigatePorts,
}) => {
  const { t } = useTranslation();
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<BannerState | null>(null);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);

  const vmState = snapshot.runtime.state;
  const running = vmState === 'Running';
  const isError = vmState === 'Error';
  const health = snapshot.health;

  const history = useTelemetryHistory(health, running);

  const { cpuSeries, ramSeries, rxSeries, txSeries } = useMemo(() => {
    const cpu = history.map((s) => s.cpu);
    const ram = history.map((s) => s.ramMb);
    const rx = history.map((s) => s.rxBps / 1024);
    const tx = history.map((s) => s.txBps / 1024);
    return { cpuSeries: cpu, ramSeries: ram, rxSeries: rx, txSeries: tx };
  }, [history]);

  const runAction = useCallback(
    async (key: string, fn: () => Promise<string | void>) => {
      setBusyAction(key);
      try {
        const message = await fn();
        await onRefresh();
        if (message) {
          setBanner({ kind: 'ok', text: message });
        } else {
          setBanner(null);
        }
      } catch (err) {
        setBanner({
          kind: 'error',
          text: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setBusyAction(null);
      }
    },
    [onRefresh]
  );

  const handleToggleCapture = useCallback(() => {
    if (health?.capture_active) {
      void runAction('capture', async () => {
        const res = await ipc.stopCapture();
        return `${t('overview.captureSaved')}: ${res.file}`;
      });
    } else {
      void runAction('capture', async () => {
        await ipc.startCapture();
      });
    }
  }, [health?.capture_active, runAction, t]);

  const handleConfirmReset = useCallback(() => {
    setResetDialogOpen(false);
    void runAction('reset', async () => {
      await ipc.resetSystem();
      return t('overview.resetDone');
    });
  }, [runAction, t]);

  const ramTotalMb =
    health && health.ram_total_mb > 0 ? health.ram_total_mb : snapshot.config.memory_mb;
  const ramPct =
    running && health && ramTotalMb > 0
      ? Math.min(100, Math.round((health.ram_used_mb / ramTotalMb) * 100))
      : 0;

  const diskTotalGb = health && health.disk_total_gb > 0 ? health.disk_total_gb : null;
  const diskPct =
    running && health && diskTotalGb
      ? Math.min(100, Math.round((health.disk_used_gb / diskTotalGb) * 100))
      : 0;

  const heroTitle = running
    ? t('overview.heroRunning')
    : isError
    ? t('overview.heroError')
    : vmState === 'Stopped' || vmState === 'Uninitialized'
    ? t('overview.heroStopped')
    : t(`status.${vmState}`);

  const tierLabel =
    snapshot.runtime.tier === 'desktop' ? t('status.desktopTier') : t('status.baseTier');
  const uptimeText = running && health ? formatUptime(health.uptime_secs) : '—';
  const dotClass = statusDotClass(vmState);

  return (
    <div className="section-gap">
      {/* Page Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('overview.title')}</h1>
          <p className="page-subtitle">{t('overview.subtitle')}</p>
        </div>
      </div>

      {/* Action / Capture Banner */}
      {banner && (
        <div className={`notice-banner ${banner.kind}`} role="status">
          <span>{banner.text}</span>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setBanner(null)}
            aria-label={t('app.dismiss')}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Runtime Error Banner */}
      {isError && snapshot.runtime.error_message && (
        <div className="notice-banner error" role="alert">
          <span>{snapshot.runtime.error_message}</span>
        </div>
      )}

      {/* Hero VM State & Power Strip */}
      <section className="card hero-strip">
        <div className="hero-meta">
          <div className="hero-state-row">
            <span className={`status-dot ${dotClass}`} />
            <span className="hero-state-title">{heroTitle}</span>
            <span className="tag-subtle">{tierLabel}</span>
          </div>
          <div className="hero-specs mono">
            {snapshot.config.vcpus} vCPU · {snapshot.config.memory_mb} MiB ·{' '}
            {snapshot.runtime.accel.toUpperCase()} · {t('overview.uptime')} {uptimeText}
            {running && snapshot.runtime.qemu_pid ? ` · PID ${snapshot.runtime.qemu_pid}` : ''}
          </div>
        </div>

        <div className="btn-group">
          <button
            type="button"
            className="btn btn-primary"
            disabled={running || busyAction !== null}
            onClick={() => runAction('start', () => ipc.startVm().then(() => undefined))}
          >
            <Play size={13} fill="currentColor" />
            {t('overview.start')}
          </button>

          <button
            type="button"
            className="btn"
            disabled={!running || busyAction !== null}
            onClick={() => runAction('stop', () => ipc.stopVm().then(() => undefined))}
          >
            <Square size={12} fill="currentColor" />
            {t('overview.stop')}
          </button>

          <button
            type="button"
            className="btn"
            disabled={!running || busyAction !== null}
            onClick={() => runAction('restart', () => ipc.restartVm().then(() => undefined))}
          >
            <RefreshCw size={13} />
            {t('overview.restart')}
          </button>

          <button
            type="button"
            className="btn btn-danger-outline"
            disabled={busyAction !== null}
            onClick={() => setResetDialogOpen(true)}
          >
            <RotateCcw size={13} />
            {t('overview.resetSystem')}
          </button>
        </div>
      </section>

      {/* Guest Telemetry 4-up Grid */}
      <div>
        <h2 className="section-label">{t('overview.vmMetrics')}</h2>
        <div className="metrics-grid">
          {/* VM CPU */}
          <div className="card metric-card">
            <div>
              <div className="metric-top">
                <span>{t('overview.cpuUsage')}</span>
                <span className="mono">{snapshot.config.vcpus} vCPU</span>
              </div>
              <div className="metric-value mono">
                {running && health ? `${health.cpu_percent.toFixed(1)}%` : '—'}
              </div>
              <div className="metric-sub">{snapshot.runtime.accel.toUpperCase()}</div>
            </div>
            <div>
              <Sparkline
                values={running ? cpuSeries : [0, 0]}
                maxVal={100}
                color="var(--accent-blue)"
              />
              <div className="hairline-track" style={{ marginTop: 8 }}>
                <div
                  className="hairline-fill"
                  style={{
                    width: `${running && health ? Math.min(100, health.cpu_percent) : 0}%`,
                    background: 'var(--accent-blue)',
                  }}
                />
              </div>
            </div>
          </div>

          {/* VM RAM */}
          <div className="card metric-card">
            <div>
              <div className="metric-top">
                <span>{t('overview.ramUsage')}</span>
                <span className="mono">{ramPct}%</span>
              </div>
              <div className="metric-value mono">
                {running && health ? `${health.ram_used_mb} MiB` : '—'}
              </div>
              <div className="metric-sub mono">/ {ramTotalMb} MiB</div>
            </div>
            <div>
              <Sparkline
                values={running ? ramSeries : [0, 0]}
                maxVal={ramTotalMb}
                color="var(--status-ok)"
              />
              <div className="hairline-track" style={{ marginTop: 8 }}>
                <div
                  className="hairline-fill"
                  style={{ width: `${ramPct}%`, background: 'var(--status-ok)' }}
                />
              </div>
            </div>
          </div>

          {/* VM Disk */}
          <div className="card metric-card">
            <div>
              <div className="metric-top">
                <span>{t('overview.diskUsage')}</span>
                <span className="mono">{diskPct}%</span>
              </div>
              <div className="metric-value mono">
                {running && health ? `${health.disk_used_gb.toFixed(1)} GB` : '—'}
              </div>
              <div className="metric-sub mono">
                {diskTotalGb ? `/ ${diskTotalGb.toFixed(0)} GB` : '—'}
              </div>
            </div>
            <div>
              <div className="metric-sub" style={{ marginBottom: 10 }}>
                {t('overview.dualDiskNote')}
              </div>
              <div className="hairline-track">
                <div
                  className="hairline-fill"
                  style={{ width: `${diskPct}%`, background: 'var(--accent-violet)' }}
                />
              </div>
            </div>
          </div>

          {/* Network Throughput */}
          <div className="card metric-card">
            <div>
              <div className="metric-top">
                <span>{t('overview.netThroughput')}</span>
                <span className="mono">eth0</span>
              </div>
              <div className="metric-value compact mono">
                {running && health ? (
                  <>
                    <div>↓ {formatBps(health.rx_bps)}</div>
                    <div className="text-secondary" style={{ fontSize: 14 }}>
                      ↑ {formatBps(health.tx_bps)}
                    </div>
                  </>
                ) : (
                  '—'
                )}
              </div>
              <div className="metric-sub mono">
                {running && health ? `RX ${formatBytes(health.rx_bytes)}` : '—'}
              </div>
            </div>
            <DualSparkline
              primary={running ? rxSeries : [0, 0]}
              secondary={running ? txSeries : [0, 0]}
              primaryColor="var(--accent-cyan)"
              secondaryColor="var(--text-muted)"
            />
          </div>
        </div>
      </div>

      {/* Windows Host Resource Comparison */}
      <HostFootprintCard host={snapshot.host} />

      {/* Live Network Topology */}
      <NetworkMap
        running={running}
        rules={snapshot.config.port_forwards}
        health={health}
        onToggleCapture={handleToggleCapture}
        captureBusy={busyAction === 'capture'}
        onNavigatePorts={onNavigatePorts}
      />

      {/* Custom Reset System Confirm Dialog */}
      <ConfirmDialog
        open={resetDialogOpen}
        title={t('overview.resetTitle')}
        description={t('overview.resetConfirm')}
        confirmLabel={t('overview.resetSystem')}
        cancelLabel={t('ports.cancel')}
        tone="danger"
        busy={busyAction === 'reset'}
        onConfirm={handleConfirmReset}
        onCancel={() => setResetDialogOpen(false)}
      />
    </div>
  );
};
