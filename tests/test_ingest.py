from app import queue
from tests.conftest import ADMIN, send


def test_valid_webhook_is_accepted_and_queued(client, setup_source):
    secret, _ = setup_source
    r = send(client, secret, b'{"order": 1}', event_id="evt_1")
    assert r.status_code == 202
    assert r.json()["status"] == "accepted"
    assert r.json()["deliveries"] == 1
    assert queue.depth()["ready"] == 1


def test_bad_signature_is_rejected(client, setup_source):
    r = client.post("/hooks/shop", content=b'{"order": 1}', headers={"X-Signature": "sha256=deadbeef"})
    assert r.status_code == 401
    r = client.post("/hooks/shop", content=b'{"order": 1}')
    assert r.status_code == 401


def test_unknown_source_is_404(client):
    r = client.post("/hooks/nope", content=b"{}", headers={"X-Signature": "sha256=x"})
    assert r.status_code == 404


def test_duplicate_event_id_is_stored_once(client, setup_source):
    secret, _ = setup_source
    first = send(client, secret, b'{"order": 1}', event_id="evt_dup")
    second = send(client, secret, b'{"order": 1}', event_id="evt_dup")
    assert second.status_code == 200
    assert second.json()["status"] == "duplicate"
    assert second.json()["event_id"] == first.json()["event_id"]
    assert len(client.get("/events", headers=ADMIN).json()) == 1
    assert queue.depth()["ready"] == 1  # the duplicate created no new delivery


def test_duplicate_detected_by_body_hash_without_event_id(client, setup_source):
    secret, _ = setup_source
    send(client, secret, b'{"same": true}')
    r = send(client, secret, b'{"same": true}')
    assert r.json()["status"] == "duplicate"


def test_admin_endpoints_need_api_key(client):
    assert client.get("/events").status_code == 401
    assert client.get("/events", headers={"X-API-Key": "wrong"}).status_code == 401
    assert client.get("/events", headers=ADMIN).status_code == 200


def test_fan_out_to_every_active_subscriber(client, setup_source):
    secret, sub = setup_source
    client.post("/subscribers", json={"source": "shop", "url": "http://second.test/hook"}, headers=ADMIN)
    third = client.post("/subscribers", json={"source": "shop", "url": "http://third.test/hook"},
                        headers=ADMIN).json()
    client.patch(f"/subscribers/{third['id']}", json={"active": False}, headers=ADMIN)
    r = send(client, secret, b'{"x": 1}', event_id="evt_fan")
    assert r.json()["deliveries"] == 2
