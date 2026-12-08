"""aiohttp application and HTTP/WebSocket route handlers for ntscvm-agent."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import re
import signal
from pathlib import Path
from typing import Any

from aiohttp import WSMsgType, web

from .apt_mirror import ProbeFn, _default_probe, select_fastest_mirror
from .auth import create_auth_middleware
from .bootstrap import bootstrap_guest, ensure_first_boot_apt_mirror
from .capture import CaptureManager
from .config import RuntimeConfig
from .desktop import DesktopManager, DesktopStartError
from .files import (
    PathTraversalError,
    list_directory,
    resolve_safe_path,
    write_uploaded_file,
)
from .metrics import MetricsCollector
from .proxy import apply_proxy
from .pty_shim import clamp_dimensions, get_ntsc_identity, spawn_pty_shell

logger = logging.getLogger("ntscvm_agent.app")


def _resolve_active_display(desktop: DesktopManager) -> str:
    """Detect active X11 DISPLAY for ntsc desktop sessions (VNC :1 or xrdp :10+)."""
    if desktop.state.mode == "vnc":
        return ":1"
    if desktop.state.mode == "xrdp":
        x11_dir = Path("/tmp/.X11-unix")
        if x11_dir.is_dir():
            for sock in sorted(x11_dir.iterdir()):
                if sock.name.startswith("X") and sock.name[1:].isdigit():
                    num = int(sock.name[1:])
                    if num >= 10:
                        return f":{num}"
        return ":10"
    return ":1"


def create_app(
    cfg: RuntimeConfig,
    *,
    desktop_manager: DesktopManager | None = None,
    capture_manager: CaptureManager | None = None,
    metrics: MetricsCollector | None = None,
    mirror_probe_fn: ProbeFn = _default_probe,
    run_bootstrap: bool = False,
) -> web.Application:
    """Create and configure the ntscvm-agent aiohttp Application."""
    app = web.Application(
        middlewares=[create_auth_middleware(cfg.agent_token)],
        client_max_size=256 * 1024 * 1024,
    )

    desktop = desktop_manager or DesktopManager()
    capture = capture_manager or CaptureManager(
        captures_dir=cfg.home_root / "captures",
        sys_net_root=cfg.sys_net_root,
    )
    collector = metrics or MetricsCollector(
        proc_root=cfg.proc_root,
        sys_net_root=cfg.sys_net_root,
        home_root=cfg.home_root,
    )

    app["cfg"] = cfg
    app["desktop"] = desktop
    app["capture"] = capture
    app["metrics"] = collector
    app["mirror_probe_fn"] = mirror_probe_fn
    app["ready"] = not run_bootstrap
    app["bg_tasks"] = set()

    if run_bootstrap:
        async def _on_startup(application: web.Application) -> None:
            await bootstrap_guest(cfg, run_apt_mirror=False)
            if cfg.desktop_mode in ("vnc", "novnc", "rdp", "xrdp"):
                try:
                    await desktop.start(cfg.desktop_mode)
                except Exception as exc:
                    logger.warning("Initial desktop start skipped: %s", exc)
            application["ready"] = True
            # Run first-boot APT mirror probe in background so /v1/healthz is never stalled
            bg_task = asyncio.create_task(ensure_first_boot_apt_mirror(cfg))
            application["bg_tasks"].add(bg_task)
            bg_task.add_done_callback(application["bg_tasks"].discard)

        async def _on_cleanup(application: web.Application) -> None:
            for task in list(application["bg_tasks"]):
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await task

        app.on_startup.append(_on_startup)
        app.on_cleanup.append(_on_cleanup)

    # --- Routes ---
    app.router.add_get("/v1/healthz", handle_healthz)
    app.router.add_get("/v1/pty", handle_pty_ws)
    app.router.add_post("/v1/exec", handle_exec)
    app.router.add_post("/v1/desktop/start", handle_desktop_start)
    app.router.add_post("/v1/desktop/stop", handle_desktop_stop)
    app.router.add_post("/v1/desktop/mode", handle_desktop_mode)
    app.router.add_post("/v1/apt/mirror", handle_apt_mirror)
    app.router.add_post("/v1/network/proxy", handle_network_proxy)
    app.router.add_get("/v1/files", handle_files_list)
    app.router.add_post("/v1/files/upload", handle_files_upload)
    app.router.add_get("/v1/files/download", handle_files_download)
    app.router.add_post("/v1/capture/start", handle_capture_start)
    app.router.add_post("/v1/capture/stop", handle_capture_stop)

    return app


async def _read_json_or_empty(request: web.Request) -> dict[str, Any]:
    if not request.can_read_body:
        return {}
    raw = await request.read()
    if not raw.strip():
        return {}
    try:
        data = json.loads(raw.decode("utf-8"))
        return data if isinstance(data, dict) else {}
    except json.JSONDecodeError as exc:
        raise web.HTTPBadRequest(
            text=json.dumps({"error": "invalid_json", "message": str(exc)}),
            content_type="application/json",
        )


async def handle_healthz(request: web.Request) -> web.Response:
    collector: MetricsCollector = request.app["metrics"]
    desktop: DesktopManager = request.app["desktop"]
    capture: CaptureManager = request.app["capture"]
    await desktop.refresh_status()
    return web.json_response(
        {
            "ready": bool(request.app["ready"]),
            "uptime_sec": collector.uptime_sec(),
            "cpu_percent": collector.read_cpu_percent(),
            "memory": collector.read_memory(),
            "disk": collector.read_disk(),
            "network": collector.read_net_counters(),
            "desktop": desktop.state.to_dict(),
            "capture": capture.status(),
            "listening_ports": collector.discover_listening_ports(),
        }
    )


async def handle_pty_ws(request: web.Request) -> web.WebSocketResponse:
    try:
        raw_cols = int(request.query.get("cols", "80"))
        raw_rows = int(request.query.get("rows", "24"))
    except ValueError:
        return web.json_response(
            {"error": "bad_request", "message": "Invalid cols or rows query parameter"},
            status=400,
        )
    cols, rows = clamp_dimensions(raw_cols, raw_rows)

    ws = web.WebSocketResponse(heartbeat=30.0)
    await ws.prepare(request)

    session = await spawn_pty_shell(cols=cols, rows=rows)

    async def _pump_pty_to_ws() -> None:
        try:
            while True:
                data = await session.read(4096)
                if not data:
                    break
                await ws.send_bytes(data)
        except (asyncio.CancelledError, ConnectionResetError):
            pass
        finally:
            if not ws.closed:
                await ws.close()

    reader_task = asyncio.create_task(_pump_pty_to_ws())
    try:
        async for msg in ws:
            if msg.type == WSMsgType.BINARY:
                await session.write(msg.data)
            elif msg.type == WSMsgType.TEXT:
                raw_text = msg.data
                handled_control = False
                if raw_text.startswith("{"):
                    try:
                        ctrl = json.loads(raw_text)
                        if isinstance(ctrl, dict) and ctrl.get("type") == "resize":
                            new_cols, new_rows = clamp_dimensions(
                                int(ctrl.get("cols", cols)),
                                int(ctrl.get("rows", rows)),
                            )
                            session.resize(new_cols, new_rows)
                            handled_control = True
                    except (json.JSONDecodeError, TypeError, ValueError):
                        pass
                if not handled_control:
                    await session.write(raw_text.encode("utf-8"))
            elif msg.type in (WSMsgType.ERROR, WSMsgType.CLOSE):
                break
    finally:
        reader_task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await reader_task
        await session.close()

    return ws


async def handle_exec(request: web.Request) -> web.Response:
    body = await _read_json_or_empty(request)
    command = body.get("command") or body.get("cmd")
    if not command or not isinstance(command, str):
        return web.json_response(
            {"error": "bad_request", "message": "Field 'command' is required"},
            status=400,
        )

    timeout_sec = float(body.get("timeout_sec", 30.0))
    cwd = body.get("cwd")
    cfg: RuntimeConfig = request.app["cfg"]
    desktop: DesktopManager = request.app["desktop"]
    work_dir = str(cwd) if cwd else (str(cfg.home_root) if cfg.home_root.is_dir() else None)

    env = os.environ.copy()
    env.setdefault("DISPLAY", _resolve_active_display(desktop))
    kwargs: dict[str, Any] = {}

    if os.name == "posix":
        kwargs["start_new_session"] = True
        ident = get_ntsc_identity()
        if ident is not None:
            uid, gid, extra_gids, home_dir, shell = ident
            env["HOME"] = home_dir
            env["USER"] = "ntsc"
            env["LOGNAME"] = "ntsc"
            env["SHELL"] = shell
            if os.geteuid() == 0:
                kwargs["user"] = uid
                kwargs["group"] = gid
                kwargs["extra_groups"] = extra_gids

    proc = await asyncio.create_subprocess_shell(
        command,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        cwd=work_dir,
        env=env,
        **kwargs,
    )
    timed_out = False
    try:
        stdout_b, stderr_b = await asyncio.wait_for(proc.communicate(), timeout=timeout_sec)
    except asyncio.TimeoutError:
        timed_out = True
        if os.name == "posix":
            with contextlib.suppress(ProcessLookupError, OSError):
                os.killpg(proc.pid, signal.SIGKILL)
        else:
            proc.kill()
        stdout_b, stderr_b = await proc.communicate()

    return web.json_response(
        {
            "exit_code": proc.returncode if proc.returncode is not None else -1,
            "stdout": stdout_b.decode("utf-8", errors="replace"),
            "stderr": stderr_b.decode("utf-8", errors="replace"),
            "timed_out": timed_out,
        }
    )


async def handle_desktop_start(request: web.Request) -> web.Response:
    body = await _read_json_or_empty(request)
    mode = str(body.get("mode", "vnc"))
    desktop: DesktopManager = request.app["desktop"]
    try:
        state = await desktop.start(mode)
    except ValueError as exc:
        return web.json_response({"error": "bad_request", "message": str(exc)}, status=400)
    except DesktopStartError as exc:
        return web.json_response({"error": "desktop_start_failed", "message": str(exc)}, status=500)
    return web.json_response(state.to_dict())


async def handle_desktop_stop(request: web.Request) -> web.Response:
    desktop: DesktopManager = request.app["desktop"]
    state = await desktop.stop()
    return web.json_response(state.to_dict())


async def handle_desktop_mode(request: web.Request) -> web.Response:
    body = await _read_json_or_empty(request)
    mode = body.get("mode")
    if not mode or not isinstance(mode, str):
        return web.json_response(
            {"error": "bad_request", "message": "Field 'mode' is required"},
            status=400,
        )
    desktop: DesktopManager = request.app["desktop"]
    try:
        state = await desktop.switch_mode(mode)
    except ValueError as exc:
        return web.json_response({"error": "bad_request", "message": str(exc)}, status=400)
    except DesktopStartError as exc:
        return web.json_response({"error": "desktop_start_failed", "message": str(exc)}, status=500)
    return web.json_response(state.to_dict())


async def handle_apt_mirror(request: web.Request) -> web.Response:
    body = await _read_json_or_empty(request)
    mirror = str(body.get("mirror", "auto"))
    cfg: RuntimeConfig = request.app["cfg"]
    probe_fn: ProbeFn = request.app["mirror_probe_fn"]
    try:
        result = await select_fastest_mirror(
            mirror=mirror,
            sources_path=cfg.apt_sources_path,
            probe_fn=probe_fn,
        )
    except ValueError as exc:
        return web.json_response({"error": "bad_request", "message": str(exc)}, status=400)
    return web.json_response(result)


async def handle_network_proxy(request: web.Request) -> web.Response:
    body = await _read_json_or_empty(request)
    enabled = bool(body.get("enabled", False))
    port = body.get("port") or body.get("host_port")
    cfg: RuntimeConfig = request.app["cfg"]
    try:
        result = apply_proxy(
            enabled=enabled,
            port=int(port) if port is not None else None,
            apt_conf_path=cfg.apt_proxy_conf_path,
            profile_path=cfg.profile_proxy_path,
        )
    except ValueError as exc:
        return web.json_response({"error": "bad_request", "message": str(exc)}, status=400)
    return web.json_response(result)


async def handle_files_list(request: web.Request) -> web.Response:
    cfg: RuntimeConfig = request.app["cfg"]
    rel_path = request.query.get("path", "")
    try:
        listing = list_directory(cfg.home_root, rel_path)
    except PathTraversalError as exc:
        return web.json_response({"error": "forbidden", "message": str(exc)}, status=403)
    except FileNotFoundError as exc:
        return web.json_response({"error": "not_found", "message": str(exc)}, status=404)
    except NotADirectoryError as exc:
        return web.json_response({"error": "bad_request", "message": str(exc)}, status=400)
    return web.json_response(listing)


async def handle_files_upload(request: web.Request) -> web.Response:
    cfg: RuntimeConfig = request.app["cfg"]
    rel_dir = request.query.get("path", "")

    content_type = request.headers.get("Content-Type", "")
    if content_type.startswith("multipart/"):
        reader = await request.multipart()
        uploaded_results: list[dict[str, Any]] = []
        target_dir = rel_dir
        async for part in reader:
            if part.name == "path":
                target_dir = (await part.text()).strip()
            elif part.name == "file":
                filename = part.filename or "upload.bin"
                data = await part.read()
                rel_file = f"{target_dir.rstrip('/')}/{filename}" if target_dir else filename
                try:
                    uploaded_results.append(write_uploaded_file(cfg.home_root, rel_file, data))
                except (PathTraversalError, ValueError) as exc:
                    return web.json_response({"error": "forbidden", "message": str(exc)}, status=403)
        if not uploaded_results:
            return web.json_response(
                {"error": "bad_request", "message": "No 'file' field in multipart upload"},
                status=400,
            )
        return web.json_response({"uploaded": uploaded_results})

    if not rel_dir:
        return web.json_response(
            {"error": "bad_request", "message": "Query param 'path' is required for raw upload"},
            status=400,
        )
    data = await request.read()
    try:
        result = write_uploaded_file(cfg.home_root, rel_dir, data)
    except (PathTraversalError, ValueError) as exc:
        return web.json_response({"error": "forbidden", "message": str(exc)}, status=403)
    return web.json_response(result)


async def handle_files_download(request: web.Request) -> web.StreamResponse:
    cfg: RuntimeConfig = request.app["cfg"]
    rel_path = request.query.get("path", "")
    if not rel_path:
        return web.json_response(
            {"error": "bad_request", "message": "Query param 'path' is required"},
            status=400,
        )
    try:
        target = resolve_safe_path(cfg.home_root, rel_path)
    except PathTraversalError as exc:
        return web.json_response({"error": "forbidden", "message": str(exc)}, status=403)

    if not target.is_file():
        return web.json_response(
            {"error": "not_found", "message": f"File not found: {rel_path}"},
            status=404,
        )
    safe_filename = re.sub(r'["\\\r\n]', "_", target.name)
    return web.FileResponse(
        path=target,
        headers={
            "Content-Disposition": f'attachment; filename="{safe_filename}"',
        },
    )


async def handle_capture_start(request: web.Request) -> web.Response:
    body = await _read_json_or_empty(request)
    capture: CaptureManager = request.app["capture"]
    try:
        result = await capture.start(
            name=body.get("name"),
            interface=body.get("interface"),
            bpf_filter=body.get("bpf_filter"),
        )
    except ValueError as exc:
        return web.json_response({"error": "bad_request", "message": str(exc)}, status=400)
    except RuntimeError as exc:
        return web.json_response({"error": "conflict", "message": str(exc)}, status=409)
    return web.json_response(result)


async def handle_capture_stop(request: web.Request) -> web.Response:
    capture: CaptureManager = request.app["capture"]
    result = await capture.stop()
    return web.json_response(result)
