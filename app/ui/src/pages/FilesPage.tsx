import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowUp,
  Download,
  FileCode2,
  Folder,
  FolderX,
  RefreshCw,
  Upload,
  Waves,
  X,
} from 'lucide-react';
import { useSafeTimeout } from '../hooks/useSafeTimeout';
import { bytesToBase64 } from '../lib/encoding';
import { formatBytes, ipc } from '../lib/ipc';
import type { FileEntry } from '../lib/types';

interface FilesPageProps {
  running: boolean;
  onNavigateOverview?: () => void;
}

export const FilesPage: React.FC<FilesPageProps> = ({ running, onNavigateOverview }) => {
  const { t } = useTranslation();
  const [currentDir, setCurrentDir] = useState('/home/ntsc');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);
  const { schedule: scheduleToastClear } = useSafeTimeout();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const showToast = useCallback(
    (msg: string) => {
      setToast(msg);
      scheduleToastClear(() => setToast(null), 5000);
    },
    [scheduleToastClear]
  );

  const loadDir = useCallback(
    async (dir: string) => {
      if (!running) return;
      setLoading(true);
      setError(null);
      try {
        const list = await ipc.listFiles(dir);
        if (!mountedRef.current) return;
        setEntries(list);
        setCurrentDir(dir);
      } catch (err) {
        if (!mountedRef.current) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (mountedRef.current) {
          setLoading(false);
        }
      }
    },
    [running]
  );

  useEffect(() => {
    if (running) {
      void loadDir('/home/ntsc');
    } else {
      setEntries([]);
      setError(null);
      setDragging(false);
    }
  }, [running, loadDir]);

  const goUp = () => {
    if (currentDir === '/home/ntsc') return;
    const parent = currentDir.split('/').slice(0, -1).join('/') || '/home/ntsc';
    void loadDir(parent.startsWith('/home/ntsc') ? parent : '/home/ntsc');
  };

  const uploadBrowserFiles = async (fileList: FileList | null) => {
    if (!running || !fileList || fileList.length === 0) return;
    setError(null);
    try {
      for (const file of Array.from(fileList)) {
        const buf = await file.arrayBuffer();
        const b64 = bytesToBase64(new Uint8Array(buf));
        await ipc.uploadFile(currentDir, file.name, b64);
      }
      if (!mountedRef.current) return;
      showToast(t('files.uploadSuccess'));
      await loadDir(currentDir);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDownload = async (entry: FileEntry) => {
    if (!running) return;
    setError(null);
    try {
      const res = await ipc.downloadFile(entry.path);
      if (!mountedRef.current) return;
      showToast(`${t('files.downloadSuccess')}: ${res.host_path}`);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="section-gap">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('files.title')}</h1>
          <p className="page-subtitle">{t('files.subtitle')}</p>
        </div>

        <div className="btn-group">
          <button
            type="button"
            className="btn"
            onClick={goUp}
            disabled={!running || currentDir === '/home/ntsc'}
          >
            <ArrowUp size={13} />
            {t('files.upDir')}
          </button>

          <button
            type="button"
            className="btn"
            onClick={() => void loadDir(currentDir)}
            disabled={!running || loading}
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : undefined} />
            {t('files.refresh')}
          </button>

          <button
            type="button"
            className="btn btn-primary"
            disabled={!running}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={13} />
            {t('files.uploadBtn')}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              void uploadBrowserFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      {!running ? (
        <section className="card empty-state" aria-label={t('files.offlineTitle')}>
          <div className="empty-state-icon">
            <FolderX size={20} />
          </div>
          <div className="empty-state-title">{t('files.offlineTitle')}</div>
          <p style={{ margin: 0, maxWidth: 420 }}>{t('files.offlineDesc')}</p>
          {onNavigateOverview && (
            <button
              type="button"
              className="btn btn-primary"
              style={{ marginTop: 8 }}
              onClick={onNavigateOverview}
            >
              {t('files.goOverview')}
            </button>
          )}
        </section>
      ) : (
        <>
          {/* Breadcrumb + Quick Captures Shortcut */}
          <div className="card card-compact row-between">
            <span className="mono" style={{ fontSize: 13 }}>
              {currentDir}
            </span>
            <button
              type="button"
              className="btn btn-sm mono"
              onClick={() => void loadDir('/home/ntsc/captures')}
            >
              <Waves size={13} />
              /home/ntsc/captures
            </button>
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

          {toast && (
            <div className="notice-banner ok" role="status">
              <span>{toast}</span>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setToast(null)}
                aria-label={t('app.dismiss')}
              >
                <X size={13} />
              </button>
            </div>
          )}

          {/* Drag & Drop Zone + Explorer Table / Mobile Stacked Cards */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void uploadBrowserFiles(e.dataTransfer.files);
            }}
            className={`card table-card${dragging ? ' dragging' : ''}`}
          >
            <div className="drop-strip">{t('files.dropHint')}</div>

            <table className="clean-table responsive">
              <thead>
                <tr>
                  <th>{t('files.name')}</th>
                  <th>{t('files.size')}</th>
                  <th>{t('files.modified')}</th>
                  <th style={{ textAlign: 'right' }}>{t('files.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {entries.length === 0 ? (
                  <tr>
                    <td
                      colSpan={4}
                      className="text-muted"
                      style={{ textAlign: 'center', padding: 32 }}
                    >
                      {t('files.empty')}
                    </td>
                  </tr>
                ) : (
                  entries.map((entry) => {
                    const isPcap =
                      entry.name.endsWith('.pcapng') || entry.name.endsWith('.pcap');
                    return (
                      <tr key={entry.path}>
                        <td>
                          {entry.is_dir ? (
                            <button
                              type="button"
                              className="link-btn"
                              onClick={() => void loadDir(entry.path)}
                            >
                              <Folder size={15} />
                              {entry.name}
                            </button>
                          ) : (
                            <span
                              className="mono"
                              style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}
                            >
                              {isPcap ? (
                                <Waves size={14} style={{ color: 'var(--accent-cyan)' }} />
                              ) : (
                                <FileCode2 size={14} style={{ color: 'var(--text-muted)' }} />
                              )}
                              {entry.name}
                            </span>
                          )}
                        </td>
                        <td className="mono text-secondary">
                          {entry.is_dir ? '—' : formatBytes(entry.size)}
                        </td>
                        <td className="mono text-muted">{entry.modified}</td>
                        <td style={{ textAlign: 'right' }}>
                          {!entry.is_dir && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => void handleDownload(entry)}
                            >
                              <Download size={12} />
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

            <div className="mobile-cards-list">
              {entries.length === 0 ? (
                <div className="text-muted" style={{ textAlign: 'center', padding: 20 }}>
                  {t('files.empty')}
                </div>
              ) : (
                entries.map((entry) => {
                  const isPcap =
                    entry.name.endsWith('.pcapng') || entry.name.endsWith('.pcap');
                  return (
                    <div key={entry.path} className="flow-row stacked">
                      <div className="row-between">
                        {entry.is_dir ? (
                          <button
                            type="button"
                            className="link-btn"
                            onClick={() => void loadDir(entry.path)}
                          >
                            <Folder size={14} />
                            {entry.name}
                          </button>
                        ) : (
                          <span className="mono" style={{ fontWeight: 500 }}>
                            {entry.name}
                          </span>
                        )}
                        <span className="mono text-muted">
                          {entry.is_dir ? 'DIR' : formatBytes(entry.size)}
                        </span>
                      </div>
                      {!entry.is_dir && (
                        <div className="row-between">
                          <span className="mono text-muted">{entry.modified}</span>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void handleDownload(entry)}
                          >
                            <Download size={12} />
                            {isPcap ? t('files.downloadPcap') : t('files.download')}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
