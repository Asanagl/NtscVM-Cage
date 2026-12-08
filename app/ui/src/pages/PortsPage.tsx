import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowRight,
  Plus,
  Radar,
  ShieldAlert,
  Trash2,
  Zap,
} from 'lucide-react';
import { ipc, makePresetRule } from '../lib/ipc';
import type { AppSnapshot, DetectedPort, Protocol } from '../lib/types';

interface PortsPageProps {
  snapshot: AppSnapshot;
  onRefresh: () => Promise<void>;
}

export const PortsPage: React.FC<PortsPageProps> = ({ snapshot, onRefresh }) => {
  const { t } = useTranslation();
  const [modalOpen, setModalOpen] = useState(false);
  const [lanConfirmOpen, setLanConfirmOpen] = useState(false);

  const [name, setName] = useState('');
  const [protocol, setProtocol] = useState<Protocol>('tcp');
  const [bindAddr, setBindAddr] = useState<'127.0.0.1' | '0.0.0.0'>('127.0.0.1');
  const [hostPort, setHostPort] = useState(8080);
  const [guestPort, setGuestPort] = useState(80);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rules = snapshot.config.port_forwards;
  const listening = snapshot.health?.listening_ports ?? [];

  // Auto-discovered guest listening ports that aren't mapped yet
  const unmappedPorts = listening.filter(
    (lp) => !rules.some((r) => r.protocol === lp.protocol && r.guest_port === lp.port)
  );

  const commitRule = async (confirmLan: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await ipc.addPortForward(
        {
          name: name.trim() || `${protocol.toUpperCase()} ${hostPort}->${guestPort}`,
          protocol,
          bind_addr: bindAddr,
          host_port: hostPort,
          guest_port: guestPort,
          auto_detected: false,
          enabled: true,
        },
        confirmLan
      );
      await onRefresh();
      setModalOpen(false);
      setLanConfirmOpen(false);
      setName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (bindAddr === '0.0.0.0') {
      setLanConfirmOpen(true);
    } else {
      commitRule(false);
    }
  };

  const handleQuickPreset = async (preset: 'http' | 'https' | 'ssh' | 'netcat') => {
    setBusy(true);
    setError(null);
    try {
      await ipc.addPortForward(makePresetRule(preset));
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleMapDiscovered = async (port: DetectedPort) => {
    setBusy(true);
    setError(null);
    try {
      await ipc.addPortForward({
        name: `${port.process_name} (:${port.port})`,
        protocol: port.protocol,
        bind_addr: '127.0.0.1',
        host_port: port.port,
        guest_port: port.port,
        auto_detected: true,
        enabled: true,
      });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      await ipc.removePortForward(id);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5 pb-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-100">{t('ports.title')}</h1>
          <p className="mt-0.5 text-xs text-slate-400">{t('ports.subtitle')}</p>
        </div>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
        >
          <Plus className="h-4 w-4" />
          {t('ports.addRule')}
        </button>
      </div>

      {/* Auto-Discovered Guest Listening Ports Banner */}
      {unmappedPorts.length > 0 && (
        <section className="rounded-xl border border-amber-500/40 bg-amber-950/25 p-4">
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-amber-200">
            <Radar className="h-4 w-4 text-amber-400" />
            {t('ports.discoveredTitle')}
          </div>
          <p className="mb-3 text-xs text-amber-100/80">{t('ports.discoveredDesc')}</p>
          <div className="flex flex-wrap gap-2">
            {unmappedPorts.map((p) => (
              <div
                key={`${p.protocol}-${p.port}`}
                className="flex items-center gap-3 rounded-lg border border-amber-500/30 bg-slate-950/90 px-3 py-2 text-xs"
              >
                <span className="font-mono-code text-slate-200">
                  <span className="mr-1 uppercase text-amber-400">{p.protocol}</span>:{p.port}{' '}
                  <span className="text-slate-400">({p.process_name})</span>
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleMapDiscovered(p)}
                  className="rounded-md bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-amber-400"
                >
                  {t('ports.mapNow')}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Quick Presets */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-400">
          <Zap className="h-3.5 w-3.5 text-cyan-400" />
          {t('ports.presets')}:
        </span>
        {(
          [
            ['http', 'HTTP 8080→80'],
            ['https', 'HTTPS 8443→443'],
            ['ssh', 'SSH 2222→22'],
            ['netcat', 'Netcat 9000→9000'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            disabled={busy}
            onClick={() => handleQuickPreset(key)}
            className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-mono-code text-slate-300 hover:border-cyan-500/50 hover:text-cyan-200"
          >
            + {label}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Live QMP Rule Table */}
      <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/80">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 bg-slate-950/90 text-slate-400">
            <tr>
              <th className="px-4 py-3">{t('ports.tableName')}</th>
              <th className="px-4 py-3">{t('ports.tableProto')}</th>
              <th className="px-4 py-3">{t('ports.tableBind')}</th>
              <th className="px-4 py-3">{t('ports.tableHostPort')}</th>
              <th className="px-4 py-3" />
              <th className="px-4 py-3">{t('ports.tableGuestPort')}</th>
              <th className="px-4 py-3 text-right">{t('ports.tableActions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/80">
            {rules.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                  {t('ports.empty')}
                </td>
              </tr>
            ) : (
              rules.map((rule) => (
                <tr key={rule.id} className="hover:bg-slate-800/30">
                  <td className="px-4 py-3 font-medium text-slate-200">{rule.name}</td>
                  <td className="px-4 py-3">
                    <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono-code text-[11px] uppercase text-cyan-300">
                      {rule.protocol}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono-code">
                    <span
                      className={
                        rule.bind_addr === '0.0.0.0'
                          ? 'inline-flex items-center gap-1 text-amber-300'
                          : 'text-slate-300'
                      }
                    >
                      {rule.bind_addr === '0.0.0.0' && <ShieldAlert className="h-3.5 w-3.5" />}
                      {rule.bind_addr}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono-code text-slate-100">:{rule.host_port}</td>
                  <td className="px-2 py-3 text-cyan-400">
                    <ArrowRight className="h-3.5 w-3.5" />
                  </td>
                  <td className="px-4 py-3 font-mono-code text-emerald-300">
                    10.0.2.15:{rule.guest_port}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleRemove(rule.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20"
                    >
                      <Trash2 className="h-3 w-3" />
                      {t('ports.remove')}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Add Rule Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
        >
          <form
            onSubmit={handleSubmitForm}
            className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
          >
            <h2 className="text-base font-bold text-slate-100">{t('ports.modalTitle')}</h2>

            <div>
              <label className="mb-1 block text-xs text-slate-400">{t('ports.ruleName')}</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Nginx Lab"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs text-slate-400">{t('ports.ruleProto')}</label>
                <select
                  value={protocol}
                  onChange={(e) => setProtocol(e.target.value as Protocol)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                >
                  <option value="tcp">TCP</option>
                  <option value="udp">UDP</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs text-slate-400">{t('ports.ruleBind')}</label>
                <select
                  aria-label={t('ports.ruleBind')}
                  value={bindAddr}
                  onChange={(e) => setBindAddr(e.target.value as '127.0.0.1' | '0.0.0.0')}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                >
                  <option value="127.0.0.1">{t('ports.bindLocal')}</option>
                  <option value="0.0.0.0">{t('ports.bindLan')}</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs text-slate-400">{t('ports.hostPort')}</label>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={hostPort}
                  onChange={(e) => setHostPort(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono-code text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">{t('ports.guestPort')}</label>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={guestPort}
                  onChange={(e) => setGuestPort(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono-code text-slate-100"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs text-slate-300 hover:bg-slate-800"
              >
                {t('ports.cancel')}
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
              >
                {t('ports.confirmAdd')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 0.0.0.0 LAN Exposure Safety Confirmation Modal */}
      {lanConfirmOpen && (
        <div
          role="alertdialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-amber-500/50 bg-slate-900 p-6 shadow-2xl">
            <div className="flex items-center gap-2.5 text-amber-300">
              <AlertTriangle className="h-5 w-5" />
              <h3 className="text-base font-bold">{t('ports.lanWarnTitle')}</h3>
            </div>
            <p className="text-xs leading-relaxed text-slate-300">{t('ports.lanWarnBody')}</p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setLanConfirmOpen(false)}
                className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs text-slate-300 hover:bg-slate-800"
              >
                {t('ports.cancel')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => commitRule(true)}
                className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400"
              >
                {t('ports.lanWarnConfirm')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
