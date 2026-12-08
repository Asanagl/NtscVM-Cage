import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  FolderInput,
  HardDrive,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Terminal as TerminalIcon,
  XCircle,
} from 'lucide-react';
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

  const runDoctor = async () => {
    setLoadingDoctor(true);
    setErrorMsg(null);
    try {
      const report = await ipc.runDoctor();
      setDoctor(report);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingDoctor(false);
    }
  };

  useEffect(() => {
    runDoctor();
  }, []);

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
      // ignore
    }
    setCopiedDism(true);
    setTimeout(() => setCopiedDism(false), 1800);
  };

  const handleStartDownload = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await ipc.updateResources(vcpus, memoryMb);
      const probed = await ipc.probeMirrors(tier);
      setMirrors(probed);
      await ipc.downloadImage(tier, (p) => setProgress(p));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleImportLocal = async () => {
    if (!importPath.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await ipc.updateResources(vcpus, memoryMb);
      const res = await ipc.importLocalImage(tier, importPath.trim());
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
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const pct =
    progress && progress.total_bytes > 0
      ? Math.min(100, Math.round((progress.downloaded_bytes / progress.total_bytes) * 100))
      : 0;

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-100">
            {t('wizard.title')}
          </h1>
          <p className="mt-1 text-sm text-slate-400">{t('wizard.subtitle')}</p>
        </div>
        <button
          type="button"
          onClick={onComplete}
          className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
        >
          {t('wizard.skipToOverview')}
        </button>
      </div>

      {/* Step 1: Doctor Checklist */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/80 p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-cyan-400">
            {t('wizard.stepDoctor')}
          </h2>
          <button
            type="button"
            onClick={runDoctor}
            disabled={loadingDoctor}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1 text-xs text-slate-300 hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingDoctor ? 'animate-spin' : ''}`} />
            {t('wizard.recheck')}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          {doctor?.checks.map((chk) => (
            <div
              key={chk.id}
              className="flex items-start gap-3 rounded-lg border border-slate-800 bg-slate-950/80 p-3"
            >
              {chk.status === 'pass' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              ) : chk.status === 'warn' ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              ) : (
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-200">{chk.name}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                      chk.status === 'pass'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : chk.status === 'warn'
                        ? 'bg-amber-500/15 text-amber-300'
                        : 'bg-rose-500/15 text-rose-300'
                    }`}
                  >
                    {chk.status === 'pass'
                      ? t('wizard.checkPass')
                      : chk.status === 'warn'
                      ? t('wizard.checkWarn')
                      : t('wizard.checkFail')}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-400">{chk.message}</p>
              </div>
            </div>
          ))}
        </div>

        {/* WHPX DISM command & TCG fallback banner */}
        {doctor && !doctor.whpx_available && (
          <div className="mt-4 rounded-xl border border-amber-500/40 bg-amber-950/30 p-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
              <div className="flex-1 space-y-2">
                <div className="text-sm font-semibold text-amber-200">
                  {t('wizard.dismTitle')}
                </div>
                <p className="text-xs text-amber-100/80">{t('wizard.dismDesc')}</p>
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/30 bg-slate-950 p-2.5">
                  <code className="flex-1 break-all text-xs font-mono-code text-cyan-300">
                    {doctor.dism_command}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyDism}
                    className="inline-flex items-center gap-1.5 rounded-md bg-amber-500/20 px-2.5 py-1 text-xs font-medium text-amber-200 hover:bg-amber-500/30"
                  >
                    {copiedDism ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedDism ? t('wizard.copied') : t('wizard.copyDism')}
                  </button>
                </div>
                <p className="text-xs text-amber-300">{t('wizard.tcgWarning')}</p>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Step 2: Tier & CPU/RAM Sliders */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/80 p-5">
        <h2 className="mb-4 text-sm font-semibold uppercase tracking-wider text-cyan-400">
          {t('wizard.stepTier')}
        </h2>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <button
            type="button"
            onClick={() => handleSelectTier('base')}
            className={`rounded-xl border p-4 text-left transition ${
              tier === 'base'
                ? 'border-cyan-400 bg-cyan-950/30 ring-1 ring-cyan-400/50'
                : 'border-slate-800 bg-slate-950/70 hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <TerminalIcon className="h-5 w-5 text-cyan-400" />
                <span className="font-semibold text-slate-100">{t('wizard.tierBaseTitle')}</span>
              </div>
              <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs font-mono-code text-cyan-300">
                {t('wizard.tierBaseSize')}
              </span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-400">
              {t('wizard.tierBaseDesc')}
            </p>
          </button>

          <button
            type="button"
            onClick={() => handleSelectTier('desktop')}
            className={`rounded-xl border p-4 text-left transition ${
              tier === 'desktop'
                ? 'border-cyan-400 bg-cyan-950/30 ring-1 ring-cyan-400/50'
                : 'border-slate-800 bg-slate-950/70 hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Monitor className="h-5 w-5 text-emerald-400" />
                <span className="font-semibold text-slate-100">
                  {t('wizard.tierDesktopTitle')}
                </span>
              </div>
              <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs font-mono-code text-emerald-300">
                {t('wizard.tierDesktopSize')}
              </span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-400">
              {t('wizard.tierDesktopDesc')}
            </p>
          </button>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-6 md:grid-cols-2">
          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 text-slate-300">
                <Cpu className="h-3.5 w-3.5 text-cyan-400" />
                {t('wizard.vcpuLabel')}
              </span>
              <span className="font-mono-code font-semibold text-cyan-300">{vcpus} vCPU</span>
            </div>
            <input
              type="range"
              min={1}
              max={8}
              step={1}
              value={vcpus}
              onChange={(e) => setVcpus(Number(e.target.value))}
              aria-label={t('wizard.vcpuLabel')}
              className="w-full accent-cyan-400"
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 text-slate-300">
                <HardDrive className="h-3.5 w-3.5 text-emerald-400" />
                {t('wizard.ramLabel')}
              </span>
              <span className="font-mono-code font-semibold text-emerald-300">
                {memoryMb} MiB
              </span>
            </div>
            <input
              type="range"
              min={1024}
              max={8192}
              step={512}
              value={memoryMb}
              onChange={(e) => setMemoryMb(Number(e.target.value))}
              aria-label={t('wizard.ramLabel')}
              className="w-full accent-emerald-400"
            />
          </div>
        </div>
      </section>

      {/* Step 3: Multi-Mirror Race, Download, SHA-256 & Local Import */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/80 p-5">
        <h2 className="mb-4 text-sm font-semibold uppercase tracking-wider text-cyan-400">
          {t('wizard.stepDownload')}
        </h2>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={busy || Boolean(doctor && !doctor.passed)}
            onClick={handleStartDownload}
            className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            {t('wizard.startDownload')}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => setShowImport((v) => !v)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800"
          >
            <FolderInput className="h-4 w-4 text-amber-400" />
            {t('wizard.importLocal')}
          </button>
        </div>

        {showImport && (
          <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 p-3">
            <input
              type="text"
              value={importPath}
              onChange={(e) => setImportPath(e.target.value)}
              placeholder="D:\images\debian13-base-v0.1.0.qcow2"
              className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-mono-code text-slate-100 focus:border-cyan-400 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleImportLocal}
              className="rounded-md bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
            >
              {t('wizard.importLocal')}
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="mt-3 rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
            {errorMsg}
          </div>
        )}

        {mirrors.length > 0 && (
          <div className="mt-4 rounded-lg border border-slate-800 bg-slate-950/70 p-3">
            <div className="mb-2 text-xs font-medium text-slate-300">
              {t('wizard.mirrorRaceTitle')}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {mirrors.map((m) => (
                <div
                  key={m.url}
                  className={`rounded-md border px-2.5 py-2 text-xs ${
                    m.selected
                      ? 'border-cyan-500/60 bg-cyan-950/30 text-cyan-200'
                      : 'border-slate-800 bg-slate-900 text-slate-400'
                  }`}
                >
                  <div className="truncate font-medium">{m.name}</div>
                  <div className="mt-0.5 font-mono-code text-[11px]">
                    {m.latency_ms != null ? `${m.latency_ms} ms` : 'timeout'}
                    {m.selected ? ' · ★' : ''}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {progress && (
          <div className="mt-4 space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-4">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-200">{progress.mirror_name}</span>
              <span className="font-mono-code text-cyan-300">
                {pct}% · {formatBytes(progress.downloaded_bytes)} /{' '}
                {formatBytes(progress.total_bytes)}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-emerald-400 transition-all"
                style={{ width: `${pct}%` }}
              />
            </div>

            {progress.phase === 'done' && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-500/40 bg-emerald-950/30 p-3">
                <div className="flex items-start gap-2 text-xs text-emerald-200">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  <div>
                    <div className="font-semibold">{t('wizard.sha256Verified')}</div>
                    {progress.sha256 && (
                      <div className="mt-0.5 break-all font-mono-code text-[11px] text-emerald-300/80">
                        SHA-256: {progress.sha256}
                      </div>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onComplete}
                  className="rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                >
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
