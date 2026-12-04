import os
from pathlib import Path

import pytest

from app.config import ConfigError, load_settings

SECRET = "x" * 32


def env(**over):
    base = {"STT_TOKEN_SECRET": SECRET}
    base.update(over)
    return base


def test_defaults():
    s = load_settings(env())
    assert s.port == 8765 and s.engine == "whisper" and s.whisper_model == "large-v3-turbo"
    assert s.allowed_origins == ("http://localhost:3000",)
    assert s.interim_every_ms == 600 and s.endpoint_silence_ms == 500 and s.max_segment_sec == 12
    assert s.diarize_enabled is True and s.max_sessions == 6


def test_refuses_to_start_without_a_long_enough_secret():
    with pytest.raises(ConfigError, match="STT_TOKEN_SECRET"):
        load_settings({})
    with pytest.raises(ConfigError, match="STT_TOKEN_SECRET"):
        load_settings({"STT_TOKEN_SECRET": "short"})


def test_empty_values_count_as_unset():
    s = load_settings(env(PORT="", ENGINE=""))
    assert s.port == 8765 and s.engine == "whisper"


def test_origins_are_split_and_trailing_slashes_trimmed():
    s = load_settings(env(ALLOWED_ORIGINS="https://a.example/, http://localhost:3000"))
    assert s.allowed_origins == ("https://a.example", "http://localhost:3000")


@pytest.mark.parametrize("key,value", [("ENGINE", "nope"), ("VAD_BACKEND", "x"), ("DIARIZE_BACKEND", "x"), ("PORT", "abc")])
def test_bad_values_are_rejected(key, value):
    with pytest.raises(ConfigError, match=key):
        load_settings(env(**{key: value}))


def test_diarize_off():
    assert load_settings(env(DIARIZE_BACKEND="off")).diarize_enabled is False


def test_dotenv_file_is_read_and_real_env_wins(tmp_path: Path, monkeypatch):
    f = tmp_path / ".env"
    f.write_text(f"STT_TOKEN_SECRET={SECRET}   # comment\nPORT=9000\nENGINE=scripted\n", encoding="utf-8")
    # Swap os.environ for a private dict so the .env loader's setdefault() cannot leak into other tests.
    fake = {k: v for k, v in os.environ.items() if k not in ("STT_TOKEN_SECRET", "PORT", "ENGINE")}
    fake["PORT"] = "9100"
    monkeypatch.setattr(os, "environ", fake)
    s = load_settings(dotenv=f)
    assert s.port == 9100 and s.engine == "scripted"
