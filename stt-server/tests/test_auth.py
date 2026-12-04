import json

import pytest

from app.auth import AuthError, origin_allowed, sign_token, verify_token

from conftest import VECTOR

V = json.loads(VECTOR.read_text(encoding="utf-8"))


def test_reproduces_the_shared_vector():
    assert sign_token(V["secret"], V["sid"], V["src"], V["exp"]) == V["token"]


def test_accepts_the_vector_token():
    assert verify_token(V["secret"], V["token"], V["sid"], V["src"], now=V["exp"] - 30) == V["exp"]


def test_rejects_bad_signature_and_wrong_secret():
    with pytest.raises(AuthError):
        verify_token("y" * 40, V["token"], V["sid"], V["src"], now=V["exp"] - 30)
    p, s = V["token"].split(".")
    with pytest.raises(AuthError):
        verify_token(V["secret"], f"{p}.{s[:-2]}AA", V["sid"], V["src"], now=V["exp"] - 30)


def test_rejects_expired_and_too_long_lived():
    with pytest.raises(AuthError, match="expired"):
        verify_token(V["secret"], V["token"], V["sid"], V["src"], now=V["exp"] + 60)
    far = sign_token(V["secret"], "a", "mic", 5000)
    with pytest.raises(AuthError, match="lifetime"):
        verify_token(V["secret"], far, "a", "mic", now=1000)


def test_tolerates_small_clock_skew():
    assert verify_token(V["secret"], V["token"], V["sid"], V["src"], now=V["exp"] + 3)


def test_token_is_bound_to_session_and_source():
    with pytest.raises(AuthError):
        verify_token(V["secret"], V["token"], "other", V["src"], now=V["exp"] - 30)
    with pytest.raises(AuthError):
        verify_token(V["secret"], V["token"], V["sid"], "tab", now=V["exp"] - 30)


@pytest.mark.parametrize("bad", ["", "abc", "a.b.c", ".", "a."])
def test_malformed_tokens(bad):
    with pytest.raises(AuthError):
        verify_token(V["secret"], bad, "s", "mic", now=1)


def test_origin_allow_list():
    allowed = ("http://localhost:3000",)
    assert origin_allowed("http://localhost:3000", allowed)
    assert not origin_allowed("http://evil.example", allowed)
    assert not origin_allowed(None, allowed)
