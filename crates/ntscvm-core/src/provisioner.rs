use std::collections::HashMap;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::{mpsc, oneshot};

use crate::arch::{CoreError, CoreResult, DistroId, SLIRP_HOST_GATEWAY_IP, ToolkitId};

/// Embedded `guest/agent` files so NoCloud provisioning has zero external asset dependencies
/// across CLI, Portable, NSIS, and MSIX distributions.
pub const EMBEDDED_AGENT_FILES: &[(&str, &str)] = &[
    (
        "__init__.py",
        include_str!("../../../guest/agent/ntscvm_agent/__init__.py"),
    ),
    (
        "__main__.py",
        include_str!("../../../guest/agent/ntscvm_agent/__main__.py"),
    ),
    (
        "app.py",
        include_str!("../../../guest/agent/ntscvm_agent/app.py"),
    ),
    (
        "apt_mirror.py",
        include_str!("../../../guest/agent/ntscvm_agent/apt_mirror.py"),
    ),
    (
        "auth.py",
        include_str!("../../../guest/agent/ntscvm_agent/auth.py"),
    ),
    (
        "bootstrap.py",
        include_str!("../../../guest/agent/ntscvm_agent/bootstrap.py"),
    ),
    (
        "capture.py",
        include_str!("../../../guest/agent/ntscvm_agent/capture.py"),
    ),
    (
        "config.py",
        include_str!("../../../guest/agent/ntscvm_agent/config.py"),
    ),
    (
        "desktop.py",
        include_str!("../../../guest/agent/ntscvm_agent/desktop.py"),
    ),
    (
        "files.py",
        include_str!("../../../guest/agent/ntscvm_agent/files.py"),
    ),
    (
        "metrics.py",
        include_str!("../../../guest/agent/ntscvm_agent/metrics.py"),
    ),
    (
        "packages.py",
        include_str!("../../../guest/agent/ntscvm_agent/packages.py"),
    ),
    (
        "proxy.py",
        include_str!("../../../guest/agent/ntscvm_agent/proxy.py"),
    ),
    (
        "pty_shim.py",
        include_str!("../../../guest/agent/ntscvm_agent/pty_shim.py"),
    ),
];

pub const EMBEDDED_AGENT_SERVICE: &str =
    include_str!("../../../guest/agent/systemd/ntscvm-agent.service");

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProvisionProgressEvent {
    pub step: u8,
    pub total: u8,
    pub stage: String,
    pub message: String,
}

#[derive(Debug, Clone)]
pub struct NoCloudSeedSpec {
    pub instance_id: String,
    pub hostname: String,
    pub distro: DistroId,
    pub toolkits: Vec<ToolkitId>,
    pub ssh_public_keys: Vec<String>,
    pub rdp_password: String,
    pub host_proxy_port: Option<u16>,
}

