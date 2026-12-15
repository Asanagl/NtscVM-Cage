"""Shared pytest fixtures for Linux/Windows CI compatibility."""

from __future__ import annotations

import os
from pathlib import Path

import pytest

import ntscvm_agent.app as app_mod
import ntscvm_agent.pty_shim as pty_mod

_REAL_GET_NTSC_IDENTITY = pty_mod.get_ntsc_identity


@pytest.fixture(autouse=True)
def _posix_fallback_ntsc_identity(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """Provide current-user identity on POSIX CI runners where system user `ntsc` does not exist."""
    if os.name == "posix" and _REAL_GET_NTSC_IDENTITY() is None:
        ident = (os.getuid(), os.getgid(), [os.getgid()], str(tmp_path), "/bin/sh")
        monkeypatch.setattr(app_mod, "get_ntsc_identity", lambda: ident)
        monkeypatch.setattr(pty_mod, "get_ntsc_identity", lambda: ident)
