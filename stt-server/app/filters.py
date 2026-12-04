"""Whisper invents text on silence and noise ("Thanks for watching!"). VAD gating removes most of it; this catches the rest."""
from __future__ import annotations

import re

from .transcriber import TranscribeResult

# Phrases Whisper is known to hallucinate when it hears nothing useful. Compared after normalisation.
BLOCKLIST = frozenset(
    {
        "thank you",
        "thanks",
        "thanks for watching",
        "thank you for watching",
        "thank you so much for watching",
        "please subscribe",
        "subscribe to my channel",
        "you",
        "bye",
        "bye bye",
        "the end",
        "subtitles by the amaraorg community",
        "subtitles by",
        "amaraorg",
        "so",
        "uh",
        "um",
        "mm",
        "hmm",
    }
)

SHORT_SEGMENT_SEC = 2.0  # blocklisted phrases are only dropped when the segment is this short (a real "thank you" is longer)

CONFIDENT_NO_SPEECH = 0.2  # at or below this no_speech_prob ...
CONFIDENT_LOGPROB = -0.8  # ... and at or above this avg_logprob, a short blocklisted phrase is kept as real speech

_NON_WORD = re.compile(r"[^\w\s]", re.UNICODE)


def normalize(text: str) -> str:
    return re.sub(r"\s+", " ", _NON_WORD.sub("", text.lower())).strip()


def is_hallucination(result: TranscribeResult, duration_sec: float) -> bool:
    if not result.text.strip():
        return True
    # Whisper itself doubting there is speech AND being unsure of what it wrote.
    if (
        result.no_speech_prob is not None
        and result.avg_logprob is not None
        and result.no_speech_prob > 0.6
        and result.avg_logprob < -1.0
    ):
        return True
    # Repetition loops ("the the the the ...") compress extremely well.
    if result.compression_ratio is not None and result.compression_ratio > 2.4:
        return True
    if duration_sec < SHORT_SEGMENT_SEC and normalize(result.text) in BLOCKLIST:
        # A genuine, clearly heard "Thank you." must survive: only drop it when Whisper is not confident it was speech.
        confident = (
            result.no_speech_prob is not None
            and result.avg_logprob is not None
            and result.no_speech_prob <= CONFIDENT_NO_SPEECH
            and result.avg_logprob >= CONFIDENT_LOGPROB
        )
        return not confident
    return False