/// Resolve distro-specific packages for a list of modular toolkits.
pub fn resolve_toolkit_packages(distro: DistroId, toolkits: &[ToolkitId]) -> Vec<String> {
    let mut out = Vec::new();
    let is_dnf = distro.pkg_manager() == "dnf";

    for kit in toolkits {
        let pkgs: Vec<&str> = match (kit, is_dnf) {
            (ToolkitId::NetCore, false) => vec![
                "iproute2",
                "net-tools",
                "iputils-ping",
                "arping",
                "traceroute",
                "mtr-tiny",
                "ethtool",
                "netcat-openbsd",
                "socat",
                "curl",
                "wget",
                "dnsutils",
                "whois",
                "iperf3",
                "nftables",
                "iptables",
                "conntrack",
                "bridge-utils",
            ],
            (ToolkitId::NetCore, true) => vec![
                "iproute",
                "net-tools",
                "iputils",
                "traceroute",
                "mtr",
                "ethtool",
                "nmap-ncat",
                "socat",
                "wget",
                "bind-utils",
                "whois",
                "iperf3",
                "nftables",
                "iptables-nft",
                "conntrack-tools",
                "bridge-utils",
            ],
            (ToolkitId::PacketSec, false) => {
                let mut v = vec!["tcpdump", "tshark", "nmap", "hping3", "python3-scapy"];
                if distro == DistroId::Kali {
                    v.extend(["masscan", "netdiscover", "sqlmap"]);
                }
                v
            }
            (ToolkitId::PacketSec, true) => {
                vec!["tcpdump", "wireshark-cli", "nmap", "python3-scapy"]
            }
            (ToolkitId::WebLab, false) => {
                vec![
                    "nginx-light",
                    "dnsmasq-base",
                    "lftp",
                    "telnet",
                    "jq",
                    "python3-pip",
                ]
            }
            (ToolkitId::WebLab, true) => {
                vec!["nginx", "dnsmasq", "lftp", "telnet", "jq", "python3-pip"]
            }
            (ToolkitId::DevBuild, false) => vec![
                "git",
                "vim",
                "nano",
                "tmux",
                "build-essential",
                "python3-venv",
                "bash-completion",
            ],
            (ToolkitId::DevBuild, true) => vec![
                "git",
                "vim-enhanced",
                "nano",
                "tmux",
                "gcc",
                "gcc-c++",
                "make",
                "bash-completion",
            ],
            (ToolkitId::Desktop, false) => {
                let ff = distro.firefox_bin();
                vec![
                    "xfce4",
                    "xfce4-terminal",
                    "dbus-x11",
                    "x11-xserver-utils",
                    "tigervnc-standalone-server",
                    "tigervnc-common",
                    "novnc",
                    "websockify",
                    "xrdp",
                    "xorgxrdp",
                    "wireshark",
                    "wireshark-common",
                    ff,
                    "fonts-noto-cjk",
                    "fcitx5",
                    "fcitx5-chinese-addons",
                ]
            }
            (ToolkitId::Desktop, true) => {
                if distro == DistroId::CentosStream9 {
                    vec![
                        "xfce4-session",
                        "xfwm4",
                        "xfdesktop",
                        "xfce4-panel",
                        "xfce4-settings",
                        "Thunar",
                        "xfce4-terminal",
                        "dbus-x11",
                        "tigervnc-server",
                        "novnc",
                        "python3-websockify",
                        "xrdp",
                        "xorgxrdp",
                        "xorg-x11-server-Xorg",
                        "wireshark",
                        "firefox",
                        "google-noto-sans-cjk-ttc-fonts",
                    ]
                } else {
                    vec![
                        "@xfce-desktop-environment",
                        "xfce4-terminal",
                        "dbus-x11",
                        "tigervnc-server",
                        "novnc",
                        "python3-websockify",
                        "xrdp",
                        "xorgxrdp",
                        "wireshark",
                        "firefox",
                        "google-noto-sans-cjk-vf-fonts",
                    ]
                }
            }
        };

        for pkg in pkgs {
            let s = pkg.to_string();
            if !out.contains(&s) {
                out.push(s);
            }
        }
    }
    out
}

fn yaml_quote(s: &str) -> String {
    let cleaned: String = s
        .chars()
        .filter(|c| !c.is_control() && !matches!(*c, '\u{0085}' | '\u{2028}' | '\u{2029}'))
        .collect();
    serde_json::to_string(&cleaned).unwrap_or_else(|_| "\"\"".to_string())
}

/// Render NoCloud `meta-data` YAML.
pub fn render_nocloud_meta_data(spec: &NoCloudSeedSpec) -> String {
    let inst = yaml_quote(&format!("ntscvm-{}", spec.instance_id));
    let host = yaml_quote(&spec.hostname);
    format!("instance-id: {inst}\nlocal-hostname: {host}\n")
}

