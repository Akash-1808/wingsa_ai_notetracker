"""A "recognizer" that needs no model: it replays the scripted meeting (src/fixtures/transcript.json) against the
audio clock. It hears nothing; it only counts how much audio has arrived. That is enough to exercise the real browser
client, auth, protocol, pacing and resume end to end (Playwright, plan 7.2) without a model or a GPU.

The event schedule mirrors scriptToSttStream() in src/fixtures/transcriptStream.ts: one growing interim every
`interim_every_sec` of speech, then a final at the end of each line.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

import numpy as np

from ..protocol import ResultMessage
from ..script import ScriptedMeeting
from .base import SegmentEngine

SAMPLE_RATE = 16000


@dataclass(frozen=True)
class _Event:
    at_sec: float  # audio clock (script time) when this result exists
    line: int
    is_final: bool
    text: str
    start_sec: float
    end_sec: float
    speaker: Optional[int]


def build_events(meeting: ScriptedMeeting, interim_every_sec: float = 0.6) -> list[_Event]:
    events: list[_Event] = []
    for i, line in enumerate(meeting.lines):
        words = line.text.split()
        duration = line.endSec - line.startSec
        t = interim_every_sec
        while t < duration:
            n = max(1, round(len(words) * t / duration))
            if n >= len(words):
                break  # the final carries the complete text
            at = round(line.startSec + t, 1)
            events.append(_Event(at, i, False, " ".join(words[:n]), line.startSec, at, None))
            t += interim_every_sec
        events.append(_Event(line.endSec, i, True, line.text, line.startSec, line.endSec, line.speaker))
    events.sort(key=lambda e: e.at_sec)  # stable: keeps interim-before-final order within a line
    return events


class ScriptedEngine(SegmentEngine):
    def __init__(self, meeting: ScriptedMeeting, *, diarize: bool, interim_every_ms: int = 600) -> None:
        self.diarize = diarize
        self._events = build_events(meeting, interim_every_ms / 1000)
        self._cursor = 0
        self._samples = 0
        self._origin = 0.0  # script time at which THIS connection's clock starts (non-zero after a resume)
        self._last_final_end = 0.0
        self._open_line: Optional[int] = None  # a line whose first interim was sent but not its final

    @property
    def _now(self) -> float:
        return self._origin + self._samples / SAMPLE_RATE

    def _message(self, e: _Event) -> ResultMessage:
        return ResultMessage(
            segmentId=f"{self.segment_prefix}s{e.line}",
            isFinal=e.is_final,
            text=e.text,
            startSec=round(e.start_sec - self._origin, 3),
            endSec=round(e.end_sec - self._origin, 3),
            speaker=e.speaker if (e.is_final and self.diarize) else None,
        )

    def _emit_due(self) -> list[ResultMessage]:
        out: list[ResultMessage] = []
        while self._cursor < len(self._events) and self._events[self._cursor].at_sec <= self._now + 1e-9:
            e = self._events[self._cursor]
            self._cursor += 1
            if e.start_sec < self._origin:
                continue  # belongs to audio before this (resumed) connection started
            self._open_line = None if e.is_final else e.line
            if e.is_final:
                self._last_final_end = e.end_sec
            out.append(self._message(e))
        return out

    async def push(self, samples: np.ndarray, backlog_sec: float = 0.0) -> list[ResultMessage]:
        self._samples += len(samples)
        return self._emit_due()

    async def flush(self) -> list[ResultMessage]:
        out = self._emit_due()
        if self._open_line is not None:
            # speech was in progress: finalize that line with its full text
            final = next(e for e in self._events if e.line == self._open_line and e.is_final)
            self._cursor = max(self._cursor, self._events.index(final) + 1)
            self._last_final_end = final.end_sec
            self._open_line = None
            out.append(self._message(final))
        return out

    def export_state(self) -> Optional[dict]:
        # The browser re-sends audio from the last final's end, so the script resumes from exactly there.
        return {"script_pos_sec": self._last_final_end}

    def restore_state(self, state: dict) -> None:
        self._origin = float(state.get("script_pos_sec", 0.0))
        self._last_final_end = self._origin
        while self._cursor < len(self._events) and self._events[self._cursor].start_sec < self._origin:
            self._cursor += 1
