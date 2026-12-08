"""Session-mutex-protected desktop manager (TigerVNC + websockify vs xrdp)."""

from __future__ import annotations

import asyncio
import contextlib
import os
from dataclasses import dataclass
from typing import Awaitable, Callable

CommandRunner = Callable[[list[str]], Awaitable[tuple[int, str, str]]]
PortProbe = Callable[[int], Awaitable[bool]]


class DesktopStartError(RuntimeError):
    """Raised when starting a desktop session fails or exits prematurely."""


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


async def _default_port_probe(port: int) -> bool:
    """Check whether 127.0.0.1:<port> is accepting TCP connections."""
    if os.name != "posix":
        return True
    try:
        _, writer = await asyncio.wait_for(
            asyncio.open_connection("127.0.0.1", port),
            timeout=1.0,
        )
        writer.close()
        with contextlib.suppress(Exception):
            await writer.wait_closed()
        return True
    except Exception:
        return False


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

    def __init__(
        self,
        run_cmd: CommandRunner = _default_runner,
        port_probe: PortProbe = _default_port_probe,
        spawn_websockify: Callable[..., Awaitable[asyncio.subprocess.Process]] | None = None,
    ) -> None:
        self._lock = asyncio.Lock()
        self._run_cmd = run_cmd
        self._port_probe = port_probe
        self._spawn_websockify = spawn_websockify
        self.state = DesktopState()
        self._websockify_proc: asyncio.subprocess.Process | None = None

    async def is_live(self) -> bool:
        """Check whether the currently recorded desktop session is actually alive."""
        if self.state.status != "running" or self.state.mode == "none":
            return False
        if self.state.mode == "vnc":
            if self._websockify_proc is not None and self._websockify_proc.returncode is not None:
                return False
            vnc_ok = await self._port_probe(self.state.vnc_port)
            novnc_ok = await self._port_probe(self.state.novnc_port)
            return vnc_ok and novnc_ok
        if self.state.mode == "xrdp":
            return await self._port_probe(self.state.rdp_port)
        return False

    async def refresh_status(self) -> DesktopState:
        """Verify live process/port liveness and reconcile state if crashed."""
        if self.state.status == "running" and not await self.is_live():
            self.state.status = "stopped"
            self.state.mode = "none"
        return self.state

    async def start(self, mode: str = "vnc") -> DesktopState:
        """Start requested desktop mode, stopping any conflicting session first."""
        normalized = self._normalize_mode(mode)
        if normalized == "none":
            return await self.stop()

        async with self._lock:
            if (
                self.state.status == "running"
                and self.state.mode == normalized
                and await self.is_live()
            ):
                return self.state

            # Always stop any active session first to prevent XFCE/DBus/Firefox lock conflicts
            await self._stop_unlocked()

            try:
                if normalized == "vnc":
                    await self._start_vnc()
                elif normalized == "xrdp":
                    await self._start_xrdp()
            except Exception:
                await self._stop_unlocked()
                self.state.mode = "none"
                self.state.status = "stopped"
                raise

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
                await self._websockify_proc.wait()
        self._websockify_proc = None

        if os.name == "posix":
            await self._run_cmd(["su", "-", "ntsc", "-c", "tigervncserver -kill :1 || true"])
            await self._run_cmd(["pkill", "-f", "websockify.*6080"])
            await self._run_cmd(["systemctl", "stop", "xrdp", "xrdp-sesman"])

    async def _wait_for_port(self, port: int, attempts: int = 10) -> bool:
        for _ in range(attempts):
            if await self._port_probe(port):
                return True
            await asyncio.sleep(0.2)
        return False

    async def _start_vnc(self) -> None:
        if os.name != "posix" and self._spawn_websockify is None:
            if not await self._port_probe(self.state.vnc_port) or not await self._port_probe(
                self.state.novnc_port
            ):
                raise DesktopStartError("VNC/noVNC ports failed liveness check")
            return

        rc, out, err = await self._run_cmd(
            [
                "su",
                "-",
                "ntsc",
                "-c",
                "tigervncserver :1 -geometry 1280x800 -depth 24 "
                "-SecurityTypes None --I-KNOW-THIS-IS-INSECURE -localhost yes",
            ]
        )
        if rc != 0:
            detail = (err or out).strip() or f"exit code {rc}"
            raise DesktopStartError(f"tigervncserver failed: {detail}")

        if self._spawn_websockify is not None:
            self._websockify_proc = await self._spawn_websockify()
        else:
            self._websockify_proc = await asyncio.create_subprocess_exec(
                "websockify",
                "--web",
                "/usr/share/novnc",
                "6080",
                "127.0.0.1:5901",
                stdout=asyncio.subprocess.DEVNULL,
                stderr=asyncio.subprocess.DEVNULL,
            )

        await asyncio.sleep(0.2)
        if self._websockify_proc.returncode is not None:
            raise DesktopStartError(
                f"websockify exited prematurely with code {self._websockify_proc.returncode}"
            )
        if not await self._wait_for_port(self.state.vnc_port):
            raise DesktopStartError(f"VNC port {self.state.vnc_port} did not become ready")
        if not await self._wait_for_port(self.state.novnc_port):
            raise DesktopStartError(f"noVNC port {self.state.novnc_port} did not become ready")

    async def _start_xrdp(self) -> None:
        if os.name == "posix":
            rc, out, err = await self._run_cmd(
                ["systemctl", "start", "xrdp-sesman", "xrdp"]
            )
            if rc != 0:
                detail = (err or out).strip() or f"exit code {rc}"
                raise DesktopStartError(f"xrdp failed to start: {detail}")

        if not await self._wait_for_port(self.state.rdp_port):
            raise DesktopStartError(f"RDP port {self.state.rdp_port} did not become ready")
