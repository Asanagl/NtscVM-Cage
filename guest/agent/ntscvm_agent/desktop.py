"""Session-mutex-protected desktop manager (TigerVNC + websockify vs xrdp)."""

from __future__ import annotations

import asyncio
import os
from dataclasses import dataclass
from typing import Awaitable, Callable

CommandRunner = Callable[[list[str]], Awaitable[tuple[int, str, str]]]


async def _default_runner(cmd: list[str]) -> tuple[int, str, str]:
    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    out, err = await proc.communicate()
    return (
        proc.returncode or 0,
        out.decode("utf-8", errors="replace"),
        err.decode("utf-8", errors="replace"),
    )


@dataclass(slots=True)
class DesktopState:
    """Current desktop session state."""

    mode: str = "none"  # "none" | "vnc" | "xrdp"
    status: str = "stopped"  # "stopped" | "running"
    vnc_port: int = 5901
    novnc_port: int = 6080
    rdp_port: int = 3389

    def to_dict(self) -> dict[str, object]:
        return {
            "mode": self.mode,
            "status": self.status,
            "vnc_port": self.vnc_port,
            "novnc_port": self.novnc_port,
            "rdp_port": self.rdp_port,
        }


class DesktopManager:
    """Manages VNC+websockify and xrdp mutually exclusively via an asyncio.Lock."""

    def __init__(self, run_cmd: CommandRunner = _default_runner) -> None:
        self._lock = asyncio.Lock()
        self._run_cmd = run_cmd
        self.state = DesktopState()
        self._websockify_proc: asyncio.subprocess.Process | None = None

    async def start(self, mode: str = "vnc") -> DesktopState:
        """Start requested desktop mode, stopping any conflicting session first."""
        normalized = self._normalize_mode(mode)
        if normalized == "none":
            return await self.stop()

        async with self._lock:
            if self.state.status == "running" and self.state.mode == normalized:
                return self.state

            # Always stop any active session first to prevent XFCE/DBus/Firefox lock conflicts
            await self._stop_unlocked()

            if normalized == "vnc":
                await self._start_vnc()
            elif normalized == "xrdp":
                await self._start_xrdp()

            self.state.mode = normalized
            self.state.status = "running"
            return self.state

    async def stop(self) -> DesktopState:
        """Stop all desktop sessions and release memory."""
        async with self._lock:
            await self._stop_unlocked()
            self.state.mode = "none"
            self.state.status = "stopped"
            return self.state

    async def switch_mode(self, mode: str) -> DesktopState:
        """Atomically switch between 'none', 'vnc', and 'xrdp'."""
        normalized = self._normalize_mode(mode)
        if normalized == "none":
            return await self.stop()
        return await self.start(normalized)

    @staticmethod
    def _normalize_mode(mode: str) -> str:
        m = mode.strip().lower()
        if m in ("vnc", "novnc"):
            return "vnc"
        if m in ("xrdp", "rdp"):
            return "xrdp"
        if m in ("none", "off", "stop"):
            return "none"
        raise ValueError(f"Unsupported desktop mode: {mode}")

    async def _stop_unlocked(self) -> None:
        if self._websockify_proc is not None and self._websockify_proc.returncode is None:
            self._websockify_proc.terminate()
            try:
                await asyncio.wait_for(self._websockify_proc.wait(), timeout=3.0)
            except asyncio.TimeoutError:
                self._websockify_proc.kill()
        self._websockify_proc = None

        if os.name == "posix":
            await self._run_cmd(["su", "-", "ntsc", "-c", "tigervncserver -kill :1 || true"])
            await self._run_cmd(["pkill", "-f", "websockify.*6080"])
            await self._run_cmd(["systemctl", "stop", "xrdp", "xrdp-sesman"])

    async def _start_vnc(self) -> None:
        if os.name != "posix":
            return
        await self._run_cmd(
            [
                "su",
                "-",
                "ntsc",
                "-c",
                "tigervncserver :1 -geometry 1280x800 -depth 24 -SecurityTypes None -localhost yes",
            ]
        )
        self._websockify_proc = await asyncio.create_subprocess_exec(
            "websockify",
            "--web",
            "/usr/share/novnc",
            "6080",
            "127.0.0.1:5901",
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL,
        )

    async def _start_xrdp(self) -> None:
        if os.name != "posix":
            return
        await self._run_cmd(["systemctl", "start", "xrdp-sesman", "xrdp"])
