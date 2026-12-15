import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Cpu,
  Download,
  FolderOpen,
  Globe,
  HardDrive,
  KeyRound,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { AppSnapshot, VmInstance } from '../lib/types';
import { isValidPort } from '../lib/encoding';
import { ipc } from '../lib/ipc';
import { useSyncedDraft } from '../hooks/useSyncedDraft';
import { ConfirmDialog } from '../components/ConfirmDialog';
import type { PageId } from '../components/Sidebar';

interface SettingsPageProps {
  snapshot: AppSnapshot;
  onRefresh: () => Promise<void>;
  onNavigate?: (page: PageId) => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = React.memo(({ snapshot, onRefresh }) => {
  const { t } = useTranslation();
  const { config, runtime, install_drive } = snapshot;
  const activeInstanceId = config.active_instance_id ?? runtime.instance_id ?? 'default';

  const { draft: vcpus, setDraft: setVcpus, markSaved: resetVcpusDirty } = useSyncedDraft(config.vcpus);
  const { draft: memoryMb, setDraft: setMemoryMb, markSaved: resetMemDirty } = useSyncedDraft(config.memory_mb);
  const { draft: storageDir, setDraft: setStorageDir, markSaved: resetStorageDirty } = useSyncedDraft(config.storage_dir);
  const { draft: proxyPort, setDraft: setProxyPort, markSaved: resetProxyDirty } = useSyncedDraft(
    config.host_proxy_port ? String(config.host_proxy_port) : ''
  );

  const {
    draft: importHostKeys,
    setDraft: setImportHostKeys,
    markSaved: resetImportHostDirty,
  } = useSyncedDraft(config.import_host_ssh_keys ?? true);
  const { draft: customKeysText, setDraft: setCustomKeysText, markSaved: resetCustomKeysDirty } = useSyncedDraft(
    (config.custom_ssh_public_keys ?? []).join('\n')
  );
  const [hostKeys, setHostKeys] = useState<string[]>([]);

  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [factoryConfirmOpen, setFactoryConfirmOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<VmInstance | null>(null);

  useEffect(() => {
    resetVcpusDirty();
    resetMemDirty();
    resetStorageDirty();
    resetProxyDirty();
    resetImportHostDirty();
    resetCustomKeysDirty();
    setNotice(null);
    setErrorMsg(null);
  }, [
    activeInstanceId,
    resetVcpusDirty,
    resetMemDirty,
    resetStorageDirty,
    resetProxyDirty,
    resetImportHostDirty,
    resetCustomKeysDirty,
  ]);

  const loadHostKeys = useCallback(async () => {
    try {
      const keys = await ipc.listHostSshKeys();
      setHostKeys(keys);
    } catch {
      // ignore if unavailable
    }
  }, []);

  useEffect(() => {
    void loadHostKeys();
  }, [loadHostKeys]);

  const handleApplyCompute = async () => {
    setBusy('compute');
    setNotice(null);
    setErrorMsg(null);
    try {
      await ipc.updateResources(vcpus, memoryMb);
      resetVcpusDirty();
      resetMemDirty();
      setNotice(t('settings.computeApplied'));
      await onRefresh();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const handleBrowseStorage = async () => {
    try {
      const dir = await ipc.pickFolder(t('settings.storageLocation'));
      if (dir) {
        setStorageDir(dir);
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const handleMigrateStorage = async () => {
    if (!storageDir.trim()) return;
    setBusy('storage');
    setNotice(null);
    setErrorMsg(null);
    try {
      await ipc.migrateStorage(storageDir.trim());
      resetStorageDirty();
      setNotice(t('settings.migrateOk'));
      await onRefresh();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const handleSaveSsh = async () => {
    setBusy('ssh');
    setNotice(null);
    setErrorMsg(null);
    try {
      const lines = customKeysText
        .split(/\r?\n/)
        .map((l: string) => l.trim())
        .filter((l: string) => l.length > 0 && !l.startsWith('#'));
      const res = await ipc.updateSshSettings(importHostKeys, lines);
      setHostKeys(res.host_keys);
      resetImportHostDirty();
      resetCustomKeysDirty();
      setNotice(t('settings.sshSaved'));
      await onRefresh();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const handleSwitchMirror = async () => {
    setBusy('mirror');
    setNotice(null);
    setErrorMsg(null);
    try {
      const res = await ipc.switchAptMirror();
      setNotice(`${res.mirror} (${res.latency_ms} ms)`);
      await onRefresh();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const handleSyncProxy = async () => {
    setNotice(null);
    setErrorMsg(null);
    const trimmed = proxyPort.trim();
    let portVal: number | null = null;
    if (trimmed !== '' && trimmed !== '0') {
      const parsed = Number(trimmed);
      if (!isValidPort(parsed)) {
        setErrorMsg(t('ports.invalidPort'));
        return;
      }
      portVal = parsed;
    }
    setBusy('proxy');
    try {
      await ipc.syncHostProxy(portVal);
      resetProxyDirty();
      setNotice(t('settings.proxyApplied'));
      await onRefresh();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const handleExportDiag = async () => {
    setBusy('diag');
    setNotice(null);
    setErrorMsg(null);
    try {
      const res = await ipc.exportDiagnostics();
      setNotice(t('settings.diagExported', { path: res.zip_path }));
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const handleConfirmDeleteInstance = async () => {
    if (!deleteTarget) return;
    setBusy('delete');
    setErrorMsg(null);
    try {
      await ipc.deleteInstance(deleteTarget.id);
      setDeleteTarget(null);
      await onRefresh();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const instances = config.instances ?? [];
  const vmRunning = runtime.state === 'Running';
  const vmBusy =
    vmRunning ||
    runtime.state === 'Starting' ||
    runtime.state === 'Stopping' ||
    runtime.state === 'Downloading' ||
    runtime.state === 'Resetting';

  return (
    <div className="section-gap">
      <div className="page-header">
        <h1 className="page-title">{t('settings.title')}</h1>
        <span className="tag-subtle font-mono-code">
          {t('settings.appInfo')}: {t('app.version')}
        </span>
      </div>

      {errorMsg && (
        <div className="notice-banner error" role="alert">
          {errorMsg}
        </div>
      )}
      {notice && (
        <div className="notice-banner ok" role="status">
          {notice}
        </div>
      )}

      {/* Compute */}
      <section className="card">
        <div className="row-between" style={{ marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Cpu size={16} style={{ color: 'var(--accent-blue)' }} />
            <h2 className="section-label" style={{ margin: 0 }}>{t('settings.sectionCompute')}</h2>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy !== null}
            onClick={handleApplyCompute}
          >
            {t('settings.applyCompute')}
          </button>
        </div>

        <div className="two-col">
          <div>
            <label className="field-label" htmlFor="set-vcpus">
              {t('settings.vcpus')}: <strong>{vcpus} vCPU</strong>
            </label>
            <input
              id="set-vcpus"
              type="range"
              min={1}
              max={8}
              step={1}
              value={vcpus}
              onChange={(e) => setVcpus(Number(e.target.value))}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="set-mem">
              {t('settings.memory')}: <strong>{memoryMb} MB</strong>
            </label>
            <input
              id="set-mem"
              type="range"
              min={1024}
              max={8192}
              step={512}
              value={memoryMb}
              onChange={(e) => setMemoryMb(Number(e.target.value))}
            />
          </div>
        </div>
      </section>

      {/* Storage & Install Drive */}
      <section className="card">
        <div className="row-between" style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <HardDrive size={16} style={{ color: 'var(--accent-blue)' }} />
            <h2 className="section-label" style={{ margin: 0 }}>{t('settings.sectionStorage')}</h2>
          </div>
          {install_drive && (
            <span className="tag-subtle font-mono-code">
              {t('settings.driveSummary', {
                exeDrive: install_drive.exe_drive,
                storageDrive: install_drive.storage_drive,
              })}
            </span>
          )}
        </div>

        {install_drive && !install_drive.on_system_drive && (
          <div className="notice-banner warn" style={{ marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
              <AlertTriangle size={16} style={{ color: 'var(--status-warn)', flexShrink: 0, marginTop: 2 }} />
              <div>
                <div style={{ fontWeight: 600, fontSize: 13 }}>
                  {t('drive.warnTitle', {
                    exeDrive: install_drive.exe_drive,
                    systemDrive: install_drive.system_drive,
                  })}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                  {t('drive.warnConsequence')}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                  {t('drive.warnAction')}
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="divider-list">
          {install_drive && (
            <div className="divider-row">
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                {t('settings.exeLocation')}
              </span>
              <span className="font-mono-code" style={{ fontSize: 12 }}>
                {install_drive.exe_path}
              </span>
            </div>
          )}
          <div className="divider-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
            <label className="field-label" htmlFor="set-storage-dir" style={{ marginBottom: 0 }}>
              {t('settings.storageLocation')}
            </label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                id="set-storage-dir"
                type="text"
                className="field-input font-mono-code"
                style={{ flex: 1, minWidth: 220 }}
                value={storageDir}
                onChange={(e) => setStorageDir(e.target.value)}
              />
              <button type="button" className="btn" onClick={handleBrowseStorage}>
                <FolderOpen size={14} />
                <span>{t('settings.browseFolder')}</span>
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy !== null || vmBusy || !storageDir.trim()}
                title={vmBusy ? t('instance.switchRunning') : undefined}
                onClick={handleMigrateStorage}
              >
                <span>{busy === 'storage' ? t('settings.migrating') : t('settings.migrateBtn')}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* SSH Key Auto-Import & Custom Keys */}
      <section className="card">
        <div className="row-between" style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <KeyRound size={16} style={{ color: 'var(--accent-blue)' }} />
            <h2 className="section-label" style={{ margin: 0 }}>{t('settings.sectionSsh')}</h2>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy !== null}
            onClick={handleSaveSsh}
          >
            {t('settings.saveSshBtn')}
          </button>
        </div>

        <div className="divider-list">
          <div className="divider-row">
            <span style={{ fontSize: 13 }}>{t('settings.importHostKeysLabel')}</span>
            <button
              type="button"
              role="switch"
              aria-checked={importHostKeys}
              aria-label={t('settings.importHostKeysLabel')}
              className={`switch-btn${importHostKeys ? ' on' : ''}`}
              onClick={() => setImportHostKeys(!importHostKeys)}
            />
          </div>

          <div className="divider-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
            <div className="field-label" style={{ marginBottom: 0 }}>
              {t('settings.detectedHostKeys')} ({hostKeys.length})
            </div>
            {hostKeys.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{t('settings.noHostKeys')}</div>
            ) : (
              hostKeys.map((k, i) => (
                <div
                  key={i}
                  className="font-mono-code"
                  style={{ fontSize: 11, color: 'var(--text-secondary)', wordBreak: 'break-all' }}
                >
                  {k.length > 84 ? `${k.slice(0, 48)}...${k.slice(-28)}` : k}
                </div>
              ))
            )}
          </div>

          <div className="divider-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
            <label className="field-label" htmlFor="set-custom-ssh" style={{ marginBottom: 0 }}>
              {t('settings.customKeysLabel')}
            </label>
            <textarea
              id="set-custom-ssh"
              className="field-input font-mono-code"
              rows={3}
              value={customKeysText}
              onChange={(e) => setCustomKeysText(e.target.value)}
              placeholder="ssh-ed25519 AAAA... user@host"
            />
          </div>
        </div>
      </section>

      {/* Package Mirror (keep USTC / TUNA / Aliyun copy) & Proxy */}
      <section className="card">
        <div className="row-between" style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Globe size={16} style={{ color: 'var(--accent-blue)' }} />
            <h2 className="section-label" style={{ margin: 0 }}>{t('settings.sectionNetwork')}</h2>
          </div>
        </div>

        <div className="divider-list">
          <div className="divider-row">
            <div>
              <div style={{ fontSize: 13, fontWeight: 500 }}>{t('settings.currentMirror')}</div>
              <div className="font-mono-code" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                {config.apt_mirror}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                {t('settings.mirrorNote')}
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy !== null || !vmRunning}
              onClick={handleSwitchMirror}
            >
              <RefreshCw size={13} />
              <span>{t('settings.switchMirror')}</span>
            </button>
          </div>

          <div className="divider-row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 200 }}>
              <label className="field-label" htmlFor="set-proxy-port">
                {t('settings.proxyPort')}
              </label>
              <input
                id="set-proxy-port"
                type="number"
                min={0}
                max={65535}
                className="field-input font-mono-code"
                value={proxyPort}
                onChange={(e) => setProxyPort(e.target.value)}
                placeholder={t('settings.proxyPlaceholder')}
              />
            </div>
            <button
              type="button"
              className="btn"
              disabled={busy !== null}
              onClick={handleSyncProxy}
            >
              {t('settings.applyProxy')}
            </button>
          </div>
        </div>
      </section>

      {/* Instance list & Diagnostics / Danger */}
      <section className="card">
        <div className="row-between" style={{ marginBottom: 12 }}>
          <h2 className="section-label" style={{ margin: 0 }}>{t('settings.sectionDanger')}</h2>
          <div className="btn-group">
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy !== null}
              onClick={handleExportDiag}
            >
              <Download size={13} />
              <span>{t('settings.exportDiag')}</span>
            </button>
            <button
              type="button"
              className="btn btn-danger-outline btn-sm"
              disabled={busy !== null}
              onClick={() => setFactoryConfirmOpen(true)}
            >
              <RotateCcw size={13} />
              <span>{t('settings.factoryReset')}</span>
            </button>
          </div>
        </div>

        {instances.length > 0 && (
          <div className="divider-list">
            {instances.map((inst) => {
              const isActive = inst.id === config.active_instance_id;
              return (
                <div key={inst.id} className="divider-row">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 600, fontSize: 13 }}>{inst.name}</span>
                    <span className="tag-subtle">{t(`distro.${inst.distro}`, { defaultValue: inst.distro })}</span>
                    {isActive && <span className="tag-subtle tag-ok">{t('instance.activeTag')}</span>}
                  </div>
                  <div className="btn-group">
                    {!isActive && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={vmBusy || busy !== null}
                        onClick={() => {
                          setBusy('switch');
                          void ipc
                            .switchInstance(inst.id)
                            .then(() => onRefresh())
                            .catch((e) => setErrorMsg(String(e)))
                            .finally(() => setBusy(null));
                        }}
                      >
                        {t('instance.switchTitle')}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-danger-outline btn-sm"
                      disabled={instances.length <= 1 || (isActive && vmBusy) || busy !== null}
                      onClick={() => setDeleteTarget(inst)}
                      aria-label={`${t('instance.deleteBtn')} ${inst.name}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={factoryConfirmOpen}
        title={t('settings.factoryConfirmTitle')}
        description={t('settings.factoryConfirmDesc')}
        confirmLabel={t('dialog.confirm')}
        cancelLabel={t('dialog.cancel')}
        tone="danger"
        busy={busy === 'factory'}
        onCancel={() => setFactoryConfirmOpen(false)}
        onConfirm={() => {
          setFactoryConfirmOpen(false);
          setBusy('factory');
          void ipc
            .factoryReset()
            .then(() => onRefresh())
            .catch((e) => setErrorMsg(String(e)))
            .finally(() => setBusy(null));
        }}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title={t('instance.deleteBtn')}
        description={t('instance.deleteConfirm')}
        confirmLabel={t('dialog.confirm')}
        cancelLabel={t('dialog.cancel')}
        tone="danger"
        busy={busy === 'delete'}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDeleteInstance()}
      />
    </div>
  );
});

SettingsPage.displayName = 'SettingsPage';
