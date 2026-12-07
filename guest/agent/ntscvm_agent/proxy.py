"""Host proxy synchronization for APT and shell environments."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from .apt_mirror import atomic_write_text


def apply_proxy(
    enabled: bool,
    port: int | None = None,
    apt_conf_path: Path = Path("/etc/apt/apt.conf.d/99ntscvm-proxy"),
    profile_path: Path = Path("/etc/profile.d/ntscvm-proxy.sh"),
) -> dict[str, Any]:
    """Sync or clear http://10.0.2.2:<port> in APT and shell profile configs."""
    if not enabled:
        for p in (apt_conf_path, profile_path):
            if p.exists():
                p.unlink()
        return {
            "enabled": False,
            "proxy_url": None,
            "apt_conf_path": str(apt_conf_path),
            "profile_path": str(profile_path),
        }

    if port is None or not (1 <= int(port) <= 65535):
        raise ValueError("Valid proxy port (1-65535) is required when enabled=true")

    proxy_url = f"http://10.0.2.2:{int(port)}"
    apt_content = (
        f'Acquire::http::Proxy "{proxy_url}";\n'
        f'Acquire::https::Proxy "{proxy_url}";\n'
    )
    profile_content = (
        f'export http_proxy="{proxy_url}"\n'
        f'export https_proxy="{proxy_url}"\n'
        f'export HTTP_PROXY="{proxy_url}"\n'
        f'export HTTPS_PROXY="{proxy_url}"\n'
        'export no_proxy="localhost,127.0.0.1,10.0.2.2"\n'
    )

    atomic_write_text(apt_conf_path, apt_content)
    atomic_write_text(profile_path, profile_content)

    return {
        "enabled": True,
        "proxy_url": proxy_url,
        "apt_conf_path": str(apt_conf_path),
        "profile_path": str(profile_path),
    }
