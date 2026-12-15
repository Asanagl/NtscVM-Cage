/// <reference types="vite/client" />

declare module '@novnc/novnc' {
  export default class RFB {
    scaleViewport: boolean;
    resizeSession: boolean;
    constructor(target: HTMLElement, url: string, options?: { credentials?: { password?: string } });
    sendCtrlAltDel(): void;
    clipboardPasteFrom(text: string): void;
    disconnect(): void;
    addEventListener(event: string, cb: (evt?: unknown) => void): void;
  }
}

declare module 'node:fs' {
  export function readFileSync(path: string | URL, encoding: 'utf-8'): string;
}
