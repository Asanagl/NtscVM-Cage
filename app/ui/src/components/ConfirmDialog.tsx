import React, { useEffect, useId, useRef } from 'react';
import { AlertTriangle } from 'lucide-react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
  tone?: 'danger' | 'warn' | 'primary';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = React.memo(
  ({
    open,
    title,
    description,
    confirmLabel,
    cancelLabel,
    tone = 'danger',
    busy = false,
    onConfirm,
    onCancel,
  }) => {
    const titleId = useId();
    const descId = useId();
    const cancelRef = useRef<HTMLButtonElement | null>(null);

    useEffect(() => {
      if (!open) return;
      cancelRef.current?.focus();
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && !busy) {
          e.preventDefault();
          onCancel();
        }
      };
      document.addEventListener('keydown', onKeyDown);
      return () => document.removeEventListener('keydown', onKeyDown);
    }, [open, busy, onCancel]);

    if (!open) return null;

    const confirmClass =
      tone === 'danger'
        ? 'btn btn-danger-solid'
        : tone === 'warn'
        ? 'btn btn-primary'
        : 'btn btn-primary';

    return (
      <div
        className="modal-backdrop"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        onClick={(e) => {
          if (e.target === e.currentTarget && !busy) {
            onCancel();
          }
        }}
      >
        <div className="modal-panel">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            {tone !== 'primary' && (
              <AlertTriangle
                size={18}
                style={{
                  color: tone === 'danger' ? 'var(--status-err)' : 'var(--status-warn)',
                  flexShrink: 0,
                }}
              />
            )}
            <h3 id={titleId} className="modal-title" style={{ margin: 0 }}>
              {title}
            </h3>
          </div>
          <p id={descId} className="modal-desc">
            {description}
          </p>
          <div className="modal-actions">
            <button
              ref={cancelRef}
              type="button"
              className="btn"
              disabled={busy}
              onClick={onCancel}
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              className={confirmClass}
              disabled={busy}
              onClick={onConfirm}
            >
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    );
  }
);

ConfirmDialog.displayName = 'ConfirmDialog';
