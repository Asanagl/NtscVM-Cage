"""Debian 13 APT mirror latency probe and atomic debian.sources writer."""

from __future__ import annotations

import asyncio
import os
import time
from pathlib import Path
from typing import Any, Awaitable, Callable

import aiohttp

DEBIAN_MIRRORS: dict[str, str] = {
    "ustc": "https://mirrors.ustc.edu.cn/debian",
    "tuna": "https://mirrors.tuna.tsinghua.edu.cn/debian",
    "aliyun": "https://mirrors.aliyun.com/debian",
    "official": "https://deb.debian.org/debian",
}

ProbeFn = Callable[[str, str], Awaitable[float | None]]


async def _default_probe(name: str, base_url: str) -> float | None:
    """Measure HTTP HEAD latency in milliseconds for a Debian mirror."""
    test_url = f"{base_url.rstrip('/')}/dists/trixie/Release"
    timeout = aiohttp.ClientTimeout(total=4.0)
    start = time.monotonic()
    try:
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.head(test_url, allow_redirects=True) as resp:
                if resp.status < 400:
                    return round((time.monotonic() - start) * 1000.0, 2)
                return None
    except Exception:
        return None


def render_debian_sources(base_url: str) -> str:
    """Render DEB822 /etc/apt/sources.list.d/debian.sources for Debian 13 trixie."""
    url = base_url.rstrip("/")
    security_url = (
        "https://deb.debian.org/debian-security"
        if "deb.debian.org" in url
        else f"{url}-security"
    )
    return (
        "Types: deb\n"
        f"URIs: {url}\n"
        "Suites: trixie trixie-updates\n"
        "Components: main contrib non-free non-free-firmware\n"
        "Signed-By: /usr/share/keyrings/debian-archive-keyring.gpg\n\n"
        "Types: deb\n"
        f"URIs: {security_url}\n"
        "Suites: trixie-security\n"
        "Components: main contrib non-free non-free-firmware\n"
        "Signed-By: /usr/share/keyrings/debian-archive-keyring.gpg\n"
    )


def atomic_write_text(target: Path, content: str) -> None:
    """Atomically write text content to target via temp file + os.replace."""
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(target.suffix + ".tmp")
    tmp.write_text(content, encoding="utf-8")
    os.replace(tmp, target)


async def select_fastest_mirror(
    mirror: str = "auto",
    sources_path: Path = Path("/etc/apt/sources.list.d/debian.sources"),
    probe_fn: ProbeFn = _default_probe,
) -> dict[str, Any]:
    """Probe mirrors concurrently (or apply explicit mirror) and atomically write debian.sources."""
    requested = mirror.strip().lower()
    if requested != "auto":
        if requested not in DEBIAN_MIRRORS:
            raise ValueError(f"Unknown mirror: {mirror}")
        selected_name = requested
        selected_url = DEBIAN_MIRRORS[requested]
        latencies: dict[str, float | None] = {}
    else:
        names = list(DEBIAN_MIRRORS.keys())
        tasks = [probe_fn(name, DEBIAN_MIRRORS[name]) for name in names]
        results = await asyncio.gather(*tasks, return_exceptions=True)
        latencies = {}
        for name, res in zip(names, results):
            latencies[name] = res if isinstance(res, (int, float)) else None

        reachable = [(name, ms) for name, ms in latencies.items() if ms is not None]
        if reachable:
            selected_name, _ = min(reachable, key=lambda item: item[1])
        else:
            selected_name = "official"
        selected_url = DEBIAN_MIRRORS[selected_name]

    content = render_debian_sources(selected_url)
    atomic_write_text(sources_path, content)
    return {
        "selected": selected_name,
        "url": selected_url,
        "sources_path": str(sources_path),
        "latencies_ms": latencies,
    }
