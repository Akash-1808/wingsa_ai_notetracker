from app.diarizer import FakeEmbedder, OnlineDiarizer

from conftest import tone


def make(**kw):
    return OnlineDiarizer(FakeEmbedder(), **kw)


def test_same_voice_same_speaker_and_new_voice_new_speaker():
    d = make()
    a1 = d.assign(tone(2, 150))
    b = d.assign(tone(2, 400))
    a2 = d.assign(tone(2, 150))
    assert (a1, b, a2) == (0, 1, 0)
    assert d.speaker_count == 2


def test_speaker_cap_attaches_to_nearest():
    d = make(max_speakers=2)
    d.assign(tone(2, 150))
    d.assign(tone(2, 400))
    third = d.assign(tone(2, 900))
    assert third in (0, 1) and d.speaker_count == 2


def test_short_segment_reuses_the_previous_speaker():
    d = make()
    d.assign(tone(2, 150))
    d.assign(tone(2, 400))
    assert d.assign(tone(0.3, 150), short=True) == 1  # not re-embedded: keeps the last speaker


def test_short_first_segment_is_still_embedded():
    assert make().assign(tone(0.3, 150), short=True) == 0


def test_state_round_trip_keeps_speaker_ids():
    d = make()
    d.assign(tone(2, 150))
    d.assign(tone(2, 400))
    d2 = make()
    d2.restore_state(d.export_state())
    assert d2.assign(tone(2, 400)) == 1
    assert d2.assign(tone(2, 150)) == 0
    assert d2.speaker_count == 2
