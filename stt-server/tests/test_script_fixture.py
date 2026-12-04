from pathlib import Path

from app.script import load_script

FIXTURE = Path(__file__).resolve().parents[2] / "src" / "fixtures" / "transcript.json"


def test_fixture_loads_and_is_a_two_speaker_five_minute_meeting():
    meeting = load_script(FIXTURE)
    assert 40 <= len(meeting.lines) <= 50
    assert {line.speaker for line in meeting.lines} == {0, 1}
    assert 280 <= meeting.lines[-1].endSec <= 330


def test_gaps_exceed_the_endpointing_window():
    # Each gap must be longer than ENDPOINT_SILENCE_MS (500 ms) so the VAD closes every segment.
    meeting = load_script(FIXTURE)
    gaps = [b.startSec - a.endSec for a, b in zip(meeting.lines, meeting.lines[1:])]
    assert min(gaps) >= 0.55
