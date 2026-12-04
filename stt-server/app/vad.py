"""Voice activity detection. Turns a stream of 16 kHz audio into "speech started" / "speech ended" events.

Both implementations take any amount of audio per `feed()` call and report **absolute** sample positions counted from
the first sample ever fed, so the engine can slice its own audio buffer by those positions.

`end` events are reported only after `endpoint_silence_ms` of silence, with `sample` at the END OF THE LAST SPEECH
(not at the moment the silence was confirmed), so the engine can trim the trailing silence.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Literal, Protocol

import numpy as np

log = logging.getLogger("stt.vad")

SAMPLE_RATE = 16000
WINDOW = 512  # 32 ms: the window size Silero VAD expects at 16 kHz


@dataclass(frozen=True)
class VadEvent:
    kind: Literal["start", "end"]
    sample: int


class Vad(Protocol):
    def feed(self, samples: np.ndarray) -> list[VadEvent]: ...


class _Windowed:
    """Cuts an arbitrary stream into fixed 512-sample windows, remembering where each one starts."""

    def __init__(self) -> None:
        self._rest = np.zeros(0, dtype=np.float32)
        self._pos = 0  # absolute index of self._rest[0]

    def windows(self, samples: np.ndarray):
        data = np.concatenate([self._rest, samples.astype(np.float32, copy=False)])
        n = len(data) // WINDOW
        for i in range(n):
            yield self._pos + i * WINDOW, data[i * WINDOW : (i + 1) * WINDOW]
        self._pos += n * WINDOW
        self._rest = data[n * WINDOW :]


class EnergyVad(_Windowed):
    """RMS threshold with a silence hangover. Used by the tests and as the fallback if Silero cannot load."""

    def __init__(self, endpoint_silence_ms: int = 500, threshold: float = 0.01) -> None:
        super().__init__()
        self._threshold = threshold
        self._silence_limit = endpoint_silence_ms * SAMPLE_RATE // 1000
        self._speaking = False
        self._silence_run = 0
        self._last_loud_end = 0

    def feed(self, samples: np.ndarray) -> list[VadEvent]:
        events: list[VadEvent] = []
        for start, win in self.windows(samples):
            loud = float(np.sqrt(np.mean(win * win))) >= self._threshold
            if not self._speaking:
                if loud:
                    self._speaking = True
                    self._silence_run = 0
                    self._last_loud_end = start + WINDOW
                    events.append(VadEvent("start", start))
            elif loud:
                self._silence_run = 0
                self._last_loud_end = start + WINDOW
            else:
                self._silence_run += WINDOW
                if self._silence_run >= self._silence_limit:
                    self._speaking = False
                    events.append(VadEvent("end", self._last_loud_end))
        return events


class SileroVad(_Windowed):
    """Silero VAD through its `VADIterator`. One model instance per session: the model keeps recurrent state."""

    def __init__(self, endpoint_silence_ms: int = 500, threshold: float = 0.5) -> None:
        super().__init__()
        import torch  # lazy: not needed for tests or scripted mode
        from silero_vad import VADIterator, load_silero_vad  # [verify] API of the installed silero-vad version

        self._torch = torch
        self._iterator = VADIterator(
            load_silero_vad(),
            threshold=threshold,
            sampling_rate=SAMPLE_RATE,
            min_silence_duration_ms=endpoint_silence_ms,
            speech_pad_ms=100,
        )

    def feed(self, samples: np.ndarray) -> list[VadEvent]:
        events: list[VadEvent] = []
        for _start, win in self.windows(samples):
            out = self._iterator(self._torch.from_numpy(win), return_seconds=False)
            if out is None:
                continue
            if "start" in out:
                events.append(VadEvent("start", int(out["start"])))
            if "end" in out:
                events.append(VadEvent("end", int(out["end"])))
        return events


def make_vad(backend: str, endpoint_silence_ms: int) -> Vad:
    if backend == "silero":
        try:
            return SileroVad(endpoint_silence_ms)
        except Exception:  # noqa: BLE001 - any load failure must not take the service down
            log.exception("Silero VAD failed to load; falling back to the energy VAD for this session")
    return EnergyVad(endpoint_silence_ms)
