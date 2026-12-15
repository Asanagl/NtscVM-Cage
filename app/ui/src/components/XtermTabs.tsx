import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { isTauriRuntime } from '../lib/ipc';

export interface XtermPaneHandle {
  sendCommand: (cmd: string) => void;
  reconnect: () => void;
}

interface XtermPaneProps {
  wsUrl: string | null;
  active: boolean;
  visible?: boolean;
  onStatusChange?: (connected: boolean) => void;
}

export const XtermPane = React.memo(
  React.forwardRef<XtermPaneHandle, XtermPaneProps>(
    ({ wsUrl, active, visible = true, onStatusChange }, ref) => {
      const containerRef = useRef<HTMLDivElement | null>(null);
      const termRef = useRef<Terminal | null>(null);
      const fitRef = useRef<FitAddon | null>(null);
      const wsRef = useRef<WebSocket | null>(null);
      const statusCbRef = useRef(onStatusChange);
      statusCbRef.current = onStatusChange;
      const [reconnectTick, setReconnectTick] = useState(0);
      const [hasBeenVisible, setHasBeenVisible] = useState(Boolean(visible && active));

      useEffect(() => {
        if (visible && active && !hasBeenVisible) {
          setHasBeenVisible(true);
        }
      }, [visible, active, hasBeenVisible]);

      const writeToSession = (data: string) => {
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(data);
        } else if (termRef.current && !isTauriRuntime()) {
          termRef.current.write(data.replace(/\r?\n/g, '\r\n'));
          if (data.endsWith('\n') || data.endsWith('\r')) {
            termRef.current.write('\r\n\x1b[32mntsc@ntscvm-cage\x1b[0m:\x1b[36m~\x1b[0m$ ');
          }
        }
      };

      const sendResizeFrame = () => {
        const term = termRef.current;
        if (term && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows })
          );
        }
      };

      useImperativeHandle(ref, () => ({
        sendCommand: (cmd: string) => {
          writeToSession(`${cmd}\r`);
          termRef.current?.focus();
        },
        reconnect: () => setReconnectTick((n) => n + 1),
      }));

      useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        const term = new Terminal({
          cursorBlink: true,
          fontSize: 13.5,
          lineHeight: 1.45,
          fontFamily: 'ui-monospace, "Cascadia Code", "JetBrains Mono", Consolas, monospace',
          theme: {
            background: '#111113',
            foreground: '#e4e4e7',
            cursor: '#fafafa',
            cursorAccent: '#111113',
            selectionBackground: 'rgba(96, 165, 250, 0.3)',
            black: '#18181b',
            red: '#f87171',
            green: '#34d399',
            yellow: '#fbbf24',
            blue: '#60a5fa',
            magenta: '#a78bfa',
            cyan: '#22d3ee',
            white: '#e4e4e7',
          },
        });
        const fitAddon = new FitAddon();
        term.loadAddon(fitAddon);

        try {
          term.open(container);
          fitAddon.fit();
        } catch {
          // jsdom does not implement canvas metrics
        }

        termRef.current = term;
        fitRef.current = fitAddon;

        const dataDisp = term.onData((data) => {
          writeToSession(data);
        });

        let rafId = 0;
        const resizeObserver = new ResizeObserver(() => {
          if (rafId) cancelAnimationFrame(rafId);
          rafId = requestAnimationFrame(() => {
            rafId = 0;
            try {
              if (!containerRef.current || containerRef.current.clientWidth <= 0) return;
              fitAddon.fit();
              sendResizeFrame();
            } catch {
              // ignore resize errors during unmount
            }
          });
        });
        resizeObserver.observe(container);

        return () => {
          if (rafId) cancelAnimationFrame(rafId);
          dataDisp.dispose();
          resizeObserver.disconnect();
          wsRef.current?.close();
          wsRef.current = null;
          term.dispose();
          termRef.current = null;
        };
      }, []);

      useEffect(() => {
        const term = termRef.current;
        if (!term || !hasBeenVisible) return;

        wsRef.current?.close();
        wsRef.current = null;

        if (!wsUrl) {
          statusCbRef.current?.(false);
          return;
        }

        if (!isTauriRuntime()) {
          term.clear();
          term.writeln('\x1b[36mNtscVM-Cage Preview PTY Shell\x1b[0m');
          term.writeln('eth0: 10.0.2.15/24  gw: 10.0.2.2  dns: 10.0.2.3');
          term.write('\x1b[32mntsc@ntscvm-cage\x1b[0m:\x1b[36m~\x1b[0m$ ');
          statusCbRef.current?.(true);
          return;
        }

        const ws = new WebSocket(wsUrl);
        ws.binaryType = 'arraybuffer';
        wsRef.current = ws;

        ws.onopen = () => {
          statusCbRef.current?.(true);
          ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
        };
        ws.onmessage = (evt) => {
          if (evt.data instanceof ArrayBuffer) {
            term.write(new Uint8Array(evt.data));
          } else if (typeof evt.data === 'string') {
            term.write(evt.data);
          }
        };
        ws.onerror = () => {
          statusCbRef.current?.(false);
        };
        ws.onclose = () => {
          statusCbRef.current?.(false);
          term.writeln('\r\n\x1b[33m[PTY disconnected — click Reconnect to resume]\x1b[0m');
        };

        return () => {
          ws.onopen = null;
          ws.onmessage = null;
          ws.onerror = null;
          ws.onclose = null;
          ws.close();
        };
      }, [wsUrl, reconnectTick, hasBeenVisible]);

      useEffect(() => {
        if (active && visible) {
          const raf = requestAnimationFrame(() => {
            try {
              if (containerRef.current && containerRef.current.clientWidth > 0) {
                fitRef.current?.fit();
                sendResizeFrame();
              }
              termRef.current?.focus();
            } catch {
              // ignore
            }
          });
          return () => cancelAnimationFrame(raf);
        }
      }, [active, visible]);

      return (
        <div
          ref={containerRef}
          className="xterm-host"
          style={{ display: active ? 'block' : 'none' }}
        />
      );
    }
  )
);

XtermPane.displayName = 'XtermPane';
