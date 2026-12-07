"""Platform-abstracted PTY / interactive shell backend for WS /v1/pty."""

from __future__ import annotations

import asyncio
import os
import struct
from typing import Protocol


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
                loop.remove_reader(self._master_fd)
                raise
        return b""

    async def write(self, data: bytes) -> None:
        if not self._closed and data:
            await asyncio.to_thread(os.write, self._master_fd, data)

    def resize(self, cols: int, rows: int) -> None:
        if self._closed:
            return
        import fcntl
        import termios

        winsize = struct.pack("HHHH", max(1, rows), max(1, cols), 0, 0)
        fcntl.ioctl(self._master_fd, termios.TIOCSWINSZ, winsize)

    async def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        try:
            os.close(self._master_fd)
        except OSError:
            pass
        if self._proc.returncode is None:
            self._proc.terminate()
            try:
                await asyncio.wait_for(self._proc.wait(), timeout=2.0)
            except asyncio.TimeoutError:
                self._proc.kill()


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
        self.last_size = (max(1, cols), max(1, rows))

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


async def spawn_pty_shell(
    cols: int = 80,
    rows: int = 24,
    cwd: str | None = None,
) -> PtySession:
    """Spawn an interactive shell session (POSIX PTY on Linux, pipe shim on Windows)."""
    if os.name == "posix":
        import pty
        import pwd

        master_fd, slave_fd = pty.openpty()
        env = os.environ.copy()
        env.setdefault("TERM", "xterm-256color")

        def _preexec() -> None:
            os.setsid()
            import fcntl
            import termios

            fcntl.ioctl(slave_fd, termios.TIOCSCTTY, 0)
            try:
                pw = pwd.getpwnam("ntsc")
                os.setgid(pw.pw_gid)
                os.setuid(pw.pw_uid)
                env["HOME"] = pw.pw_dir
                env["USER"] = "ntsc"
                env["LOGNAME"] = "ntsc"
            except KeyError:
                pass

        shell = "/bin/bash" if os.path.exists("/bin/bash") else "/bin/sh"
        work_dir = cwd or ("/home/ntsc" if os.path.isdir("/home/ntsc") else "/")
        proc = await asyncio.create_subprocess_exec(
            shell,
            "-l",
            stdin=slave_fd,
            stdout=slave_fd,
            stderr=slave_fd,
            cwd=work_dir,
            env=env,
            preexec_fn=_preexec,
        )
        os.close(slave_fd)
        session = PosixPtySession(master_fd=master_fd, proc=proc)
        session.resize(cols, rows)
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
    session.resize(cols, rows)
    return session
