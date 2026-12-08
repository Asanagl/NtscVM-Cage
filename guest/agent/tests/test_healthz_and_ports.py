"""Tests for /v1/healthz metrics, network counters, and /proc/net port discovery."""

from __future__ import annotations

from pathlib import Path

from aiohttp.test_utils import TestClient, TestServer

from ntscvm_agent.app import create_app
from ntscvm_agent.config import RuntimeConfig
from ntscvm_agent.metrics import MetricsCollector


def _setup_fake_proc_and_sys(tmp_path: Path) -> tuple[Path, Path]:
    proc = tmp_path / "proc"
    (proc / "net").mkdir(parents=True)

    (proc / "stat").write_text(
        "cpu  100 0 50 850 0 0 0 0 0 0\n",
        encoding="utf-8",
    )
    (proc / "meminfo").write_text(
        "MemTotal:        2048000 kB\n"
        "MemFree:          512000 kB\n"
        "MemAvailable:    1024000 kB\n",
        encoding="utf-8",
    )
    # 0.0.0.0:8000 (0x1F40) -> listening (0A), inode 1001
    # 0.0.0.0:7700 (0x1E14) -> listening (0A), internal excluded
    # 127.0.0.1:5901 (0x170D) -> listening (0A), internal excluded
    # 0.0.0.0:22 (0x0016) -> listening (0A)
    (proc / "net" / "tcp").write_text(
        "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n"
        "   0: 00000000:1F40 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 1001 1 000\n"
        "   1: 00000000:1E14 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 1002 1 000\n"
        "   2: 0100007F:170D 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 1003 1 000\n"
        "   3: 00000000:0016 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 1004 1 000\n",
        encoding="utf-8",
    )
    # IPv6 :::9000 (0x2328) listening (0A)
    (proc / "net" / "tcp6").write_text(
        "  sl  local_address                         remote_address                        st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n"
        "   0: 00000000000000000000000000000000:2328 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 1005 1 000\n",
        encoding="utf-8",
    )
    # UDP 0.0.0.0:5353 (0x14E9) state 07
    (proc / "net" / "udp").write_text(
        "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n"
        "   0: 00000000:14E9 00000000:0000 07 00000000:00000000 00:00000000 00000000  1000        0 1006 1 000\n",
        encoding="utf-8",
    )
    (proc / "net" / "udp6").write_text(
        "  sl  local_address                         remote_address                        st\n",
        encoding="utf-8",
    )

    sys_net = tmp_path / "sys_net"
    eth0_stats = sys_net / "eth0" / "statistics"
    eth0_stats.mkdir(parents=True)
    (eth0_stats / "rx_bytes").write_text("123456\n", encoding="utf-8")
    (eth0_stats / "tx_bytes").write_text("654321\n", encoding="utf-8")
    return proc, sys_net


async def test_healthz_metrics_and_listening_ports(tmp_path: Path) -> None:
    proc, sys_net = _setup_fake_proc_and_sys(tmp_path)
    home = tmp_path / "home" / "ntsc"
    home.mkdir(parents=True)

    cfg = RuntimeConfig(
        agent_token="tok",
        home_root=home,
        proc_root=proc,
        sys_net_root=sys_net,
    )
    collector = MetricsCollector(proc_root=proc, sys_net_root=sys_net, home_root=home)
    app = create_app(cfg, metrics=collector)

    async with TestClient(TestServer(app)) as client:
        resp = await client.get("/v1/healthz", headers={"Authorization": "Bearer tok"})
        assert resp.status == 200
        body = await resp.json()

        assert body["ready"] is True
        assert body["memory"]["total_bytes"] == 2048000 * 1024
        assert body["memory"]["percent"] == 50.0
        assert body["network"] == {"interface": "eth0", "rx_bytes": 123456, "tx_bytes": 654321}

        ports = {(p["protocol"], p["bind_addr"], p["port"]) for p in body["listening_ports"]}
        assert ("tcp", "0.0.0.0", 22) in ports
        assert ("tcp", "0.0.0.0", 8000) in ports
        assert ("tcp", "::", 9000) in ports
        assert ("udp", "0.0.0.0", 5353) in ports
        # Internal ports 7700 & 5901 must be excluded
        assert all(p["port"] not in (7700, 5901) for p in body["listening_ports"])


def test_detect_primary_interface_fallback(tmp_path: Path) -> None:
    from ntscvm_agent.metrics import detect_primary_interface

    sys_net = tmp_path / "sys_net"
    (sys_net / "lo" / "statistics").mkdir(parents=True)
    (sys_net / "enp0s2" / "statistics").mkdir(parents=True)
    assert detect_primary_interface(sys_net) == "enp0s2"
