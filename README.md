# NtscVM-Cage

面向 Windows 用户的**即装即用、开箱即学的本地 Linux 计算机网络实验虚拟机**（基于 **Tauri v2 + Rust + QEMU/WHPX + Debian 13**）。

> **English Introduction**: **NtscVM-Cage** is a ready-to-use, zero-setup local Linux virtual machine on Windows (powered by Tauri v2, Rust, QEMU/WHPX + libslirp, and Debian 13 Trixie) designed for learning computer networking. It features live SLIRP NAT topology visualization, zero-restart QMP dynamic port forwarding (`hostfwd_add`/`hostfwd_remove`), auto-discovery of guest listening ports, embedded `xterm.js` & `noVNC` desktop, native Windows Terminal SSH / `mstsc.exe` RDP launch, non-root Wireshark packet capture, and dual-disk (`system.qcow2` + `home.qcow2`) instant reset.

---

## 核心特性

- **双虚拟磁盘与无损重置**：系统盘 `system.qcow2` 与个人数据盘 `home.qcow2` 完全隔离；支持“仅重置系统（保留 `/home/ntsc`）”与“仅终端一键升级图形桌面”。
- **QEMU 原生 QMP 动态端口映射**：无需第三方穿透进程（零杀软误报），免重启热增删 TCP/UDP 映射规则，并自动探测虚拟机内新监听端口（如 `python3 -m http.server 8000`）。
- **三种交互模式**：
  - 内嵌多标签 `xterm.js` 终端 + 一键唤起 Windows Terminal 原生 SSH (`ed25519` 免密)。
  - 内嵌 `noVNC` 轻量 XFCE4 桌面 + 一键唤起 Windows 原生 `mstsc.exe` 高清 RDP。
  - 实时网络拓扑透视看板（宿主机 ↔ SLIRP NAT `10.0.2.0/24` ↔ Debian VM `eth0`）与一键边界抓包（`.pcapng`）。
- **计网工具开箱齐备**：预装 `nc`、`tcpdump`、`tshark`、`nmap`、`dig`、`iproute2`、`scapy`、`nftables`、`iperf3`；桌面版额外预装免 root 抓包的 **Wireshark** 与 **Firefox ESR**。

---

## 安装方式（Portable / NSIS / MSIX）

| 分发形态 | 适用场景 | 数据存储位置 |
| :--- | :--- | :--- |
| **Portable 便携版** (`NtscVM-Cage_v0.1.0_x64-portable.zip`) | 免安装解压即用、U 盘随身实验 | 默认 `%USERPROFILE%\.ntscvm-cage\`；运行 `Launch-Portable-LocalData.cmd` 可将全部数据隔离在同目录 `data\` 下 |
| **NSIS 安装包** (`NtscVM-Cage_0.1.0_x64-setup.exe`) | 普通 Windows 用户按用户静默安装 | `%USERPROFILE%\.ntscvm-cage\`（卸载默认保留个人数据，支持设置页迁移大容量镜像至 D/E 盘） |
| **MSIX / Microsoft Store** (`NtscVM-Cage_0.1.0_x64.msix`) | Win10/11 商店分发与企业签名部署 | `%USERPROFILE%\.ntscvm-cage\`（关闭 VFS 写虚拟化，与其它安装方式共享数据目录） |

---

## 开发者构建与打包（`cargo xtask`）

前置要求：Windows 10 22H2+ / Win11 (x64)、Rust `stable-x86_64-pc-windows-msvc`、MSVC Build Tools 2022 + Windows SDK 10.0.26100.0、Node.js + `pnpm`。

```powershell
# 1. 拉取或本地导入并校验裁剪版 QEMU 11.1.0 运行时
cargo xtask fetch-runtime --from-local <path-to-qemu-dir>

# 2. 构建核心库、CLI 与单元测试
cargo test --workspace --offline
cargo build --release --offline -p ntscvm-cli

# 3. 构建 Debian 13 分层母盘（NoCloud HTTP + QEMU + qemu-img）
cargo xtask build-guest --variant base
cargo xtask build-guest --variant desktop

# 4. 构建前端与 Tauri NSIS 安装包
pnpm --dir app/ui install
pnpm --dir app/ui exec tauri build --bundles nsis

# 5. 生成 Portable 便携包 与 MSIX 包
cargo xtask package-portable
cargo xtask package-msix            # 默认无签名，可直接提交 Microsoft Partner Center
cargo xtask package-msix --self-sign-dev
```

更多关于 Microsoft Store 与本地证书签名发布流程，请参阅 [packaging/msix/README-MSIX-PUBLISH.md](packaging/msix/README-MSIX-PUBLISH.md)。

---

## 文档与参与贡献

- 系统架构总览：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- 跨层契约与接口规范：[docs/architecture-contracts.md](docs/architecture-contracts.md)
- 代码审查规范：[docs/CODE_REVIEW_GUIDELINES.md](docs/CODE_REVIEW_GUIDELINES.md)
- `v0.1.0` 安全与代码审计归档：[docs/audits/CODE_REVIEW_v0.1.0.md](docs/audits/CODE_REVIEW_v0.1.0.md)
- 贡献指南与提交流程：[CONTRIBUTING.md](CONTRIBUTING.md)
- 安全漏洞上报政策：[SECURITY.md](SECURITY.md)
- 版本更新日志：[CHANGELOG.md](CHANGELOG.md)

---

## 许可证

本项目源代码采用 [MIT License](LICENSE)；随安装包分发的 QEMU 运行时遵循 `GPL-2.0-or-later`，Debian 13 镜像遵循 Debian DFSG。
