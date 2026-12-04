import os
import sys

from app import cuda


def _fake_site(tmp_path):
    for lib in ("cublas", "cudnn"):
        (tmp_path / "nvidia" / lib / "bin").mkdir(parents=True)
    (tmp_path / "nvidia" / "empty").mkdir()  # a package folder without bin/ is ignored
    return tmp_path


def test_finds_the_bin_folders(tmp_path, monkeypatch):
    monkeypatch.setattr(sys, "path", [str(_fake_site(tmp_path))])
    assert [p.parent.name for p in cuda.nvidia_bin_dirs()] == ["cublas", "cudnn"]


def test_nothing_installed_is_not_an_error(tmp_path, monkeypatch):
    monkeypatch.setattr(sys, "path", [str(tmp_path)])
    assert cuda.nvidia_bin_dirs() == []


def test_only_windows_changes_the_dll_path(tmp_path, monkeypatch):
    monkeypatch.setattr(sys, "path", [str(_fake_site(tmp_path))])
    monkeypatch.setattr(sys, "platform", "linux")
    assert cuda.add_cuda_dll_dirs() == []


def test_windows_adds_each_folder_once_to_dll_dirs_and_path(tmp_path, monkeypatch):
    monkeypatch.setattr(sys, "path", [str(_fake_site(tmp_path))])
    monkeypatch.setattr(sys, "platform", "win32")
    seen: list[str] = []
    monkeypatch.setattr(os, "add_dll_directory", lambda d: seen.append(d), raising=False)
    monkeypatch.setenv("PATH", "base")
    added = cuda.add_cuda_dll_dirs()
    assert len(added) == 2 and len(seen) == 2
    assert all(str(p) in os.environ["PATH"] for p in added)
    assert os.environ["PATH"].endswith("base")
