"""Streaming recognition on top of a non-streaming model (plan section 5.5).

Whisper only transcribes finished clips, so we make it look like a stream:

  * a VAD cuts the audio into speech segments;
  * while a segment is open we re-transcribe it every `interim_every_ms` of new speech (cheap, beam 1) and send the
    result as an **interim** (the browser shows it in grey);
  * when the speaker pauses for `endpoint_silence_ms` (or the segment reaches `max_segment_sec`) we transcribe once more
    with the full beam, filter hallucinations, assign a speaker, and send the **final** with the same segmentId.

Model calls run in worker threads behind one lock (one model instance serves every session). Finals always wait for
the lock; interims are skipped when the lock is busy or this connection is behind real time, so load degrades
latency of the grey text, never the correctness of the finals.
"""
from __future__ import annotations

import asyncio
import logging
import time
from typing import Optional

import numpy as np

from ..config import Settings
from ..diarizer import OnlineDiarizer
from ..filters import is_hallucination
from ..protocol import ResultMessage
from ..transcriber import Transcriber
from ..vad import Vad
from .base import SegmentEngine

log = logging.getLogger("stt.engine")

SAMPLE_RATE = 16000
PRE_ROLL = 3200  # 200 ms of audio kept before the VAD's "speech started" so first syllables are not clipped
POST_PAD = 1600  # 100 ms of audio kept after the last speech sample
MIN_SPEECH_SEC = 0.3  # shorter blips (clicks, coughs) are dropped
BACKLOG_LIMIT_SEC = 0.5  # skip interims when this much audio is queued behind the one being processed


