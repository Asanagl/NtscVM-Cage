"""Session-mutex-protected desktop manager (TigerVNC + websockify vs xrdp)."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import shutil
from dataclasses import dataclass
from pathlib import Path
from typing import Awaitable, Callable

from .config import RuntimeConfig
from .files import chown_ntsc
from .pty_shim import get_ntsc_identity

CommandRunner = Callable[[list[str]], Awaitable[tuple[int, str, str]]]
PortProbe = Callable[[int], Awaitable[bool]]
logger = logging.getLogger("ntscvm_agent.desktop")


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


@dataclass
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
        config: RuntimeConfig | None = None,
        vnc_password: str | None = None,
        home_root: Path | None = None,
    ) -> None:
        self._lock = asyncio.Lock()
        self._run_cmd = run_cmd
        self._port_probe = port_probe
        self._spawn_websockify = spawn_websockify
        self._config = config
        self._vnc_password = vnc_password if vnc_password is not None else (config.vnc_password if config else None)
        self._home_root = home_root or (config.home_root if config else Path("/home/ntsc"))
        self.state = DesktopState()
        self._websockify_proc: asyncio.subprocess.Process | None = None
        self._xvnc_proc: asyncio.subprocess.Process | None = None
        self._session_proc: asyncio.subprocess.Process | None = None

    async def is_live(self) -> bool:
        """Check whether the currently recorded desktop session is actually alive."""
        if self.state.status != "running" or self.state.mode == "none":
            return False
        if self.state.mode == "vnc":
            if self._websockify_proc is not None and self._websockify_proc.returncode is not None:
                return False
            if self._xvnc_proc is not None and self._xvnc_proc.returncode is not None:
                return False
            vnc_ok = await self._port_probe(self.state.vnc_port)
            novnc_ok = await self._port_probe(self.state.novnc_port)
            return vnc_ok and novnc_ok
        if self.state.mode == "xrdp":
            return await self._port_probe(self.state.rdp_port)
        return False

    async def refresh_status(self) -> DesktopState:
        """Verify live process/port liveness and reconcile state if crashed."""
        if self._lock.locked():
            return self.state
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

    @staticmethod
    async def _terminate_proc(proc: asyncio.subprocess.Process | None) -> None:
        if proc is None or proc.returncode is not None:
            return
        with contextlib.suppress(ProcessLookupError, OSError):
            proc.terminate()
        try:
            await asyncio.wait_for(proc.wait(), timeout=3.0)
        except asyncio.TimeoutError:
            with contextlib.suppress(ProcessLookupError, OSError):
                proc.kill()
            with contextlib.suppress(Exception):
                await proc.wait()

    async def _stop_unlocked(self) -> None:
        await self._terminate_proc(self._websockify_proc)
        self._websockify_proc = None
        await self._terminate_proc(self._session_proc)
        self._session_proc = None
        await self._terminate_proc(self._xvnc_proc)
        self._xvnc_proc = None

        if os.name == "posix":
            vnc_dir = self._home_root / ".vnc"
            if vnc_dir.is_dir():
                for pid_file in vnc_dir.glob("*:1.pid"):
                    with contextlib.suppress(OSError, ValueError):
                        pid = int(pid_file.read_text(encoding="utf-8").strip())
                        os.kill(pid, 15)
                    with contextlib.suppress(OSError):
                        pid_file.unlink()
            await self._run_cmd(["systemctl", "stop", "xrdp", "xrdp-sesman"])

    async def _wait_for_port(self, port: int, attempts: int = 15) -> bool:
        for _ in range(attempts):
            if await self._port_probe(port):
                return True
            await asyncio.sleep(0.2)
        return False

    async def _ensure_vnc_passwd(self, vnc_passwd_path: Path) -> bool:
        """Ensure VNC password file exists whenever vnc_password is configured."""
        password = self._vnc_password or (self._config.vnc_password if self._config else None)
        if not password:
            return vnc_passwd_path.is_file()
        if any(ch in password for ch in ("\r", "\n", "\x00")):
            raise DesktopStartError("Configured VNC password contains invalid control characters")
        if vnc_passwd_path.is_file():
            return True
        if not shutil.which("vncpasswd"):
            raise DesktopStartError("VNC password configured but vncpasswd binary is missing")
        vnc_passwd_path.parent.mkdir(parents=True, exist_ok=True)
        try:
            proc = await asyncio.create_subprocess_exec(
                "vncpasswd",
                "-f",
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            out, err = await proc.communicate(f"{password}\n".encode("utf-8"))
        except OSError as exc:
            raise DesktopStartError(f"Failed to execute vncpasswd: {exc}") from exc
        if proc.returncode != 0 or not out:
            detail = err.decode("utf-8", errors="replace").strip() or f"exit code {proc.returncode}"
            raise DesktopStartError(f"Failed to generate VNC password file: {detail}")
        vnc_passwd_path.write_bytes(out)
        if os.name == "posix":
            os.chmod(vnc_passwd_path, 0o600)
            chown_ntsc(vnc_passwd_path.parent, recursive=True)
        return True

    def _ensure_xstartup(self) -> Path:
        vnc_dir = self._home_root / ".vnc"
        vnc_dir.mkdir(parents=True, exist_ok=True)
        xstartup = vnc_dir / "xstartup"
        if not xstartup.is_file():
            xstartup.write_text(
                "#!/bin/sh\n"
                "unset SESSION_MANAGER\n"
                "unset DBUS_SESSION_BUS_ADDRESS\n"
                "if command -v dbus-launch >/dev/null 2>&1; then\n"
                "  exec dbus-launch --exit-with-session startxfce4\n"
                "fi\n"
                "exec startxfce4\n",
                encoding="utf-8",
            )
            if os.name == "posix":
                os.chmod(xstartup, 0o755)
                chown_ntsc(vnc_dir, recursive=True)
        return xstartup

    async def _start_vnc(self) -> None:
        if os.name != "posix" and self._spawn_websockify is None:
            if not await self._port_probe(self.state.vnc_port) or not await self._port_probe(
                self.state.novnc_port
            ):
                raise DesktopStartError("VNC/noVNC ports failed liveness check")
            return

        vnc_passwd_path = self._home_root / ".vnc" / "passwd"
        has_passwd = await self._ensure_vnc_passwd(vnc_passwd_path)
        password = self._vnc_password or (self._config.vnc_password if self._config else None)
        if password and not has_passwd:
            raise DesktopStartError("Refusing insecure VNC startup while vnc_password is configured")

        if os.name == "posix" and self._run_cmd is _default_runner:
            ident = get_ntsc_identity()
            if ident is None:
                raise DesktopStartError("Cannot start VNC desktop: guest user 'ntsc' does not exist")
            uid, gid, extra_gids, home_dir, _ = ident
            xstartup = self._ensure_xstartup()

            xvnc_bin = shutil.which("Xvnc")
            if not xvnc_bin:
                raise DesktopStartError("Xvnc binary not found; install the desktop toolkit first")

            xvnc_args = [
                xvnc_bin,
                ":1",
                "-geometry",
                "1280x800",
                "-depth",
                "24",
                "-rfbport",
                str(self.state.vnc_port),
                "-localhost",
                "yes",
            ]
            if has_passwd:
                xvnc_args.extend(["-SecurityTypes", "VncAuth", "-PasswordFile", str(vnc_passwd_path)])
            else:
                xvnc_args.extend(["-SecurityTypes", "None", "-I-KNOW-THIS-IS-INSECURE"])

            child_env = {
                k: v
                for k, v in os.environ.items()
                if not k.startswith("NTSCVM_")
            }
            child_env["HOME"] = home_dir
            child_env["USER"] = "ntsc"
            child_env["LOGNAME"] = "ntsc"
            child_env["DISPLAY"] = ":1"

            spawn_kwargs: dict[str, object] = {"cwd": home_dir, "env": child_env}
            if os.geteuid() == 0:
                spawn_kwargs["user"] = uid
                spawn_kwargs["group"] = gid
                spawn_kwargs["extra_groups"] = extra_gids

            try:
                self._xvnc_proc = await asyncio.create_subprocess_exec(
                    *xvnc_args,
                    stdout=asyncio.subprocess.DEVNULL,
                    stderr=asyncio.subprocess.PIPE,
                    **spawn_kwargs,  # type: ignore[arg-type]
                )
            except OSError as exc:
                raise DesktopStartError(f"Failed to start Xvnc: {exc}") from exc

            if not await self._wait_for_port(self.state.vnc_port):
                err_txt = ""
                if self._xvnc_proc.returncode is not None and self._xvnc_proc.stderr is not None:
                    err_txt = (await self._xvnc_proc.stderr.read()).decode("utf-8", errors="replace").strip()
                raise DesktopStartError(err_txt or f"VNC port {self.state.vnc_port} did not become ready")

            try:
                self._session_proc = await asyncio.create_subprocess_exec(
                    str(xstartup),
                    stdout=asyncio.subprocess.DEVNULL,
                    stderr=asyncio.subprocess.DEVNULL,
                    start_new_session=True,
                    **spawn_kwargs,  # type: ignore[arg-type]
                )
            except OSError as exc:
                raise DesktopStartError(f"Failed to start XFCE desktop session: {exc}") from exc
        else:
            # Non-POSIX unit test hook preserving run_cmd validation
            security_flag = (
                f"-SecurityTypes VncAuth -PasswordFile {vnc_passwd_path}"
                if has_passwd
                else "-SecurityTypes None"
            )
            rc, out, err = await self._run_cmd(
                [
                    "Xvnc",
                    ":1",
                    "-geometry",
                    "1280x800",
                    "-depth",
                    "24",
                    security_flag,
                    "-localhost",
                    "yes",
                ]
            )
            if rc != 0:
                detail = (err or out).strip() or f"exit code {rc}"
                raise DesktopStartError(f"Xvnc failed: {detail}")

        try:
            if self._spawn_websockify is not None:
                self._websockify_proc = await self._spawn_websockify()
            else:
                ws_args = ["websockify"]
                if os.path.isdir("/usr/share/novnc"):
                    ws_args.extend(["--web", "/usr/share/novnc"])
                ws_args.extend([f"127.0.0.1:{self.state.novnc_port}", f"127.0.0.1:{self.state.vnc_port}"])
                self._websockify_proc = await asyncio.create_subprocess_exec(
                    *ws_args,
                    stdout=asyncio.subprocess.DEVNULL,
                    stderr=asyncio.subprocess.DEVNULL,
                )
        except OSError as exc:
            raise DesktopStartError(f"Failed to start websockify: {exc}") from exc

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