/// Render NoCloud `user-data` YAML for the target distro.
pub fn render_nocloud_user_data(
    spec: &NoCloudSeedSpec,
    seed_port: u16,
    seed_token: &str,
) -> String {
    let token_seg = seed_token.trim_matches('/');
    let seed_base = if token_seg.is_empty() {
        format!("http://{SLIRP_HOST_GATEWAY_IP}:{seed_port}")
    } else {
        format!("http://{SLIRP_HOST_GATEWAY_IP}:{seed_port}/{token_seg}")
    };
    let sudo_group = spec.distro.sudo_group();
    let extra_groups = format!("[{sudo_group}]");
    let firefox_cmd = spec.distro.firefox_bin();

    let mut ssh_block = String::new();
    if !spec.ssh_public_keys.is_empty() {
        ssh_block.push_str("    ssh_authorized_keys:\n");
        for key in &spec.ssh_public_keys {
            let trimmed = key.trim();
            if !trimmed.is_empty() {
                ssh_block.push_str(&format!("      - {}\n", yaml_quote(trimmed)));
            }
        }
    }

    format!(
        r#"#cloud-config
hostname: {hostname}
manage_etc_hosts: true

users:
  - name: ntsc
    gecos: NtscVM Lab User
    shell: /bin/bash
    groups: {extra_groups}
    sudo: ALL=(ALL) NOPASSWD:ALL
    lock_passwd: false
    plain_text_passwd: {rdp_pw}
{ssh_block}
ssh_pwauth: false

write_files:
  - path: /etc/modules-load.d/ntscvm-fwcfg.conf
    permissions: '0644'
    content: |
      qemu_fw_cfg

  - path: /etc/skel/Desktop/wireshark.desktop
    permissions: '0755'
    content: |
      [Desktop Entry]
      Version=1.0
      Type=Application
      Name=Wireshark
      Comment=Network Protocol Analyzer
      Exec=wireshark
      Icon=wireshark
      Terminal=false
      Categories=Network;System;

  - path: /etc/skel/Desktop/firefox.desktop
    permissions: '0755'
    content: |
      [Desktop Entry]
      Version=1.0
      Type=Application
      Name=Firefox
      Comment=Web Browser
      Exec={firefox_cmd}
      Icon=firefox
      Terminal=false
      Categories=Network;WebBrowser;

  - path: /etc/skel/Desktop/xfce4-terminal.desktop
    permissions: '0755'
    content: |
      [Desktop Entry]
      Version=1.0
      Type=Application
      Name=Terminal
      Comment=XFCE Terminal
      Exec=xfce4-terminal
      Icon=utilities-terminal
      Terminal=false
      Categories=System;TerminalEmulator;

  - path: /etc/skel/.vnc/xstartup
    permissions: '0755'
    content: |
      #!/bin/sh
      unset SESSION_MANAGER
      unset DBUS_SESSION_BUS_ADDRESS
      exec startxfce4

  - path: /etc/skel/.xsession
    permissions: '0755'
    content: |
      #!/bin/sh
      unset SESSION_MANAGER
      unset DBUS_SESSION_BUS_ADDRESS
      exec startxfce4

  - path: /etc/skel/.Xclients
    permissions: '0755'
    content: |
      #!/bin/sh
      unset SESSION_MANAGER
      unset DBUS_SESSION_BUS_ADDRESS
      exec startxfce4

  - path: /etc/sysctl.d/99-ntscvm-net.conf
    permissions: '0644'
    content: |
      net.ipv4.ip_forward = 1

  - path: /etc/sudoers.d/ntscvm-proxy-env
    permissions: '0440'
    content: |
      Defaults env_keep += "http_proxy https_proxy HTTP_PROXY HTTPS_PROXY no_proxy NO_PROXY"

runcmd:
  - modprobe qemu_fw_cfg || true
  - python3 -c "import urllib.request; opener = urllib.request.build_opener(urllib.request.ProxyHandler({{}})); data = opener.open('{seed_base}/provision.sh', timeout=30).read(); open('/tmp/ntscvm-provision.sh', 'wb').write(data)"
  - chmod +x /tmp/ntscvm-provision.sh
  - /bin/bash /tmp/ntscvm-provision.sh

power_state:
  mode: poweroff
  message: "NtscVM-Cage cloud provisioning complete"
  timeout: 30
  condition: true
"#,
        hostname = yaml_quote(&spec.hostname),
        extra_groups = extra_groups,
        rdp_pw = yaml_quote(&spec.rdp_password),
        ssh_block = ssh_block,
        firefox_cmd = firefox_cmd,
        seed_base = seed_base,
    )
}

