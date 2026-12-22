"""Run locally with python -m pytest backend. Uses isolated test storage by default."""

import os, secrets
from fastapi.testclient import TestClient
from . import main


def test_app():
    if not os.getenv("CONSPEE_TEST_ATLAS"):
        import mongomock

        main.db = mongomock.MongoClient().conspee_test
        main.indices(main.db)
    else:
        main.database()
    main.attempts.clear()
    h = {"X-ConSpee": "1"}
    a, b = [
        TestClient(main.app, base_url="https://testserver", headers=h) for i in range(2)
    ]
    password = secrets.token_urlsafe(18)
    email = "conspee-test-" + secrets.token_hex(8) + "@example.org"
    cred = dict(email=email, password=password)
    assert a.get("/health").status_code == 200
    assert a.get("/dashboard").status_code == 200
    assert a.get("/api/unknown").status_code == a.get("/bad.js").status_code == 404
    assert a.get("/kernel.wasm").headers["content-type"] == "application/wasm"
    assert a.get("/api/users/me").status_code == 401
    assert (
        a.post(
            "/api/auth/login",
            json=cred,
            headers={"Origin": "https://elsewhere.example"},
        ).status_code
        == 403
    )
    assert (
        "password"
        not in a.post("/api/auth/register", json={"password": "123"}).json().keys()
    )
    created = a.post("/api/auth/register", json=dict(cred, name="Test"))
    assert created.status_code == 200, created.text
    user = created.json()
    uid = user["id"]
    from bson import ObjectId

    owner = ObjectId(uid)
    try:
        assert "httponly" in created.headers["set-cookie"].lower()
        assert main.db.users.find_one({"_id": owner})["passwordHash"].startswith(
            "$argon2id$"
        )
        assert a.get("/api/auth/me").json()["id"] == uid
        assert (
            a.post("/api/auth/register", json=dict(cred, name="Test")).status_code
            == 409
        )
        assert (
            a.post("/api/auth/login", json=dict(cred, password="wrong")).status_code
            == 401
        )
        entry = {
            "id": secrets.token_hex(10),
            "at": 1700000000000,
            "scenario": 1,
            "responses": {"anxiety": 4},
            "version": "m2-v1",
        }
        path = "/api/assessments/psychological"
        assert a.post(path, json=entry).status_code == 403
        assert (
            a.patch(
                "/api/users/me", json={"name": "Example", "prefs": {"sync": True}}
            ).status_code
            == 200
        )
        assert a.post(path, json=dict(entry, rawAudio="no")).status_code == 422
        assert a.post(path, json=entry).status_code == 200
        assert a.post(path, json=entry).status_code == 200
        assert len(a.get(path).json()) == 1
        assert a.get(path, headers={"X-Account": "other"}).status_code == 409
        assert b.post("/api/auth/login", json=cred).status_code == 200
        assert b.get("/api/progress/history").json()[0]["responses"]["anxiety"] == 4
        assert b.get("/api/progress/summary").json()["completed"] == 0
        assert a.post("/api/auth/logout").status_code == 200
        assert a.get(path).status_code == 401
        new = dict(email=email, password=secrets.token_urlsafe(18), code=user["code"])
        assert a.post("/api/auth/reset", json=new).status_code == 200
        assert b.get(path).status_code == 401
        assert b.post("/api/auth/reset", json=new).status_code == 400
        assert (
            a.delete("/api/users/me", headers={"X-Confirm-Delete": uid}).status_code
            == 200
        )
        assert a.get(path).status_code == 401
        assert not main.db.users.find_one({"_id": owner})
        assert not main.db.psychological_assessments.find_one({"userId": owner})
    finally:
        # Even a failed assertion must not leave the uniquely created test fixture in Atlas.
        for collection in ["sessions", "psychological_assessments"]:
            main.db[collection].delete_many({"userId": owner})
        for collection in ["profiles", "preferences", "progress_reports"]:
            main.db[collection].delete_one({"_id": owner})
        main.db.users.delete_one({"_id": owner, "email": email})
