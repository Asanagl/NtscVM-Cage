"""Platform-abstracted PTY / interactive shell backend for WS /v1/pty."""

from __future__ import annotations

import asyncio
import contextlib
import os
import signal
import struct
from typing import Any, Protocol

if os.name == "posix":
    import fcntl
    import grp
    import pty
    import pwd
    import termios


class GuestUserUnavailableError(RuntimeError):
    """Raised when the unprivileged guest user `ntsc` does not exist on POSIX."""


def get_ntsc_identity() -> tuple[int, int, list[int], str, str] | None:
    """Resolve (uid, gid, supplementary_gids, home_dir, shell) for user `ntsc` on POSIX."""
    if os.name != "posix":
        return None
    try:
        pw = pwd.getpwnam("ntsc")
    except KeyError:
        return None

    try:
        extra_gids = os.getgrouplist("ntsc", pw.pw_gid)
    except Exception:
        extra_gids = [pw.pw_gid]

    shell = "/bin/bash" if os.path.exists("/bin/bash") else (pw.pw_shell or "/bin/sh")
    return pw.pw_uid, pw.pw_gid, extra_gids, pw.pw_dir, shell


def clamp_dimensions(cols: int, rows: int) -> tuple[int, int]:
    """Clamp terminal dimensions to sane bounds [1, 500]."""
    return max(1, min(500, int(cols))), max(1, min(500, int(rows)))


class PtySession(Protocol):
    """Protocol for interactive shell sessions across POSIX and Windows."""

    async def read(self, nbytes: int = 4096) -> bytes: ...
    async def write(self, data: bytes) -> None: ...
    def resize(self, cols: int, rows: int) -> None: ...
    async def close(self) -> None: ...


class PosixPtySession:
    """Real Linux PTY session running login shell as user `ntsc`."""

    def __init__(
        self,
        master_fd: int,
        proc: asyncio.subprocess.Process,
    ) -> None:
        self._master_fd = master_fd
        self._proc = proc
        self._closed = False

    async def read(self, nbytes: int = 4096) -> bytes:
        loop = asyncio.get_running_loop()
        while not self._closed:
            fut: asyncio.Future[bytes] = loop.create_future()

            def _on_readable() -> None:
                loop.remove_reader(self._master_fd)
                try:
                    chunk = os.read(self._master_fd, nbytes)
                    if not fut.done():
                        fut.set_result(chunk)
                except OSError:
                    if not fut.done():
                        fut.set_result(b"")

            loop.add_reader(self._master_fd, _on_readable)
            try:
                return await fut
            except asyncio.CancelledError:
                with contextlib.suppress(Exception):
                    loop.remove_reader(self._master_fd)
                raise
        return b""

    async def write(self, data: bytes) -> None:
        if self._closed or not data:
            return
        def _write_all() -> None:
            view = memoryview(data)
            written = 0
            while written < len(view):
                n = os.write(self._master_fd, view[written:])
                if n <= 0:
                    break
                written += n
        try:
            await asyncio.to_thread(_write_all)
        except OSError:
            self._closed = True

    def resize(self, cols: int, rows: int) -> None:
        if self._closed:
            return
        c, r = clamp_dimensions(cols, rows)
        winsize = struct.pack("HHHH", r, c, 0, 0)
        with contextlib.suppress(OSError):
            fcntl.ioctl(self._master_fd, termios.TIOCSWINSZ, winsize)

    async def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        with contextlib.suppress(Exception):
            asyncio.get_running_loop().remove_reader(self._master_fd)
        try:
            os.close(self._master_fd)
        except OSError:
            pass
        if self._proc.returncode is None:
            try:
                os.killpg(self._proc.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
            except OSError:
                self._proc.terminate()
            try:
                await asyncio.wait_for(self._proc.wait(), timeout=2.0)
            except asyncio.TimeoutError:
                try:
                    os.killpg(self._proc.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                except OSError:
                    self._proc.kill()
                await self._proc.wait()


class PipeShellSession:
    """Cross-platform subprocess pipe shell shim (used on Windows for local tests)."""

    def __init__(self, proc: asyncio.subprocess.Process) -> None:
        self._proc = proc
        self.last_size: tuple[int, int] = (80, 24)
        self._closed = False

    async def read(self, nbytes: int = 4096) -> bytes:
        if self._closed or self._proc.stdout is None:
            return b""
        return await self._proc.stdout.read(nbytes)

    async def write(self, data: bytes) -> None:
        if self._closed or self._proc.stdin is None:
            return
        self._proc.stdin.write(data)
        await self._proc.stdin.drain()

    def resize(self, cols: int, rows: int) -> None:
        self.last_size = clamp_dimensions(cols, rows)

    async def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        if self._proc.stdin is not None:
            self._proc.stdin.close()
        if self._proc.returncode is None:
            self._proc.terminate()
            try:
                await asyncio.wait_for(self._proc.wait(), timeout=2.0)
            except asyncio.TimeoutError:
                self._proc.kill()
                await self._proc.wait()


async def spawn_pty_shell(
    cols: int = 80,
    rows: int = 24,
    cwd: str | None = None,
) -> PtySession:
    """Spawn an interactive shell session (POSIX PTY on Linux, pipe shim on Windows)."""
    c, r = clamp_dimensions(cols, rows)
    if os.name == "posix":
        ident = get_ntsc_identity()
        if ident is None:
            raise GuestUserUnavailableError("Guest user 'ntsc' does not exist")
        uid, gid, extra_gids, home_dir, shell = ident
        master_fd, slave_fd = pty.openpty()
        env = {k: v for k, v in os.environ.items() if not k.startswith("NTSCVM_")}
        env.setdefault("TERM", "xterm-256color")

        kwargs: dict[str, Any] = {}
        work_dir = cwd or (home_dir if os.path.isdir(home_dir) else "/")
        env["HOME"] = home_dir
        env["USER"] = "ntsc"
        env["LOGNAME"] = "ntsc"
        env["SHELL"] = shell

        if os.geteuid() == 0:
            tty_gid = gid
            with contextlib.suppress(KeyError):
                tty_gid = grp.getgrnam("tty").gr_gid
            with contextlib.suppress(OSError):
                os.fchown(slave_fd, uid, tty_gid)
                os.fchmod(slave_fd, 0o620)
            kwargs["user"] = uid
            kwargs["group"] = gid
            kwargs["extra_groups"] = extra_gids

        def _setup_ctty() -> None:
            os.setsid()
            fcntl.ioctl(slave_fd, termios.TIOCSCTTY, 0)

        try:
            proc = await asyncio.create_subprocess_exec(
                shell,
                "-l",
                stdin=slave_fd,
                stdout=slave_fd,
                stderr=slave_fd,
                cwd=work_dir,
                env=env,
                preexec_fn=_setup_ctty,
                **kwargs,
            )
        except Exception:
            os.close(slave_fd)
            os.close(master_fd)
            raise

        os.close(slave_fd)
        session = PosixPtySession(master_fd=master_fd, proc=proc)
        session.resize(c, r)
        return session

    # Windows fallback for local development and pytest
    shell_cmd = [os.environ.get("COMSPEC", "cmd.exe")]
    proc = await asyncio.create_subprocess_exec(
        *shell_cmd,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
        cwd=cwd or os.getcwd(),
    )
    session = PipeShellSession(proc)
    session.resize(c, r)
    return session
