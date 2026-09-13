import io
import json
import os
import tempfile
import pytest

import app as api_app


import uuid

@pytest.fixture(autouse=True)
def setup_isolated_test_db():
    api_app.app.config.update(
        TESTING=True,
        SECRET_KEY="test-secret",
        JWT_COOKIE_CSRF_PROTECT=False,  # Simplify testing cookie auth
    )
    with api_app.app.app_context():
        api_app.db.session.remove()
        api_app.db.drop_all()
        api_app.db.create_all()

    yield

    with api_app.app.app_context():
        api_app.db.session.remove()
        api_app.db.drop_all()


def create_test_user(email=None, password="testpass") -> int:
    if not email:
        email = f"test_{uuid.uuid4().hex[:8]}@example.com"
    with api_app.app.app_context():
        user = api_app.User(
            email=email,
            password_hash=api_app.generate_password_hash(password),
        )
        api_app.db.session.add(user)
        api_app.db.session.commit()
        return user.id


def auth_client_for_user(client, user_id: int):
    with api_app.app.app_context():
        access_token = api_app.create_access_token(identity=str(user_id))
    client.set_cookie("access_token_cookie", access_token)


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
    auth_client_for_user(client, user_id)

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
    auth_client_for_user(client, user_id)

    res = client.post(
        "/api/receipts/extract",
        data={"file": (io.BytesIO(b"fake-image"), "receipt.png")},
        content_type="multipart/form-data",
    )

    assert res.status_code == 200
    data = res.get_json()["data"]
    assert set(data.keys()) == {"supermarket_name", "currency", "items", "total", "date"}
    assert isinstance(data["items"], list)


def test_items_search_and_dashboard_summary(monkeypatch):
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
    auth_client_for_user(client, user_id)

    res = client.post(
        "/api/receipts/extract",
        data={"file": (io.BytesIO(b"fake-image"), "receipt.png")},
        content_type="multipart/form-data",
    )
    assert res.status_code == 200

    # Test search_items with SQL aggregation
    search_res = client.get("/api/items/search?q=WEIZENMEHL")
    assert search_res.status_code == 200
    search_data = search_res.get_json()
    assert search_data["total_unique_items"] == 1
    assert search_data["items"][0]["item_name"] == "BIO WEIZENMEHL"
    assert search_data["items"][0]["avg_price"] == 0.95

    # Test dashboard summary with SQL aggregation
    dash_res = client.get("/api/dashboard/summary")
    assert dash_res.status_code == 200
    dash_data = dash_res.get_json()
    assert dash_data["total_receipts"] == 1
    assert dash_data["total_spend"] == 2.15
    assert len(dash_data["top_stores"]) == 1
    assert dash_data["top_stores"][0]["name"] == "REWE"


def test_duplicate_receipt_detection(monkeypatch):
    user_id = create_test_user()

    def fake_infer(image_bytes: bytes, mime_type: str):
        _ = image_bytes, mime_type
        parsed = {
            "supermarket_name": "REWE",
            "currency": "EUR",
            "items": [{"item": "KAFFEE", "price": "5,99"}],
            "total": "5,99",
            "date": "2026-04-05",
        }
        return parsed, str(parsed)

    monkeypatch.setattr(api_app, "infer_receipt", fake_infer)
    monkeypatch.setattr(api_app, "compress_image_to_jpeg", lambda _bytes: b"compressed-jpeg")

    client = api_app.app.test_client()
    auth_client_for_user(client, user_id)

    # 1. Initial upload -> Success (200)
    res1 = client.post(
        "/api/receipts/extract",
        data={"file": (io.BytesIO(b"fake-image-1"), "receipt1.png")},
        content_type="multipart/form-data",
    )
    assert res1.status_code == 200

    # 2. Duplicate upload without force -> Conflict (409)
    res2 = client.post(
        "/api/receipts/extract",
        data={"file": (io.BytesIO(b"fake-image-2"), "receipt2.png")},
        content_type="multipart/form-data",
    )
    assert res2.status_code == 409
    assert res2.get_json()["is_duplicate"] is True

    # 3. Force upload -> Success (200)
    res3 = client.post(
        "/api/receipts/extract?force=true",
        data={"file": (io.BytesIO(b"fake-image-3"), "receipt3.png")},
        content_type="multipart/form-data",
    )
    assert res3.status_code == 200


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

