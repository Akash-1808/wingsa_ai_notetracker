"""The scripted meeting (src/fixtures/transcript.json) shared by the browser mock and the scripted engine."""
from __future__ import annotations

from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class ScriptLine(BaseModel):
    model_config = ConfigDict(extra="forbid")

    startSec: float = Field(ge=0)
    endSec: float = Field(gt=0)
    speaker: Literal[0, 1]
    text: str = Field(min_length=1)

    @model_validator(mode="after")
    def _ends_after_start(self) -> "ScriptLine":
        if self.endSec <= self.startSec:
            raise ValueError("endSec must be after startSec")
        return self


class ScriptedMeeting(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str
    speakers: dict[Literal["0", "1"], str]
    lines: list[ScriptLine]

    @model_validator(mode="after")
    def _ordered_and_gapped(self) -> "ScriptedMeeting":
        prev_end = 0.0
        for i, line in enumerate(self.lines):
            if line.startSec < prev_end:
                raise ValueError(f"line {i + 1} starts before the previous line ends")
            prev_end = line.endSec
        return self


def load_script(path: Path) -> ScriptedMeeting:
    return ScriptedMeeting.model_validate_json(path.read_text(encoding="utf-8"))
