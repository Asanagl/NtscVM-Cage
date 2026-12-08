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
  onStatusChange?: (connected: boolean) => void;
}

export const XtermPane = React.forwardRef<XtermPaneHandle, XtermPaneProps>(
  ({ wsUrl, active, onStatusChange }, ref) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const termRef = useRef<Terminal | null>(null);
    const fitRef = useRef<FitAddon | null>(null);
    const wsRef = useRef<WebSocket | null>(null);
    const [reconnectTick, setReconnectTick] = useState(0);

    const writeToSession = (data: string) => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(data);
      } else if (termRef.current && !isTauriRuntime()) {
        // Standalone mock preview echo
        termRef.current.write(data.replace(/\r?\n/g, '\r\n'));
        if (data.endsWith('\n') || data.endsWith('\r')) {
          termRef.current.write('\r\n\x1b[32mntsc@ntscvm-cage\x1b[0m:\x1b[36m~\x1b[0m$ ');
        }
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
        fontFamily: '"JetBrains Mono", "Cascadia Code", Consolas, monospace',
        theme: {
          background: '#020617',
          foreground: '#e2e8f0',
          cursor: '#22d3ee',
          selectionBackground: '#0e7490',
          green: '#34d399',
          cyan: '#22d3ee',
          blue: '#60a5fa',
        },
      });
      const fitAddon = new FitAddon();
      term.loadAddon(fitAddon);

      try {
        term.open(container);
        fitAddon.fit();
      } catch {
        // jsdom doesn't implement full canvas metrics
      }

      termRef.current = term;
      fitRef.current = fitAddon;

      const dataDisp = term.onData((data) => {
        writeToSession(data);
      });

      const resizeObserver = new ResizeObserver(() => {
        try {
          fitAddon.fit();
          if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
            wsRef.current.send(
              JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows })
            );
          }
        } catch {
          // ignore resize errors during unmount
        }
      });
      resizeObserver.observe(container);

      return () => {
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
      if (!term) return;

      wsRef.current?.close();
      wsRef.current = null;

      if (!wsUrl) {
        onStatusChange?.(false);
        return;
      }

      if (!isTauriRuntime()) {
        // Preview mock terminal banner when running standalone Vite
        term.writeln('\x1b[36mNtscVM-Cage Debian 13 (Trixie) — Mock Preview PTY\x1b[0m');
        term.writeln('eth0: 10.0.2.15/24  gw: 10.0.2.2  dns: 10.0.2.3');
        term.write('\x1b[32mntsc@ntscvm-cage\x1b[0m:\x1b[36m~\x1b[0m$ ');
        onStatusChange?.(true);
        return;
      }

      const ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;

      ws.onopen = () => {
        onStatusChange?.(true);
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
        onStatusChange?.(false);
      };
      ws.onclose = () => {
        onStatusChange?.(false);
        term.writeln('\r\n\x1b[33m[PTY disconnected — click Reconnect to resume]\x1b[0m');
      };

      return () => {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        ws.close();
      };
    }, [wsUrl, reconnectTick]);

    useEffect(() => {
      if (active) {
        try {
          fitRef.current?.fit();
          termRef.current?.focus();
        } catch {
          // ignore
        }
      }
    }, [active]);

    return (
      <div
        ref={containerRef}
        className={`h-full w-full bg-slate-950 p-2 ${active ? 'block' : 'hidden'}`}
      />
    );
  }
);

XtermPane.displayName = 'XtermPane';
