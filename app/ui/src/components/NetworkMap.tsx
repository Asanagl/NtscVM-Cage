import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowRightLeft,
  Monitor,
  Network,
  Radio,
  Router,
  Server,
  Square,
  Activity,
} from 'lucide-react';
import type { HealthSnapshot, PortForwardRule } from '../lib/types';
import { formatBps } from '../lib/ipc';

interface NetworkMapProps {
  running: boolean;
  rules: PortForwardRule[];
  health: HealthSnapshot | null;
  onToggleCapture: () => void;
  captureBusy?: boolean;
  onNavigatePorts?: () => void;
}

export const NetworkMap: React.FC<NetworkMapProps> = ({
  running,
  rules,
  health,
  onToggleCapture,
  captureBusy,
  onNavigatePorts,
}) => {
  const { t } = useTranslation();
  const activeRules = rules.filter((r) => r.enabled);
  const capturing = Boolean(health?.capture_active);

  return (
    <section
      aria-label={t('overview.topologyTitle')}
      className="rounded-xl border border-slate-800 bg-slate-900/80 p-5 shadow-lg"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-400">
            <Network className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              {t('overview.topologyTitle')}
            </h2>
            <p className="text-xs text-slate-400">
              {t('overview.slirpSubnet')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {running && health && (
            <div className="flex items-center gap-3 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-xs font-mono-code">
              <span className="flex items-center gap-1.5 text-emerald-400">
                <Activity className="h-3.5 w-3.5" />
                {t('overview.rxRate')}: {formatBps(health.rx_bps)}
              </span>
              <span className="text-slate-600">|</span>
              <span className="text-sky-400">
                {t('overview.txRate')}: {formatBps(health.tx_bps)}
              </span>
            </div>
          )}

          <button
            type="button"
            disabled={!running || captureBusy}
            onClick={onToggleCapture}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              capturing
                ? 'border border-rose-500/50 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30'
                : 'border border-cyan-500/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 disabled:cursor-not-allowed disabled:opacity-40'
            }`}
          >
            {capturing ? (
              <>
                <Square className="h-3.5 w-3.5 fill-current" />
                {t('overview.captureStop')}
              </>
            ) : (
              <>
                <Radio className="h-3.5 w-3.5" />
                {t('overview.captureStart')}
              </>
            )}
          </button>
        </div>
      </div>

      {/* 3-Node Interactive Topology Diagram */}
      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-11">
        {/* Node 1: Windows Host */}
        <div className="lg:col-span-3 rounded-xl border border-slate-700/80 bg-slate-950/90 p-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-500/15 text-blue-400">
              <Monitor className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-slate-100">
                {t('overview.hostNode')}
              </div>
              <div className="text-xs text-slate-400">{t('overview.hostRole')}</div>
            </div>
          </div>
          <div className="mt-3 space-y-1.5 text-xs font-mono-code">
            <div className="flex justify-between rounded bg-slate-900 px-2 py-1 text-slate-300">
              <span>Loopback</span>
              <span className="text-blue-300">127.0.0.1</span>
            </div>
            <div className="flex justify-between rounded bg-slate-900 px-2 py-1 text-slate-300">
              <span>QMP Control</span>
              <span className="text-emerald-400">{running ? 'ACTIVE' : 'OFFLINE'}</span>
            </div>
          </div>
        </div>

        {/* Link 1 */}
        <div className="lg:col-span-1 flex flex-col items-center justify-center py-1 text-cyan-400">
          <ArrowRightLeft className="h-5 w-5" />
          <span className="mt-1 text-[10px] font-mono-code text-slate-400">hostfwd</span>
        </div>

        {/* Node 2: QEMU SLIRP Router / NAT */}
        <div className="lg:col-span-3 rounded-xl border border-cyan-500/40 bg-gradient-to-b from-cyan-950/40 to-slate-950/95 p-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-cyan-500/20 text-cyan-300">
              <Router className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-cyan-100">
                {t('overview.slirpNode')}
              </div>
              <div className="text-xs font-mono-code text-cyan-300/90">
                {t('overview.slirpGateway')}
              </div>
            </div>
          </div>
          <div className="mt-3 space-y-1.5 text-xs font-mono-code">
            <div className="flex justify-between rounded bg-slate-900/90 px-2 py-1 text-slate-300">
              <span>Gateway</span>
              <span className="text-cyan-300">10.0.2.2</span>
            </div>
            <div className="flex justify-between rounded bg-slate-900/90 px-2 py-1 text-slate-300">
              <span>Virtual DNS</span>
              <span className="text-cyan-300">10.0.2.3</span>
            </div>
          </div>
        </div>

        {/* Link 2 */}
        <div className="lg:col-span-1 flex flex-col items-center justify-center py-1 text-emerald-400">
          <ArrowRightLeft className="h-5 w-5" />
          <span className="mt-1 text-[10px] font-mono-code text-slate-400">
            {capturing ? 'PCAP ●' : 'virtio-net'}
          </span>
        </div>

        {/* Node 3: Debian 13 Guest */}
        <div className="lg:col-span-3 rounded-xl border border-emerald-500/40 bg-slate-950/90 p-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
              <Server className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-slate-100">
                {t('overview.guestNode')}
              </div>
              <div className="text-xs font-mono-code text-emerald-300">
                {t('overview.guestIface')}
              </div>
            </div>
          </div>
          <div className="mt-3 space-y-1.5 text-xs font-mono-code">
            <div className="flex justify-between rounded bg-slate-900 px-2 py-1 text-slate-300">
              <span>MAC</span>
              <span className="text-slate-200">52:54:00:12:34:56</span>
            </div>
            <div className="flex justify-between rounded bg-slate-900 px-2 py-1 text-slate-300">
              <span>Agent</span>
              <span className={running ? 'text-emerald-400' : 'text-slate-500'}>
                :7700 {running ? 'READY' : 'DOWN'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Active DNAT Flows + Guest Listening Ports */}
      <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              {t('overview.activeFlows')}
            </span>
            {onNavigatePorts && (
              <button
                type="button"
                onClick={onNavigatePorts}
                className="text-xs text-cyan-400 hover:text-cyan-300"
              >
                + QMP hostfwd
              </button>
            )}
          </div>
          {activeRules.length === 0 ? (
            <p className="text-xs text-slate-500">{t('overview.noFlows')}</p>
          ) : (
            <div className="space-y-1.5">
              {activeRules.map((rule) => (
                <div
                  key={rule.id}
                  className="flex items-center justify-between rounded-md border border-slate-800/80 bg-slate-900/90 px-2.5 py-1.5 text-xs font-mono-code"
                >
                  <span className="text-slate-300">
                    <span className="mr-1.5 rounded bg-cyan-500/20 px-1 py-0.5 text-[10px] uppercase text-cyan-300">
                      {rule.protocol}
                    </span>
                    {rule.bind_addr}:{rule.host_port}
                  </span>
                  <span className="text-cyan-400">── DNAT ──▶</span>
                  <span className="text-emerald-300">
                    10.0.2.15:{rule.guest_port}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
            {t('overview.listeningPorts')}
          </div>
          {!running || !health || health.listening_ports.length === 0 ? (
            <p className="text-xs text-slate-500">—</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {health.listening_ports.map((p) => (
                <span
                  key={`${p.protocol}-${p.port}`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-900 px-2.5 py-1 text-xs font-mono-code text-slate-200"
                >
                  <span className="text-[10px] uppercase text-amber-400">{p.protocol}</span>
                  <span>:{p.port}</span>
                  <span className="text-slate-400">({p.process_name})</span>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      <p className="mt-3 text-xs text-slate-400">{t('overview.dnatExplain')}</p>
    </section>
  );
};
