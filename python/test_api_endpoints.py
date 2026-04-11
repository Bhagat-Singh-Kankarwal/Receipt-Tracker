import io

import app as api_app


def setup_test_db() -> None:
    api_app.app.config.update(
        TESTING=True,
        SQLALCHEMY_DATABASE_URI="sqlite:///:memory:",
        SQLALCHEMY_TRACK_MODIFICATIONS=False,
    )
    with api_app.app.app_context():
        api_app.db.drop_all()
        api_app.db.create_all()


def test_extract_receipt_success_and_persists(monkeypatch):
    setup_test_db()

    def fake_infer(_image_bytes: bytes, _mime_type: str):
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
    setup_test_db()

    def fake_infer(_image_bytes: bytes, _mime_type: str):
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
    res = client.post(
        "/api/receipts/extract",
        data={"file": (io.BytesIO(b"fake-image"), "receipt.png")},
        content_type="multipart/form-data",
    )

    assert res.status_code == 200
    data = res.get_json()["data"]
    assert set(data.keys()) == {"supermarket_name", "currency", "items", "total", "date"}
    assert isinstance(data["items"], list)
