"""Environment settings for the STT server. Fails fast: no secret, no start."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

MIN_SECRET_CHARS = 32


class ConfigError(RuntimeError):
    pass


def _load_dotenv(path: Path) -> None:
    """Tiny .env reader (KEY=VALUE, `#` comments). Real environment variables win over the file."""
    if not path.is_file():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.split("#", 1)[0].strip()
        if not line or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def _int(env: dict[str, str], key: str, default: int) -> int:
    try:
        return int(env.get(key, default))
    except ValueError as e:
        raise ConfigError(f"{key} must be an integer") from e


def _float(env: dict[str, str], key: str, default: float) -> float:
    try:
        return float(env.get(key, default))
    except ValueError as e:
        raise ConfigError(f"{key} must be a number") from e


def _choice(env: dict[str, str], key: str, default: str, allowed: tuple[str, ...]) -> str:
    value = env.get(key, default) or default
    if value not in allowed:
        raise ConfigError(f"{key} must be one of {', '.join(allowed)}")
    return value


@dataclass(frozen=True)
class Settings:
    host: str
    port: int
    token_secret: str
    allowed_origins: tuple[str, ...]
    engine: str  # whisper | scripted
    script_path: Path
    whisper_backend: str  # faster-whisper | fake
    whisper_model: str
    whisper_device: str  # cuda | cpu | auto
    whisper_compute_type: str
    whisper_beam_size: int
    vad_backend: str  # silero | energy
    diarize_backend: str  # ecapa | fake | off
    spk_threshold: float
    max_speakers: int
    min_diarize_sec: float
    interim_every_ms: int
    endpoint_silence_ms: int
    max_segment_sec: float
    max_sessions: int
    resume_ttl_sec: int
    start_timeout_sec: float
    model_cache_dir: Path

    @property
    def diarize_enabled(self) -> bool:
        return self.diarize_backend != "off"


def load_settings(env: dict[str, str] | None = None, *, dotenv: Path | None = None) -> Settings:
    """Build Settings from `env` (default: os.environ after loading `.env` next to the project)."""
    if env is None:
        _load_dotenv(dotenv or Path(__file__).resolve().parent.parent / ".env")
        env = dict(os.environ)

    # `.env.example` carries inline comments and empty values; treat empty as unset.
    env = {k: v for k, v in env.items() if v != ""}

    secret = env.get("STT_TOKEN_SECRET", "")
    if len(secret) < MIN_SECRET_CHARS:
        raise ConfigError(f"STT_TOKEN_SECRET is required and must be at least {MIN_SECRET_CHARS} characters")

    origins = tuple(o.strip().rstrip("/") for o in env.get("ALLOWED_ORIGINS", "http://localhost:3000").split(",") if o.strip())
    if not origins:
        raise ConfigError("ALLOWED_ORIGINS must list at least one origin")

    return Settings(
        host=env.get("HOST", "0.0.0.0"),
        port=_int(env, "PORT", 8765),
        token_secret=secret,
        allowed_origins=origins,
        engine=_choice(env, "ENGINE", "whisper", ("whisper", "scripted")),
        script_path=Path(env.get("SCRIPT_PATH", "../src/fixtures/transcript.json")),
        whisper_backend=_choice(env, "WHISPER_BACKEND", "faster-whisper", ("faster-whisper", "fake")),
        whisper_model=env.get("WHISPER_MODEL", "large-v3-turbo"),
        whisper_device=_choice(env, "WHISPER_DEVICE", "auto", ("cuda", "cpu", "auto")),
        whisper_compute_type=env.get("WHISPER_COMPUTE_TYPE", "auto"),
        whisper_beam_size=_int(env, "WHISPER_BEAM_SIZE", 1),
        vad_backend=_choice(env, "VAD_BACKEND", "silero", ("silero", "energy")),
        diarize_backend=_choice(env, "DIARIZE_BACKEND", "ecapa", ("ecapa", "fake", "off")),
        spk_threshold=_float(env, "SPK_THRESHOLD", 0.45),
        max_speakers=_int(env, "MAX_SPEAKERS", 4),
        min_diarize_sec=_float(env, "MIN_DIARIZE_SEC", 1.0),
        interim_every_ms=_int(env, "INTERIM_EVERY_MS", 600),
        endpoint_silence_ms=_int(env, "ENDPOINT_SILENCE_MS", 500),
        max_segment_sec=_float(env, "MAX_SEGMENT_SEC", 12),
        max_sessions=_int(env, "MAX_SESSIONS", 6),
        resume_ttl_sec=_int(env, "RESUME_TTL_SEC", 120),
        start_timeout_sec=_float(env, "START_TIMEOUT_SEC", 5),
        model_cache_dir=Path(env.get("MODEL_CACHE_DIR", "./models")),
    )
