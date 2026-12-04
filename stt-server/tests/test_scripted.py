import asyncio

import numpy as np
from conftest import SCRIPT, SR

from app.engines.scripted import ScriptedEngine, build_events
from app.script import load_script

MEETING = load_script(SCRIPT)


async def stream(engine, seconds, step=0.2):
    out = []
    for _ in range(int(round(seconds / step))):
        out += await engine.push(np.zeros(int(step * SR), dtype=np.float32), 0.0)
    return out


def test_events_end_each_line_with_its_final():
    ev = build_events(MEETING, 0.6)
    for i, line in enumerate(MEETING.lines):
        mine = [e for e in ev if e.line == i]
        assert mine[-1].is_final and mine[-1].text == line.text
        assert all(not e.is_final for e in mine[:-1])
    assert [e.at_sec for e in ev] == sorted(e.at_sec for e in ev)


def test_replays_by_audio_clock_with_stable_segment_ids():
    async def go():
        e = ScriptedEngine(MEETING, diarize=True)
        return await stream(e, MEETING.lines[2].endSec + 0.2)

    out = asyncio.run(go())
    fin = [r for r in out if r.isFinal]
    assert [r.segmentId for r in fin] == ["s0", "s1", "s2"]
    assert [r.speaker for r in fin] == [l.speaker for l in MEETING.lines[:3]]
    first = [r for r in out if r.segmentId == "s0"]
    assert first[-1].isFinal and all(not r.isFinal for r in first[:-1])


def test_speaker_is_hidden_when_not_diarizing():
    async def go():
        e = ScriptedEngine(MEETING, diarize=False)
        return await stream(e, MEETING.lines[0].endSec + 0.2)

    assert all(r.speaker is None for r in asyncio.run(go()))


def test_flush_finalizes_the_line_in_progress():
    async def go():
        e = ScriptedEngine(MEETING, diarize=False)
        mid = (MEETING.lines[0].startSec + MEETING.lines[0].endSec) / 2
        out = await stream(e, mid)
        assert out and not out[-1].isFinal
        return await e.flush()

    out = asyncio.run(go())
    assert len(out) == 1 and out[0].isFinal and out[0].text == MEETING.lines[0].text


def test_resume_continues_from_the_last_final_with_times_relative_to_the_new_connection():
    async def go():
        a = ScriptedEngine(MEETING, diarize=True)
        await stream(a, MEETING.lines[1].endSec + 0.3)
        state = a.export_state()
        assert state["script_pos_sec"] == MEETING.lines[1].endSec
        b = ScriptedEngine(MEETING, diarize=True)
        b.restore_state(state)
        b.segment_prefix = "r1-"
        return await stream(b, MEETING.lines[2].endSec - MEETING.lines[1].endSec + 0.4)

    out = asyncio.run(go())
    fin = [r for r in out if r.isFinal]
    assert fin[0].segmentId == "r1-s2" and fin[0].text == MEETING.lines[2].text
    assert fin[0].startSec >= 0 and abs(fin[0].endSec - (MEETING.lines[2].endSec - MEETING.lines[1].endSec)) < 0.01
