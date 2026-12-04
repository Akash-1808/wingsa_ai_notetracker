import asyncio

import numpy as np
from conftest import chunks, make_settings, silence, tone

from app.diarizer import FakeEmbedder, OnlineDiarizer
from app.engines.whisper_engine import WhisperEngine
from app.transcriber import FakeTranscriber, TranscribeResult
from app.vad import EnergyVad


def build(settings=None, transcriber=None, diarize=False, language=None):
    s = settings or make_settings()
    transcriber = transcriber or FakeTranscriber()
    engine = WhisperEngine(
        settings=s,
        vad=EnergyVad(s.endpoint_silence_ms),
        transcriber=transcriber,
        diarizer=OnlineDiarizer(FakeEmbedder(), s.spk_threshold, s.max_speakers) if diarize else None,
        lock=asyncio.Lock(),
        language=language,
    )
    return engine, transcriber


async def feed(engine, audio, ms=200, backlog=0.0):
    out = []
    for c in chunks(audio, ms):
        out += await engine.push(c, backlog)
    return out


def run(coro):
    return asyncio.run(coro)


def finals(results):
    return [r for r in results if r.isFinal]


def test_single_burst_gives_interims_then_one_final():
    async def go():
        e, _ = build()
        return await feed(e, np.concatenate([silence(0.5), tone(3.0), silence(1.0)]))

    out = run(go())
    interims = [r for r in out if not r.isFinal]
    fin = finals(out)
    assert len(fin) == 1 and len(interims) >= 2
    assert {r.segmentId for r in out} == {"s0"}  # same id from first interim to final
    assert out[-1].isFinal  # the final comes last
    texts = [r.text for r in interims]
    assert len(texts) == len(set(texts))  # an unchanged interim is never resent
    assert 0.4 < fin[0].startSec < 0.7 and 3.3 < fin[0].endSec < 3.8
    assert fin[0].speaker is None


def test_two_bursts_two_segments():
    async def go():
        e, _ = build()
        return await feed(e, np.concatenate([tone(1.5), silence(1.0), tone(1.5), silence(1.0)]))

    fin = finals(run(go()))
    assert [r.segmentId for r in fin] == ["s0", "s1"]
    assert fin[0].endSec < fin[1].startSec


def test_long_monologue_is_cut_at_max_segment():
    async def go():
        e, _ = build()
        return await feed(e, tone(14.0)) + await e.flush()

    fin = finals(run(go()))
    assert len(fin) >= 2
    assert 11.5 <= fin[0].endSec - fin[0].startSec <= 12.5
    assert len({r.segmentId for r in fin}) == len(fin)


def test_flush_finalizes_an_open_segment():
    async def go():
        e, _ = build()
        out = await feed(e, tone(2.0))
        assert not finals(out)
        return await e.flush()

    out = run(go())
    assert len(out) == 1 and out[0].isFinal and out[0].text


def test_flush_with_nothing_open_returns_nothing():
    async def go():
        e, _ = build()
        await feed(e, silence(1.0))
        return await e.flush()

    assert run(go()) == []


def test_short_blips_never_become_text():
    async def go():
        e, t = build()
        out = await feed(e, np.concatenate([tone(0.1), silence(1.0)]), ms=100)
        return out, t

    out, t = run(go())
    # An interim may have gone out while the VAD waited for the pause; if so it is retracted with an empty final.
    assert all(r.text == "" for r in finals(out))
    if any(not r.isFinal for r in out):
        assert len(finals(out)) == 1
    assert all(secs < 1.0 for secs, _ in t.calls)  # the blip was never decoded at full beam as a segment


def test_interims_are_skipped_when_behind_but_finals_still_arrive():
    async def go():
        e, t = build()
        out = await feed(e, np.concatenate([tone(3.0), silence(1.0)]), backlog=2.0)
        return out, t

    out, t = run(go())
    assert [r for r in out if not r.isFinal] == []
    assert len(finals(out)) == 1
    assert len(t.calls) == 1  # only the final was decoded


def test_interims_skipped_while_the_model_lock_is_held():
    async def go():
        e, _ = build()
        await e._lock.acquire()
        out = await feed(e, tone(2.0))
        e._lock.release()
        return out

    assert run(go()) == []


def test_hallucinated_final_is_silent_without_a_prior_interim():
    t = FakeTranscriber(lambda a: TranscribeResult("Thanks for watching!", -1.2, 0.7, 1.0))

    async def go():
        e, _ = build(transcriber=t)
        return await feed(e, np.concatenate([tone(1.0), silence(1.0)]), backlog=2.0)  # no interims: backlog

    assert run(go()) == []


def test_hallucinated_final_after_an_interim_sends_an_empty_final():
    def fn(audio):
        if len(audio) < 20000:
            return TranscribeResult("hello there", -0.3, 0.01, 1.2)  # the interim looks fine
        return TranscribeResult("Thanks for watching!", -1.2, 0.7, 1.0)  # the full decode shows it was noise

    async def go():
        e, _ = build(transcriber=FakeTranscriber(fn))
        return await feed(e, np.concatenate([tone(1.5), silence(1.0)]))

    out = run(go())
    assert any(not r.isFinal for r in out)
    fin = finals(out)
    assert len(fin) == 1 and fin[0].text == "" and fin[0].segmentId == "s0"


def test_diarization_assigns_one_speaker_per_voice_on_finals_only():
    async def go():
        e, _ = build(diarize=True)
        return await feed(
            e,
            np.concatenate(
                [tone(2.0, 150), silence(1.0), tone(2.0, 400), silence(1.0), tone(2.0, 150), silence(1.0)]
            ),
        )

    out = run(go())
    assert [r.speaker for r in finals(out)] == [0, 1, 0]
    assert all(r.speaker is None for r in out if not r.isFinal)


def test_short_segment_keeps_the_previous_speaker():
    async def go():
        e, _ = build(diarize=True)
        return await feed(
            e, np.concatenate([tone(2.0, 150), silence(1.0), tone(0.6, 400), silence(1.0)]), ms=100
        )

    assert [r.speaker for r in finals(run(go()))] == [0, 0]


def test_state_restore_keeps_speakers_and_ids_use_the_prefix():
    async def go():
        a, _ = build(diarize=True)
        await feed(a, np.concatenate([tone(2.0, 150), silence(1.0), tone(2.0, 400), silence(1.0)]))
        state = a.export_state()
        b, _ = build(diarize=True)
        b.restore_state(state)
        b.segment_prefix = "r1-"
        return await feed(b, np.concatenate([tone(2.0, 400), silence(1.0)]))

    fin = finals(run(go()))
    assert fin[0].segmentId == "r1-s0" and fin[0].speaker == 1


def test_export_state_is_none_without_diarization():
    e, _ = build(diarize=False)
    assert e.export_state() is None and e.diarize is False


def test_language_is_passed_through():
    seen = {}

    class T(FakeTranscriber):
        def transcribe(self, audio, *, language, beam_size):
            seen["language"] = language
            return super().transcribe(audio, language=language, beam_size=beam_size)

    async def go():
        e, _ = build(transcriber=T(), language="en")
        await feed(e, tone(1.0))
        await e.flush()

    run(go())
    assert seen["language"] == "en"
