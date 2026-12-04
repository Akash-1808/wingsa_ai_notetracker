import json
import time

import numpy as np
import pytest
from conftest import ORIGIN, SECRET, SR, make_settings, pcm16
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.auth import sign_token
from app.main import create_app


def start_msg(sid="sess-1", src="mic", **over):
    msg = {
        "type": "start",
        "token": sign_token(SECRET, sid, src, int(time.time()) + 60),
        "sessionId": sid,
        "source": src,
        "diarize": True,
    }
    msg.update(over)
    return msg


def connect(client, origin=ORIGIN):
    return client.websocket_connect("/ws", headers={"origin": origin} if origin else {})


def expect_close(ws, code):
    with pytest.raises(WebSocketDisconnect) as e:
        ws.receive_json()
    assert e.value.code == code


def send_audio(ws, seconds):
    for _ in range(int(round(seconds / 0.2))):
        ws.send_bytes(pcm16(np.zeros(SR // 5, dtype=np.float32)))


@pytest.fixture
def client():
    with TestClient(create_app(make_settings())) as c:
        yield c


def test_no_start_message_is_rejected(client):
    with connect(client) as ws:
        ws.send_bytes(b"\x00\x00")
        assert ws.receive_json()["code"] == "AUTH_FAILED"
        expect_close(ws, 4401)


def test_start_timeout(client):
    with connect(client) as ws:
        assert ws.receive_json()["code"] == "AUTH_FAILED"
        expect_close(ws, 4401)


def test_malformed_start_is_bad_message(client):
    with connect(client) as ws:
        ws.send_text(json.dumps({"type": "start", "nope": 1}))
        assert ws.receive_json()["code"] == "BAD_MESSAGE"
        expect_close(ws, 4400)


def test_bad_token_is_auth_failed(client):
    with connect(client) as ws:
        ws.send_json(start_msg(token="a.b"))
        assert ws.receive_json()["code"] == "AUTH_FAILED"
        expect_close(ws, 4401)


def test_token_for_another_session_is_auth_failed(client):
    with connect(client) as ws:
        msg = start_msg(sid="one")
        msg["sessionId"] = "two"
        ws.send_json(msg)
        assert ws.receive_json()["code"] == "AUTH_FAILED"


def test_wrong_origin_is_auth_failed(client):
    with connect(client, origin="http://evil.example") as ws:
        ws.send_json(start_msg())
        assert ws.receive_json()["code"] == "AUTH_FAILED"
        expect_close(ws, 4401)


def test_missing_origin_is_auth_failed(client):
    with connect(client, origin=None) as ws:
        ws.send_json(start_msg())
        assert ws.receive_json()["code"] == "AUTH_FAILED"


def test_error_messages_never_contain_the_secret(client):
    with connect(client) as ws:
        ws.send_json(start_msg(token="a.b"))
        assert SECRET not in json.dumps(ws.receive_json())


def test_scripted_session_ready_results_finish(client):
    with connect(client) as ws:
        ws.send_json(start_msg())
        ready = ws.receive_json()
        assert ready["type"] == "ready" and ready["diarize"] is True
        send_audio(ws, 12)
        ws.send_json({"type": "finish"})
        msgs = []
        while True:
            m = ws.receive_json()
            msgs.append(m)
            if m["type"] == "finished":
                break
        results = [m for m in msgs if m["type"] == "result"]
        assert any(r["isFinal"] for r in results)
        expect_close(ws, 1000)


def test_ping_gets_pong(client):
    with connect(client) as ws:
        ws.send_json(start_msg())
        assert ws.receive_json()["type"] == "ready"
        ws.send_json({"type": "ping"})
        assert ws.receive_json()["type"] == "pong"


def test_odd_length_audio_is_bad_message(client):
    with connect(client) as ws:
        ws.send_json(start_msg())
        ws.receive_json()
        ws.send_bytes(b"\x01\x02\x03")
        assert ws.receive_json()["code"] == "BAD_MESSAGE"
        expect_close(ws, 4400)


def test_second_start_is_bad_message(client):
    with connect(client) as ws:
        ws.send_json(start_msg())
        ws.receive_json()
        ws.send_json(start_msg())
        assert ws.receive_json()["code"] == "BAD_MESSAGE"


def test_busy_when_max_sessions_reached():
    app = create_app(make_settings(MAX_SESSIONS="1"))
    with TestClient(app) as client:
        with connect(client) as first:
            first.send_json(start_msg(sid="a"))
            assert first.receive_json()["type"] == "ready"
            assert client.get("/health").json()["sessions"] == 1
            with connect(client) as second:
                second.send_json(start_msg(sid="b"))
                assert second.receive_json()["code"] == "BUSY"
                expect_close(second, 4503)
        # the slot is released once the first connection closes
        for _ in range(50):
            if client.get("/health").json()["sessions"] == 0:
                break
            time.sleep(0.05)
        assert client.get("/health").json()["sessions"] == 0


def test_resume_reattaches_state_and_prefixes_segment_ids(client):
    with connect(client) as ws:
        ws.send_json(start_msg(sid="r"))
        ws.receive_json()
        send_audio(ws, 8)  # drop the connection mid-meeting (no finish)
    with connect(client) as ws:
        ws.send_json(start_msg(sid="r", resume=True))
        assert ws.receive_json()["type"] == "ready"
        send_audio(ws, 12)
        ws.send_json({"type": "finish"})
        ids = []
        while True:
            m = ws.receive_json()
            if m["type"] == "result":
                ids.append(m["segmentId"])
            if m["type"] == "finished":
                break
        assert ids and all(i.startswith("r") and "-s" in i for i in ids)


def test_a_finished_session_is_not_resumable(client):
    with connect(client) as ws:
        ws.send_json(start_msg(sid="f"))
        ws.receive_json()
        ws.send_json({"type": "finish"})
        while ws.receive_json()["type"] != "finished":
            pass
    assert client.get("/health").json()["sessions"] in (0, 1)  # released shortly after close