class WhisperEngine(SegmentEngine):
    def __init__(
        self,
        *,
        settings: Settings,
        vad: Vad,
        transcriber: Transcriber,
        diarizer: Optional[OnlineDiarizer],
        lock: asyncio.Lock,
        language: Optional[str],
    ) -> None:
        self._s = settings
        self._vad = vad
        self._transcriber = transcriber
        self._diarizer = diarizer
        self._lock = lock
        self._language = language
        self.diarize = diarizer is not None

        self._interim_every = settings.interim_every_ms * SAMPLE_RATE // 1000
        self._max_samples = int(settings.max_segment_sec * SAMPLE_RATE)
        self._min_diarize = settings.min_diarize_sec

        # audio buffer: absolute sample indices, so VAD positions can be used directly
        self._chunks: list[np.ndarray] = []
        self._buf_start = 0
        self._total = 0

        # current segment
        self._in_speech = False
        self._speech_start = 0  # where speech began (what we report as startSec)
        self._audio_start = 0  # where the audio we transcribe begins (includes the pre-roll)
        self._seg_index = 0
        self._last_interim_at = 0
        self._last_interim_text = ""
        self._interim_sent = False

    # ---- audio buffer ----------------------------------------------------------------------------------------------

    def _data(self) -> np.ndarray:
        if len(self._chunks) != 1:
            self._chunks = [np.concatenate(self._chunks) if self._chunks else np.zeros(0, dtype=np.float32)]
        return self._chunks[0]

    def _slice(self, a: int, b: int) -> np.ndarray:
        return self._data()[a - self._buf_start : b - self._buf_start]

    def _trim(self, keep_from: int) -> None:
        if keep_from > self._buf_start:
            self._chunks = [self._data()[keep_from - self._buf_start :]]
            self._buf_start = keep_from

    # ---- segments --------------------------------------------------------------------------------------------------

    @property
    def _segment_id(self) -> str:
        return f"{self.segment_prefix}s{self._seg_index}"

    def _begin(self, speech_start: int, audio_start: int) -> None:
        self._in_speech = True
        self._speech_start = speech_start
        self._audio_start = max(audio_start, self._buf_start)
        self._last_interim_at = speech_start
        self._last_interim_text = ""
        self._interim_sent = False

    def _end_segment(self) -> None:
        self._seg_index += 1
        self._interim_sent = False
        self._last_interim_text = ""

    def _drop(self) -> list[ResultMessage]:
        """A segment produced nothing worth keeping. If the browser already shows its grey interim, tell it to remove it."""
        out: list[ResultMessage] = []
        if self._interim_sent:
            out.append(
                ResultMessage(
                    segmentId=self._segment_id,
                    isFinal=True,
                    text="",
                    startSec=round(self._speech_start / SAMPLE_RATE, 3),
                    endSec=round(self._total / SAMPLE_RATE, 3),
                )
            )
        self._end_segment()
        return out

    async def _run_model(self, audio: np.ndarray, beam: int, with_speaker: bool, short: bool = False):
        async with self._lock:
            t0 = time.perf_counter()
            result = await asyncio.to_thread(
                self._transcriber.transcribe, audio, language=self._language, beam_size=beam
            )
            decode_ms = (time.perf_counter() - t0) * 1000
            speaker: Optional[int] = None
            if with_speaker and self._diarizer is not None and result.text.strip():
                speaker = await asyncio.to_thread(self._diarizer.assign, audio, short=short)
        secs = len(audio) / SAMPLE_RATE
        log.log(
            logging.INFO if with_speaker or beam > 1 else logging.DEBUG,
            "transcribed %.2fs audio in %.0f ms (RTF %.2f, beam %d)",
            secs,
            decode_ms,
            decode_ms / 1000 / max(secs, 1e-6),
            beam,
        )
        return result, speaker

    async def _interim(self) -> list[ResultMessage]:
        audio = self._slice(self._audio_start, self._total)
        self._last_interim_at = self._total
        result, _ = await self._run_model(audio, beam=1, with_speaker=False)
        text = result.text.strip()
        if not text or text == self._last_interim_text or is_hallucination(result, len(audio) / SAMPLE_RATE):
            return []
        self._last_interim_text = text
        self._interim_sent = True
        return [
            ResultMessage(
                segmentId=self._segment_id,
                isFinal=False,
                text=text,
                startSec=round(self._speech_start / SAMPLE_RATE, 3),
                endSec=round(self._total / SAMPLE_RATE, 3),
            )
        ]

    async def _finalize(self, end: int) -> list[ResultMessage]:
        duration = (end - self._speech_start) / SAMPLE_RATE
        if duration < MIN_SPEECH_SEC:
            return self._drop()
        audio = self._slice(self._audio_start, end)
        result, speaker = await self._run_model(
            audio, beam=self._s.whisper_beam_size, with_speaker=True, short=duration < self._min_diarize
        )
        if is_hallucination(result, duration):
            return self._drop()
        message = ResultMessage(
            segmentId=self._segment_id,
            isFinal=True,
            text=result.text.strip(),
            startSec=round(self._speech_start / SAMPLE_RATE, 3),
            endSec=round(end / SAMPLE_RATE, 3),
            speaker=speaker,
        )
        self._end_segment()
        return [message]

    # ---- SegmentEngine ---------------------------------------------------------------------------------------------

    async def push(self, samples: np.ndarray, backlog_sec: float = 0.0) -> list[ResultMessage]:
        self._chunks.append(samples)
        self._total += len(samples)
        results: list[ResultMessage] = []

        for event in self._vad.feed(samples):
            if event.kind == "start":
                if not self._in_speech:
                    self._begin(event.sample, event.sample - PRE_ROLL)
            elif self._in_speech:
                results += await self._finalize(min(event.sample + POST_PAD, self._total))
                self._in_speech = False

        if self._in_speech:
            if self._total - self._audio_start >= self._max_samples:
                # Very long monologue: close this segment here and keep listening (a new segment starts at once).
                results += await self._finalize(self._total)
                self._begin(self._total, self._total)
            elif (
                self._total - self._last_interim_at >= self._interim_every
                and self._total - self._speech_start >= int(MIN_SPEECH_SEC * SAMPLE_RATE)
                and backlog_sec <= BACKLOG_LIMIT_SEC
                and not self._lock.locked()
            ):
                results += await self._interim()
        else:
            self._trim(self._total - PRE_ROLL)
        return results

    async def flush(self) -> list[ResultMessage]:
        results: list[ResultMessage] = []
        if self._in_speech:
            results = await self._finalize(self._total)
            self._in_speech = False
        self._trim(self._total)
        return results

    def export_state(self) -> Optional[dict]:
        return {"diarizer": self._diarizer.export_state()} if self._diarizer is not None else None

    def restore_state(self, state: dict) -> None:
        if self._diarizer is not None and state.get("diarizer") is not None:
            self._diarizer.restore_state(state["diarizer"])
