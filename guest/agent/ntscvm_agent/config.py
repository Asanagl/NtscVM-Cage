"""Runtime configuration and QEMU fw_cfg loader for ntscvm-agent."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

DEFAULT_FW_CFG_PATH = "/sys/firmware/qemu_fw_cfg/by_name/opt/ntscvm/runtime/raw"


@dataclass(slots=True)
class RuntimeConfig:
    """Configuration loaded from QEMU fw_cfg and environment overrides."""

    agent_token: str = ""
    ssh_public_keys: list[str] = field(default_factory=list)
    desktop_mode: str = "none"  # "none" | "vnc" | "xrdp"
    host_proxy_port: int | None = None
    auto_apt_mirror: bool = True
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
        if proxy_port is not None:
            proxy_port = int(proxy_port)

        return cls(
            agent_token=str(data.get("agent_token") or data.get("token") or ""),
            ssh_public_keys=keys,
            desktop_mode=str(data.get("desktop_mode") or "none"),
            host_proxy_port=proxy_port,
            auto_apt_mirror=bool(data.get("auto_apt_mirror", True)),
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
        raw_text = candidate.read_text(encoding="utf-8").strip("\x00\r\n\t ")
        if raw_text:
            parsed = json.loads(raw_text)
            if isinstance(parsed, dict):
                data = parsed

    cfg = RuntimeConfig.from_dict(data)
    env_token = os.environ.get("NTSCVM_AGENT_TOKEN")
    if env_token:
        cfg.agent_token = env_token
    if os.environ.get("NTSCVM_HOME_ROOT"):
        cfg.home_root = Path(os.environ["NTSCVM_HOME_ROOT"])
    return cfg
