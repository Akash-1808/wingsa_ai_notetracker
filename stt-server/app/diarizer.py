"""Who is speaking: online speaker clustering over voice embeddings (plan section 5.8).

Each finished speech segment is turned into a unit-length voice embedding. It joins the closest existing speaker when
the cosine similarity is high enough, otherwise it starts a new speaker (up to MAX_SPEAKERS). Speaker centroids are the
normalised running sum of their segments' embeddings. State is per recording and can be exported and restored, so a
reconnect keeps "Speaker 1" as "Speaker 1".
"""
from __future__ import annotations

import logging
from pathlib import Path
from typing import Callable, Optional, Protocol

import numpy as np

from .config import Settings

log = logging.getLogger("stt.diarizer")


def _unit(v: np.ndarray) -> np.ndarray:
    v = np.asarray(v, dtype=np.float64).ravel()
    n = float(np.linalg.norm(v))
    return v / n if n > 0 else v


class Embedder(Protocol):
    def embed(self, audio: np.ndarray) -> np.ndarray:
        """16 kHz mono float32 audio -> a unit-length voice embedding."""
        ...


SAMPLE_RATE = 16000
# A voice embedding needs a few seconds, not the whole segment. ECAPA on a CPU takes ~0.5 s per second of audio, so a
# 12 s segment held up every other result for ~6 s; the middle 4 s gives the same answer in ~0.3 s.
MAX_EMBED_SEC = 4.0


class OnlineDiarizer:
    def __init__(
        self, embedder: Embedder, threshold: float = 0.45, max_speakers: int = 4, max_embed_sec: float = MAX_EMBED_SEC
    ) -> None:
        self._embedder = embedder
        self._max_embed = int(max_embed_sec * SAMPLE_RATE)
        self._threshold = threshold
        self._max = max_speakers
        self._sums: list[np.ndarray] = []
        self._centroids: list[np.ndarray] = []
        self.last_speaker: Optional[int] = None

    @property
    def speaker_count(self) -> int:
        return len(self._centroids)

    def assign(self, audio: np.ndarray, *, short: bool = False) -> int:
        """Speaker id (0, 1, ...) for this segment.

        `short` segments (too brief for a reliable embedding) reuse the previous speaker when there is one.
        """
        if short and self.last_speaker is not None:
            return self.last_speaker

        if len(audio) > self._max_embed:  # the middle: segment starts and ends are breaths and trailing words
            start = (len(audio) - self._max_embed) // 2
            audio = audio[start : start + self._max_embed]
        v = _unit(self._embedder.embed(audio))
        if not self._centroids:
            return self._new(v)

        sims = np.array([float(c @ v) for c in self._centroids])
        best = int(np.argmax(sims))
        if sims[best] >= self._threshold:
            return self._join(best, v)
        if len(self._centroids) < self._max:
            return self._new(v)
        return self._join(best, v)  # speaker cap reached: attach to the nearest

    def _new(self, v: np.ndarray) -> int:
        self._sums.append(v.copy())
        self._centroids.append(v.copy())
        self.last_speaker = len(self._centroids) - 1
        return self.last_speaker

    def _join(self, idx: int, v: np.ndarray) -> int:
        self._sums[idx] = self._sums[idx] + v
        self._centroids[idx] = _unit(self._sums[idx])
        self.last_speaker = idx
        return idx

    def export_state(self) -> dict:
        return {"sums": [s.tolist() for s in self._sums], "last": self.last_speaker}

    def restore_state(self, state: dict) -> None:
        self._sums = [np.asarray(s, dtype=np.float64) for s in state.get("sums", [])]
        self._centroids = [_unit(s) for s in self._sums]
        self.last_speaker = state.get("last")


class EcapaEmbedder:
    """SpeechBrain ECAPA-TDNN speaker embeddings (192-d). Stateless, so one instance serves every session."""

    def __init__(self, cache_dir: Path, device: str = "auto") -> None:
        import torch  # lazy
        from speechbrain.inference.speaker import EncoderClassifier  # [verify] import path for the installed version
        from speechbrain.utils.fetching import LocalStrategy

        self._torch = torch
        dev = "cuda" if device in ("auto", "cuda") and torch.cuda.is_available() else "cpu"
        self._classifier = EncoderClassifier.from_hparams(
            source="speechbrain/spkrec-ecapa-voxceleb",
            savedir=str(cache_dir / "ecapa"),
            run_opts={"device": dev},
            # Copy, don't symlink: creating symlinks needs a special privilege on Windows (WinError 1314).
            local_strategy=LocalStrategy.COPY,
        )
        self.device = dev

    def embed(self, audio: np.ndarray) -> np.ndarray:
        with self._torch.no_grad():
            wav = self._torch.from_numpy(audio.astype(np.float32, copy=False)).unsqueeze(0).to(self.device)
            emb = self._classifier.encode_batch(wav)
        return _unit(emb.squeeze().cpu().numpy())


class FakeEmbedder:
    """Deterministic embeddings for tests. Default: the audio's dominant frequency, encoded as an angle, so tones of
    clearly different pitch become clearly different "speakers" and the same pitch always matches itself."""

    def __init__(self, fn: Optional[Callable[[np.ndarray], np.ndarray]] = None) -> None:
        self._fn = fn

    def embed(self, audio: np.ndarray) -> np.ndarray:
        if self._fn is not None:
            return _unit(self._fn(audio))
        spectrum = np.abs(np.fft.rfft(audio.astype(np.float64)))
        spectrum[0] = 0.0
        freq = max(float(np.argmax(spectrum)) * 16000 / max(len(audio), 1), 1.0)
        theta = 3.0 * float(np.log2(freq / 100.0))
        return _unit(np.array([np.cos(theta), np.sin(theta)]))


def make_embedder(settings: Settings) -> Optional[Embedder]:
    if settings.diarize_backend == "off":
        return None
    if settings.diarize_backend == "fake":
        return FakeEmbedder()
    return EcapaEmbedder(settings.model_cache_dir, settings.whisper_device)
