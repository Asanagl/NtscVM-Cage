"""Tests for POST /v1/exec and WS /v1/pty (including Windows shim)."""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

from aiohttp import WSMsgType
from aiohttp.test_utils import TestClient, TestServer

from ntscvm_agent.app import create_app
from ntscvm_agent.config import RuntimeConfig


async def test_exec_success_and_validation(tmp_path: Path) -> None:
    cfg = RuntimeConfig(agent_token="tok", home_root=tmp_path)
    app = create_app(cfg)
    async with TestClient(TestServer(app)) as client:
        headers = {"Authorization": "Bearer tok"}

        bad = await client.post("/v1/exec", headers=headers, json={})
        assert bad.status == 400

        cmd = f'"{sys.executable}" -c "print(\'hello_ntscvm\')"'
        resp = await client.post("/v1/exec", headers=headers, json={"command": cmd})
        assert resp.status == 200
        data = await resp.json()
        assert data["exit_code"] == 0
        assert "hello_ntscvm" in data["stdout"]
        assert data["timed_out"] is False


async def test_exec_timeout(tmp_path: Path) -> None:
    cfg = RuntimeConfig(agent_token="tok", home_root=tmp_path)
    app = create_app(cfg)
    async with TestClient(TestServer(app)) as client:
        cmd = f'"{sys.executable}" -c "import time; time.sleep(5)"'
        resp = await client.post(
            "/v1/exec",
            headers={"Authorization": "Bearer tok"},
            json={"command": cmd, "timeout_sec": 0.2},
        )
        assert resp.status == 200
        data = await resp.json()
        assert data["timed_out"] is True


async def test_pty_websocket_io_and_resize(tmp_path: Path) -> None:
    cfg = RuntimeConfig(agent_token="tok", home_root=tmp_path)
    app = create_app(cfg)
    async with TestClient(TestServer(app)) as client:
        async with client.ws_connect(
            "/v1/pty?cols=80&rows=24",
            headers={"Authorization": "Bearer tok"},
        ) as ws:
            await ws.send_str(json.dumps({"type": "resize", "cols": 120, "rows": 40}))
            await ws.send_str("echo PTY_MARKER_123\r\n")

            collected = b""
            deadline = asyncio.get_running_loop().time() + 5.0
            while asyncio.get_running_loop().time() < deadline:
                try:
                    msg = await ws.receive(timeout=1.0)
                except asyncio.TimeoutError:
                    continue
                if msg.type == WSMsgType.BINARY:
                    collected += msg.data
                    if b"PTY_MARKER_123" in collected:
                        break
                elif msg.type in (WSMsgType.CLOSE, WSMsgType.CLOSED, WSMsgType.ERROR):
                    break

            assert b"PTY_MARKER_123" in collected
            await ws.send_str("exit\r\n")
            await ws.close()


async def test_pty_websocket_query_token_auth(tmp_path: Path) -> None:
    cfg = RuntimeConfig(agent_token="tok", home_root=tmp_path)
    app = create_app(cfg)
    async with TestClient(TestServer(app)) as client:
        async with client.ws_connect("/v1/pty?cols=80&rows=24&token=tok") as ws:
            await ws.send_str("exit\r\n")
            await ws.close()


async def test_pty_invalid_dimensions_return_400(tmp_path: Path) -> None:
    from ntscvm_agent.pty_shim import clamp_dimensions

    assert clamp_dimensions(0, 9999) == (1, 500)
    cfg = RuntimeConfig(agent_token="tok", home_root=tmp_path)
    app = create_app(cfg)
    async with TestClient(TestServer(app)) as client:
        resp = await client.get(
            "/v1/pty?cols=abc&rows=24",
            headers={"Authorization": "Bearer tok"},
        )
        assert resp.status == 400
