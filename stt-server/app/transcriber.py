"""Speech-to-text backends. `transcribe` is synchronous and CPU/GPU heavy: callers run it in a worker thread."""
from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Callable, Optional, Protocol

import numpy as np

from .config import Settings

log = logging.getLogger("stt.transcriber")


@dataclass(frozen=True)
class TranscribeResult:
    text: str
    # Whisper's own confidence signals, used by the hallucination filter. None = unknown.
    avg_logprob: Optional[float] = None
    no_speech_prob: Optional[float] = None
    compression_ratio: Optional[float] = None


class Transcriber(Protocol):
    device: str

    def transcribe(self, audio: np.ndarray, *, language: Optional[str], beam_size: int) -> TranscribeResult: ...


class FasterWhisperTranscriber:
    """faster-whisper (CTranslate2). One shared instance: model calls are serialised by the engine's lock."""

    def __init__(self, settings: Settings) -> None:
        from .cuda import add_cuda_dll_dirs

        add_cuda_dll_dirs()  # before the import: CTranslate2 resolves the CUDA DLLs when it loads
        from faster_whisper import WhisperModel  # lazy: heavy import, not installed for tests

        self._model = WhisperModel(
            settings.whisper_model,
            device=settings.whisper_device,
            compute_type=settings.whisper_compute_type,
            download_root=str(settings.model_cache_dir),
        )
        # [verify] CTranslate2's Whisper exposes the resolved device; fall back to the configured one.
        self.device = str(getattr(getattr(self._model, "model", None), "device", settings.whisper_device))

    def transcribe(self, audio: np.ndarray, *, language: Optional[str], beam_size: int) -> TranscribeResult:
        segments, _info = self._model.transcribe(
            audio.astype(np.float32, copy=False),
            language=language,  # None = auto-detect
            beam_size=beam_size,
            vad_filter=False,  # we already segmented with our own VAD
            condition_on_previous_text=False,  # a bad segment must not poison the next one
            without_timestamps=True,
            temperature=0.0,
        )
        segs = list(segments)  # a generator: decoding only happens while it is consumed
        text = " ".join(s.text.strip() for s in segs).strip()
        if not segs:
            return TranscribeResult(text="")
        return TranscribeResult(
            text=text,
            avg_logprob=min(s.avg_logprob for s in segs),
            no_speech_prob=max(s.no_speech_prob for s in segs),
            compression_ratio=max(s.compression_ratio for s in segs),
        )


class FakeTranscriber:
    """Deterministic stand-in for tests: the text grows with the audio length ("w1 w2 w3 ...", two words per second)."""

    device = "fake"

    def __init__(self, fn: Optional[Callable[[np.ndarray], TranscribeResult]] = None) -> None:
        self._fn = fn
        self.calls: list[tuple[float, int]] = []  # (audio seconds, beam size)

    def transcribe(self, audio: np.ndarray, *, language: Optional[str], beam_size: int) -> TranscribeResult:
        self.calls.append((len(audio) / 16000, beam_size))
        if self._fn is not None:
            return self._fn(audio)
        words = max(1, int(len(audio) / 16000 * 2))
        return TranscribeResult(" ".join(f"w{i}" for i in range(1, words + 1)), avg_logprob=-0.3, no_speech_prob=0.01, compression_ratio=1.2)


def make_transcriber(settings: Settings) -> Transcriber:
    if settings.whisper_backend == "fake":
        return FakeTranscriber()
    return FasterWhisperTranscriber(settings)
