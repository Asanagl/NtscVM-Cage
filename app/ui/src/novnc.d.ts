declare module '@novnc/novnc' {
  export default class RFB {
    scaleViewport: boolean;
    resizeSession: boolean;
    constructor(target: HTMLElement, url: string);
    sendCtrlAltDel(): void;
    clipboardPasteFrom(text: string): void;
    disconnect(): void;
    addEventListener(event: string, cb: () => void): void;
  }
}
