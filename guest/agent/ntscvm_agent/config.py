"""Runtime configuration and QEMU fw_cfg loader for ntscvm-agent."""

from __future__ import annotations

import json
import logging
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

DEFAULT_FW_CFG_PATH = "/sys/firmware/qemu_fw_cfg/by_name/opt/ntscvm/runtime/raw"
logger = logging.getLogger("ntscvm_agent.config")


def detect_os_release(os_release_path: Path = Path("/etc/os-release")) -> dict[str, str]:
    """Identify normalized distro_id (debian13|ubuntu2404|centos_stream9|fedora42|kali) and pkg_manager."""
    if not os_release_path.is_file():
        return {"distro_id": "debian13", "pkg_manager": "apt"}

    kv: dict[str, str] = {}
    for line in os_release_path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        kv[k.strip()] = v.strip().strip('"').strip("'").lower()

    os_id = kv.get("ID", "")
    version_id = kv.get("VERSION_ID", "")
    if os_id == "ubuntu":
        return {"distro_id": "ubuntu2404", "pkg_manager": "apt"}
    if os_id == "kali":
        return {"distro_id": "kali", "pkg_manager": "apt"}
    if os_id in ("centos", "centos-stream", "rhel"):
        return {"distro_id": "centos_stream9", "pkg_manager": "dnf"}
    if os_id == "fedora":
        return {"distro_id": "fedora42", "pkg_manager": "dnf"}
    if os_id == "debian" or version_id == "13":
        return {"distro_id": "debian13", "pkg_manager": "apt"}
    return {"distro_id": "debian13", "pkg_manager": "apt"}


@dataclass
class RuntimeConfig:
    """Configuration loaded from QEMU fw_cfg and environment overrides."""

    agent_token: str = ""
    ssh_public_keys: list[str] = field(default_factory=list)
    desktop_mode: str = "none"  # "none" | "vnc" | "xrdp"
    host_proxy_port: int | None = None
    auto_apt_mirror: bool = True
    vnc_password: str | None = None
    rdp_password: str | None = None
    distro: str = ""
    listen_host: str = "0.0.0.0"
    listen_port: int = 7700
    home_root: Path = field(default_factory=lambda: Path("/home/ntsc"))
    home_device: str = "/dev/vdb"
    home_mount: Path = field(default_factory=lambda: Path("/home"))
    proc_root: Path = field(default_factory=lambda: Path("/proc"))
    sys_net_root: Path = field(default_factory=lambda: Path("/sys/class/net"))
    apt_sources_path: Path = field(
        default_factory=lambda: Path("/etc/apt/sources.list.d/debian.sources")
    )
    apt_proxy_conf_path: Path = field(
        default_factory=lambda: Path("/etc/apt/apt.conf.d/99ntscvm-proxy")
    )
    profile_proxy_path: Path = field(
        default_factory=lambda: Path("/etc/profile.d/ntscvm-proxy.sh")
    )
    dnf_conf_path: Path = field(
        default_factory=lambda: Path("/etc/dnf/dnf.conf")
    )
    state_dir: Path = field(default_factory=lambda: Path("/var/lib/ntscvm"))

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "RuntimeConfig":
        """Build RuntimeConfig from parsed fw_cfg JSON payload."""
        keys: list[str] = []
        raw_keys = data.get("ssh_public_keys") or data.get("ssh_pubkeys")
        if isinstance(raw_keys, list):
            keys = [str(k).strip() for k in raw_keys if str(k).strip()]
        elif isinstance(data.get("ssh_public_key"), str) and data["ssh_public_key"].strip():
            keys = [data["ssh_public_key"].strip()]

        proxy_port = data.get("host_proxy_port")
        if isinstance(proxy_port, bool):
            proxy_port = None
        elif proxy_port is not None:
            try:
                proxy_port = int(proxy_port)
            except (TypeError, ValueError):
                proxy_port = None

        return cls(
            agent_token=str(data.get("agent_token") or data.get("token") or ""),
            ssh_public_keys=keys,
            desktop_mode=str(data.get("desktop_mode") or "none"),
            host_proxy_port=proxy_port,
            auto_apt_mirror=bool(data.get("auto_apt_mirror", True)),
            vnc_password=(str(data["vnc_password"]) if data.get("vnc_password") else None),
            rdp_password=(str(data["rdp_password"]) if data.get("rdp_password") else None),
            distro=str(data.get("distro") or ""),
            listen_host=os.environ.get("NTSCVM_AGENT_HOST", "0.0.0.0"),
            listen_port=int(os.environ.get("NTSCVM_AGENT_PORT", "7700")),
        )


def load_fw_cfg(fw_cfg_path: str | Path | None = None) -> RuntimeConfig:
    """Load runtime configuration from QEMU fw_cfg or NTSCVM_FW_CFG_PATH fallback."""
    candidate = (
        Path(fw_cfg_path)
        if fw_cfg_path is not None
        else Path(os.environ.get("NTSCVM_FW_CFG_PATH", DEFAULT_FW_CFG_PATH))
    )

    data: dict[str, Any] = {}
    if candidate.is_file():
        try:
            raw_text = candidate.read_text(encoding="utf-8", errors="replace").strip("\x00\r\n\t ")
            if raw_text:
                parsed = json.loads(raw_text)
                if isinstance(parsed, dict):
                    data = parsed
        except (OSError, json.JSONDecodeError, ValueError, TypeError) as exc:
            logger.warning("Failed to parse fw_cfg at %s: %s", candidate, exc)

    cfg = RuntimeConfig.from_dict(data)
    env_token = os.environ.get("NTSCVM_AGENT_TOKEN")
    if env_token:
        cfg.agent_token = env_token
    if os.environ.get("NTSCVM_HOME_ROOT"):
        cfg.home_root = Path(os.environ["NTSCVM_HOME_ROOT"])
    return cfg
