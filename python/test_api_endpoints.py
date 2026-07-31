import io
import json
import os
import tempfile
import pytest

import app as api_app


@pytest.fixture(autouse=True)
def setup_isolated_test_db():
    db_fd, db_path = tempfile.mkstemp(suffix=".db")
    os.close(db_fd)

    api_app.app.config.update(
        TESTING=True,
        SQLALCHEMY_DATABASE_URI=f"sqlite:///{db_path}",
        SQLALCHEMY_TRACK_MODIFICATIONS=False,
        SECRET_KEY="test-secret",
    )
    api_app.db.engine.dispose()

    with api_app.app.app_context():
        api_app.db.create_all()

    yield

    api_app.db.engine.dispose()
    if os.path.exists(db_path):
        try:
            os.remove(db_path)
        except OSError:
            pass


def create_test_user(email="test@example.com", password="testpass") -> int:
    with api_app.app.app_context():
        user = api_app.User(
            email=email,
            password_hash=api_app.generate_password_hash(password),
        )
        api_app.db.session.add(user)
        api_app.db.session.commit()
        return user.id


def test_extract_receipt_success_and_persists(monkeypatch):
    user_id = create_test_user()

    def fake_infer(image_bytes: bytes, mime_type: str):
        _ = image_bytes, mime_type
        parsed = {
            "supermarket_name": "REWE",
            "currency": "EUR",
            "items": [{"item": "BIO WEIZENMEHL", "price": "0,95"}],
            "total": "4,06",
            "date": "2026-04-02",
        }
        return parsed, str(parsed)

    monkeypatch.setattr(api_app, "infer_receipt", fake_infer)
    monkeypatch.setattr(api_app, "compress_image_to_jpeg", lambda _bytes: b"compressed-jpeg")

    client = api_app.app.test_client()
    with client.session_transaction() as sess:
        sess["user_id"] = user_id

    res = client.post(
        "/api/receipts/extract",
        data={"file": (io.BytesIO(b"fake-image"), "receipt.png")},
        content_type="multipart/form-data",
    )

    assert res.status_code == 200
    body = res.get_json()
    assert body["success"] is True
    assert body["receipt_id"] > 0
    assert body["data"]["supermarket_name"] == "REWE"
    assert body["compressed_size_bytes"] == len(b"compressed-jpeg")


def test_extract_receipt_returns_expected_shape(monkeypatch):
    user_id = create_test_user()

    def fake_infer(image_bytes: bytes, mime_type: str):
        _ = image_bytes, mime_type
        parsed = {
            "supermarket_name": "REWE",
            "currency": "EUR",
            "items": [{"item": "ZWIEBEL", "price": "0,88"}],
            "total": "4,06",
            "date": "2026-04-02",
        }
        return parsed, str(parsed)

    monkeypatch.setattr(api_app, "infer_receipt", fake_infer)
    monkeypatch.setattr(api_app, "compress_image_to_jpeg", lambda _bytes: b"compressed-jpeg")

    client = api_app.app.test_client()
    with client.session_transaction() as sess:
        sess["user_id"] = user_id

    res = client.post(
        "/api/receipts/extract",
        data={"file": (io.BytesIO(b"fake-image"), "receipt.png")},
        content_type="multipart/form-data",
    )

    assert res.status_code == 200
    data = res.get_json()["data"]
    assert set(data.keys()) == {"supermarket_name", "currency", "items", "total", "date"}
    assert isinstance(data["items"], list)


def test_items_search_endpoint(monkeypatch):
    user_id = create_test_user()

    def fake_infer(image_bytes: bytes, mime_type: str):
        _ = image_bytes, mime_type
        parsed = {
            "supermarket_name": "REWE",
            "currency": "EUR",
            "items": [
                {"item": "BIO WEIZENMEHL", "price": "0,95"},
                {"item": "MILCH", "price": "1,20"},
            ],
            "total": "2,15",
            "date": "2026-04-02",
        }
        return parsed, str(parsed)

    monkeypatch.setattr(api_app, "infer_receipt", fake_infer)
    monkeypatch.setattr(api_app, "compress_image_to_jpeg", lambda _bytes: b"compressed-jpeg")

    client = api_app.app.test_client()
    with client.session_transaction() as sess:
        sess["user_id"] = user_id

    res = client.post(
        "/api/receipts/extract",
        data={"file": (io.BytesIO(b"fake-image"), "receipt.png")},
        content_type="multipart/form-data",
    )
    assert res.status_code == 200

    search_res = client.get("/api/items/search?q=WEIZENMEHL")
    assert search_res.status_code == 200
    search_data = search_res.get_json()
    assert search_data["total_unique_items"] == 1
    assert search_data["items"][0]["item_name"] == "BIO WEIZENMEHL"
    assert search_data["items"][0]["avg_price"] == 0.95


def test_user_registration_and_login():
    client = api_app.app.test_client()

    reg_res = client.post(
        "/api/auth/register",
        json={"email": "newuser@example.com", "password": "securepassword123"},
    )
    assert reg_res.status_code == 201
    assert reg_res.get_json()["success"] is True

    login_res = client.post(
        "/api/auth/login",
        json={"email": "newuser@example.com", "password": "securepassword123"},
    )
    assert login_res.status_code == 200
    assert login_res.get_json()["success"] is True

    me_res = client.get("/api/auth/me")
    assert me_res.status_code == 200
    assert me_res.get_json()["user"]["email"] == "newuser@example.com"
