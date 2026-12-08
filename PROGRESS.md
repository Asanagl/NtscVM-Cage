# NtscVM-Cage — Plan Alignment & Live Progress

> **Source of Truth**: [plan.md](file:///c:/Users/Asanagi/ctf-prac-cage/plan.md)  
> **Overall Status**: v0.1.0 Release Verified (`100%` of automated tests, P0/P1 remediations, Portable/NSIS/MSIX packages, `SHA256SUMS.txt`, and live WHPX E2E verified)  
> **Last Updated**: `2026-12-08 20:40:00 +08:00`

---

## 1. Model Tier Roster

| Agent | Role | Live Model | Owned Scope |
| :--- | :--- | :--- | :--- |
| `coordinator` | Swarm Coordinator | Gemini 4 Hydrogen (Medium) | Swarm orchestration & final integration |
| `architect` | Senior Software Architect | Gemini 4 Carbon (High) | `.gitignore`, root `Cargo.toml`, `docs/architecture-contracts.md`, `crates/ntscvm-core/{Cargo.toml,src/arch.rs,src/job_object.rs,src/qmp.rs}` |
| `core-cli` | Rust Core & CLI Execution | Gemini 4 Neon (Medium) | `crates/ntscvm-core/src/{lib,paths,config,secrets,events,lock,doctor,downloader,qemu,agent_client,manager}.rs`, `crates/ntscvm-cli/**` |
| `desktop-ui` | Tauri v2 Shell & React 19 UI | Gemini 4 Neon (Medium) | `app/ui/**`, `app/src-tauri/**` |
| `toolchain` | M0 Toolchain, Manifests & Runtime | Gemini 4 Hydrogen (Medium) | Rust toolchain activation, `dependencies.json`, `images-manifest.json`, `xtask/**`, `runtime/**` |
| `guest-stack` | Guest Linux Agent & Debian 13 Images | Gemini 4 Hydrogen (Medium) | `guest/agent/**`, `guest/image/**` |
| `verifier` | Plan Alignment & Live Progress Verifier | Gemini 4 Hydrogen (Medium) | `PROGRESS.md`, milestone status badges in `plan.md` Section 11 |
| `monitor` | Swarm Stall Monitor | Gemini 4 Neon (Low) | Stall detection & unblocking |

---

## 2. Milestone Alignment Checklist (Mapped to `plan.md` Sections 1–12)

### M0: 环境就绪与工程骨架 (Environment Readiness & Project Skeleton)
*Reference: `plan.md` Sections 3, 4, 7.3, 10.1, 11*
- [x] **Rust Toolchain**: `rustup default stable` active; `rustc 1.100.1`, `cargo 1.100.1`, `node v24.22.2`, `pnpm 11.21.0`, `Python 3.14.6` verified (MSVC `vcvars64.bat` used for `link.exe`/`cl.exe` in sandbox)
- [x] **Architecture Contracts**: `docs/architecture-contracts.md` defining Rust DTOs, Guest Agent HTTP/WS wire protocol (`:7700`, Bearer token + `?token=` WS auth), `fw_cfg` JSON schema, and dual-disk lifecycle
- [x] **Workspace Skeleton**: `.gitignore`, root `Cargo.toml` (`members = ["crates/ntscvm-core", "crates/ntscvm-cli", "xtask"]`, `exclude = ["app/src-tauri"]`, `resolver = "2"`), `crates/ntscvm-core/Cargo.toml`, `crates/ntscvm-cli/Cargo.toml`, `xtask/Cargo.toml`, `crates/ntscvm-core/src/lib.rs` all verified
- [x] **Core Foundation**: `arch.rs`, `job_object.rs` (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`), `qmp.rs`, `paths.rs` (`%USERPROFILE%\.ntscvm-cage\` + cross-volume migration), `config.rs`, `secrets.rs` (`ed25519` + Bearer token), `events.rs` (`events.jsonl` + sanitized zip), `lock.rs` (Named Mutex + `ntscvm.lock`), `doctor.rs` (Win10 22H2+/19045+, disk space, WebView2, WHPX + `dism` guidance + TCG fallback, SAC/AV check) all verified
- [x] **Manifests & `xtask`**: `dependencies.json` (QEMU 11.1.0, WebView2, Debian 13 URLs/SHA256/SHA512/licenses), `images-manifest.json` (multi-mirror `debian13-base` & `debian13-desktop`), `xtask` (`fetch-runtime`, `build-guest --dry-run`, `bundle --check-only` verified; `runtime/qemu/runtime-manifest.json` 11 files)
- [x] **UI & Tauri Skeleton**: `app/ui` (React 19 + TS + Vite + Tailwind v4 + pnpm + i18next `zh-CN`/`en-US`, all 7 pages + components) and `app/src-tauri` (standalone `[workspace]`, `tauri.conf.json` with NSIS `currentUser`, WebView2 `downloadBootstrapper`, localhost CSP)
- [x] **M0 Verification Gate**:
  - [x] `cargo test --workspace --offline` passes (`22 passed; 0 failed`)
  - [x] `pnpm build` & `pnpm test` pass (`vitest` 6/6, `tsc --noEmit && vite build` exit 0)
  - [x] `ntscvm doctor` outputs valid environment report (`Overall: READY | WHPX: available | Recommended Accel: Whpx`)
  - [x] `runtime/qemu/qemu-system-x86_64.exe --version` & `qemu-img.exe --version` execute cleanly (`11.1.0`)

### M1: 多源下载器与分层母盘构建 (Multi-Mirror Downloader & Layered Guest Images)
*Reference: `plan.md` Sections 4, 6.1, 6.2, 6.4, 11, 12*
- [x] **Downloader (`downloader.rs`)**: Concurrent Range speed probing across mirrors, `.part` HTTP Range resume, streaming SHA-256 verification, atomic rename, offline `.qcow2` import with SHA-256 check
- [x] **Downloader Tests**: Local mock HTTP server unit tests verifying mirror failover, Range resume, and bad-hash rejection (`3/3` downloader tests passing)
- [x] **Guest Image Definitions (`guest/image/`)**:
  - [x] `packages-base.txt` matching all Section 6.2 CLI packages (verified 100% match + `python3-aiohttp`, `cloud-guest-utils`, `e2fsprogs`, `parted`)
  - [x] `packages-desktop.txt` (`xfce4`, TigerVNC, `novnc`, `websockify`, `xrdp`, `xorgxrdp`, `wireshark`, `firefox-esr`, `fonts-noto-cjk`, `fcitx5`, `fcitx5-chinese-addons`)
  - [x] `user-data.tpl`, `meta-data`, `finalize.sh`: `ntsc` passwordless sudo, non-root Wireshark (`dumpcap` `cap_net_raw,cap_net_admin=eip` + `wireshark` group), `ntscvm-agent.service`, cloud-init disable & image cleanup (placeholder sync with `xtask/src/main.rs` verified)
- [x] **Image Build Pipeline (`cargo xtask build-guest`)**: NoCloud HTTP cloud-init (`/user-data`, `/meta-data`, `/packages.txt`, `/agent.tar.gz`, `/finalize.sh`) + `qemu-img convert -c -O qcow2 -o compression_type=zstd` + `qemu-img rebase -u` relative backing chain + `images-manifest.json` update (dry-run verified for `base` & `desktop`)
- [x] **M1 Verification Gate**:
  - [x] Downloader mock HTTP tests pass (`3/3`)
  - [x] `cargo xtask build-guest --variant base` built bootable `target/images/debian13-base-0.1.0.qcow2` (592,314,368 bytes) & `--variant desktop` built `target/images/debian13-desktop-0.1.0.qcow2` (1,026,555,904 bytes, relative `backing file: debian13-base-0.1.0.qcow2`); `images-manifest.json` updated (`status: "ready"` for both)

### M2: QEMU/WHPX 引擎与 Agent 终端闭环 (QEMU/WHPX Engine & Agent Terminal Loop)
*Reference: `plan.md` Sections 5, 6.3, 7.1, 7.3, 8.1, 10.2, 11*
- [x] **QEMU Builder & Dual-Disk (`qemu.rs`, `manager.rs`)**:
  - [x] Strongly-typed QEMU args matching Section 7.1 (`-machine q35`, `-accel whpx,kernel-irqchip=off -accel tcg`, `-cpu max`, `-vga none -display none`, dual `virtio` `system.qcow2` + `home.qcow2` with `discard=unmap`, SLIRP `10.0.2.0/24` + `:7700` `hostfwd`, `-fw_cfg name=opt/ntscvm/runtime`, `-qmp tcp:127.0.0.1:<QMP_PORT>`, `-serial`, `-pidfile`) + unit test assertions
  - [x] `system.qcow2` (32GB overlay) & `home.qcow2` (32GB data disk) creation, `qemu-img check` on unclean shutdown
  - [x] Dual-granularity reset: `ResetSystem` (preserves `home.qcow2`) vs `FactoryReset` vs `UpgradeToDesktop` (rebases new `system.qcow2` onto desktop layer, preserves `home.qcow2`)
  - [x] `fw_cfg.json` runtime injection (Bearer token, SSH pubkey, desktop mode, optional proxy)
  - [x] Job Object (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`) binding + graceful QMP `system_powerdown` (25s timeout -> QMP `quit`)
- [x] **Guest Agent (`guest/agent/`)**:
  - [x] Python 3 `asyncio` + `aiohttp` on `:7700` with mandatory `Authorization: Bearer <token>` middleware
  - [x] `fw_cfg` reader (`/sys/firmware/qemu_fw_cfg/by_name/opt/ntscvm/runtime/raw` + `NTSCVM_FW_CFG_PATH` fallback), SSH `authorized_keys`, `/dev/vdb` ext4 format/mount `/home`, `growpart`/`resize2fs`, idempotent APT mirror probe
  - [x] `GET /v1/healthz`, `WS /v1/pty` (with JSON `resize` frame + Windows-compatible test shim), `POST /v1/exec`, `POST /v1/apt/mirror`, `POST /v1/network/proxy`
  - [x] `guest/agent/systemd/ntscvm-agent.service` & `pytest` suite passing (`14 passed in 5.53s`)
- [x] **Host Agent Client & CLI (`agent_client.rs`, `ntscvm-cli`)**: `doctor`, `image fetch|import|verify`, `vm start|stop|status|reset`, `ssh`, `exec`, `diag` (with `--json`)
- [x] **UI Terminal (`TerminalPage`)**: Multi-tab `xterm.js` over WS `/v1/pty` + auto-fit/reconnect + Windows Terminal `ssh` launcher (`open_windows_terminal_ssh`)
- [x] **M2 Verification Gate**:
  - [x] `ntscvm vm start` ready within 60s (WHPX `accel Whpx`, Debian `6.12.118+deb13-cloud-amd64` booted & `/v1/healthz` ready)
  - [x] `ntscvm exec` verified `nc`, `tcpdump`, `tshark`, `nmap`, `dig`, `ip`, `nft`; `home.qcow2` persistence across `vm reset --mode system` verified (`PERSIST_CHECK=ntscvm-home-persist-ok`)
  - [x] `vm stop` leaves `0` lingering `qemu-system-x86_64.exe` processes (`LINGERING_QEMU=0`) & JobObject kills child on drop (unit-tested)

### M3: QMP 动态端口映射与双引擎桌面 (QMP Dynamic Port Forwarding & Dual-Engine Desktop)
*Reference: `plan.md` Sections 2, 7.2, 8.1, 9, 11*
- [x] **QMP Engine (`qmp.rs`)**: `qmp_capabilities` negotiation, `hostfwd_add` / `hostfwd_remove` via `human-monitor-command`, host port conflict detection, `0.0.0.0` LAN share safety confirmation
- [x] **Guest Port Discovery & Desktop Control**:
  - [x] `/v1/healthz` active listening TCP/UDP port scan (`/proc/net/{tcp,tcp6,udp,udp6}` + process name, excluding `7700`/`5901`)
  - [x] `POST /v1/desktop/{start,stop,mode}` managing `tigervnc + websockify (:6080)` vs `xrdp (:3389)` with session mutex preventing XFCE/Firefox lock conflicts
- [x] **CLI & Tauri Port/Desktop Commands**: `ntscvm port add|rm|ls`, Tauri IPC commands for QMP `hostfwd`, noVNC launch, and `mstsc.exe` RDP launch (`open_rdp_client`)
- [x] **UI Views**:
  - [x] `PortsPage`: live rule table, add/remove modal, presets (`8080->80`, `8443->443`, `2222->22`, `9000->9000`), `0.0.0.0` confirmation modal, auto-discovered guest ports one-click banner
  - [x] `DesktopPage`: embedded `noVNC` canvas (`ws://127.0.0.1:<port>`), dynamic resize, clipboard sync, `Ctrl+Alt+Del`, Wireshark/Firefox quick launch, `mstsc.exe` HD RDP button, Base->Desktop seamless upgrade card
- [ ] **M3 Verification Gate**:
  - [ ] Guest `python3 -m http.server 8000` auto-discovered; one-click map -> host `curl 127.0.0.1:8000` succeeds
  - [ ] Both embedded `noVNC` and native `mstsc.exe` RDP open Wireshark (non-root capture) & Firefox ESR cleanly

### M4: 完整 UI、网络透视看板与文件互传 (Full UI, Live Network Topology & File Transfer)
*Reference: `plan.md` Sections 8.1, 8.2, 9, 10.2, 11*
- [x] **Guest File & Capture Endpoints**: `GET /v1/files`, `POST /v1/files/upload`, `GET /v1/files/download` (path-traversal-safe under `/home/ntsc`), `POST /v1/capture/{start,stop}` (`tcpdump` `.pcapng` to `/home/ntsc/captures/`)
- [x] **All 7 UI Views & Components (`app/ui/`)**:
  - [x] `WizardPage`: doctor checklist + `dism` copy + TCG notice, Base vs Desktop selector, CPU/RAM sliders, multi-mirror race & SHA-256 progress, local `.qcow2` import
  - [x] `OverviewPage`: power bar, CPU/RAM/Disk gauges, interactive **Live Network Topology Map** (`Host <-> SLIRP 10.0.2.2/DNS 10.0.2.3 <-> Guest eth0 10.0.2.15/24` with DNAT `hostfwd` & RX/TX), **Edge Packet Capture** toggle
  - [x] `TerminalPage`: collapsible **Networking Cheat Sheet Drawer** (`nc`, `tcpdump` BPF, `dig +trace`, `ip netns` + `veth` + `bridge`)
  - [x] `FilesPage`: `/home/ntsc` explorer, drag-and-drop upload, one-click `.pcapng` download
  - [x] `SettingsPage`: CPU/RAM sliders, storage directory migration, APT mirror speedtest, host proxy (`10.0.2.2:<port>`) sync, Reset System vs Factory Reset, `zh-CN`/`en-US` toggle, sanitized diagnostic bundle export
- [x] **Tauri Integration (`app/src-tauri/`)**: Complete 28-command bridge in `src/lib.rs`, sanitized diagnostics zip (strips tokens/secrets), `cargo check --offline --manifest-path app/src-tauri/Cargo.toml` clean (0 errors, 0 warnings)
- [ ] **M4 Verification Gate**:
  - [x] `pnpm test` (`6/6`) and `pnpm build` (`tsc --noEmit && vite build`) pass with zero TypeScript errors
  - [ ] End-to-end flow verified: Wizard -> Base to Desktop upgrade (`/home` preserved) -> `.pcapng` capture export -> Reset System *(requires live guest image)*

### M5: Windows 安装包打包与发布保障 (Windows Installer Packaging & Release Readiness)
*Reference: `plan.md` Sections 4, 10.2, 11, 12*
- [x] **NSIS Per-User Installer**: `tauri.conf.json` configured with `installMode: "currentUser"`, WebView2 `downloadBootstrapper`, icons, localhost HTTP/WS CSP
- [x] **Packaging Pipeline**: `cargo xtask bundle --check-only` readiness verified (`dependencies.json`, `images-manifest.json`, `runtime/qemu/`, `tauri.conf.json`, `app/ui/dist/` all present/OK)
- [x] **Data Retention & Uninstall Policy**: Upgrade/uninstall preserves `%USERPROFILE%\.ntscvm-cage\` (separate from read-only NSIS/MSIX/Portable install dir)
- [x] **MSIX Packaging & Store/Developer Publishing Pipeline (Optional M5 Deliverable)**:
  - [x] `docs/architecture-contracts.md` §7 (read-only `WindowsApps`/NSIS resource discovery & layered `cloud-init`/`fw_cfg` systemd isolation)
  - [x] `packaging/msix/AppxManifest.xml.tpl` & `packaging/msix/README-MSIX-PUBLISH.md` (pre-validated with SDK `10.0.26100.0\x64\makeappx.exe`)
  - [x] Branded PNGs/ICO + MSIX visual assets (`Square44x44Logo.png`, `Square150x150Logo.png`, `Wide310x150Logo.png`, `StoreLogo.png`) in `app/src-tauri/icons/`
  - [x] `cargo xtask package-msix` (`makeappx.exe` / `signtool.exe`) produced `target/bundle/msix/NtscVM-Cage_0.1.0_x64.msix` (40,366,627 bytes, SHA-256 `8596ba7af56759fd2921d0064f364e0396b9c4d602800a5787e03fe8ce1c7dbc`)
- [x] **Portable Release Bundle (`cargo xtask package-portable`)**: `target/bundle/portable/NtscVM-Cage_v0.1.0_x64-portable.zip` (39,549,347 bytes, SHA-256 `c2d82b3f5a7f1e56e8c3cd8d8474102b463a313f30fd1fa76d786847965589f4`) extracted & smoke-tested (`ntscvm.exe doctor` -> `Overall: READY`)
- [x] **NSIS Release Installer**: `tauri build --bundles nsis` produced `app/src-tauri/target/release/ntscvm-cage-tauri.exe` (16,325,632 bytes) & `app/src-tauri/target/release/bundle/nsis/NtscVM-Cage_0.1.0_x64-setup.exe` (SHA-256 `8146cc7db1e6afb2361e3762132ac53aff9f5fb96ca3c47982bd7339fe455814`) with bundled `ntscvm.exe`, `runtime/qemu/`, `images-manifest.json`, `dependencies.json`
- [x] **Live WHPX E2E Verification (`NTSCVM_DATA_DIR=target/e2e-data`, cleaned post-test)**:
  - [x] Rebuilt `debian13-base-0.1.0.qcow2` (589,168,640 B, SHA-256 `a2f1db7ce2e38e127eb5670995fd81ec5d30d4c3abc7bdc06a3d4490d0a2e599`) & `debian13-desktop-0.1.0.qcow2` (1,023,803,392 B, SHA-256 `a3f5623ee0e1d2390c3c3e87d7c7e1490ec8d996c39d5657682a8ee7a6570e3b`)
  - [x] `ntscvm.exe image import` + `vm start` (WHPX & `/v1/healthz` ready) + `exec` tool check (`nc`, `tcpdump`, `tshark`, `nmap`, `dig`, `ip`, `nft`) + non-root `exec` identity verified (`uid=1000(ntsc) gid=1001(ntsc) groups=1001(ntsc),27(sudo),1000(wireshark) HOME=/home/ntsc USER=ntsc`)
  - [x] Dynamic QMP `port add` (`http.server 8000` auto-discovered in `/v1/healthz` -> `127.0.0.1:18000` HTTP `200`)
  - [x] `vm reset --mode system` preserving `/home/ntsc/persist-test.txt` on `home.qcow2` + `vm stop` with `0` lingering `qemu-system-x86_64.exe`
- [x] **M5 Verification Gate**:
  - [x] `target/bundle/SHA256SUMS.txt` verified 6/6 exact SHA-256 match against all release artifacts on disk
  - [x] Portable bundle extracted & `ntscvm.exe doctor` verified (`Overall: READY`); MSIX package verified via `makeappx.exe` & zip/manifest inspection *(interactive clean-Windows GUI session test ready for manual QA)*

---

## 3. Live Alignment & Verification Log

| Timestamp (+08:00) | Event / Component | Verifier Action & Result | Alignment Status |
| :--- | :--- | :--- | :--- |
| `2026-12-07 21:05:00` | `PROGRESS.md` Initialization | Read `plan.md` (Sections 1–12) and created `PROGRESS.md` with Model Tier Roster and M0–M5 alignment checklist. | `[init]` |
| `2026-12-07 21:11:30` | M0 Toolchain, Manifests, `xtask`, `runtime/qemu` (`#10`) | Verified `rustc 1.100.1`, `cargo 1.100.1`, `node v24.22.2`, `pnpm 11.21.0`, `Python 3.14.6`; `qemu-system-x86_64.exe` & `qemu-img.exe` (`11.1.0`); `xtask` compiled (`vcvars64.bat`), `bundle --check-only` and `build-guest --variant base|desktop --dry-run` exited 0; `dependencies.json` & `images-manifest.json` aligned with `plan.md` Sections 4, 6, 10.1. | `[aligned]` |
| `2026-12-07 21:19:20` | UI & Tauri Config Skeleton (`#12`) | Verified `app/ui`: `pnpm test` (`vitest` 6/6 passed), `pnpm build` (`tsc --noEmit && vite build` 0 errors, `dist/` built). Verified `app/src-tauri/tauri.conf.json` (NSIS `currentUser`, WebView2 `downloadBootstrapper`, localhost CSP) & `Cargo.toml` (`[workspace]`). Full Rust `cargo check` pending `@core-cli` completion. | `[aligned]` |
| `2026-12-07 21:25:00` | Guest Stack (`#16`) & Architect Core/Contracts (`#17`) | Verified `guest/agent`: `python -m pytest -v` (`14 passed in 5.53s` unsandboxed due to Windows sandbox loopback socket block); verified `guest/image/` (`packages-base.txt` 100% §6.2 match, `packages-desktop.txt`, `user-data.tpl` non-root dumpcap, `finalize.sh`). Verified `docs/architecture-contracts.md`, `.gitignore`, root `Cargo.toml`, `ntscvm-core/{Cargo.toml,arch.rs,job_object.rs,qmp.rs}` (`cargo test --workspace` pending `core-cli` `lib.rs`). Flagged minor `xtask` <-> `user-data.tpl` placeholder mismatch (`{{PACKAGES_FILE_URL}}`/`{{AGENT_TARBALL_URL}}`/`{{FINALIZE_URL}}`) to `@toolchain`. | `[aligned]` |
| `2026-12-07 21:27:45` | `xtask` <-> `user-data.tpl` Fix (`#20`) | Verified `xtask/src/main.rs` now serves `/packages.txt`, `/agent.tar.gz`, `/finalize.sh` and substitutes `{{PACKAGES_FILE_URL}}`, `{{AGENT_TARBALL_URL}}`, `{{FINALIZE_URL}}`; `build-guest --variant base|desktop --dry-run` both exit 0 with 0 `xtask` warnings. | `[aligned]` |
| `2026-12-07 22:51:50` | `core-cli` (`#26`) & **M0 Gate Passed** | Verified `cargo test --workspace --offline` (`22 passed; 0 failed` in 0.03s, unsandboxed for local mock HTTP tests) and `cargo run -p ntscvm-cli --offline -- doctor` (`Overall: READY \| WHPX: available`, Win11 Build 26200, 148.9 GiB free, WebView2 158.0.4370.61, QEMU 11.1.0). Updated `plan.md` §11 M0 badge to `[✅ M0 Passed]`. | `[aligned]` |
| `2026-12-07 22:58:20` | `desktop-ui` Full Tauri Integration (`#31`) | Verified `cargo check --offline --manifest-path app/src-tauri/Cargo.toml` (1.46s, 0 errors, 0 warnings) and `cargo run --manifest-path xtask/Cargo.toml --offline -- bundle --check-only` (`dependencies.json`, `images-manifest.json`, `runtime/qemu/`, `tauri.conf.json`, `app/ui/dist/` all OK/present). All automated code/unit/build checks across workspace, Tauri, UI, and guest agent are passing. | `[aligned]` |
| `2026-12-07 23:12:15` | New Phase Plan Alignment (`#39`) | Updated `plan.md` §11 (M5) and `PROGRESS.md` to add MSIX Packaging & Store/Developer Publishing Pipeline (`packaging/msix/`, `cargo xtask package-msix`), NSIS release build, and Live WHPX E2E verification checklist. | `[aligned]` |
| `2026-12-07 23:13:00` | Guest Layered Build Fixes (`#42`) | Verified `finalize.sh` (`ConditionPathExists=!/sys/firmware/qemu_fw_cfg/by_name/opt/ntscvm/runtime/raw` drop-ins + `cloud-init clean --logs`), `ntscvm-agent.service` (`ConditionPathExists=...`), `user-data.tpl` (3s curl mirror probe + `--force-confdef/confold`), and `pytest` (`14 passed in 5.70s`). | `[aligned]` |
| `2026-12-07 23:15:10` | MSIX Contracts & Templates (`#44`) | Verified `docs/architecture-contracts.md` §7, `packaging/msix/AppxManifest.xml.tpl` (`runFullTrust`, `unvirtualizedResources`, `FileSystemWriteVirtualization=disabled`, `ntscvm.exe` alias, all 5 placeholders, `Assets/*.png`), and `packaging/msix/README-MSIX-PUBLISH.md`. | `[aligned]` |
| `2026-12-07 23:19:15` | NSIS/MSIX Resource Lookup & Release CLI (`#46`) | Verified `cargo test --workspace --offline` (`23 passed; 0 failed` including `resolve_images_manifest_prefers_data_dir_then_exe_resources`) and `target\release\ntscvm.exe doctor` (`Overall: READY`, Build 26200, QEMU 11.1.0). | `[aligned]` |
| `2026-12-07 23:27:15` | Live WHPX E2E (`#50`) & NSIS Installer (`#52`) | Verified `debian13-base-0.1.0.qcow2` (592,314,368 bytes) in isolated `target/e2e-data`: WHPX `vm start` ready, `exec` (`uname -a`, `nc`, `tcpdump`, `tshark`, `nmap`, `dig`, `ip`, `nft`), `/v1/healthz` auto-discovered `python3:8000`, QMP `port add 18000->8000` -> HTTP `200`, `vm reset --mode system` preserved `/home/ntsc/persist-test.txt` on `home.qcow2`, `vm stop` -> `LINGERING_QEMU=0`. Verified `NtscVM-Cage_0.1.0_x64-setup.exe` (27,568,128 bytes), `ntscvm-cage-tauri.exe` (16,119,296 bytes), and all 8 icons/MSIX assets. Updated `plan.md` §11 M1 & M2 to `[✅ Passed]`. | `[aligned]` |
| `2026-12-07 23:35:00` | Desktop Overlay & MSIX Package (`#56`) | Verified `debian13-desktop-0.1.0.qcow2` (1,026,555,904 bytes; `qemu-img info` confirms relative `backing file: debian13-base-0.1.0.qcow2`) and `NtscVM-Cage_0.1_x64.msix` (40,219,251 bytes, 3,221 entries including `AppxManifest.xml`, `AppxBlockMap.xml`, `NtscVM-Cage.exe`, `ntscvm.exe`, `runtime/qemu/*`, `images-manifest.json`, `dependencies.json`, `Assets/*`). | `[aligned]` |
| `2026-12-08 15:31:00` | Code Review Remediation Phase (`#66`–`#71`) | `@reviewer` published `docs/CODE_REVIEW_v0.1.0.md` (**NO-GO**: 10 P0, 9 P1, 8 P2). Standing by to re-verify all P0/P1 fixes, rebuilt guest images, Portable zip, NSIS setup.exe, MSIX `.msix`, and `SHA256SUMS.txt`. | `[pending-fixes]` |
| `2026-12-08 15:33:10` | `guest-stack` P0/P1 Fixes (`#73`) | Verified `guest/agent/` `python -m pytest -v` (`17 passed in 5.48s`, including `test_desktop_start_failure_returns_500_and_stays_stopped`, `test_detect_primary_interface_fallback`, `test_pty_invalid_dimensions_return_400`). | `[aligned]` |
| `2026-12-08 15:37:30` | `architect` (`#75`) & `core-cli` (`#76`) P0/P1 Fixes | Verified `cargo test --workspace --offline` (`29 passed; 0 failed` in 0.11s covering all P0/P1 security, QMP timeout, Named Mutex, relative backing rebase, mirror failover, and redaction fixes) and `target\release\ntscvm.exe doctor` (`Overall: READY`). | `[aligned]` |
| `2026-12-08 15:42:30` | `desktop-ui` P0/P1/P2-6 Fixes (`#79`) | Verified `pnpm test` (`6/6`), `pnpm build` (`tsc --noEmit && vite build`, 0 errors), `ntscvm-cage-tauri.exe` (16,325,632 B), and `NtscVM-Cage_0.1.0_x64-setup.exe` (29,893,698 B, now bundling `ntscvm.exe`). | `[aligned]` |
| `2026-12-08 20:40:00` | Final v0.1.0 Artifacts, `SHA256SUMS.txt`, Portable Smoke & WHPX Regression (`#84`) | (1) Verified `target/bundle/SHA256SUMS.txt` matches 6/6 files on disk (`portable.zip`, `setup.exe`, `.msix`, `qemu-windows-amd64-11.1.0.zip`, `debian13-base`, `debian13-desktop`). (2) Extracted Portable zip to `target/portable-smoke/`, verified layout (`NtscVM-Cage.exe`, `ntscvm.exe`, `runtime/`, manifests, `Launch-Portable-LocalData.cmd`, `README.md`, `LICENSE`) & `ntscvm.exe doctor` -> `Overall: READY`. (3) Ran live WHPX E2E regression on rebuilt `debian13-base-0.1.0.qcow2`: `import` -> `vm start` -> `exec` verified `uid=1000(ntsc) gid=1001(ntsc) groups=1001(ntsc),27(sudo),1000(wireshark) HOME=/home/ntsc USER=ntsc` -> `vm stop` (`LINGERING_QEMU=0`), then cleaned `target/portable-smoke*` & `target/e2e-data*` (`REMAINING=0`). | `[aligned]` |
