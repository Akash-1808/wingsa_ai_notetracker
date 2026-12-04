"""WebSocket protocol for /ws (plan section 4.2). Keep in step with src/lib/stt/whisper-protocol.ts.

Browser -> server: a text `start` first, then binary PCM16 LE mono 16 kHz frames, `ping`, `finish`.
Server -> browser: `ready`, `result`*, `finished`, or `error`, plus `pong`.
"""
from __future__ import annotations

from typing import Annotated, Literal, Optional, Union

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter

Source = Literal["mic", "tab"]

# Close codes
CLOSE_NORMAL = 1000
CLOSE_INTERNAL = 1011
CLOSE_BAD_MESSAGE = 4400
CLOSE_AUTH_FAILED = 4401
CLOSE_BUSY = 4503

ErrorCode = Literal["AUTH_FAILED", "BAD_MESSAGE", "BUSY", "INTERNAL"]
CLOSE_FOR_ERROR: dict[str, int] = {
    "AUTH_FAILED": CLOSE_AUTH_FAILED,
    "BAD_MESSAGE": CLOSE_BAD_MESSAGE,
    "BUSY": CLOSE_BUSY,
    "INTERNAL": CLOSE_INTERNAL,
}

SAMPLE_RATE = 16000


class _Msg(BaseModel):
    model_config = ConfigDict(extra="forbid")


# ---- browser -> server ---------------------------------------------------------------------------------------------


class StartMessage(_Msg):
    type: Literal["start"]
    token: str = Field(min_length=1)
    sessionId: str = Field(min_length=1, max_length=64)
    source: Source
    language: Optional[str] = None  # None = auto-detect
    diarize: bool = False
    resume: bool = False
    sampleRate: Literal[16000] = 16000


class FinishMessage(_Msg):
    type: Literal["finish"]


class PingMessage(_Msg):
    type: Literal["ping"]


ClientMessage = Annotated[Union[StartMessage, FinishMessage, PingMessage], Field(discriminator="type")]
_client_adapter: TypeAdapter[ClientMessage] = TypeAdapter(ClientMessage)


def parse_client_message(raw: str) -> ClientMessage:
    """Parse a text frame from the browser. Raises pydantic.ValidationError on anything malformed."""
    return _client_adapter.validate_json(raw)


# ---- server -> browser ---------------------------------------------------------------------------------------------


class ReadyMessage(_Msg):
    type: Literal["ready"] = "ready"
    model: str
    diarize: bool


class ResultMessage(_Msg):
    type: Literal["result"] = "result"
    segmentId: str
    isFinal: bool
    text: str
    startSec: float
    endSec: float
    speaker: Optional[int] = None  # finals only; None = unknown / not diarized


class FinishedMessage(_Msg):
    type: Literal["finished"] = "finished"


class PongMessage(_Msg):
    type: Literal["pong"] = "pong"


class ErrorMessage(_Msg):
    type: Literal["error"] = "error"
    code: ErrorCode
    message: str


ServerMessage = Union[ReadyMessage, ResultMessage, FinishedMessage, PongMessage, ErrorMessage]


def dump(msg: ServerMessage) -> str:
    """Serialise a server message to the JSON text frame that goes on the wire."""
    return msg.model_dump_json()
