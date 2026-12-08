# Changelog

All notable changes to **NtscVM-Cage** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
