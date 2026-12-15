import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FolderOpen,
  HardDrive,
  RefreshCw,
  Rocket,
  Upload,
  XCircle,
} from 'lucide-react';
import type {
  AppSnapshot,
  DistroId,
  DoctorReport,
  DownloadProgress,
  ImageTier,
  MirrorProbe,
  ToolkitId,
} from '../lib/types';
import { formatBytes, formatBps, ipc } from '../lib/ipc';
import { useSafeTimeout } from '../hooks/useSafeTimeout';

interface WizardPageProps {
  snapshot: AppSnapshot | null;
  onRefresh: () => Promise<void>;
  onComplete: () => void;
}

const DISTROS: { id: DistroId; pkgMgr: string }[] = [
  { id: 'debian13', pkgMgr: 'apt' },
  { id: 'ubuntu2404', pkgMgr: 'apt' },
  { id: 'centos_stream9', pkgMgr: 'dnf' },
  { id: 'fedora42', pkgMgr: 'dnf' },
  { id: 'kali', pkgMgr: 'apt' },
];

const TOOLKITS: ToolkitId[] = [
  'net_core',
  'packet_sec',
  'web_lab',
  'dev_build',
  'desktop',
];

function formatPhaseLabel(p: DownloadProgress, t: (key: string) => string): string {
  switch (p.phase) {
    case 'probing':
      return t('wizard.phaseProbing');
    case 'downloading':
      return t('wizard.phaseDownloading');
    case 'verifying':
      return t('wizard.phaseVerifying');
    case 'extracting':
      return t('wizard.phaseExtracting');
    case 'initializing':
      return t('wizard.phaseInitializing');
    case 'provisioning':
      return t('wizard.phaseProvisioning');
    case 'done':
      return t('wizard.phaseDone');
    case 'error':
      return p.error || 'Error';
    default:
      return p.phase;
  }
}

