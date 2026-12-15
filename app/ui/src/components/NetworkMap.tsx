import React from 'react';
import { useTranslation } from 'react-i18next';
import { Activity, ArrowRight, Disc, Globe, Server } from 'lucide-react';
import type { HealthSnapshot, PortForwardRule } from '../lib/types';
import { formatBps } from '../lib/ipc';
import { DualSparkline } from './Sparkline';

interface NetworkMapProps {
  running: boolean;
  health: HealthSnapshot | null;
  portForwards: PortForwardRule[];
  rxHistory: number[];
  txHistory: number[];
  captureBusy: boolean;
  onToggleCapture: () => void;
  onNavigatePorts: () => void;
}

export const NetworkMap: React.FC<NetworkMapProps> = React.memo(
  ({
    running,
    health,
    portForwards,
    rxHistory,
    txHistory,
    captureBusy,
    onToggleCapture,
    onNavigatePorts,
  }) => {
    const { t } = useTranslation();
    const captureActive = Boolean(health?.capture_active);
    const activeRules = portForwards.filter((r) => r.enabled).length;
    const primaryNic = health?.primary_interface || 'auto';

    return (
      <section className="card">
        <div className="row-between" style={{ marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Activity size={16} style={{ color: 'var(--accent-blue)' }} />
            <h2 className="section-label" style={{ margin: 0 }}>{t('overview.topoTitle')}</h2>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {running && (
              <button
                type="button"
                className={`btn btn-sm ${captureActive ? 'btn-danger-outline' : ''}`}
                onClick={onToggleCapture}
                disabled={captureBusy}
              >
                <Disc size={13} />
                <span>
                  {captureActive ? t('overview.stopCapture') : t('overview.captureOff')}
                </span>
              </button>
            )}
            <button type="button" className="btn btn-sm btn-ghost" onClick={onNavigatePorts}>
              <span>{t('nav.ports')} ({activeRules})</span>
            </button>
          </div>
        </div>

        <div className="topo-grid">
          <div className="topo-node">
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 13 }}>
              <Globe size={15} style={{ color: 'var(--accent-blue)' }} />
              <span>{t('overview.topoHost')}</span>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 6 }}>
              127.0.0.1 &rarr; DNAT ({activeRules})
            </div>
          </div>

          <div className={`topo-link${captureActive ? ' capturing' : ''}`}>
            <ArrowRight size={15} />
            <div className="topo-line" />
          </div>

          <div className="topo-node">
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 13 }}>
              <Activity size={15} style={{ color: 'var(--status-ok)' }} />
              <span>{t('overview.topoSlirp')}</span>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 6 }}>
              {running && health
                ? `RX ${formatBps(health.rx_bps)} · TX ${formatBps(health.tx_bps)}`
                : '10.0.2.0/24'}
            </div>
            {running && rxHistory.length > 0 && (
              <div style={{ marginTop: 6 }}>
                <DualSparkline
                  primary={rxHistory}
                  secondary={txHistory}
                  primaryColor="var(--status-ok)"
                  secondaryColor="var(--accent-blue)"
                />
              </div>
            )}
          </div>

          <div className={`topo-link${captureActive ? ' capturing' : ''}`}>
            <ArrowRight size={15} />
            <div className="topo-line" />
          </div>

          <div className="topo-node">
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 13 }}>
              <Server size={15} style={{ color: 'var(--accent-blue)' }} />
              <span>{t('overview.topoGuest')}</span>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 6 }}>
              {primaryNic} &middot; 10.0.2.15
            </div>
          </div>
        </div>
      </section>
    );
  }
);

NetworkMap.displayName = 'NetworkMap';
