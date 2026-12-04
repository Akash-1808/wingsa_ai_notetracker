import json

import pytest
from pydantic import ValidationError

from app import protocol as p


def start(**over):
    msg = {
        "type": "start",
        "token": "t",
        "sessionId": "abc",
        "source": "mic",
        "language": "en",
        "diarize": True,
        "resume": False,
        "sampleRate": 16000,
    }
    msg.update(over)
    return json.dumps(msg)


def test_parses_start_finish_ping():
    s = p.parse_client_message(start())
    assert isinstance(s, p.StartMessage) and s.source == "mic" and s.diarize is True
    assert isinstance(p.parse_client_message('{"type":"finish"}'), p.FinishMessage)
    assert isinstance(p.parse_client_message('{"type":"ping"}'), p.PingMessage)


def test_language_null_means_auto_detect():
    assert p.parse_client_message(start(language=None)).language is None


@pytest.mark.parametrize(
    "raw",
    [
        "not json",
        '{"type":"nope"}',
        start(source="speaker"),
        start(sampleRate=44100),
        start(token=""),
        start(extra="x"),
    ],
)
def test_rejects_malformed_client_messages(raw):
    with pytest.raises(ValidationError):
        p.parse_client_message(raw)


def test_server_messages_match_the_documented_shapes():
    assert json.loads(p.dump(p.ReadyMessage(model="large-v3-turbo", diarize=True))) == {
        "type": "ready",
        "model": "large-v3-turbo",
        "diarize": True,
    }
    r = p.ResultMessage(segmentId="s7", isFinal=False, text="hi", startSec=12.34, endSec=14.1)
    assert json.loads(p.dump(r)) == {
        "type": "result",
        "segmentId": "s7",
        "isFinal": False,
        "text": "hi",
        "startSec": 12.34,
        "endSec": 14.1,
        "speaker": None,
    }
    assert json.loads(p.dump(p.FinishedMessage())) == {"type": "finished"}
    assert json.loads(p.dump(p.PongMessage())) == {"type": "pong"}
    err = json.loads(p.dump(p.ErrorMessage(code="BUSY", message="full")))
    assert err == {"type": "error", "code": "BUSY", "message": "full"}


def test_error_codes_map_to_close_codes():
    assert p.CLOSE_FOR_ERROR == {"AUTH_FAILED": 4401, "BAD_MESSAGE": 4400, "BUSY": 4503, "INTERNAL": 1011}
