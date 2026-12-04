"""Builds one SegmentEngine per connection, sharing the heavy parts (model weights, embedder, inference lock)."""
from __future__ import annotations

import asyncio
import logging
from typing import Callable, Optional

from ..config import Settings
from ..diarizer import Embedder, OnlineDiarizer, make_embedder
from ..protocol import StartMessage
from ..script import ScriptedMeeting, load_script
from ..transcriber import Transcriber, make_transcriber
from ..vad import make_vad
from .base import SegmentEngine
from .scripted import ScriptedEngine
from .whisper_engine import WhisperEngine

log = logging.getLogger("stt.factory")

EngineFactory = Callable[[StartMessage], SegmentEngine]


class EngineBuilder:
    """Callable `EngineFactory`. `load()` must finish (see `ready`) before sessions are accepted."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.ready = False
        self.device = "none" if settings.engine == "scripted" else settings.whisper_device
        self._lock = asyncio.Lock()  # one model instance: model calls from all sessions take turns
        self._transcriber: Optional[Transcriber] = None
        self._embedder: Optional[Embedder] = None
        self._script: Optional[ScriptedMeeting] = None

    @property
    def model_name(self) -> str:
        return "scripted" if self.settings.engine == "scripted" else self.settings.whisper_model

    @property
    def loads_quickly(self) -> bool:
        s = self.settings
        return s.engine == "scripted" or (s.whisper_backend == "fake" and s.diarize_backend in ("fake", "off"))

    async def load(self) -> None:
        s = self.settings
        if s.engine == "scripted":
            self._script = load_script(s.script_path)
        else:
            await asyncio.to_thread(self._load_models)
        self.ready = True
        log.info("engine ready: %s on %s", self.model_name, self.device)

    def _load_models(self) -> None:
        log.info("loading %s (this can take a while on first start)", self.settings.whisper_model)
        self._transcriber = make_transcriber(self.settings)
        self.device = self._transcriber.device
        if self.settings.diarize_enabled:
            self._embedder = make_embedder(self.settings)

    def __call__(self, start: StartMessage) -> SegmentEngine:
        s = self.settings
        diarize = start.diarize and s.diarize_enabled
        if s.engine == "scripted":
            assert self._script is not None
            return ScriptedEngine(self._script, diarize=diarize, interim_every_ms=s.interim_every_ms)

        assert self._transcriber is not None
        diarizer = (
            OnlineDiarizer(self._embedder, s.spk_threshold, s.max_speakers) if diarize and self._embedder else None
        )
        return WhisperEngine(
            settings=s,
            vad=make_vad(s.vad_backend, s.endpoint_silence_ms),
            transcriber=self._transcriber,
            diarizer=diarizer,
            lock=self._lock,
            language=start.language,
        )
