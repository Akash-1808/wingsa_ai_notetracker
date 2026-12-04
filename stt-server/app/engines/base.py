from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Optional

import numpy as np

from ..protocol import ResultMessage


class SegmentEngine(ABC):
    """One recording stream: audio in (16 kHz mono float32), transcript results out.

    All times in results are seconds of audio received on THIS connection (the browser adds its own offset after a
    reconnect). `segmentId` is stable from a segment's first interim to its final and unique per connection.
    """

    #: Whether finals carry a diarization speaker id (requested by the client AND enabled on the server).
    diarize: bool = False
    #: Prepended to every segmentId. Set by the session to "r<n>-" after a resume so ids never collide.
    segment_prefix: str = ""

    @abstractmethod
    async def push(self, samples: np.ndarray, backlog_sec: float = 0.0) -> list[ResultMessage]:
        """Feed audio. `backlog_sec` = audio already received but not yet processed (engines skip interims when behind)."""

    @abstractmethod
    async def flush(self) -> list[ResultMessage]:
        """End of stream: finalize whatever is still open."""

    def export_state(self) -> Optional[dict]:
        """State to keep for a reconnect (speaker clusters, script position). None = nothing worth keeping."""
        return None

    def restore_state(self, state: dict) -> None:
        pass
