"""First-boot and runtime provisioning for ntscvm-agent."""

from __future__ import annotations

import asyncio
import logging
import os
import shutil
from pathlib import Path
from typing import Awaitable, Callable

from .apt_mirror import select_fastest_mirror
from .config import RuntimeConfig
from .proxy import apply_proxy

logger = logging.getLogger("ntscvm_agent.bootstrap")

CommandRunner = Callable[[list[str]], Awaitable[tuple[int, str, str]]]


async def default_run_cmd(cmd: list[str]) -> tuple[int, str, str]:
    """Run a system command asynchronously and capture exit code, stdout, stderr."""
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


def _chown_ntsc(path: Path, recursive: bool = False) -> None:
    """Set ownership to ntsc:ntsc when running on POSIX with ntsc user."""
    if os.name != "posix":
        return
    try:
        import pwd

        pw = pwd.getpwnam("ntsc")
    except (ImportError, KeyError):
        return

    if recursive and path.is_dir():
        for root, dirs, files in os.walk(path):
            os.chown(root, pw.pw_uid, pw.pw_gid)
            for name in dirs:
                os.chown(os.path.join(root, name), pw.pw_uid, pw.pw_gid)
            for name in files:
                os.chown(os.path.join(root, name), pw.pw_uid, pw.pw_gid)
    else:
        os.chown(path, pw.pw_uid, pw.pw_gid)


async def ensure_home_disk(
    cfg: RuntimeConfig,
    run_cmd: CommandRunner = default_run_cmd,
) -> bool:
    """Format (on first boot) and mount /dev/vdb to /home, then initialize /home/ntsc."""
    if os.name != "posix":
        cfg.home_root.mkdir(parents=True, exist_ok=True)
        (cfg.home_root / "captures").mkdir(parents=True, exist_ok=True)
        return False

    device = cfg.home_device
    mount_point = cfg.home_mount

    if Path(device).exists():
        rc, _, _ = await run_cmd(["mountpoint", "-q", str(mount_point)])
        if rc != 0:
            blkid_rc, blkid_out, _ = await run_cmd(["blkid", "-o", "value", "-s", "TYPE", device])
            if blkid_rc != 0 or not blkid_out.strip():
                logger.info("Formatting %s as ext4 for /home", device)
                await run_cmd(["mkfs.ext4", "-F", "-L", "ntscvm-home", device])

            mount_point.mkdir(parents=True, exist_ok=True)
            mount_rc, _, mount_err = await run_cmd(["mount", device, str(mount_point)])
            if mount_rc != 0:
                logger.warning("Failed to mount %s: %s", device, mount_err)

    # Initialize /home/ntsc from /etc/skel if needed
    first_init = not cfg.home_root.exists()
    cfg.home_root.mkdir(parents=True, exist_ok=True)
    (cfg.home_root / "captures").mkdir(parents=True, exist_ok=True)
    (cfg.home_root / "Desktop").mkdir(parents=True, exist_ok=True)

    skel = Path("/etc/skel")
    if first_init and skel.is_dir():
        for item in skel.iterdir():
            dest = cfg.home_root / item.name
            if not dest.exists():
                if item.is_dir():
                    shutil.copytree(item, dest)
                else:
                    shutil.copy2(item, dest)
    else:
        skel_desktop = skel / "Desktop"
        if skel_desktop.is_dir():
            for desktop_file in skel_desktop.glob("*.desktop"):
                dest = cfg.home_root / "Desktop" / desktop_file.name
                if not dest.exists():
                    shutil.copy2(desktop_file, dest)

    _chown_ntsc(cfg.home_root, recursive=first_init)
    return True


async def ensure_root_resized(run_cmd: CommandRunner = default_run_cmd) -> None:
    """Expand root partition and ext4 filesystem idempotently."""
    if os.name != "posix":
        return
    rc, out, _ = await run_cmd(["findmnt", "-n", "-o", "SOURCE", "/"])
    root_dev = out.strip() if rc == 0 else ""
    if not root_dev.startswith("/dev/"):
        return

    # e.g. /dev/vda1 -> disk /dev/vda, part 1
    disk = root_dev.rstrip("0123456789")
    part = root_dev[len(disk) :]
    if disk and part.isdigit():
        await run_cmd(["growpart", disk, part])
        await run_cmd(["resize2fs", root_dev])


def configure_ssh_authorized_keys(cfg: RuntimeConfig) -> Path | None:
    """Write fw_cfg SSH public keys to /home/ntsc/.ssh/authorized_keys."""
    if not cfg.ssh_public_keys:
        return None

    ssh_dir = cfg.home_root / ".ssh"
    ssh_dir.mkdir(parents=True, exist_ok=True)
    auth_keys_path = ssh_dir / "authorized_keys"

    existing: list[str] = []
    if auth_keys_path.is_file():
        existing = [
            line.strip()
            for line in auth_keys_path.read_text(encoding="utf-8").splitlines()
            if line.strip()
        ]

    merged = list(dict.fromkeys([*existing, *cfg.ssh_public_keys]))
    auth_keys_path.write_text("\n".join(merged) + "\n", encoding="utf-8")

    if os.name == "posix":
        os.chmod(ssh_dir, 0o700)
        os.chmod(auth_keys_path, 0o600)
        _chown_ntsc(ssh_dir, recursive=True)

    return auth_keys_path


async def ensure_first_boot_apt_mirror(cfg: RuntimeConfig) -> None:
    """Run idempotent APT mirror selection on first boot."""
    if not cfg.auto_apt_mirror:
        return
    marker = cfg.state_dir / "apt-mirror.done"
    if marker.exists():
        return
    try:
        await select_fastest_mirror(
            mirror="auto",
            sources_path=cfg.apt_sources_path,
        )
        cfg.state_dir.mkdir(parents=True, exist_ok=True)
        marker.write_text("done\n", encoding="utf-8")
    except Exception as exc:
        logger.warning("First-boot APT mirror selection skipped: %s", exc)


async def bootstrap_guest(
    cfg: RuntimeConfig,
    run_cmd: CommandRunner = default_run_cmd,
) -> None:
    """Execute idempotent startup provisioning steps."""
    await ensure_home_disk(cfg, run_cmd=run_cmd)
    await ensure_root_resized(run_cmd=run_cmd)
    configure_ssh_authorized_keys(cfg)

    if cfg.host_proxy_port is not None and cfg.host_proxy_port > 0:
        apply_proxy(
            enabled=True,
            port=cfg.host_proxy_port,
            apt_conf_path=cfg.apt_proxy_conf_path,
            profile_path=cfg.profile_proxy_path,
        )

    await ensure_first_boot_apt_mirror(cfg)
