# Changelog

All notable changes to **NtscVM-Cage** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.1] - 2026-12-14

### Added
- **Windows Host & QEMU Process Telemetry (`ntscvm-core`, `app/src-tauri`)**:
  - Added `HostMetricsSampler` (`crates/ntscvm-core/src/host_metrics.rs`) using Win32 `GetSystemTimes`, `GlobalMemoryStatusEx`, `GetProcessTimes`, and `K32GetProcessMemoryInfo` to report host logical cores, host total CPU/RAM utilization, and QEMU process CPU/Working Set footprint inside `AppSnapshot.host`.
  - Added `HostFootprintCard` (`app/ui/src/components/HostFootprintCard.tsx`) with stacked hairline comparison bars (`QEMU Process` vs `OS & Other Apps`) and dynamic headroom load badge.
- **Minimalist High-Whitespace UI & Branding (`app/ui`)**:
  - Added Light theme default (`#fafafa` canvas / `#ffffff` surfaces / `1px` hairlines) with 1-click Dark theme toggle (`localStorage` persisted `ntscvm-theme` + `document.documentElement.dataset.theme`).
  - Redesigned brand icon (`BrandLogo.tsx` & inline SVG favicon in `index.html`) as a crisp `48×48` (`32×32` mobile) caged Linux penguin (Tux).
  - Replaced fixed wide sidebar with a collapsible minimalist left sidebar (`Sidebar.tsx`: `244px` expanded ↔ `68px` icon-only rail with hover tooltips on desktop; off-canvas slide-over drawer + mobile topbar + bottom quick nav below `860px`).
  - Added 60s rolling SVG telemetry sparklines (`Sparkline.tsx`) on Overview, custom accessible `ConfirmDialog` (`role="alertdialog"`, `Escape` + backdrop close) replacing `window.confirm`, and lowered Tauri `minWidth`/`minHeight` to `360×580` in `app/src-tauri/tauri.conf.json`.

### Changed & Fixed
- Replaced overlapping `setInterval` polling with sequential `useVmSnapshot` + structural sharing (`reconcileSnapshot`), in-flight deduplication, and `document.hidden` visibility pausing.
- Replaced O(N²) base64 loop in `FilesPage.tsx` with chunked encoding (`bytesToBase64`), added clean offline empty state when VM is stopped, enforced strict `1..=65535` integer port validation in `PortsPage.tsx`, fixed capture-stop banner persistence in `OverviewPage.tsx`, preserved dirty form drafts in `SettingsPage.tsx`, and added timer unmount cleanup (`useSafeTimeout`).
- Bumped application version to `0.1.1` across Rust Workspace, CLI, `xtask`, Tauri app, React UI, and Guest Agent (keeping `0.1.0` `.qcow2` image filenames compatible); expanded test suite to 31 Rust + 12 Vitest + 17 Python pytest cases.

## [0.1.0] - 2026-12-08

### Added
- **Rust Core & CLI (`ntscvm-core`, `ntscvm-cli`)**:
  - Windows environment diagnostics (`ntscvm doctor`: OS build, disk space, WebView2, WHPX detection with `dism` remediation & TCG fallback, QEMU runtime integrity).
  - Multi-mirror concurrent speed-probing downloader with HTTP `206` Range resume, `Content-Range` validation, corrupt-mirror failover, strict SHA-256 verification, and local `.qcow2` import.
  - QEMU lifecycle & dual-disk isolation (`system.qcow2` relative backing overlay + `home.qcow2` `/home` data disk), `fw_cfg` diskless runtime injection, Win32 `JobObject` (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`) protection, per-data-dir `InstanceLock`, and dual-granularity resets (`system` / `factory` / `upgrade-desktop`).
  - Async QMP client for zero-restart dynamic `hostfwd_add` / `hostfwd_remove` port forwarding and graceful `system_powerdown`.
  - Sanitized diagnostic bundle exporter (`logs/events.jsonl` + redacted config/runtime state).
- **Guest Stack (`ntscvm-agent`, Debian 13 Layered Images)**:
  - Python `asyncio` + `aiohttp` guest daemon (`:7700`) with constant-time Bearer token auth, systemd `ConditionPathExists` build/runtime isolation, background APT mirror speed probe, proxy sync (`10.0.2.2:<port>`), and auto-discovery of active listening TCP/UDP ports.
  - Non-root `ntsc` PTY WebSocket shell & `/v1/exec` with `wireshark` and `sudo` supplementary groups, mutually exclusive `TigerVNC/websockify` and `xrdp` desktop session manager, symlink-safe `/v1/files*` transfer, and edge `tcpdump` `.pcapng` capture.
  - Layered Debian 13 (Trixie) image build recipes (`base` CLI networking toolkit + `desktop` XFCE4/noVNC/xrdp/Wireshark/Firefox ESR overlay).
- **Desktop Application (`app/src-tauri`, `app/ui`)**:
  - Tauri v2 + React 19 + TypeScript UI (`zh-CN` default & `en-US`) with 7 views: Setup Wizard, Overview & Live SLIRP Topology Map, Multi-tab `xterm.js` Terminal + Networking Cheat Sheet Drawer, Embedded `noVNC` + Windows `mstsc.exe` RDP Desktop, QMP Port Mapping + Auto-Discovery Banner, File Explorer/Transfer, and Settings.
- **Packaging & Distribution (`xtask`, `packaging/msix`)**:
  - Portable ZIP (`NtscVM-Cage_v0.1.0_x64-portable.zip`), NSIS per-user installer (`NtscVM-Cage_0.1.0_x64-setup.exe`), and Store-ready MSIX (`NtscVM-Cage_0.1.0_x64.msix`) with `SHA256SUMS.txt`.
- **Verification & Security Audit**:
  - Full `v0.1.0` security & architecture audit completed and verified (`docs/audits/CODE_REVIEW_v0.1.0.md`); Rust (29/29), Python `pytest` (17/17), UI `vitest` (6/6), Portable smoke test, and live WHPX E2E regression passed.
