import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, ShieldAlert, Trash2, X } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { isValidPort } from '../lib/encoding';
import { ipc, makePresetRule } from '../lib/ipc';
import type { AppSnapshot, DetectedPort, Protocol } from '../lib/types';

interface PortsPageProps {
  snapshot: AppSnapshot;
  onRefresh: () => Promise<void>;
}

const PRESETS: readonly ['http' | 'https' | 'ssh' | 'netcat', string][] = [
  ['http', 'HTTP 8080→80'],
  ['https', 'HTTPS 8443→443'],
  ['ssh', 'SSH 2222→22'],
  ['netcat', 'Netcat 9000→9000'],
];

function parseStrictPort(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const num = Number(trimmed);
  return isValidPort(num) ? num : null;
}

export const PortsPage: React.FC<PortsPageProps> = ({ snapshot, onRefresh }) => {
  const { t } = useTranslation();
  const [modalOpen, setModalOpen] = useState(false);
  const [lanConfirmOpen, setLanConfirmOpen] = useState(false);

  const [name, setName] = useState('');
  const [protocol, setProtocol] = useState<Protocol>('tcp');
  const [bindAddr, setBindAddr] = useState<'127.0.0.1' | '0.0.0.0'>('127.0.0.1');
  const [hostPortStr, setHostPortStr] = useState('8080');
  const [guestPortStr, setGuestPortStr] = useState('80');
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nameId = useId();
  const protoId = useId();
  const bindId = useId();
  const hostPortId = useId();
  const guestPortId = useId();

  const rules = snapshot.config.port_forwards;
  const running = snapshot.runtime.state === 'Running';
  const listening = snapshot.health?.listening_ports;

  const unmappedPorts = useMemo(() => {
    if (!running || !listening) return [];
    return listening.filter(
      (lp) => !rules.some((r) => r.protocol === lp.protocol && r.guest_port === lp.port)
    );
  }, [running, listening, rules]);

  useEffect(() => {
    if (!modalOpen || lanConfirmOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        setModalOpen(false);
        setFormError(null);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [modalOpen, lanConfirmOpen, busy]);

  const commitRule = useCallback(
    async (confirmLan: boolean) => {
      const hostPort = parseStrictPort(hostPortStr);
      const guestPort = parseStrictPort(guestPortStr);
      if (hostPort === null || guestPort === null) {
        setFormError(t('ports.invalidPort'));
        setLanConfirmOpen(false);
        return;
      }

      setBusy(true);
      setError(null);
      setFormError(null);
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
    },
    [bindAddr, guestPortStr, hostPortStr, name, onRefresh, protocol, t]
  );

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    const hostPort = parseStrictPort(hostPortStr);
    const guestPort = parseStrictPort(guestPortStr);
    if (hostPort === null || guestPort === null) {
      setFormError(t('ports.invalidPort'));
      return;
    }
    setFormError(null);
    if (bindAddr === '0.0.0.0') {
      setLanConfirmOpen(true);
    } else {
      void commitRule(false);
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
    <div className="section-gap">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('ports.title')}</h1>
          <p className="page-subtitle">{t('ports.subtitle')}</p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            setFormError(null);
            setModalOpen(true);
          }}
        >
          <Plus size={14} />
          {t('ports.addRule')}
        </button>
      </div>

      {/* Auto-Discovered Unmapped Guest Listening Ports */}
      {unmappedPorts.length > 0 && (
        <section className="card card-compact">
          <div className="section-label">{t('ports.discoveredTitle')}</div>
          <p className="section-desc">{t('ports.discoveredDesc')}</p>
          <div className="chip-wrap">
            {unmappedPorts.map((p) => (
              <div key={`${p.protocol}-${p.port}`} className="port-chip mono">
                <span className="proto">{p.protocol}</span>
                <span>
                  :{p.port} ({p.process_name})
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleMapDiscovered(p)}
                  className="btn btn-xs btn-primary"
                >
                  {t('ports.mapNow')}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Quick Presets */}
      <div className="btn-group">
        <span className="text-muted" style={{ fontSize: 12 }}>
          {t('ports.presets')}:
        </span>
        {PRESETS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            disabled={busy}
            onClick={() => handleQuickPreset(key)}
            className="btn btn-sm mono"
          >
            + {label}
          </button>
        ))}
      </div>

      {error && (
        <div className="notice-banner error" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setError(null)}
            aria-label={t('app.dismiss')}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Live QMP Rule Table + Mobile Stacked Cards */}
      <div className="card table-card">
        <table className="clean-table responsive">
          <thead>
            <tr>
              <th>{t('ports.tableName')}</th>
              <th>{t('ports.tableProto')}</th>
              <th>{t('ports.tableBind')}</th>
              <th>{t('ports.tableHostPort')}</th>
              <th>{t('ports.tableGuestPort')}</th>
              <th style={{ textAlign: 'right' }}>{t('ports.tableActions')}</th>
            </tr>
          </thead>
          <tbody>
            {rules.length === 0 ? (
              <tr>
                <td
                  colSpan={6}
                  className="text-muted"
                  style={{ textAlign: 'center', padding: 32 }}
                >
                  {t('ports.empty')}
                </td>
              </tr>
            ) : (
              rules.map((rule) => (
                <tr key={rule.id}>
                  <td style={{ fontWeight: 500 }}>{rule.name}</td>
                  <td className="mono" style={{ textTransform: 'uppercase' }}>
                    {rule.protocol}
                  </td>
                  <td
                    className="mono"
                    style={
                      rule.bind_addr === '0.0.0.0'
                        ? { color: 'var(--status-warn-text)' }
                        : undefined
                    }
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      {rule.bind_addr === '0.0.0.0' && <ShieldAlert size={13} />}
                      {rule.bind_addr}
                    </span>
                  </td>
                  <td className="mono">:{rule.host_port}</td>
                  <td className="mono">10.0.2.15:{rule.guest_port}</td>
                  <td style={{ textAlign: 'right' }}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleRemove(rule.id)}
                      className="btn btn-sm btn-danger-outline"
                    >
                      <Trash2 size={12} />
                      {t('ports.remove')}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        <div className="mobile-cards-list">
          {rules.length === 0 ? (
            <div className="text-muted" style={{ textAlign: 'center', padding: 20 }}>
              {t('ports.empty')}
            </div>
          ) : (
            rules.map((rule) => (
              <div key={rule.id} className="flow-row stacked">
                <div className="row-between">
                  <strong>{rule.name}</strong>
                  <span className="tag-subtle mono">{rule.protocol.toUpperCase()}</span>
                </div>
                <div className="mono text-secondary">
                  {rule.bind_addr}:{rule.host_port} → 10.0.2.15:{rule.guest_port}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleRemove(rule.id)}
                    className="btn btn-sm btn-danger-outline"
                  >
                    <Trash2 size={12} />
                    {t('ports.remove')}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Add Rule Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-port-modal-title"
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) {
              setModalOpen(false);
              setFormError(null);
            }
          }}
        >
          <form onSubmit={handleSubmitForm} noValidate className="modal-panel">
            <h2 id="add-port-modal-title" className="modal-title" style={{ marginBottom: 16 }}>
              {t('ports.modalTitle')}
            </h2>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label htmlFor={nameId} className="field-label">
                  {t('ports.ruleName')}
                </label>
                <input
                  id={nameId}
                  type="text"
                  className="field-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Nginx Lab"
                />
              </div>

              <div className="two-col" style={{ gap: 12 }}>
                <div>
                  <label htmlFor={protoId} className="field-label">
                    {t('ports.ruleProto')}
                  </label>
                  <select
                    id={protoId}
                    className="field-select"
                    value={protocol}
                    onChange={(e) => setProtocol(e.target.value as Protocol)}
                  >
                    <option value="tcp">TCP</option>
                    <option value="udp">UDP</option>
                  </select>
                </div>

                <div>
                  <label htmlFor={bindId} className="field-label">
                    {t('ports.ruleBind')}
                  </label>
                  <select
                    id={bindId}
                    aria-label={t('ports.ruleBind')}
                    className="field-select"
                    value={bindAddr}
                    onChange={(e) => setBindAddr(e.target.value as '127.0.0.1' | '0.0.0.0')}
                  >
                    <option value="127.0.0.1">{t('ports.bindLocal')}</option>
                    <option value="0.0.0.0">{t('ports.bindLan')}</option>
                  </select>
                </div>
              </div>

              <div className="two-col" style={{ gap: 12 }}>
                <div>
                  <label htmlFor={hostPortId} className="field-label">
                    {t('ports.hostPort')}
                  </label>
                  <input
                    id={hostPortId}
                    type="number"
                    min={1}
                    max={65535}
                    step={1}
                    className="field-input mono"
                    aria-invalid={parseStrictPort(hostPortStr) === null}
                    value={hostPortStr}
                    onChange={(e) => {
                      setHostPortStr(e.target.value);
                      setFormError(null);
                    }}
                  />
                </div>

                <div>
                  <label htmlFor={guestPortId} className="field-label">
                    {t('ports.guestPort')}
                  </label>
                  <input
                    id={guestPortId}
                    type="number"
                    min={1}
                    max={65535}
                    step={1}
                    className="field-input mono"
                    aria-invalid={parseStrictPort(guestPortStr) === null}
                    value={guestPortStr}
                    onChange={(e) => {
                      setGuestPortStr(e.target.value);
                      setFormError(null);
                    }}
                  />
                </div>
              </div>

              {formError && (
                <div className="field-error" role="alert">
                  {formError}
                </div>
              )}

              <div className="modal-actions" style={{ marginTop: 6 }}>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => {
                    setModalOpen(false);
                    setFormError(null);
                  }}
                >
                  {t('ports.cancel')}
                </button>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {t('ports.confirmAdd')}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* 0.0.0.0 LAN Exposure Safety Confirmation */}
      <ConfirmDialog
        open={lanConfirmOpen}
        title={t('ports.lanWarnTitle')}
        description={t('ports.lanWarnBody')}
        confirmLabel={t('ports.lanWarnConfirm')}
        cancelLabel={t('ports.cancel')}
        tone="warn"
        busy={busy}
        onConfirm={() => void commitRule(true)}
        onCancel={() => setLanConfirmOpen(false)}
      />
    </div>
  );
};
