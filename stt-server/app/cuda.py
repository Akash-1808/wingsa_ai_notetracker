"""Makes the pip-installed CUDA libraries (nvidia-cublas-cu12, nvidia-cudnn-cu12) findable on Windows.

CTranslate2 loads cublas64_12.dll and cudnn64_9.dll by name. On Windows the pip packages put them under
site-packages/nvidia/*/bin, which is not on the DLL search path, so loading the model fails (or silently finds no GPU
libraries). Linux needs nothing here: the Docker GPU image ships the libraries and sets LD_LIBRARY_PATH.
"""
from __future__ import annotations

import logging
import os
import sys
from pathlib import Path

log = logging.getLogger("stt.cuda")


def nvidia_bin_dirs() -> list[Path]:
    """Every `site-packages/nvidia/<lib>/bin` folder that exists (empty when the packages are not installed)."""
    found: list[Path] = []
    for entry in sys.path:
        base = Path(entry) / "nvidia"
        if base.is_dir():
            found.extend(sorted(p for p in base.glob("*/bin") if p.is_dir()))
    return found


def add_cuda_dll_dirs() -> list[Path]:
    """Windows only: add those folders to the DLL search path. Returns what was added (idempotent, never raises)."""
    if sys.platform != "win32":
        return []
    added: list[Path] = []
    for d in nvidia_bin_dirs():
        try:
            os.add_dll_directory(str(d))
            os.environ["PATH"] = str(d) + os.pathsep + os.environ.get("PATH", "")
            added.append(d)
        except OSError:  # pragma: no cover - a folder that cannot be added is simply skipped
            log.warning("could not add %s to the DLL search path", d)
    if added:
        log.info("CUDA libraries found: %s", ", ".join(p.parent.name for p in added))
    return added
