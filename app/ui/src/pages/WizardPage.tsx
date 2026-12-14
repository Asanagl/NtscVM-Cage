import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Check,
  Copy,
  Download,
  FolderInput,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useSafeTimeout } from '../hooks/useSafeTimeout';
import { formatBytes, ipc } from '../lib/ipc';
import type { DoctorReport, DownloadProgress, ImageTier, MirrorProbe } from '../lib/types';

interface WizardPageProps {
  onComplete: () => void;
}

export const WizardPage: React.FC<WizardPageProps> = ({ onComplete }) => {
  const { t } = useTranslation();
  const [doctor, setDoctor] = useState<DoctorReport | null>(null);
  const [loadingDoctor, setLoadingDoctor] = useState(false);
  const [copiedDism, setCopiedDism] = useState(false);

  const [tier, setTier] = useState<ImageTier>('base');
  const [vcpus, setVcpus] = useState(2);
  const [memoryMb, setMemoryMb] = useState(1536);

  const [mirrors, setMirrors] = useState<MirrorProbe[]>([]);
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [importPath, setImportPath] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const { schedule: scheduleCopyReset } = useSafeTimeout();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const runDoctor = useCallback(async () => {
    setLoadingDoctor(true);
    setErrorMsg(null);
    try {
      const report = await ipc.runDoctor();
      if (mountedRef.current) {
        setDoctor(report);
      }
    } catch (err) {
      if (mountedRef.current) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (mountedRef.current) {
        setLoadingDoctor(false);
      }
    }
  }, []);

  useEffect(() => {
    void runDoctor();
  }, [runDoctor]);

  const handleSelectTier = (nextTier: ImageTier) => {
    setTier(nextTier);
    if (nextTier === 'base') {
      setVcpus(2);
      setMemoryMb(1536);
    } else {
      setVcpus(4);
      setMemoryMb(3072);
    }
  };

  const handleCopyDism = async () => {
    if (!doctor) return;
    try {
      await navigator.clipboard?.writeText(doctor.dism_command);
    } catch {
      // ignore clipboard errors in headless environments
    }
    setCopiedDism(true);
    scheduleCopyReset(() => setCopiedDism(false), 1800);
  };

  const handleStartDownload = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await ipc.updateResources(vcpus, memoryMb);
      const probed = await ipc.probeMirrors(tier);
      if (!mountedRef.current) return;
      setMirrors(probed);
      await ipc.downloadImage(tier, (p) => {
        if (mountedRef.current) setProgress(p);
      });
    } catch (err) {
      if (mountedRef.current) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  const handleImportLocal = async () => {
    if (!importPath.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await ipc.updateResources(vcpus, memoryMb);
      const res = await ipc.importLocalImage(tier, importPath.trim());
      if (!mountedRef.current) return;
      setProgress({
        tier,
        mirror_name: 'Local Offline .qcow2',
        downloaded_bytes: 1,
        total_bytes: 1,
        speed_bps: 0,
        phase: 'done',
        sha256: res.sha256,
      });
      setShowImport(false);
    } catch (err) {
      if (mountedRef.current) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  const pct =
    progress && progress.total_bytes > 0
      ? Math.min(100, Math.round((progress.downloaded_bytes / progress.total_bytes) * 100))
      : 0;

  return (
    <div className="section-gap">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('wizard.title')}</h1>
          <p className="page-subtitle">{t('wizard.subtitle')}</p>
        </div>
        <button type="button" className="btn" onClick={onComplete}>
          {t('wizard.skipToOverview')} →
        </button>
      </div>

      {/* Step 1: Doctor Checklist */}
      <section className="card">
        <div className="row-between" style={{ marginBottom: 16 }}>
          <h2 className="section-label" style={{ margin: 0 }}>
            {t('wizard.stepDoctor')}
          </h2>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void runDoctor()}
            disabled={loadingDoctor}
          >
            <RefreshCw size={13} className={loadingDoctor ? 'animate-spin' : undefined} />
            {t('wizard.recheck')}
          </button>
        </div>

        <div className="two-col" style={{ gap: 10 }}>
          {doctor?.checks.map((chk) => {
            const dotClass =
              chk.status === 'pass' ? 'running' : chk.status === 'warn' ? 'busy' : 'error';
            const tagClass =
              chk.status === 'pass' ? 'tag-ok' : chk.status === 'warn' ? 'tag-warn' : 'tag-err';
            const tagLabel =
              chk.status === 'pass'
                ? t('wizard.checkPass')
                : chk.status === 'warn'
                ? t('wizard.checkWarn')
                : t('wizard.checkFail');

            return (
              <div
                key={chk.id}
                className="flow-row"
                style={{ justifyContent: 'flex-start', alignItems: 'flex-start', gap: 10 }}
              >
                <span className={`status-dot ${dotClass}`} style={{ marginTop: 6 }} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="row-between" style={{ gap: 6 }}>
                    <span style={{ fontWeight: 600 }}>{chk.name}</span>
                    <span className={`tag-subtle ${tagClass}`} style={{ fontSize: 10 }}>
                      {tagLabel}
                    </span>
                  </div>
                  <div className="text-secondary" style={{ marginTop: 2 }}>
                    {chk.message}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* WHPX DISM Command & TCG Fallback Banner */}
        {doctor && !doctor.whpx_available && (
          <div
            className="notice-banner warn"
            style={{ marginTop: 14, flexDirection: 'column', alignItems: 'stretch', gap: 8 }}
          >
            <div style={{ fontWeight: 600 }}>{t('wizard.dismTitle')}</div>
            <div style={{ fontSize: 12 }}>{t('wizard.dismDesc')}</div>
            <div className="row-between" style={{ gap: 8 }}>
              <code className="mono" style={{ fontSize: 12, wordBreak: 'break-all' }}>
                {doctor.dism_command}
              </code>
              <button type="button" className="btn btn-sm" onClick={() => void handleCopyDism()}>
                {copiedDism ? <Check size={12} /> : <Copy size={12} />}
                {copiedDism ? t('wizard.copied') : t('wizard.copyDism')}
              </button>
            </div>
            <div style={{ fontSize: 12 }}>{t('wizard.tcgWarning')}</div>
          </div>
        )}
      </section>

      {/* Step 2: Tier & CPU/RAM Sliders */}
      <section className="card">
        <h2 className="section-label">{t('wizard.stepTier')}</h2>

        <div className="two-col" style={{ marginBottom: 18 }}>
          <button
            type="button"
            onClick={() => handleSelectTier('base')}
            className={`tier-card${tier === 'base' ? ' selected' : ''}`}
          >
            <div className="row-between">
              <strong>{t('wizard.tierBaseTitle')}</strong>
              <span className="tag-subtle mono">{t('wizard.tierBaseSize')}</span>
            </div>
            <p className="text-secondary" style={{ margin: '8px 0 0', fontSize: 12, lineHeight: 1.55 }}>
              {t('wizard.tierBaseDesc')}
            </p>
          </button>

          <button
            type="button"
            onClick={() => handleSelectTier('desktop')}
            className={`tier-card${tier === 'desktop' ? ' selected' : ''}`}
          >
            <div className="row-between">
              <strong>{t('wizard.tierDesktopTitle')}</strong>
              <span className="tag-subtle mono">{t('wizard.tierDesktopSize')}</span>
            </div>
            <p className="text-secondary" style={{ margin: '8px 0 0', fontSize: 12, lineHeight: 1.55 }}>
              {t('wizard.tierDesktopDesc')}
            </p>
          </button>
        </div>

        <div className="two-col">
          <div>
            <div className="range-head">
              <span>{t('wizard.vcpuLabel')}</span>
              <span className="mono">{vcpus} vCPU</span>
            </div>
            <input
              type="range"
              min={1}
              max={8}
              step={1}
              value={vcpus}
              onChange={(e) => setVcpus(Number(e.target.value))}
              aria-label={t('wizard.vcpuLabel')}
            />
          </div>

          <div>
            <div className="range-head">
              <span>{t('wizard.ramLabel')}</span>
              <span className="mono">{memoryMb} MiB</span>
            </div>
            <input
              type="range"
              min={1024}
              max={8192}
              step={512}
              value={memoryMb}
              onChange={(e) => setMemoryMb(Number(e.target.value))}
              aria-label={t('wizard.ramLabel')}
            />
          </div>
        </div>
      </section>

      {/* Step 3: Multi-Mirror Race, Download, SHA-256 & Local Import */}
      <section className="card">
        <h2 className="section-label">{t('wizard.stepDownload')}</h2>

        <div className="btn-group">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || Boolean(doctor && !doctor.passed)}
            onClick={() => void handleStartDownload()}
          >
            <Download size={14} />
            {t('wizard.startDownload')}
          </button>

          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => setShowImport((v) => !v)}
          >
            <FolderInput size={14} />
            {t('wizard.importLocal')}
          </button>
        </div>

        {showImport && (
          <div style={{ marginTop: 14, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <input
              type="text"
              className="field-input mono"
              style={{ flex: 1, minWidth: 200 }}
              value={importPath}
              onChange={(e) => setImportPath(e.target.value)}
              placeholder="D:\images\debian13-base-v0.1.1.qcow2"
            />
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !importPath.trim()}
              onClick={() => void handleImportLocal()}
            >
              {t('wizard.importLocal')}
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="notice-banner error" role="alert" style={{ marginTop: 14 }}>
            <span>{errorMsg}</span>
          </div>
        )}

        {mirrors.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <div className="text-secondary" style={{ fontSize: 12, marginBottom: 8 }}>
              {t('wizard.mirrorRaceTitle')}
            </div>
            <div className="chip-wrap">
              {mirrors.map((m) => (
                <span key={m.url} className="port-chip mono">
                  {m.name} · {m.latency_ms != null ? `${m.latency_ms} ms` : 'timeout'}
                  {m.selected ? ' ★' : ''}
                </span>
              ))}
            </div>
          </div>
        )}

        {progress && (
          <div style={{ marginTop: 16 }}>
            <div className="row-between" style={{ fontSize: 12, marginBottom: 6 }}>
              <span>{progress.mirror_name}</span>
              <span className="mono">
                {pct}% · {formatBytes(progress.downloaded_bytes)} /{' '}
                {formatBytes(progress.total_bytes)}
              </span>
            </div>
            <div className="hairline-track">
              <div
                className="hairline-fill"
                style={{
                  width: `${pct}%`,
                  background:
                    progress.phase === 'done' ? 'var(--status-ok)' : 'var(--accent-primary)',
                }}
              />
            </div>

            {progress.phase === 'done' && (
              <div
                className="notice-banner ok"
                style={{ marginTop: 14, flexWrap: 'wrap' }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0 }}>
                  <ShieldCheck size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{t('wizard.sha256Verified')}</div>
                    {progress.sha256 && (
                      <div className="mono" style={{ fontSize: 11, wordBreak: 'break-all' }}>
                        SHA-256: {progress.sha256}
                      </div>
                    )}
                  </div>
                </div>
                <button type="button" className="btn btn-primary" onClick={onComplete}>
                  {t('wizard.enterWorkspace')}
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
