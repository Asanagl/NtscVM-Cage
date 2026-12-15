import React from 'react';
import { useTranslation } from 'react-i18next';
import type { HostMetrics } from '../lib/types';

interface HostFootprintCardProps {
  host: HostMetrics | null | undefined;
}

/**
 * Windows host resource comparison panel: stacked hairline bars separating
 * QEMU's footprint from the rest of the host OS for both CPU and RAM.
 */
export const HostFootprintCard: React.FC<HostFootprintCardProps> = React.memo(({ host }) => {
  const { t } = useTranslation();

  if (!host) return null;

  const totalCpu = Math.min(100, Math.max(0, host.cpu_total_percent));
  const qemuCpu = Math.min(totalCpu, Math.max(0, host.qemu_cpu_percent));
  const otherCpu = Math.max(0, totalCpu - qemuCpu);

  const totalCpuRatio = Math.max(0, Math.min(1, totalCpu / 100));
  const qemuCpuRatio = Math.max(0, Math.min(totalCpuRatio, qemuCpu / 100));

  const ramTotalMb = Math.max(1, host.ram_total_mb);
  const ramUsedMb = Math.min(ramTotalMb, Math.max(0, host.ram_used_mb));
  const qemuRamMb = Math.min(ramUsedMb, Math.max(0, host.qemu_ram_mb));
  const otherRamMb = Math.max(0, ramUsedMb - qemuRamMb);

  const ramTotalGb = ramTotalMb / 1024;
  const ramUsedGb = ramUsedMb / 1024;
  const qemuRamGb = qemuRamMb / 1024;
  const otherRamGb = otherRamMb / 1024;

  const hostRamPct = Math.round((ramUsedMb / ramTotalMb) * 100);
  const totalRamRatio = Math.max(0, Math.min(1, ramUsedMb / ramTotalMb));
  const qemuRamRatio = Math.max(0, Math.min(totalRamRatio, qemuRamMb / ramTotalMb));

  const loadBadge =
    totalCpu > 75 || hostRamPct > 80
      ? { cls: 'tag-warn', text: t('overview.loadHigh') }
      : totalCpu > 50 || hostRamPct > 60
      ? { cls: 'tag-subtle', text: t('overview.loadMid') }
      : { cls: 'tag-ok', text: t('overview.loadLight') };

  return (
    <section className="card" aria-label={t('overview.hostTitle')}>
      <div className="row-between" style={{ marginBottom: 20 }}>
        <h2 className="section-label" style={{ margin: 0 }}>
          {t('overview.hostTitle')}
        </h2>
        <span className={`tag-subtle ${loadBadge.cls}`}>{loadBadge.text}</span>
      </div>

      <div className="host-grid">
        {/* Host Total CPU */}
        <div className="host-col">
          <div className="host-head">
            <span className="host-head-label">
              {t('overview.hostCpu')} ({host.logical_cores} {t('overview.threads')})
            </span>
            <span className="host-val mono">{totalCpu.toFixed(1)}%</span>
          </div>
          <div className="hairline-track thick stacked" role="presentation">
            <div
              className="hairline-layer"
              style={{
                transform: `scaleX(${totalCpuRatio.toFixed(4)})`,
                background: 'var(--track-host-other)',
              }}
            />
            <div
              className="hairline-layer"
              style={{
                transform: `scaleX(${qemuCpuRatio.toFixed(4)})`,
                background: 'var(--accent-blue)',
              }}
            />
          </div>
          <div className="host-legend mono">
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: 'var(--accent-blue)' }} />
              {t('overview.qemuShare')}: {qemuCpu.toFixed(1)}%
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: 'var(--track-host-other)' }} />
              {t('overview.otherShare')}: {otherCpu.toFixed(1)}%
            </span>
          </div>
        </div>

        {/* Host Total RAM */}
        <div className="host-col">
          <div className="host-head">
            <span className="host-head-label">
              {t('overview.hostRam')} ({ramTotalGb.toFixed(0)} GB)
            </span>
            <span className="host-val mono">
              {ramUsedGb.toFixed(1)} GB ({hostRamPct}%)
            </span>
          </div>
          <div className="hairline-track thick stacked" role="presentation">
            <div
              className="hairline-layer"
              style={{
                transform: `scaleX(${totalRamRatio.toFixed(4)})`,
                background: 'var(--track-host-other)',
              }}
            />
            <div
              className="hairline-layer"
              style={{
                transform: `scaleX(${qemuRamRatio.toFixed(4)})`,
                background: 'var(--status-ok)',
              }}
            />
          </div>
          <div className="host-legend mono">
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: 'var(--status-ok)' }} />
              {t('overview.qemuShare')}: {qemuRamGb.toFixed(2)} GB
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: 'var(--track-host-other)' }} />
              {t('overview.otherShare')}: {otherRamGb.toFixed(1)} GB
            </span>
          </div>
        </div>
      </div>
    </section>
  );
});

HostFootprintCard.displayName = 'HostFootprintCard';
