"""Edge packet capture manager using tcpdump (.pcapng)."""

from __future__ import annotations

import asyncio
import os
import re
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Awaitable, Callable

SAFE_NAME_RE = re.compile(r"[^A-Za-z0-9_-]+")


@dataclass(slots=True)
class CaptureSession:
    """Active packet capture process metadata."""

    name: str
    file_path: Path
    interface: str
    started_at: float
    process: Any


ProcessFactory = Callable[[list[str]], Awaitable[Any]]


async def _default_spawn(cmd: list[str]) -> asyncio.subprocess.Process:
    return await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.DEVNULL,
        stderr=asyncio.subprocess.PIPE,
    )


class CaptureManager:
    """Manages tcpdump -i eth0 -U -w /home/ntsc/captures/<name>.pcapng."""

    def __init__(
        self,
        captures_dir: Path,
        spawn_fn: ProcessFactory = _default_spawn,
    ) -> None:
        self.captures_dir = captures_dir
        self._spawn_fn = spawn_fn
        self._lock = asyncio.Lock()
        self._active: CaptureSession | None = None

    def status(self) -> dict[str, Any]:
        if self._active is None:
            return {"active": False, "file_path": None}
        return {
            "active": True,
            "name": self._active.name,
            "interface": self._active.interface,
            "file_path": str(self._active.file_path),
        }

    async def start(
        self,
        name: str | None = None,
        interface: str = "eth0",
        bpf_filter: str | None = None,
    ) -> dict[str, Any]:
        async with self._lock:
            if self._active is not None:
                raise RuntimeError("A packet capture is already active")

            self.captures_dir.mkdir(parents=True, exist_ok=True)
            raw_name = name or f"capture-{int(time.time())}"
            safe_name = SAFE_NAME_RE.sub("-", raw_name).strip("-") or f"capture-{int(time.time())}"
            if safe_name.endswith(".pcapng"):
                safe_name = safe_name[:-7]
            out_file = self.captures_dir / f"{safe_name}.pcapng"

            cmd = ["tcpdump", "-i", interface, "-U", "-w", str(out_file)]
            if bpf_filter and bpf_filter.strip():
                cmd.extend(bpf_filter.strip().split())

            proc = await self._spawn_fn(cmd)
            self._active = CaptureSession(
                name=safe_name,
                file_path=out_file,
                interface=interface,
                started_at=time.monotonic(),
                process=proc,
            )
            return {
                "status": "started",
                "name": safe_name,
                "interface": interface,
                "file_path": str(out_file),
                "rel_path": f"captures/{safe_name}.pcapng",
            }

    async def stop(self) -> dict[str, Any]:
        async with self._lock:
            if self._active is None:
                return {"status": "idle", "file_path": None, "size_bytes": 0}

            session = self._active
            self._active = None
            proc = session.process

            if proc.returncode is None:
                if os.name == "posix":
                    import signal

                    proc.send_signal(signal.SIGINT)
                else:
                    proc.terminate()
                try:
                    await asyncio.wait_for(proc.wait(), timeout=3.0)
                except asyncio.TimeoutError:
                    proc.kill()
                    await proc.wait()

            size_bytes = session.file_path.stat().st_size if session.file_path.is_file() else 0
            return {
                "status": "stopped",
                "name": session.name,
                "file_path": str(session.file_path),
                "rel_path": f"captures/{session.name}.pcapng",
                "size_bytes": size_bytes,
            }
