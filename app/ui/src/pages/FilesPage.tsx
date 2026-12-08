import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowUp,
  Download,
  FileCode2,
  Folder,
  RefreshCw,
  Upload,
  Waves,
} from 'lucide-react';
import { formatBytes, ipc } from '../lib/ipc';
import type { FileEntry } from '../lib/types';

export const FilesPage: React.FC = () => {
  const { t } = useTranslation();
  const [currentDir, setCurrentDir] = useState('/home/ntsc');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadDir = async (dir: string) => {
    setLoading(true);
    setError(null);
    try {
      const list = await ipc.listFiles(dir);
      setEntries(list);
      setCurrentDir(dir);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDir('/home/ntsc');
  }, []);

  const goUp = () => {
    if (currentDir === '/home/ntsc') return;
    const parent = currentDir.split('/').slice(0, -1).join('/') || '/home/ntsc';
    loadDir(parent.startsWith('/home/ntsc') ? parent : '/home/ntsc');
  };

  const uploadBrowserFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError(null);
    try {
      for (const file of Array.from(fileList)) {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = '';
        for (let i = 0; i < bytes.length; i++) {
          binary += String.fromCharCode(bytes[i]);
        }
        const b64 = btoa(binary);
        await ipc.uploadFile(currentDir, file.name, b64);
      }
      setToast(t('files.uploadSuccess'));
      await loadDir(currentDir);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDownload = async (entry: FileEntry) => {
    setError(null);
    try {
      const res = await ipc.downloadFile(entry.path);
      setToast(`${t('files.downloadSuccess')}: ${res.host_path}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-4 pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-100">{t('files.title')}</h1>
          <p className="mt-0.5 text-xs text-slate-400">{t('files.subtitle')}</p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={goUp}
            disabled={currentDir === '/home/ntsc'}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-40"
          >
            <ArrowUp className="h-3.5 w-3.5" />
            {t('files.upDir')}
          </button>

          <button
            type="button"
            onClick={() => loadDir(currentDir)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            {t('files.refresh')}
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
          >
            <Upload className="h-3.5 w-3.5" />
            {t('files.uploadBtn')}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              uploadBrowserFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      {/* Breadcrumb + Quick Captures shortcut */}
      <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/70 px-3.5 py-2 text-xs font-mono-code">
        <span className="text-cyan-300">{currentDir}</span>
        <button
          type="button"
          onClick={() => loadDir('/home/ntsc/captures')}
          className="inline-flex items-center gap-1 text-emerald-300 hover:underline"
        >
          <Waves className="h-3.5 w-3.5" />
          /home/ntsc/captures
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3.5 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      {toast && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/30 px-3.5 py-2 text-xs text-emerald-200">
          {toast}
        </div>
      )}

      {/* Drag & Drop Zone + Explorer Table */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          uploadBrowserFiles(e.dataTransfer.files);
        }}
        className={`rounded-xl border transition ${
          dragging
            ? 'border-cyan-400 bg-cyan-950/20'
            : 'border-slate-800 bg-slate-900/80'
        }`}
      >
        <div className="border-b border-slate-800/80 px-4 py-2 text-center text-[11px] text-slate-400">
          {t('files.dropHint')}
        </div>

        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 bg-slate-950/80 text-slate-400">
            <tr>
              <th className="px-4 py-2.5">{t('files.name')}</th>
              <th className="px-4 py-2.5">{t('files.size')}</th>
              <th className="px-4 py-2.5">{t('files.modified')}</th>
              <th className="px-4 py-2.5 text-right">{t('files.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {entries.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                  {t('files.empty')}
                </td>
              </tr>
            ) : (
              entries.map((entry) => {
                const isPcap =
                  entry.name.endsWith('.pcapng') || entry.name.endsWith('.pcap');
                return (
                  <tr key={entry.path} className="hover:bg-slate-800/30">
                    <td className="px-4 py-2.5">
                      {entry.is_dir ? (
                        <button
                          type="button"
                          onClick={() => loadDir(entry.path)}
                          className="inline-flex items-center gap-2 font-medium text-cyan-300 hover:underline"
                        >
                          <Folder className="h-4 w-4 text-amber-400" />
                          {entry.name}
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-2 font-mono-code text-slate-200">
                          {isPcap ? (
                            <Waves className="h-4 w-4 text-sky-400" />
                          ) : (
                            <FileCode2 className="h-4 w-4 text-slate-400" />
                          )}
                          {entry.name}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono-code text-slate-400">
                      {entry.is_dir ? '—' : formatBytes(entry.size)}
                    </td>
                    <td className="px-4 py-2.5 font-mono-code text-slate-400">
                      {entry.modified}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {!entry.is_dir && (
                        <button
                          type="button"
                          onClick={() => handleDownload(entry)}
                          className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium ${
                            isPcap
                              ? 'bg-sky-500/20 text-sky-200 hover:bg-sky-500/30'
                              : 'border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          <Download className="h-3 w-3" />
                          {isPcap ? t('files.downloadPcap') : t('files.download')}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
