import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Clock,
  Cpu,
  HardDrive,
  MemoryStick,
  Play,
  RotateCcw,
  RefreshCw,
  Square,
} from 'lucide-react';
import { NetworkMap } from '../components/NetworkMap';
import { formatUptime, ipc } from '../lib/ipc';
import type { AppSnapshot } from '../lib/types';

interface OverviewPageProps {
  snapshot: AppSnapshot;
  onRefresh: () => Promise<void>;
  onNavigatePorts: () => void;
}

export const OverviewPage: React.FC<OverviewPageProps> = ({
  snapshot,
  onRefresh,
  onNavigatePorts,
}) => {
  const { t } = useTranslation();
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const running = snapshot.runtime.state === 'Running';
  const health = snapshot.health;

  const runAction = async (key: string, fn: () => Promise<unknown>, msg?: string) => {
    setBusyAction(key);
    setBanner(null);
    try {
      await fn();
      await onRefresh();
      if (msg) setBanner(msg);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleCapture = async () => {
    if (health?.capture_active) {
      await runAction(
        'capture',
        async () => {
          const res = await ipc.stopCapture();
          setBanner(`Saved capture: ${res.file}`);
        }
      );
    } else {
      await runAction('capture', () => ipc.startCapture());
    }
  };

  const ramPct =
    health && health.ram_total_mb > 0
      ? Math.round((health.ram_used_mb / health.ram_total_mb) * 100)
      : 0;
  const diskPct =
    health && health.disk_total_gb > 0
      ? Math.round((health.disk_used_gb / health.disk_total_gb) * 100)
      : 0;

  return (
    <div className="space-y-5 pb-6">
      {/* Header + Power Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-100">{t('overview.title')}</h1>
          <p className="mt-0.5 text-xs text-slate-400">{t('overview.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={running || busyAction !== null}
            onClick={() => runAction('start', () => ipc.startVm())}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            {t('overview.start')}
          </button>

          <button
            type="button"
            disabled={!running || busyAction !== null}
            onClick={() => runAction('stop', () => ipc.stopVm())}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Square className="h-3.5 w-3.5 fill-current" />
            {t('overview.stop')}
          </button>

          <button
            type="button"
            disabled={!running || busyAction !== null}
            onClick={() => runAction('restart', () => ipc.restartVm())}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-40"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t('overview.restart')}
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => {
              if (window.confirm(t('overview.resetConfirm'))) {
                runAction('reset', () => ipc.resetSystem());
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-200 hover:bg-amber-500/20 disabled:opacity-40"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {t('overview.resetSystem')}
          </button>
        </div>
      </div>

      {banner && (
        <div className="rounded-lg border border-cyan-500/30 bg-cyan-950/40 px-3.5 py-2 text-xs text-cyan-200">
          {banner}
        </div>
      )}

      {/* Live CPU / RAM / Disk / Uptime Gauges */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{t('overview.cpuUsage')}</span>
            <Cpu className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono-code text-slate-100">
            {running && health ? `${health.cpu_percent.toFixed(1)}%` : '—'}
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-cyan-400 transition-all"
              style={{ width: `${running && health ? Math.min(100, health.cpu_percent) : 0}%` }}
            />
          </div>
          <div className="mt-1.5 text-[11px] text-slate-500">
            {snapshot.config.vcpus} vCPU · {snapshot.runtime.accel.toUpperCase()}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{t('overview.ramUsage')}</span>
            <MemoryStick className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono-code text-slate-100">
            {running && health ? `${health.ram_used_mb} MiB` : '—'}
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-emerald-400 transition-all"
              style={{ width: `${running ? ramPct : 0}%` }}
            />
          </div>
          <div className="mt-1.5 text-[11px] text-slate-500">
            / {snapshot.config.memory_mb} MiB ({ramPct}%)
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{t('overview.diskUsage')}</span>
            <HardDrive className="h-4 w-4 text-violet-400" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono-code text-slate-100">
            {running && health ? `${health.disk_used_gb.toFixed(1)} GB` : '—'}
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-violet-400 transition-all"
              style={{ width: `${running ? diskPct : 0}%` }}
            />
          </div>
          <div className="mt-1.5 text-[11px] text-slate-500">
            system.qcow2 (32 GB) + home.qcow2 (32 GB)
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{t('overview.uptime')}</span>
            <Clock className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono-code text-slate-100">
            {running && health ? formatUptime(health.uptime_secs) : '—'}
          </div>
          <div className="mt-3 text-[11px] text-slate-400">
            Tier:{' '}
            <span className="font-semibold text-slate-200">
              {snapshot.runtime.tier === 'desktop'
                ? t('status.desktopTier')
                : t('status.baseTier')}
            </span>
          </div>
        </div>
      </div>

      {/* Live Network Topology Map */}
      <NetworkMap
        running={running}
        rules={snapshot.config.port_forwards}
        health={health}
        onToggleCapture={handleToggleCapture}
        captureBusy={busyAction === 'capture'}
        onNavigatePorts={onNavigatePorts}
      />
    </div>
  );
};