/// Render the multi-distro `/provision.sh` executed during first-boot NoCloud setup.
pub fn render_provision_script(spec: &NoCloudSeedSpec, seed_port: u16, seed_token: &str) -> String {
    let token_seg = seed_token.trim_matches('/');
    let seed_base = if token_seg.is_empty() {
        format!("http://{SLIRP_HOST_GATEWAY_IP}:{seed_port}")
    } else {
        format!("http://{SLIRP_HOST_GATEWAY_IP}:{seed_port}/{token_seg}")
    };
    let distro = spec.distro;
    let packages = resolve_toolkit_packages(distro, &spec.toolkits);
    let pkgs_space = packages.join(" ");
    let has_desktop = spec.toolkits.contains(&ToolkitId::Desktop);
    let has_wireshark_perms = has_desktop || spec.toolkits.contains(&ToolkitId::PacketSec);
    let proxy_block = if let Some(port) = spec.host_proxy_port {
        format!(
            r#"export http_proxy="http://{SLIRP_HOST_GATEWAY_IP}:{port}"
export https_proxy="http://{SLIRP_HOST_GATEWAY_IP}:{port}"
export HTTP_PROXY="http://{SLIRP_HOST_GATEWAY_IP}:{port}"
export HTTPS_PROXY="http://{SLIRP_HOST_GATEWAY_IP}:{port}"
export no_proxy="localhost,127.0.0.1,{SLIRP_HOST_GATEWAY_IP}"
export NO_PROXY="localhost,127.0.0.1,{SLIRP_HOST_GATEWAY_IP}"
"#
        )
    } else {
        String::new()
    };

    let mirror_setup = match distro {
        DistroId::Debian13 => {
            r#"BEST_MIRROR="https://deb.debian.org/debian"
BEST_TIME="999"
for M in "https://mirrors.ustc.edu.cn/debian" "https://mirrors.aliyun.com/debian" "https://deb.debian.org/debian"; do
  T=$(curl -fsS -o /dev/null -w '%{time_total}' --max-time 3 "${M}/dists/trixie/Release" 2>/dev/null || true)
  if [ -n "$T" ]; then
    IS_BETTER=$(awk -v t="$T" -v b="$BEST_TIME" 'BEGIN { print (t < b) ? 1 : 0 }')
    if [ "$IS_BETTER" = "1" ]; then BEST_TIME="$T"; BEST_MIRROR="$M"; fi
  fi
done
if echo "$BEST_MIRROR" | grep -q "deb.debian.org"; then SEC_MIRROR="https://deb.debian.org/debian-security"; else SEC_MIRROR="${BEST_MIRROR}-security"; fi
cat <<EOF > /etc/apt/sources.list.d/debian.sources
Types: deb
URIs: ${BEST_MIRROR}
Suites: trixie trixie-updates
Components: main contrib non-free non-free-firmware
Signed-By: /usr/share/keyrings/debian-archive-keyring.gpg

Types: deb
URIs: ${SEC_MIRROR}
Suites: trixie-security
Components: main contrib non-free non-free-firmware
Signed-By: /usr/share/keyrings/debian-archive-keyring.gpg
EOF
rm -f /etc/apt/sources.list
"#
        }
        DistroId::Ubuntu2404 => {
            r#"BEST_MIRROR="http://archive.ubuntu.com/ubuntu"
BEST_TIME="999"
for M in "https://mirrors.tuna.tsinghua.edu.cn/ubuntu" "https://mirrors.ustc.edu.cn/ubuntu" "https://mirrors.aliyun.com/ubuntu" "http://archive.ubuntu.com/ubuntu"; do
  T=$(curl -fsS -o /dev/null -w '%{time_total}' --max-time 3 "${M}/dists/noble/Release" 2>/dev/null || true)
  if [ -n "$T" ]; then
    IS_BETTER=$(awk -v t="$T" -v b="$BEST_TIME" 'BEGIN { print (t < b) ? 1 : 0 }')
    if [ "$IS_BETTER" = "1" ]; then BEST_TIME="$T"; BEST_MIRROR="$M"; fi
  fi
done
cat <<EOF > /etc/apt/sources.list.d/ubuntu.sources
Types: deb
URIs: ${BEST_MIRROR}
Suites: noble noble-updates noble-backports
Components: main restricted universe multiverse
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg

Types: deb
URIs: ${BEST_MIRROR}
Suites: noble-security
Components: main restricted universe multiverse
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg
EOF
rm -f /etc/apt/sources.list
"#
        }
        DistroId::Kali => {
            r#"BEST_MIRROR="http://http.kali.org/kali"
BEST_TIME="999"
for M in "https://mirrors.ustc.edu.cn/kali" "https://mirrors.tuna.tsinghua.edu.cn/kali" "https://mirrors.aliyun.com/kali" "http://http.kali.org/kali"; do
  T=$(curl -fsS -o /dev/null -w '%{time_total}' --max-time 3 "${M}/dists/kali-rolling/Release" 2>/dev/null || true)
  if [ -n "$T" ]; then
    IS_BETTER=$(awk -v t="$T" -v b="$BEST_TIME" 'BEGIN { print (t < b) ? 1 : 0 }')
    if [ "$IS_BETTER" = "1" ]; then BEST_TIME="$T"; BEST_MIRROR="$M"; fi
  fi
done
if [ -f /usr/share/keyrings/kali-archive-keyring.gpg ]; then
  cat <<EOF > /etc/apt/sources.list.d/kali.sources
Types: deb
URIs: ${BEST_MIRROR}
Suites: kali-rolling
Components: main contrib non-free non-free-firmware
Signed-By: /usr/share/keyrings/kali-archive-keyring.gpg
EOF
  rm -f /etc/apt/sources.list
else
  echo "deb ${BEST_MIRROR} kali-rolling main contrib non-free non-free-firmware" > /etc/apt/sources.list
  rm -f /etc/apt/sources.list.d/kali.sources
fi
"#
        }
        DistroId::CentosStream9 => {
            r##"BEST_MIRROR="https://mirror.stream.centos.org"
BEST_TIME="999"
for M in "https://mirrors.ustc.edu.cn/centos-stream" "https://mirrors.tuna.tsinghua.edu.cn/centos-stream" "https://mirrors.aliyun.com/centos-stream" "https://mirror.stream.centos.org"; do
  T=$(curl -fsS -o /dev/null -w '%{time_total}' --max-time 3 "${M}/9-stream/BaseOS/x86_64/os/repodata/repomd.xml" 2>/dev/null || true)
  if [ -n "$T" ]; then
    IS_BETTER=$(awk -v t="$T" -v b="$BEST_TIME" 'BEGIN { print (t < b) ? 1 : 0 }')
    if [ "$IS_BETTER" = "1" ]; then BEST_TIME="$T"; BEST_MIRROR="$M"; fi
  fi
done
if [ "$BEST_MIRROR" != "https://mirror.stream.centos.org" ]; then
  python3 - "$BEST_MIRROR" <<'PY'
import glob, re, sys
mirror = sys.argv[1].rstrip("/")
repo_paths = {
    "baseos": "BaseOS",
    "baseos-debuginfo": "BaseOS",
    "baseos-source": "BaseOS",
    "appstream": "AppStream",
    "appstream-debuginfo": "AppStream",
    "appstream-source": "AppStream",
    "crb": "CRB",
    "crb-debuginfo": "CRB",
    "crb-source": "CRB",
    "highavailability": "HighAvailability",
    "nfv": "NFV",
    "rt": "RT",
    "resilientstorage": "ResilientStorage",
    "extras-common": "../SIGs/$stream/extras/$basearch/extras-common",
}
for p in sorted(glob.glob("/etc/yum.repos.d/centos*.repo")):
    out = []
    sec = None
    saw_base = False
    for raw in open(p, "r", encoding="utf-8", errors="replace"):
        s = raw.strip()
        if s.startswith("[") and s.endswith("]"):
            if sec and not saw_base and sec.lower() in repo_paths:
                rp = repo_paths[sec.lower()]
                url = f"{mirror}/$stream/{rp}/$basearch/os/" if not rp.startswith("..") else f"{mirror}/{rp}/"
                out.append(f"baseurl={url}\n")
            sec = s[1:-1]
            saw_base = False
            out.append(raw)
        elif re.match(r"^metalink\s*=", s) and sec and sec.lower() in repo_paths:
            out.append("#" + raw)
        elif re.match(r"^#?baseurl\s*=", s) and sec and sec.lower() in repo_paths:
            rp = repo_paths[sec.lower()]
            url = f"{mirror}/$stream/{rp}/$basearch/os/" if not rp.startswith("..") else f"{mirror}/{rp}/"
            out.append(f"baseurl={url}\n")
            saw_base = True
        else:
            out.append(raw)
    if sec and not saw_base and sec.lower() in repo_paths:
        rp = repo_paths[sec.lower()]
        url = f"{mirror}/$stream/{rp}/$basearch/os/" if not rp.startswith("..") else f"{mirror}/{rp}/"
        out.append(f"baseurl={url}\n")
    with open(p, "w", encoding="utf-8") as fh:
        fh.writelines(out)
PY
fi
dnf install -y dnf-plugins-core || true
dnf config-manager --set-enabled crb || true
dnf install -y epel-release || true
"##
        }
        DistroId::Fedora42 => {
            r##"BEST_MIRROR=""
BEST_TIME="999"
for M in "https://mirrors.tuna.tsinghua.edu.cn/fedora" "https://mirrors.ustc.edu.cn/fedora" "https://mirrors.aliyun.com/fedora"; do
  T=$(curl -fsS -o /dev/null -w '%{time_total}' --max-time 3 "${M}/releases/42/Everything/x86_64/os/repodata/repomd.xml" 2>/dev/null || true)
  if [ -n "$T" ]; then
    IS_BETTER=$(awk -v t="$T" -v b="$BEST_TIME" 'BEGIN { print (t < b) ? 1 : 0 }')
    if [ "$IS_BETTER" = "1" ]; then BEST_TIME="$T"; BEST_MIRROR="$M"; fi
  fi
done
if [ -n "$BEST_MIRROR" ]; then
  python3 - "$BEST_MIRROR" <<'PY'
import os, re, sys
mirror = sys.argv[1].rstrip("/")
for name in ("fedora.repo", "fedora-updates.repo"):
    p = os.path.join("/etc/yum.repos.d", name)
    if not os.path.isfile(p):
        continue
    lines = open(p, "r", encoding="utf-8", errors="replace").readlines()
    sections, cur = [], []
    for ln in lines:
        if ln.strip().startswith("[") and cur:
            sections.append(cur)
            cur = [ln]
        else:
            cur.append(ln)
    if cur:
        sections.append(cur)
    out = []
    for sec in sections:
        has_example = any("download.example/pub/fedora/linux" in l for l in sec)
        for l in sec:
            if has_example and re.match(r"^\s*metalink\s*=", l):
                out.append("#" + l)
            elif has_example and "http://download.example/pub/fedora/linux" in l:
                nl = re.sub(r"^\s*#?baseurl\s*=\s*http://download\.example/pub/fedora/linux", f"baseurl={mirror}", l)
                out.append(nl)
            else:
                out.append(l)
    with open(p, "w", encoding="utf-8") as fh:
        fh.writelines(out)
PY
fi
"##
        }
    };

    let mut agent_downloads = String::new();
    for (name, _) in EMBEDDED_AGENT_FILES {
        agent_downloads.push_str(&format!(
            "curl --noproxy '*' -fsSL \"{seed_base}/agent/{name}\" -o \"/opt/ntscvm-agent/ntscvm_agent/{name}\"\n"
        ));
    }

    let pkg_install_block = if distro.pkg_manager() == "apt" {
        format!(
            r#"export DEBIAN_FRONTEND=noninteractive
echo "wireshark-common wireshark-common/install-setuid boolean true" | debconf-set-selections || true
apt-get update
apt-get install -y --no-install-recommends python3 python3-aiohttp openssh-server curl ca-certificates cloud-guest-utils e2fsprogs parted
if ! python3 -c "import aiohttp" 2>/dev/null; then
  apt-get install -y --no-install-recommends python3-pip
  pip3 install --break-system-packages aiohttp
fi
python3 -c "import aiohttp"
report_progress 4 6 "toolkits" "Installing selected toolkits"
if [ -n "{pkgs_space}" ]; then
  apt-get install -y --no-install-recommends -o Dpkg::Options::="--force-confdef" -o Dpkg::Options::="--force-confold" {pkgs_space} || {{
    for P in {pkgs_space}; do
      apt-get install -y --no-install-recommends -o Dpkg::Options::="--force-confdef" -o Dpkg::Options::="--force-confold" "$P" || true
    done
  }}
fi
apt-get clean
rm -rf /var/lib/apt/lists/*
"#
        )
    } else {
        format!(
            r#"dnf makecache
dnf install -y --allowerasing python3 python3-pip openssh-server ca-certificates cloud-utils-growpart e2fsprogs xfsprogs parted
dnf install -y --allowerasing python3-aiohttp || pip3 install aiohttp
python3 -c "import aiohttp"
systemctl enable sshd
report_progress 4 6 "toolkits" "Installing selected toolkits"
if [ -n "{pkgs_space}" ]; then
  dnf install -y --allowerasing --skip-broken {pkgs_space} || {{
    for P in {pkgs_space}; do
      dnf install -y --allowerasing "$P" || true
    done
  }}
fi
dnf clean all
"#
        )
    };

    let wireshark_perm_block = if has_wireshark_perms {
        r#"groupadd -f wireshark || true
usermod -aG wireshark ntsc || true
if [ -x /usr/bin/dumpcap ]; then
  chgrp wireshark /usr/bin/dumpcap || true
  chmod 750 /usr/bin/dumpcap || true
  setcap cap_net_raw,cap_net_admin=eip /usr/bin/dumpcap || true
fi
"#
    } else {
        ""
    };

    let desktop_finalize = if has_desktop {
        r#"systemctl disable xrdp || true
systemctl disable xrdp-sesman || true
mkdir -p /home/ntsc/Desktop
cp -f /etc/skel/Desktop/*.desktop /home/ntsc/Desktop/ || true
"#
    } else {
        ""
    };

    format!(
        r#"#!/usr/bin/env bash
set -euo pipefail

SEED_BASE="{seed_base}"
report_progress() {{
  local step="$1"
  local total="$2"
  local stage="$3"
  local msg="$4"
  local payload
  payload=$(python3 -c 'import json,sys; print(json.dumps({{"step":int(sys.argv[1]),"total":int(sys.argv[2]),"stage":sys.argv[3],"message":sys.argv[4]}}))' "$step" "$total" "$stage" "$msg" 2>/dev/null || printf '{{"step":%s,"total":%s,"stage":"%s","message":"%s"}}' "$step" "$total" "$stage" "$msg")
  curl --noproxy '*' -fsS -X POST "${{SEED_BASE}}/progress" -H "Content-Type: application/json" \
    -d "$payload" >/dev/null 2>&1 || true
}}

{proxy_block}
report_progress 1 6 "mirror" "Probing fastest package mirror"
{mirror_setup}

report_progress 2 6 "base" "Installing runtime prerequisites"
{pkg_install_block}

report_progress 5 6 "agent" "Installing ntscvm-agent control plane"
mkdir -p /opt/ntscvm-agent/ntscvm_agent /var/lib/ntscvm /home/ntsc/captures
{agent_downloads}
curl --noproxy '*' -fsSL "${{SEED_BASE}}/ntscvm-agent.service" -o /etc/systemd/system/ntscvm-agent.service
test -s /opt/ntscvm-agent/ntscvm_agent/__main__.py
systemctl daemon-reload
systemctl enable ntscvm-agent.service

{wireshark_perm_block}
{desktop_finalize}
chown -R ntsc:ntsc /home/ntsc || true
if command -v restorecon >/dev/null 2>&1; then
  restorecon -RF /home/ntsc || true
fi

report_progress 6 6 "finalize" "Configuring fast fw_cfg boot"
rm -f /etc/cloud/cloud-init.disabled
for unit in cloud-init-local cloud-init cloud-init-main cloud-init-network cloud-config cloud-final; do
  mkdir -p "/etc/systemd/system/${{unit}}.service.d"
  cat <<'EOF' > "/etc/systemd/system/${{unit}}.service.d/ntscvm.conf"
[Unit]
ConditionPathExists=!/sys/firmware/qemu_fw_cfg/by_name/opt/ntscvm/runtime/raw
EOF
done
systemctl daemon-reload || true
echo '{{"distro":"{distro}"}}' > /var/lib/ntscvm/provisioned.json
sync
report_progress 6 6 "done" "Provisioning complete"
"#,
        seed_base = seed_base,
        proxy_block = proxy_block,
        mirror_setup = mirror_setup,
        pkg_install_block = pkg_install_block,
        agent_downloads = agent_downloads,
        wireshark_perm_block = wireshark_perm_block,
        desktop_finalize = desktop_finalize,
        distro = distro.as_str(),
    )
}

/// Spawn an ephemeral localhost HTTP server for NoCloud provisioning (`127.0.0.1:<port>/<token>/...`).
pub async fn spawn_nocloud_seed_server(
    spec: NoCloudSeedSpec,
) -> CoreResult<(
    u16,
    String,
    mpsc::UnboundedReceiver<ProvisionProgressEvent>,
    oneshot::Sender<()>,
)> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| CoreError::Other(format!("failed to bind NoCloud seed server: {e}")))?;
    let port = listener.local_addr()?.port();
    let seed_token = uuid::Uuid::new_v4().simple().to_string();
    let prefix = format!("/{seed_token}");

    let mut routes: HashMap<String, Vec<u8>> = HashMap::new();
    routes.insert(
        format!("{prefix}/user-data"),
        render_nocloud_user_data(&spec, port, &seed_token).into_bytes(),
    );
    routes.insert(
        format!("{prefix}/meta-data"),
        render_nocloud_meta_data(&spec).into_bytes(),
    );
    routes.insert(format!("{prefix}/vendor-data"), Vec::new());
    routes.insert(format!("{prefix}/network-config"), Vec::new());
    routes.insert(
        format!("{prefix}/provision.sh"),
        render_provision_script(&spec, port, &seed_token).into_bytes(),
    );
    routes.insert(
        format!("{prefix}/ntscvm-agent.service"),
        EMBEDDED_AGENT_SERVICE.as_bytes().to_vec(),
    );
    for (name, content) in EMBEDDED_AGENT_FILES {
        routes.insert(
            format!("{prefix}/agent/{name}"),
            content.as_bytes().to_vec(),
        );
    }
    let progress_path = format!("{prefix}/progress");
    let routes = Arc::new(routes);

    let (progress_tx, progress_rx) = mpsc::unbounded_channel();
    let (shutdown_tx, mut shutdown_rx) = oneshot::channel();

    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = &mut shutdown_rx => break,
                accepted = listener.accept() => {
                    let Ok((mut stream, _)) = accepted else {
                        break;
                    };
                    let routes = Arc::clone(&routes);
                    let progress_tx = progress_tx.clone();
                    let progress_path = progress_path.clone();
                    tokio::spawn(async move {
                        let req_bytes = tokio::time::timeout(
                            std::time::Duration::from_secs(10),
                            read_http_request(&mut stream),
                        )
                        .await
                        .ok()
                        .flatten();
                        let Some(buf) = req_bytes else {
                            return;
                        };
                        let raw_req = String::from_utf8_lossy(&buf);
                        let first_line = raw_req.lines().next().unwrap_or("");
                        let mut parts = first_line.split_whitespace();
                        let method = parts.next().unwrap_or("GET");
                        let path = parts.next().unwrap_or("/");

                        if method == "POST" && path == progress_path {
                            if let Some(idx) = raw_req.find("\r\n\r\n") {
                                let body_str = raw_req[idx + 4..].trim();
                                if let Ok(evt) = serde_json::from_str::<ProvisionProgressEvent>(body_str) {
                                    let _ = progress_tx.send(evt);
                                }
                            }
                            let _ = stream
                                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok")
                                .await;
                            return;
                        }

                        if let Some(body) = routes.get(path) {
                            let header = format!(
                                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                                body.len()
                            );
                            let _ = stream.write_all(header.as_bytes()).await;
                            let _ = stream.write_all(body).await;
                        } else {
                            let _ = stream
                                .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\nConnection: close\r\n\r\nnot found")
                                .await;
                        }
                    });
                }
            }
        }
    });

    Ok((port, seed_token, progress_rx, shutdown_tx))
}

async fn read_http_request(stream: &mut tokio::net::TcpStream) -> Option<Vec<u8>> {
    const MAX_REQ_BYTES: usize = 64 * 1024;
    let mut buf = Vec::with_capacity(2048);
    let mut chunk = [0u8; 4096];
    let mut header_end: Option<usize> = None;
    let mut content_len: usize = 0;

    loop {
        let n = stream.read(&mut chunk).await.ok()?;
        if n == 0 {
            break;
        }
        if buf.len() + n > MAX_REQ_BYTES {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
        if header_end.is_none()
            && let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n")
        {
            let h_end = pos + 4;
            header_end = Some(h_end);
            let hdr_str = String::from_utf8_lossy(&buf[..h_end]);
            for line in hdr_str.lines() {
                if let Some((k, v)) = line.split_once(':')
                    && k.trim().eq_ignore_ascii_case("Content-Length")
                {
                    content_len = v.trim().parse::<usize>().unwrap_or(0);
                }
            }
        }
        if let Some(h_end) = header_end
            && buf.len() >= h_end.saturating_add(content_len)
        {
            break;
        }
    }
    if buf.is_empty() { None } else { Some(buf) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_nocloud_user_data_and_provision_script_for_all_distros() {
        for distro in DistroId::ALL {
            let spec = NoCloudSeedSpec {
                instance_id: format!("inst-{}", distro.as_str()),
                hostname: "ntscvm-lab".into(),
                distro,
                toolkits: vec![ToolkitId::NetCore, ToolkitId::Desktop],
                ssh_public_keys: vec!["ssh-ed25519 AAAA test@host".into()],
                rdp_password: "secret-rdp-pass".into(),
                host_proxy_port: Some(7890),
            };
            let ud = render_nocloud_user_data(&spec, 18080, "tok123");
            assert!(ud.contains("ssh_pwauth: false"));
            assert!(ud.contains("ssh-ed25519 AAAA test@host"));
            assert!(!ud.contains("[wheel, wireshark]") && !ud.contains("[sudo, wireshark]"));
            assert!(ud.contains(distro.sudo_group()));
            assert!(ud.contains("http://10.0.2.2:18080/tok123/provision.sh"));

            let script = render_provision_script(&spec, 18080, "tok123");
            assert!(script.contains("http://10.0.2.2:7890"));
            assert!(script.contains("ntscvm-agent.service"));
            assert!(script.contains("ConditionPathExists=!/sys/firmware/qemu_fw_cfg"));
            assert!(script.contains("cloud-init-network"));
            assert!(!script.contains("cloud-init clean"));
            assert!(script.contains(&format!(r#"{{"distro":"{}"}}"#, distro.as_str())));
        }
    }

    #[tokio::test]
    async fn nocloud_seed_server_serves_assets_and_receives_progress() {
        let spec = NoCloudSeedSpec {
            instance_id: "test-1".into(),
            hostname: "ntscvm".into(),
            distro: DistroId::Ubuntu2404,
            toolkits: vec![ToolkitId::NetCore],
            ssh_public_keys: vec![],
            rdp_password: "1234567890123456".into(),
            host_proxy_port: None,
        };
        let (port, token, mut rx, shutdown) = spawn_nocloud_seed_server(spec).await.unwrap();

        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        // Unauthenticated root path must return 404
        let unauth = client
            .get(format!("http://127.0.0.1:{port}/user-data"))
            .send()
            .await
            .unwrap();
        assert_eq!(unauth.status().as_u16(), 404);

        let ud = client
            .get(format!("http://127.0.0.1:{port}/{token}/user-data"))
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap();
        assert!(ud.contains("#cloud-config"));
        assert!(ud.contains("\"1234567890123456\""));

        let agent_app = client
            .get(format!("http://127.0.0.1:{port}/{token}/agent/app.py"))
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap();
        assert!(agent_app.contains("create_app"));

        let post = client
            .post(format!("http://127.0.0.1:{port}/{token}/progress"))
            .json(&ProvisionProgressEvent {
                step: 2,
                total: 6,
                stage: "base".into(),
                message: "Installing runtime".into(),
            })
            .send()
            .await
            .unwrap();
        assert!(post.status().is_success());

        let evt = rx.recv().await.unwrap();
        assert_eq!(evt.step, 2);
        assert_eq!(evt.stage, "base");

        let _ = shutdown.send(());
    }
}
