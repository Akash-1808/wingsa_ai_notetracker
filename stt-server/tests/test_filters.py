from app.filters import is_hallucination, normalize
from app.transcriber import TranscribeResult as R


def test_normalize():
    assert normalize("  Thank   you! ") == "thank you"


def test_empty_text_is_dropped():
    assert is_hallucination(R(""), 3.0)


def test_normal_speech_is_kept():
    assert not is_hallucination(R("let us ship on Friday", -0.3, 0.02, 1.4), 4.0)


def test_doubtful_and_unsure_is_dropped():
    assert is_hallucination(R("something", -1.5, 0.8, 1.0), 4.0)
    assert not is_hallucination(R("something", -0.5, 0.8, 1.0), 4.0)  # unsure about speech but confident in the words


def test_repetition_loop_is_dropped():
    assert is_hallucination(R("the the the the", -0.4, 0.1, 3.0), 4.0)


def test_short_blocklisted_phrase_without_confidence_is_dropped():
    assert is_hallucination(R("Thanks for watching!"), 1.0)
    assert is_hallucination(R("Thank you.", -1.0, 0.3, 1.0), 1.0)


def test_short_blocklisted_phrase_that_is_clearly_speech_is_kept():
    assert not is_hallucination(R("Thank you.", -0.3, 0.05, 1.0), 1.0)


def test_long_blocklisted_phrase_is_kept():
    assert not is_hallucination(R("Thank you.", -1.0, 0.3, 1.0), 3.0)
