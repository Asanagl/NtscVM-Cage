import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Radio, Square } from 'lucide-react';
import type { HealthSnapshot, PortForwardRule } from '../lib/types';

interface NetworkMapProps {
  running: boolean;
  rules: PortForwardRule[];
  health: HealthSnapshot | null;
  onToggleCapture: () => void;
  captureBusy?: boolean;
  onNavigatePorts?: () => void;
}

export const NetworkMap: React.FC<NetworkMapProps> = React.memo(
  ({ running, rules, health, onToggleCapture, captureBusy, onNavigatePorts }) => {
    const { t } = useTranslation();
    const activeRules = useMemo(() => rules.filter((r) => r.enabled), [rules]);
    const capturing = Boolean(health?.capture_active);

    return (
      <section aria-label={t('overview.topologyTitle')} className="card">
        <div className="row-between">
          <div>
            <h2 className="section-label" style={{ margin: 0 }}>
              {t('overview.topologyTitle')}
            </h2>
            <p className="section-desc" style={{ margin: '4px 0 0' }}>
              {t('overview.dnatExplain')}
            </p>
          </div>

          <button
            type="button"
            disabled={!running || captureBusy}
            onClick={onToggleCapture}
            className={`btn${capturing ? ' btn-danger-outline' : ''}`}
          >
            {capturing ? (
              <>
                <Square size={12} fill="currentColor" />
                {t('overview.captureStop')}
              </>
            ) : (
              <>
                <Radio size={13} />
                {t('overview.captureStart')}
              </>
            )}
          </button>
        </div>

        {/* Minimalist 3-Node Topology */}
        <div className="topo-grid">
          <div className="topo-node">
            <div className="topo-node-title">{t('overview.hostNode')}</div>
            <div className="topo-node-sub">{t('overview.hostRole')}</div>
            <div className="topo-kv mono">
              <div className="topo-kv-row">
                <span>IP</span>
                <span>127.0.0.1</span>
              </div>
              <div className="topo-kv-row">
                <span>QMP</span>
                <span>{running ? 'ACTIVE' : 'OFFLINE'}</span>
              </div>
            </div>
          </div>

          <div className="topo-link">
            <div className="topo-line" />
            <span className="mono">hostfwd</span>
          </div>

          <div className="topo-node">
            <div className="topo-node-title">{t('overview.slirpNode')}</div>
            <div className="topo-node-sub mono">10.0.2.0/24</div>
            <div className="topo-kv mono">
              <div className="topo-kv-row">
                <span>GW</span>
                <span>10.0.2.2</span>
              </div>
              <div className="topo-kv-row">
                <span>DNS</span>
                <span>10.0.2.3</span>
              </div>
            </div>
          </div>

          <div className={`topo-link${capturing ? ' capturing' : ''}`}>
            <div className="topo-line" />
            <span className="mono">{capturing ? 'PCAP ●' : 'virtio-net'}</span>
          </div>

          <div className="topo-node">
            <div className="topo-node-title">{t('overview.guestNode')}</div>
            <div className="topo-node-sub mono">{t('overview.guestIface')}</div>
            <div className="topo-kv mono">
              <div className="topo-kv-row">
                <span>Agent</span>
                <span>:7700 {running ? 'READY' : 'DOWN'}</span>
              </div>
              <div className="topo-kv-row">
                <span>MAC</span>
                <span>52:54:00:12:34:56</span>
              </div>
            </div>
          </div>
        </div>

        {/* Active DNAT Flows + Listening Ports */}
        <div className="two-col">
          <div>
            <div className="row-between" style={{ marginBottom: 10 }}>
              <span className="section-label" style={{ margin: 0 }}>
                {t('overview.activeFlows')}
              </span>
              {onNavigatePorts && (
                <button type="button" className="btn btn-sm" onClick={onNavigatePorts}>
                  {t('overview.managePorts')} →
                </button>
              )}
            </div>

            {activeRules.length === 0 ? (
              <p className="text-muted" style={{ fontSize: 12, margin: 0 }}>
                {t('overview.noFlows')}
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {activeRules.map((rule) => (
                  <div key={rule.id} className="flow-row mono">
                    <span>
                      <span className="proto blue" style={{ marginRight: 6 }}>
                        {rule.protocol}
                      </span>
                      {rule.bind_addr}:{rule.host_port}
                    </span>
                    <span className="text-muted">→</span>
                    <span>10.0.2.15:{rule.guest_port}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <div className="section-label" style={{ marginBottom: 10 }}>
              {t('overview.listeningPorts')}
            </div>

            {!running || !health || health.listening_ports.length === 0 ? (
              <span className="text-muted" style={{ fontSize: 12 }}>
                —
              </span>
            ) : (
              <div className="chip-wrap mono">
                {health.listening_ports.map((p) => (
                  <span key={`${p.protocol}-${p.port}`} className="port-chip">
                    <span className="proto">{p.protocol}</span>:{p.port}
                    <span className="text-muted">({p.process_name})</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
    );
  }
);

NetworkMap.displayName = 'NetworkMap';
