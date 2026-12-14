import React, { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Archive,
  Moon,
  RotateCcw,
  Save,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useSyncedDraft } from '../hooks/useSyncedDraft';
import { setAppLanguage } from '../i18n';
import { isValidPort } from '../lib/encoding';
import { ipc } from '../lib/ipc';
import type { AppSnapshot, ThemeMode } from '../lib/types';

interface SettingsPageProps {
  snapshot: AppSnapshot;
  onRefresh: () => Promise<void>;
  theme: ThemeMode;
  onToggleTheme: () => void;
}

type ConfirmKind = 'resetSystem' | 'factoryReset' | null;

export const SettingsPage: React.FC<SettingsPageProps> = ({
  snapshot,
  onRefresh,
  theme,
  onToggleTheme,
}) => {
  const { t, i18n } = useTranslation();

  const vcpusDraft = useSyncedDraft(snapshot.config.vcpus);
  const memoryDraft = useSyncedDraft(snapshot.config.memory_mb);
  const storageDraft = useSyncedDraft(snapshot.config.storage_dir);
  const proxyDraft = useSyncedDraft(
    snapshot.config.host_proxy_port ? String(snapshot.config.host_proxy_port) : ''
  );

  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmKind, setConfirmKind] = useState<ConfirmKind>(null);

  const run = useCallback(
    async (fn: () => Promise<string>) => {
      setBusy(true);
      setStatusMsg(null);
      try {
        const msg = await fn();
        await onRefresh();
        setStatusMsg({ kind: 'ok', text: msg });
      } catch (err) {
        setStatusMsg({
          kind: 'error',
          text: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setBusy(false);
      }
    },
    [onRefresh]
  );

  const handleConfirmDanger = useCallback(() => {
    const kind = confirmKind;
    setConfirmKind(null);
    if (kind === 'resetSystem') {
      void run(async () => {
        await ipc.resetSystem();
        return t('overview.resetDone');
      });
    } else if (kind === 'factoryReset') {
      void run(async () => {
        await ipc.factoryReset();
        return t('settings.factoryDone');
      });
    }
  }, [confirmKind, run, t]);

  return (
    <div className="section-gap">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('settings.title')}</h1>
          <p className="page-subtitle">{t('settings.subtitle')}</p>
        </div>
      </div>

      {statusMsg && (
        <div className={`notice-banner ${statusMsg.kind}`} role="status">
          <span>{statusMsg.text}</span>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setStatusMsg(null)}
            aria-label={t('app.dismiss')}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Hardware Quotas */}
      <section className="card">
        <h2 className="section-label">{t('settings.resourcesSection')}</h2>
        <div className="two-col" style={{ marginBottom: 18 }}>
          <div>
            <div className="range-head">
              <span>{t('settings.vcpu')}</span>
              <span className="mono">{vcpusDraft.draft} vCPU</span>
            </div>
            <input
              type="range"
              min={1}
              max={8}
              step={1}
              value={vcpusDraft.draft}
              onChange={(e) => vcpusDraft.setDraft(Number(e.target.value))}
              aria-label={t('settings.vcpu')}
            />
          </div>

          <div>
            <div className="range-head">
              <span>{t('settings.ram')}</span>
              <span className="mono">{memoryDraft.draft} MiB</span>
            </div>
            <input
              type="range"
              min={1024}
              max={8192}
              step={512}
              value={memoryDraft.draft}
              onChange={(e) => memoryDraft.setDraft(Number(e.target.value))}
              aria-label={t('settings.ram')}
            />
          </div>
        </div>

        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await ipc.updateResources(vcpusDraft.draft, memoryDraft.draft);
              vcpusDraft.markSaved();
              memoryDraft.markSaved();
              return `${t('settings.saved')}: ${vcpusDraft.draft} vCPU / ${memoryDraft.draft} MiB`;
            })
          }
        >
          <Save size={13} />
          {t('settings.saveResources')}
        </button>
      </section>

      {/* Storage Directory Migration */}
      <section className="card">
        <h2 className="section-label">{t('settings.storageSection')}</h2>
        <p className="section-desc">{t('settings.storageDesc')}</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <input
            type="text"
            className="field-input mono"
            style={{ flex: 1, minWidth: 200 }}
            value={storageDraft.draft}
            onChange={(e) => storageDraft.setDraft(e.target.value)}
            aria-label={t('settings.storagePath')}
          />
          <button
            type="button"
            className="btn"
            disabled={busy || !storageDraft.draft.trim()}
            onClick={() =>
              void run(async () => {
                const target = storageDraft.draft.trim();
                await ipc.migrateStorage(target);
                storageDraft.markSaved();
                return `Storage path updated to ${target}`;
              })
            }
          >
            {t('settings.migrateBtn')}
          </button>
        </div>
      </section>

      {/* APT Mirror & Host Proxy Sync */}
      <section className="card">
        <h2 className="section-label">{t('settings.networkSection')}</h2>

        <div
          className="row-between"
          style={{
            paddingBottom: 16,
            marginBottom: 16,
            borderBottom: '1px solid var(--border)',
          }}
        >
          <span className="mono" style={{ fontSize: 12, overflowWrap: 'anywhere' }}>
            APT: {snapshot.config.apt_mirror}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const res = await ipc.switchAptMirror();
                return `APT mirror switched to ${res.mirror} (${res.latency_ms} ms)`;
              })
            }
          >
            {t('settings.aptMirrorBtn')}
          </button>
        </div>

        <label className="field-label" htmlFor="settings-proxy-port">
          {t('settings.proxyLabel')}
        </label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <input
            id="settings-proxy-port"
            type="number"
            min={1}
            max={65535}
            step={1}
            className="field-input mono"
            style={{ width: 150 }}
            value={proxyDraft.draft}
            onChange={(e) => proxyDraft.setDraft(e.target.value)}
            placeholder="7890"
          />
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={busy || !proxyDraft.draft.trim()}
            onClick={() => {
              const trimmed = proxyDraft.draft.trim();
              const port = /^\d+$/.test(trimmed) ? Number(trimmed) : NaN;
              if (!isValidPort(port)) {
                setStatusMsg({ kind: 'error', text: t('ports.invalidPort') });
                return;
              }
              void run(async () => {
                const res = await ipc.syncHostProxy(port);
                proxyDraft.markSaved();
                return `Proxy synced: ${res.proxy_url}`;
              });
            }}
          >
            {t('settings.proxySyncBtn')}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await ipc.syncHostProxy(null);
                proxyDraft.setDraft('');
                proxyDraft.markSaved();
                return 'Guest proxy cleared';
              })
            }
          >
            {t('settings.proxyClearBtn')}
          </button>
        </div>
      </section>

      {/* Appearance, Language & Diagnostics */}
      <section className="card">
        <h2 className="section-label">{t('settings.prefSection')}</h2>
        <p className="section-desc">{t('settings.diagDesc')}</p>
        <div className="btn-group">
          <button type="button" className="btn" onClick={onToggleTheme}>
            {theme === 'light' ? <Moon size={13} /> : <Sun size={13} />}
            {theme === 'light' ? t('app.themeDark') : t('app.themeLight')}
          </button>

          <button
            type="button"
            className={`btn${i18n.language === 'zh-CN' ? ' btn-primary' : ''}`}
            onClick={() => setAppLanguage('zh-CN')}
          >
            简体中文
          </button>

          <button
            type="button"
            className={`btn${i18n.language === 'en-US' ? ' btn-primary' : ''}`}
            onClick={() => setAppLanguage('en-US')}
          >
            English
          </button>

          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const res = await ipc.exportDiagnostics();
                return `Exported sanitized bundle: ${res.zip_path}`;
              })
            }
          >
            <Archive size={13} />
            {t('settings.exportDiagBtn')}
          </button>
        </div>
      </section>

      {/* Dual-Granularity Reset */}
      <section className="card danger">
        <h2 className="section-label" style={{ color: 'var(--status-err-text)' }}>
          {t('settings.dangerSection')}
        </h2>

        <div className="two-col" style={{ gap: 16 }}>
          <div className="inset-card">
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
              {t('settings.resetSystemTitle')}
            </div>
            <p className="section-desc" style={{ marginBottom: 14 }}>
              {t('settings.resetSystemDesc')}
            </p>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => setConfirmKind('resetSystem')}
            >
              <RotateCcw size={12} />
              {t('settings.resetSystemBtn')}
            </button>
          </div>

          <div className="inset-card">
            <div
              style={{
                fontSize: 13,
                fontWeight: 600,
                marginBottom: 6,
                color: 'var(--status-err-text)',
              }}
            >
              {t('settings.factoryResetTitle')}
            </div>
            <p className="section-desc" style={{ marginBottom: 14 }}>
              {t('settings.factoryResetDesc')}
            </p>
            <button
              type="button"
              className="btn btn-sm btn-danger-outline"
              disabled={busy}
              onClick={() => setConfirmKind('factoryReset')}
            >
              <Trash2 size={12} />
              {t('settings.factoryResetBtn')}
            </button>
          </div>
        </div>
      </section>

      <ConfirmDialog
        open={confirmKind !== null}
        title={
          confirmKind === 'factoryReset'
            ? t('settings.factoryResetTitle')
            : t('settings.resetSystemTitle')
        }
        description={
          confirmKind === 'factoryReset'
            ? t('settings.factoryConfirm')
            : t('overview.resetConfirm')
        }
        confirmLabel={
          confirmKind === 'factoryReset'
            ? t('settings.factoryResetBtn')
            : t('settings.resetSystemBtn')
        }
        cancelLabel={t('ports.cancel')}
        tone="danger"
        busy={busy}
        onConfirm={handleConfirmDanger}
        onCancel={() => setConfirmKind(null)}
      />
    </div>
  );
};
