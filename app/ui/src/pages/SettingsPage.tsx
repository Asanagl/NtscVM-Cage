import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Archive,
  Cpu,
  FolderCog,
  Globe,
  Languages,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import { setAppLanguage } from '../i18n';
import { ipc } from '../lib/ipc';
import type { AppSnapshot } from '../lib/types';

interface SettingsPageProps {
  snapshot: AppSnapshot;
  onRefresh: () => Promise<void>;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({ snapshot, onRefresh }) => {
  const { t, i18n } = useTranslation();
  const [vcpus, setVcpus] = useState(snapshot.config.vcpus);
  const [memoryMb, setMemoryMb] = useState(snapshot.config.memory_mb);
  const [storageDir, setStorageDir] = useState(snapshot.config.storage_dir);
  const [proxyPort, setProxyPort] = useState(
    snapshot.config.host_proxy_port ? String(snapshot.config.host_proxy_port) : ''
  );
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const msg = await fn();
      await onRefresh();
      setStatusMsg(msg);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-8">
      <div>
        <h1 className="text-xl font-bold text-slate-100">{t('settings.title')}</h1>
        <p className="mt-0.5 text-xs text-slate-400">{t('settings.subtitle')}</p>
      </div>

      {statusMsg && (
        <div className="rounded-lg border border-cyan-500/40 bg-cyan-950/40 px-4 py-2 text-xs text-cyan-200">
          {statusMsg}
        </div>
      )}

      {/* CPU / RAM Sliders */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/80 p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <Cpu className="h-4 w-4 text-cyan-400" />
          {t('settings.resourcesSection')}
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <div>
            <div className="mb-1 flex justify-between text-xs text-slate-300">
              <span>{t('settings.vcpu')}</span>
              <span className="font-mono-code text-cyan-300">{vcpus} vCPU</span>
            </div>
            <input
              type="range"
              min={1}
              max={8}
              step={1}
              value={vcpus}
              onChange={(e) => setVcpus(Number(e.target.value))}
              className="w-full accent-cyan-400"
            />
          </div>
          <div>
            <div className="mb-1 flex justify-between text-xs text-slate-300">
              <span>{t('settings.ram')}</span>
              <span className="font-mono-code text-emerald-300">{memoryMb} MiB</span>
            </div>
            <input
              type="range"
              min={1024}
              max={8192}
              step={512}
              value={memoryMb}
              onChange={(e) => setMemoryMb(Number(e.target.value))}
              className="w-full accent-emerald-400"
            />
          </div>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await ipc.updateResources(vcpus, memoryMb);
              return `${t('settings.saved')}: ${vcpus} vCPU / ${memoryMb} MiB`;
            })
          }
          className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
        >
          <Save className="h-3.5 w-3.5" />
          {t('settings.saveResources')}
        </button>
      </section>

      {/* Storage Migration */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/80 p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <FolderCog className="h-4 w-4 text-violet-400" />
          {t('settings.storageSection')}
        </div>
        <p className="text-xs text-slate-400">{t('settings.storageDesc')}</p>
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={storageDir}
            onChange={(e) => setStorageDir(e.target.value)}
            aria-label={t('settings.storagePath')}
            className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono-code text-slate-100"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await ipc.migrateStorage(storageDir.trim());
                return `Storage path updated to ${storageDir.trim()}`;
              })
            }
            className="rounded-lg border border-violet-500/40 bg-violet-500/15 px-3.5 py-2 text-xs font-medium text-violet-200 hover:bg-violet-500/25"
          >
            {t('settings.migrateBtn')}
          </button>
        </div>
      </section>

      {/* APT Mirror & Host Proxy Sync */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/80 p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <Globe className="h-4 w-4 text-emerald-400" />
          {t('settings.networkSection')}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/80 p-3">
          <span className="text-xs font-mono-code text-slate-300">
            APT: {snapshot.config.apt_mirror}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const res = await ipc.switchAptMirror();
                return `APT mirror switched to ${res.mirror} (${res.latency_ms} ms)`;
              })
            }
            className="rounded-lg bg-emerald-500/20 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/30"
          >
            {t('settings.aptMirrorBtn')}
          </button>
        </div>

        <div className="space-y-2">
          <label className="block text-xs text-slate-400">{t('settings.proxyLabel')}</label>
          <div className="flex flex-wrap gap-2">
            <input
              type="number"
              min={1}
              max={65535}
              value={proxyPort}
              onChange={(e) => setProxyPort(e.target.value)}
              placeholder="7890"
              className="w-40 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-mono-code text-slate-100"
            />
            <button
              type="button"
              disabled={busy || !proxyPort}
              onClick={() =>
                run(async () => {
                  const res = await ipc.syncHostProxy(Number(proxyPort));
                  return `Proxy synced: ${res.proxy_url}`;
                })
              }
              className="rounded-lg bg-cyan-500/20 px-3 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-500/30 disabled:opacity-40"
            >
              {t('settings.proxySyncBtn')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  setProxyPort('');
                  await ipc.syncHostProxy(null);
                  return 'Guest proxy cleared';
                })
              }
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
            >
              {t('settings.proxyClearBtn')}
            </button>
          </div>
        </div>
      </section>

      {/* Language + Sanitized Diagnostics */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <section className="rounded-xl border border-slate-800 bg-slate-900/80 p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Languages className="h-4 w-4 text-cyan-400" />
            {t('settings.langSection')}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setAppLanguage('zh-CN')}
              className={`rounded-lg px-3.5 py-2 text-xs font-medium ${
                i18n.language === 'zh-CN'
                  ? 'bg-cyan-500 text-slate-950'
                  : 'border border-slate-700 bg-slate-950 text-slate-300'
              }`}
            >
              简体中文
            </button>
            <button
              type="button"
              onClick={() => setAppLanguage('en-US')}
              className={`rounded-lg px-3.5 py-2 text-xs font-medium ${
                i18n.language === 'en-US'
                  ? 'bg-cyan-500 text-slate-950'
                  : 'border border-slate-700 bg-slate-950 text-slate-300'
              }`}
            >
              English
            </button>
          </div>
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/80 p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Archive className="h-4 w-4 text-amber-400" />
            {t('settings.diagSection')}
          </div>
          <p className="text-xs text-slate-400">{t('settings.diagDesc')}</p>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const res = await ipc.exportDiagnostics();
                return `Exported sanitized bundle: ${res.zip_path}`;
              })
            }
            className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-medium text-amber-200 hover:bg-amber-500/25"
          >
            {t('settings.exportDiagBtn')}
          </button>
        </section>
      </div>

      {/* Dual-Granularity Reset */}
      <section className="rounded-xl border border-rose-500/30 bg-rose-950/15 p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-rose-200">
          <AlertTriangle className="h-4 w-4 text-rose-400" />
          {t('settings.dangerSection')}
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-lg border border-slate-800 bg-slate-950/80 p-4 space-y-2">
            <div className="text-xs font-semibold text-amber-200">
              {t('settings.resetSystemTitle')}
            </div>
            <p className="text-xs text-slate-400">{t('settings.resetSystemDesc')}</p>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (window.confirm(t('overview.resetConfirm'))) {
                  run(async () => {
                    await ipc.resetSystem();
                    return 'system.qcow2 rebuilt (/home/ntsc preserved)';
                  });
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/25"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {t('settings.resetSystemBtn')}
            </button>
          </div>

          <div className="rounded-lg border border-rose-500/30 bg-slate-950/80 p-4 space-y-2">
            <div className="text-xs font-semibold text-rose-200">
              {t('settings.factoryResetTitle')}
            </div>
            <p className="text-xs text-slate-400">{t('settings.factoryResetDesc')}</p>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (window.confirm(t('settings.factoryConfirm'))) {
                  run(async () => {
                    await ipc.factoryReset();
                    return 'Factory reset complete (system.qcow2 & home.qcow2 rebuilt)';
                  });
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {t('settings.factoryResetBtn')}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
