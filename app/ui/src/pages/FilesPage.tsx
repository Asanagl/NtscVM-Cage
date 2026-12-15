import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowUp,
  Download,
  File,
  Folder,
  FolderUp,
  RefreshCw,
  Save,
} from 'lucide-react';
import type { AppSnapshot, FileEntry } from '../lib/types';
import { bytesToBase64 } from '../lib/encoding';
import { formatBytes, ipc } from '../lib/ipc';

interface FilesPageProps {
  snapshot: AppSnapshot;
}

const ROOT_DIR = '/home/ntsc';

export const FilesPage: React.FC<FilesPageProps> = React.memo(({ snapshot }) => {
  const { t } = useTranslation();
  const running = snapshot.runtime.state === 'Running';
  const activeInstanceId =
    snapshot.config.active_instance_id ?? snapshot.runtime.instance_id ?? 'default';

  const [dirPath, setDirPath] = useState(ROOT_DIR);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [transferBusy, setTransferBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const reqSeqRef = useRef(0);

  const loadDir = useCallback(
    async (target: string) => {
      if (!running) return;
      const reqId = ++reqSeqRef.current;
      setLoading(true);
      setErrorMsg(null);
      try {
        const list = await ipc.listFiles(target);
        if (reqId !== reqSeqRef.current) return;
        setEntries(list);
      } catch (e) {
        if (reqId !== reqSeqRef.current) return;
        setErrorMsg(e instanceof Error ? e.message : String(e));
      } finally {
        if (reqId === reqSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [running]
  );

  useEffect(() => {
    reqSeqRef.current++;
    setDirPath(ROOT_DIR);
    setEntries([]);
    setNotice(null);
    setErrorMsg(null);
  }, [activeInstanceId, running]);

  useEffect(() => {
    if (running) {
      void loadDir(dirPath);
    }
  }, [dirPath, running, activeInstanceId, loadDir]);

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || transferBusy) return;
    setTransferBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      for (const f of Array.from(fileList)) {
        const buf = await f.arrayBuffer();
        const b64 = bytesToBase64(new Uint8Array(buf));
        await ipc.uploadFile(dirPath, f.name, b64);
        setNotice(t('files.uploadOk', { name: f.name }));
      }
      await loadDir(dirPath);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setTransferBusy(false);
    }
  };

  const handleDownload = async (entry: FileEntry, askDestination: boolean) => {
    if (transferBusy) return;
    setTransferBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      let destPath: string | undefined;
      if (askDestination) {
        const picked = await ipc.saveFile(entry.name);
        if (!picked) return;
        destPath = picked;
      }
      const res = await ipc.downloadFile(entry.path, destPath);
      setNotice(t('files.downloadOk', { path: res.host_path }));
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setTransferBusy(false);
    }
  };

  const handleGoUp = () => {
    if (dirPath === ROOT_DIR || dirPath === '/') return;
    const parts = dirPath.replace(/\/+$/, '').split('/');
    parts.pop();
    const parent = parts.join('/') || '/';
    setDirPath(parent.startsWith(ROOT_DIR) ? parent : ROOT_DIR);
  };

  return (
    <div className="section-gap">
      <div className="page-header">
        <h1 className="page-title">{t('files.title')}</h1>
        {running && (
          <div className="btn-group">
            <button
              type="button"
              className="btn btn-sm"
              onClick={handleGoUp}
              disabled={dirPath === ROOT_DIR || loading || transferBusy}
            >
              <ArrowUp size={13} />
              <span>{t('files.upBtn')}</span>
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => loadDir(dirPath)}
              disabled={loading || transferBusy}
            >
              <RefreshCw size={13} />
              <span>{t('files.refreshBtn')}</span>
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={transferBusy}
              onClick={() => fileInputRef.current?.click()}
            >
              <FolderUp size={14} />
              <span>{t('files.uploadBtn')}</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                void handleUploadFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </div>
        )}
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

      {!running ? (
        <div className="card" style={{ padding: 24, fontSize: 13, color: 'var(--text-secondary)' }}>
          {t('files.notRunning')}
        </div>
      ) : (
        <section
          className={`card table-card${dragging ? ' dragging' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDragging(false);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void handleUploadFiles(e.dataTransfer.files);
          }}
        >
          <div className="drop-strip row-between">
            <span className="font-mono-code" style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
              {t('files.currentPath')}: {dirPath}
            </span>
          </div>

          {entries.length === 0 ? (
            <div style={{ padding: 24, fontSize: 13, color: 'var(--text-muted)' }}>{t('files.emptyDir')}</div>
          ) : (
            <div className="table-scroll">
              <table className="clean-table">
                <thead>
                  <tr>
                    <th>{t('files.colName')}</th>
                    <th>{t('files.colSize')}</th>
                    <th>{t('files.colModified')}</th>
                    <th>{t('files.colAction')}</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((entry) => (
                    <tr key={entry.path}>
                      <td>
                        {entry.is_dir ? (
                          <button
                            type="button"
                            className="link-btn"
                            onClick={() => setDirPath(entry.path)}
                          >
                            <Folder size={14} />
                            <span>{entry.name}</span>
                          </button>
                        ) : (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                            <File size={14} style={{ color: 'var(--text-muted)' }} />
                            <span className="font-mono-code">{entry.name}</span>
                          </span>
                        )}
                      </td>
                      <td className="font-mono-code">
                        {entry.is_dir ? '-' : formatBytes(entry.size)}
                      </td>
                      <td className="font-mono-code" style={{ color: 'var(--text-muted)' }}>
                        {entry.modified}
                      </td>
                      <td>
                        {!entry.is_dir && (
                          <div className="btn-group">
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={transferBusy}
                              onClick={() => handleDownload(entry, false)}
                            >
                              <Download size={13} />
                              <span>{t('files.downloadBtn')}</span>
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={transferBusy}
                              onClick={() => handleDownload(entry, true)}
                            >
                              <Save size={13} />
                              <span>{t('files.saveAsBtn')}</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
});

FilesPage.displayName = 'FilesPage';
