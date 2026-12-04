from pathlib import Path

import numpy as np

from app.config import Settings, load_settings

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT.parent / "src" / "fixtures" / "transcript.json"
VECTOR = ROOT.parent / "src" / "fixtures" / "token-vector.json"
SECRET = "test-secret-0123456789-0123456789-ab"
ORIGIN = "http://localhost:3000"
SR = 16000


def make_settings(**over: str) -> Settings:
    env = {
        "STT_TOKEN_SECRET": SECRET,
        "ENGINE": "scripted",
        "SCRIPT_PATH": str(SCRIPT),
        "ALLOWED_ORIGINS": ORIGIN,
        "WHISPER_BACKEND": "fake",
        "VAD_BACKEND": "energy",
        "DIARIZE_BACKEND": "fake",
        "START_TIMEOUT_SEC": "1",
    }
    env.update(over)
    return load_settings(env)


def tone(sec: float, freq: float = 220.0, amp: float = 0.3) -> np.ndarray:
    t = np.arange(int(sec * SR)) / SR
    return (amp * np.sin(2 * np.pi * freq * t)).astype(np.float32)


def silence(sec: float) -> np.ndarray:
    return np.zeros(int(sec * SR), dtype=np.float32)


def pcm16(samples: np.ndarray) -> bytes:
    return (np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes()


def chunks(samples: np.ndarray, ms: int = 200):
    n = ms * SR // 1000
    for i in range(0, len(samples), n):
        yield samples[i : i + n]
