"""Path-traversal-safe file operations scoped under /home/ntsc."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any


class PathTraversalError(ValueError):
    """Raised when a requested path escapes the configured home root."""


def resolve_safe_path(root: Path, rel_path: str) -> Path:
    """Resolve rel_path strictly inside root, rejecting traversal attempts."""
    resolved_root = root.resolve()
    cleaned = rel_path.strip().lstrip("/\\")
    if not cleaned:
        return resolved_root

    candidate = (resolved_root / cleaned).resolve()
    if not candidate.is_relative_to(resolved_root):
        raise PathTraversalError(f"Path escapes root directory: {rel_path}")
    return candidate


def list_directory(root: Path, rel_path: str = "") -> dict[str, Any]:
    """List files and subdirectories under a safe path."""
    target = resolve_safe_path(root, rel_path)
    if not target.exists():
        raise FileNotFoundError(f"Path not found: {rel_path}")
    if not target.is_dir():
        raise NotADirectoryError(f"Not a directory: {rel_path}")

    resolved_root = root.resolve()
    entries: list[dict[str, Any]] = []
    for item in sorted(target.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower())):
        stat = item.stat()
        rel = item.resolve().relative_to(resolved_root).as_posix()
        entries.append(
            {
                "name": item.name,
                "path": rel,
                "is_dir": item.is_dir(),
                "size": stat.st_size if item.is_file() else 0,
                "mtime": int(stat.st_mtime),
            }
        )

    current_rel = target.relative_to(resolved_root).as_posix()
    return {
        "path": "" if current_rel == "." else current_rel,
        "entries": entries,
    }


def write_uploaded_file(root: Path, rel_path: str, data: bytes) -> dict[str, Any]:
    """Atomically write uploaded bytes to a safe path inside root."""
    target = resolve_safe_path(root, rel_path)
    if target == root.resolve():
        raise ValueError("Target file path cannot be the root directory")
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_name(f".{target.name}.upload.tmp")
    tmp.write_bytes(data)
    os.replace(tmp, target)
    return {
        "path": target.relative_to(root.resolve()).as_posix(),
        "size": len(data),
    }