export const WizardPage: React.FC<WizardPageProps> = React.memo(({
  snapshot,
  onRefresh,
  onComplete,
}) => {
  const { t } = useTranslation();

  const [doctor, setDoctor] = useState<DoctorReport | null>(null);
  const [doctorBusy, setDoctorBusy] = useState(false);
  const [copiedDism, setCopiedDism] = useState(false);

  const [instanceName, setInstanceName] = useState('');
  const [distro, setDistro] = useState<DistroId>('debian13');
  const [selectedToolkits, setSelectedToolkits] = useState<ToolkitId[]>([
    'net_core',
    'packet_sec',
  ]);
  const [vcpus, setVcpus] = useState(2);
  const [memoryMb, setMemoryMb] = useState(1536);

  const [mirrors, setMirrors] = useState<MirrorProbe[]>([]);
  const [mirrorBusy, setMirrorBusy] = useState(false);
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const [deploying, setDeploying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [localPath, setLocalPath] = useState('');
  const [importing, setImporting] = useState(false);
  const { schedule } = useSafeTimeout();

  const runDoctor = useCallback(async () => {
    setDoctorBusy(true);
    try {
      const rep = await ipc.runDoctor();
      setDoctor(rep);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setDoctorBusy(false);
    }
  }, []);

  useEffect(() => {
    void runDoctor();
  }, [runDoctor]);

  const tier: ImageTier = selectedToolkits.includes('desktop') ? 'desktop' : 'base';

  const handleToggleToolkit = (kit: ToolkitId) => {
    const exists = selectedToolkits.includes(kit);
    const next = exists ? selectedToolkits.filter((k) => k !== kit) : [...selectedToolkits, kit];
    setSelectedToolkits(next);
    if (!exists && kit === 'desktop') {
      setVcpus((c) => Math.max(c, 4));
      setMemoryMb((m) => Math.max(m, 3072));
    }
  };

  const handleSelectDistro = (nextDistro: DistroId) => {
    setDistro(nextDistro);
    setMirrors([]);
  };

  const handleProbeMirrors = async () => {
    setMirrorBusy(true);
    setErrorMsg(null);
    try {
      const list = await ipc.probeMirrors(tier, distro);
      setMirrors(list);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setMirrorBusy(false);
    }
  };

  const handleDeploy = async () => {
    if (doctor && !doctor.passed) {
      setErrorMsg(t('wizard.deployBlocked'));
      return;
    }
    setDeploying(true);
    setErrorMsg(null);
    setProgress(null);
    try {
      const targetName = instanceName.trim() || t(`distro.${distro}`);
      await ipc.createInstance(
        targetName,
        distro,
        selectedToolkits,
        vcpus,
        memoryMb,
        (p) => setProgress(p)
      );
      await onRefresh();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setDeploying(false);
    }
  };

  const handleBrowseLocal = async () => {
    try {
      const picked = await ipc.pickFile(
        t('wizard.importBtn'),
        'QCOW2 Images (*.qcow2)|*.qcow2|All Files (*.*)|*.*'
      );
      if (picked) {
        setLocalPath(picked);
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const handleImportLocal = async () => {
    if (!localPath.trim()) return;
    setImporting(true);
    setErrorMsg(null);
    try {
      await ipc.importLocalImage(tier, localPath.trim());
      await onRefresh();
      onComplete();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setImporting(false);
    }
  };

  const handleCopyDism = async () => {
    if (!doctor?.dism_command) return;
    await navigator.clipboard?.writeText(doctor.dism_command).catch(() => {});
    setCopiedDism(true);
    schedule(() => setCopiedDism(false), 1500);
  };

  const progressPct = (() => {
    if (!progress) return 0;
    if (progress.phase === 'done') return 100;
    if (progress.step_index != null && progress.step_total != null && progress.step_total > 0) {
      return Math.round((progress.step_index / progress.step_total) * 100);
    }
    if (progress.total_bytes > 0) {
      return Math.min(100, Math.round((progress.downloaded_bytes / progress.total_bytes) * 100));
    }
    return 10;
  })();

  const installDrive = doctor?.install_drive ?? snapshot?.install_drive;
  const nonSystemDrive = Boolean(installDrive && !installDrive.on_system_drive);
  const doctorHasWarn = Boolean(doctor?.checks.some((c) => c.status === 'warn'));
  const deployBlocked = Boolean(doctor && !doctor.passed);

  return (
    <div className="section-gap">
      <div className="page-header">
        <h1 className="page-title">{t('wizard.title')}</h1>
      </div>

      {errorMsg && (
        <div className="notice-banner error" role="alert">
          {errorMsg}
        </div>
      )}

      {/* Step 1: Doctor checks + Install location guide */}
      <section className="card">
        <div className="row-between" style={{ marginBottom: 14 }}>
          <h2 className="section-label" style={{ margin: 0 }}>{t('wizard.stepCheck')}</h2>
          <div className="btn-group">
            {doctor && (
              <span className={`tag ${!doctor.passed ? 'tag-err' : doctorHasWarn ? 'tag-warn' : 'tag-ok'}`}>
                {!doctor.passed
                  ? t('wizard.hasFail')
                  : doctorHasWarn
                  ? t('wizard.hasWarn')
                  : t('wizard.allPassed')}
              </span>
            )}
            <button
              type="button"
              className="btn btn-sm"
              onClick={runDoctor}
              disabled={doctorBusy}
            >
              <RefreshCw size={13} />
              <span>{t('wizard.runCheck')}</span>
            </button>
          </div>
        </div>

        {doctor && (
          <div className="divider-list">
            {doctor.checks.map((c) => {
              const Icon =
                c.status === 'pass'
                  ? CheckCircle2
                  : c.status === 'warn'
                  ? AlertTriangle
                  : XCircle;
              const color =
                c.status === 'pass'
                  ? 'var(--status-ok)'
                  : c.status === 'warn'
                  ? 'var(--status-warn)'
                  : 'var(--status-err)';
              return (
                <div key={c.id} className="divider-row">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <Icon size={16} style={{ color, flexShrink: 0 }} />
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>
                        {t(`wizard.checkNames.${c.id}`, { defaultValue: c.name })}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{c.message}</div>
                      {c.remediation && (
                        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                          {c.remediation}
                        </div>
                      )}
                    </div>
                  </div>
                  <span
                    className={`tag ${
                      c.status === 'pass' ? 'tag-ok' : c.status === 'warn' ? 'tag-warn' : 'tag-err'
                    }`}
                  >
                    {c.status.toUpperCase()}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {doctor && !doctor.whpx_available && (
          <div className="notice-banner warn" style={{ marginTop: 12, display: 'block' }}>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>{t('wizard.whpxHint')}</div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <code className="cheat-code" style={{ margin: 0, flex: 1 }}>
                {doctor.dism_command}
              </code>
              <button type="button" className="btn btn-sm" onClick={handleCopyDism}>
                {copiedDism ? <Check size={13} /> : <Copy size={13} />}
                <span>{copiedDism ? t('wizard.copied') : t('wizard.copyCmd')}</span>
              </button>
            </div>
          </div>
        )}

        {/* C-drive recommendation & explicit pros/cons */}
        <div
          className={`notice-banner ${nonSystemDrive ? 'warn' : ''}`}
          style={{ marginTop: 12, display: 'block' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, fontWeight: 600 }}>
            <HardDrive size={15} style={{ color: nonSystemDrive ? 'var(--status-warn)' : 'var(--accent-blue)' }} />
            <span>{t('drive.wizardTitle')}</span>
          </div>
          {nonSystemDrive && installDrive && (
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
              {t('drive.warnTitle', {
                exeDrive: installDrive.exe_drive,
                systemDrive: installDrive.system_drive,
              })}
            </div>
          )}
          <div className="two-col" style={{ gap: 12, marginTop: 6 }}>
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--status-ok-text)', marginBottom: 3 }}>
                {t('drive.wizardProsTitle')}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{t('drive.wizardPros')}</div>
            </div>
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--status-warn-text)', marginBottom: 3 }}>
                {t('drive.wizardConsTitle')}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{t('drive.wizardCons')}</div>
            </div>
          </div>
        </div>
      </section>

      {/* Step 2: Instance name, 5 Linux distros, 5 toolkits, compute */}
      <section className="card">
        <div className="row-between" style={{ marginBottom: 14 }}>
          <h2 className="section-label" style={{ margin: 0 }}>{t('wizard.stepSelect')}</h2>
        </div>

        <div className="section-gap" style={{ gap: 14 }}>
          <div>
            <label className="field-label" htmlFor="wiz-inst-name">
              {t('wizard.instanceName')}
            </label>
            <input
              id="wiz-inst-name"
              type="text"
              className="field-input"
              value={instanceName}
              onChange={(e) => setInstanceName(e.target.value)}
              placeholder={t('wizard.instanceNamePlaceholder')}
            />
          </div>

          <div>
            <div className="field-label">{t('wizard.distroSelect')}</div>
            <div className="distro-grid">
              {DISTROS.map((d) => {
                const selected = distro === d.id;
                return (
                  <button
                    key={d.id}
                    type="button"
                    className={`choice-card${selected ? ' selected' : ''}`}
                    onClick={() => handleSelectDistro(d.id)}
                  >
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{t(`distro.${d.id}`)}</div>
                    <div className="font-mono-code" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                      {d.pkgMgr} &middot; cloud-init
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="field-label">{t('wizard.toolkitSelect')}</div>
            <div className="toolkit-grid">
              {TOOLKITS.map((kit) => {
                const checked = selectedToolkits.includes(kit);
                return (
                  <label key={kit} className="check-row">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => handleToggleToolkit(kit)}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{t(`toolkit.${kit}`)}</div>
                      <div className="font-mono-code" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                        {t(`toolkit.${kit}_desc`)}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="two-col">
            <div>
              <label className="field-label" htmlFor="wiz-vcpu">
                {t('wizard.cpuCount')}: <strong>{vcpus} vCPU</strong>
              </label>
              <input
                id="wiz-vcpu"
                type="range"
                min={1}
                max={8}
                step={1}
                value={vcpus}
                onChange={(e) => setVcpus(Number(e.target.value))}
              />
            </div>
            <div>
              <label className="field-label" htmlFor="wiz-mem">
                {t('wizard.memorySize')}: <strong>{memoryMb} MB</strong>
              </label>
              <input
                id="wiz-mem"
                type="range"
                min={1024}
                max={8192}
                step={512}
                value={memoryMb}
                onChange={(e) => setMemoryMb(Number(e.target.value))}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Step 3: Mirror probe (USTC/TUNA/Aliyun kept), deploy progress, local import */}
      <section className="card">
        <div className="row-between" style={{ marginBottom: 12 }}>
          <h2 className="section-label" style={{ margin: 0 }}>{t('wizard.stepDownload')}</h2>
          <button
            type="button"
            className="btn btn-sm"
            onClick={handleProbeMirrors}
            disabled={mirrorBusy || deploying}
          >
            <RefreshCw size={13} />
            <span>{t('wizard.probeMirrors')}</span>
          </button>
        </div>

        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 12 }}>
          {t('wizard.mirrorNote')}
        </div>

        {mirrors.length > 0 && (
          <div className="divider-list" style={{ marginBottom: 14 }}>
            {mirrors.map((m) => (
              <div key={m.name} className="divider-row">
                <div>
                  <span style={{ fontWeight: 600, fontSize: 13 }}>{m.name}</span>
                  <div className="font-mono-code" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    {m.url}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="font-mono-code" style={{ fontSize: 12 }}>
                    {m.latency_ms !== null ? `${m.latency_ms} ms` : 'timeout'}
                  </span>
                  {m.selected && <span className="tag tag-ok">{t('instance.activeTag')}</span>}
                </div>
              </div>
            ))}
          </div>
        )}

        {deployBlocked && (
          <div className="notice-banner error" role="status" style={{ marginBottom: 12 }}>
            {t('wizard.deployBlocked')}
          </div>
        )}

        <div className="btn-group">
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleDeploy}
            disabled={deploying || importing || deployBlocked}
          >
            <Download size={15} />
            <span>{deploying ? t('wizard.deployProgress') : t('wizard.startDeploy')}</span>
          </button>

          {progress?.phase === 'done' && (
            <button type="button" className="btn" onClick={onComplete}>
              <Rocket size={15} />
              <span>{t('overview.title')}</span>
            </button>
          )}
        </div>

        {progress && (
          <div style={{ marginTop: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 6 }}>
              <span>
                {formatPhaseLabel(progress, t)}
                {progress.step_index != null && progress.step_total != null
                  ? ` (${progress.step_index}/${progress.step_total})`
                  : ''}
                {progress.stage_message ? ` - ${progress.stage_message}` : ''}
              </span>
              <span className="font-mono-code">
                {progress.total_bytes > 0 && progress.step_total == null
                  ? `${formatBytes(progress.downloaded_bytes)} / ${formatBytes(progress.total_bytes)} (${formatBps(progress.speed_bps)})`
                  : `${progressPct}%`}
              </span>
            </div>
            <div className="hairline-track thick stacked">
              <div
                className="hairline-layer"
                style={{
                  transform: `scaleX(${(progressPct / 100).toFixed(4)})`,
                  background: 'var(--accent-primary)',
                }}
              />
            </div>
          </div>
        )}

        <div style={{ borderTop: '1px solid var(--border)', marginTop: 18, paddingTop: 14 }}>
          <div className="field-label">{t('wizard.orImport')}</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              type="text"
              className="field-input"
              style={{ flex: 1, minWidth: 220 }}
              value={localPath}
              onChange={(e) => setLocalPath(e.target.value)}
              placeholder="D:\images\debian13-base-0.1.0.qcow2"
            />
            <button type="button" className="btn" onClick={handleBrowseLocal}>
              <FolderOpen size={14} />
              <span>{t('settings.browseFolder')}</span>
            </button>
            <button
              type="button"
              className="btn"
              disabled={!localPath.trim() || importing || deploying}
              onClick={handleImportLocal}
            >
              <Upload size={14} />
              <span>{importing ? t('wizard.importing') : t('wizard.importBtn')}</span>
            </button>
          </div>
        </div>
      </section>
    </div>
  );
});

WizardPage.displayName = 'WizardPage';
