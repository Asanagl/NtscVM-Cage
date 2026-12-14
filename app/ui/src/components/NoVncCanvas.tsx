import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { MonitorPlay } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isTauriRuntime } from '../lib/ipc';

export interface NoVncCanvasHandle {
  sendCtrlAltDel: () => void;
  sendClipboard: (text: string) => void;
  setScaleViewport: (scale: boolean) => void;
}

interface NoVncCanvasProps {
  wsUrl: string | null;
  connected: boolean;
  scaleViewport: boolean;
  onConnectionChange?: (state: 'connected' | 'disconnected') => void;
}

interface RfbLike {
  scaleViewport: boolean;
  resizeSession: boolean;
  sendCtrlAltDel: () => void;
  clipboardPasteFrom: (text: string) => void;
  disconnect: () => void;
  addEventListener: (event: string, cb: () => void) => void;
}

export const NoVncCanvas = React.memo(
  React.forwardRef<NoVncCanvasHandle, NoVncCanvasProps>(
    ({ wsUrl, connected, scaleViewport, onConnectionChange }, ref) => {
      const { t } = useTranslation();
      const hostRef = useRef<HTMLDivElement | null>(null);
      const rfbRef = useRef<RfbLike | null>(null);
      const scaleRef = useRef(scaleViewport);
      scaleRef.current = scaleViewport;
      const onConnRef = useRef(onConnectionChange);
      onConnRef.current = onConnectionChange;

      const [status, setStatus] = useState<'idle' | 'connected' | 'error'>('idle');

      useImperativeHandle(ref, () => ({
        sendCtrlAltDel: () => {
          rfbRef.current?.sendCtrlAltDel();
        },
        sendClipboard: (text: string) => {
          rfbRef.current?.clipboardPasteFrom(text);
        },
        setScaleViewport: (scale: boolean) => {
          if (rfbRef.current) {
            rfbRef.current.scaleViewport = scale;
          }
        },
      }));

      useEffect(() => {
        if (!connected || !wsUrl || !hostRef.current) {
          rfbRef.current?.disconnect();
          rfbRef.current = null;
          setStatus('idle');
          return;
        }

        if (!isTauriRuntime()) {
          setStatus('connected');
          onConnRef.current?.('connected');
          return;
        }

        let cancelled = false;
        (async () => {
          try {
            const mod = await import('@novnc/novnc');
            if (cancelled || !hostRef.current) return;
            const RfbCtor = mod.default;
            const rfb = new RfbCtor(hostRef.current, wsUrl);
            rfb.scaleViewport = scaleRef.current;
            rfb.resizeSession = true;
            rfb.addEventListener('connect', () => {
              setStatus('connected');
              onConnRef.current?.('connected');
            });
            rfb.addEventListener('disconnect', () => {
              setStatus('idle');
              onConnRef.current?.('disconnected');
            });
            rfbRef.current = rfb;
          } catch {
            if (!cancelled) {
              setStatus('error');
              onConnRef.current?.('disconnected');
            }
          }
        })();

        return () => {
          cancelled = true;
          rfbRef.current?.disconnect();
          rfbRef.current = null;
        };
      }, [wsUrl, connected]);

      useEffect(() => {
        if (rfbRef.current) {
          rfbRef.current.scaleViewport = scaleViewport;
        }
      }, [scaleViewport]);

      return (
        <div className="novnc-stage">
          <div ref={hostRef} className="novnc-host" />
          {(!connected || !isTauriRuntime()) && (
            <div className="novnc-overlay">
              <div
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 12,
                  border: '1px solid #3f3f46',
                  background: '#111113',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#e4e4e7',
                }}
              >
                <MonitorPlay size={22} />
              </div>
              <strong>
                {status === 'connected'
                  ? `${t('desktop.vncConnected')} (${wsUrl ?? 'ws://127.0.0.1:16080'})`
                  : t('desktop.vncDisconnected')}
              </strong>
              <span className="mono" style={{ fontSize: 12, maxWidth: 420 }}>
                XFCE4 · TigerVNC (:5901) + websockify (:6080) · Wireshark &amp; Firefox ESR
              </span>
            </div>
          )}
        </div>
      );
    }
  )
);

NoVncCanvas.displayName = 'NoVncCanvas';
