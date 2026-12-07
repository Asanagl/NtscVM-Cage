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

export const NoVncCanvas = React.forwardRef<NoVncCanvasHandle, NoVncCanvasProps>(
  ({ wsUrl, connected, scaleViewport, onConnectionChange }, ref) => {
    const { t } = useTranslation();
    const hostRef = useRef<HTMLDivElement | null>(null);
    const rfbRef = useRef<RfbLike | null>(null);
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
        // Standalone Vite preview placeholder
        setStatus('connected');
        onConnectionChange?.('connected');
        return;
      }

      let cancelled = false;
      (async () => {
        try {
          const mod = await import('@novnc/novnc');
          if (cancelled || !hostRef.current) return;
          const RfbCtor = mod.default;
          const rfb = new RfbCtor(hostRef.current, wsUrl);
          rfb.scaleViewport = scaleViewport;
          rfb.resizeSession = true;
          rfb.addEventListener('connect', () => {
            setStatus('connected');
            onConnectionChange?.('connected');
          });
          rfb.addEventListener('disconnect', () => {
            setStatus('idle');
            onConnectionChange?.('disconnected');
          });
          rfbRef.current = rfb;
        } catch {
          if (!cancelled) {
            setStatus('error');
            onConnectionChange?.('disconnected');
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
      <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
        <div ref={hostRef} className="h-full w-full" />
        {(!connected || !isTauriRuntime()) && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-950/85 p-6 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-cyan-500/15 text-cyan-400">
              <MonitorPlay className="h-7 w-7" />
            </div>
            <div className="text-sm font-semibold text-slate-200">
              {status === 'connected'
                ? `${t('desktop.vncConnected')} (${wsUrl ?? 'ws://127.0.0.1:16080'})`
                : t('desktop.vncDisconnected')}
            </div>
            <div className="max-w-md text-xs text-slate-400">
              XFCE4 · TigerVNC (:5901) + websockify (:6080) · Wireshark &amp; Firefox ESR
            </div>
          </div>
        )}
      </div>
    );
  }
);

NoVncCanvas.displayName = 'NoVncCanvas';
