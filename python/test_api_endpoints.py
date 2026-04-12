import io
import json

import app as api_app


def setup_test_db() -> None:
    api_app.APP_PASSWORD = ""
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
    res = client.post(
        "/api/receipts/extract",
        data={"file": (io.BytesIO(b"fake-image"), "receipt.png")},
        content_type="multipart/form-data",
    )

    assert res.status_code == 200
    data = res.get_json()["data"]
    assert set(data.keys()) == {"supermarket_name", "currency", "items", "total", "date"}
    assert isinstance(data["items"], list)


def test_list_receipts_supports_offset_pagination():
    setup_test_db()

    with api_app.app.app_context():
        for index in range(3):
            receipt = api_app.Receipt(
                filename=f"receipt-{index}.jpg",
                mime_type="image/jpeg",
                image_blob=b"jpeg-bytes",
                extracted_json=json.dumps(
                    {
                        "supermarket_name": "REWE",
                        "currency": "EUR",
                        "items": [],
                        "total": "4,06",
                        "date": "2026-04-02",
                    }
                ),
                model_name="test-model",
            )
            api_app.db.session.add(receipt)
        api_app.db.session.commit()

    client = api_app.app.test_client()

    first_page = client.get("/api/receipts?limit=2&offset=0")
    assert first_page.status_code == 200
    first_body = first_page.get_json()
    assert first_body["count"] == 2
    assert first_body["total"] == 3
    assert first_body["offset"] == 0
    assert first_body["limit"] == 2
    assert first_body["has_more"] is True
    assert first_body["next_offset"] == 2
    assert len(first_body["receipts"]) == 2

    second_page = client.get("/api/receipts?limit=2&offset=2")
    assert second_page.status_code == 200
    second_body = second_page.get_json()
    assert second_body["count"] == 1
    assert second_body["total"] == 3
    assert second_body["offset"] == 2
    assert second_body["limit"] == 2
    assert second_body["has_more"] is False
    assert second_body["next_offset"] is None
    assert len(second_body["receipts"]) == 1


def test_patch_receipt_updates_item_entries():
    setup_test_db()

    with api_app.app.app_context():
        receipt = api_app.Receipt(
            filename="receipt.jpg",
            mime_type="image/jpeg",
            image_blob=b"jpeg-bytes",
            extracted_json=json.dumps(
                {
                    "supermarket_name": "REWE",
                    "currency": "EUR",
                    "items": [{"item": "OLD ITEM", "price": "0,95"}],
                    "total": "4,06",
                    "date": "2026-04-02",
                }
            ),
            model_name="test-model",
        )
        api_app.db.session.add(receipt)
        api_app.db.session.commit()
        receipt_id = receipt.id

    client = api_app.app.test_client()
    res = client.patch(
        f"/api/receipts/{receipt_id}",
        json={
            "items": [
                {"item": "BIO WEIZENMEHL", "price": "0,95"},
                {"item": "ZWIEBEL", "price": "0,88"},
            ]
        },
    )

    assert res.status_code == 200
    body = res.get_json()
    assert body["success"] is True
    assert body["receipt"]["id"] == receipt_id
    assert body["receipt"]["data"]["items"] == [
        {"item": "BIO WEIZENMEHL", "price": "0,95"},
        {"item": "ZWIEBEL", "price": "0,88"},
    ]


def test_patch_receipt_updates_supermarket_name():
    setup_test_db()

    with api_app.app.app_context():
        receipt = api_app.Receipt(
            filename="receipt.jpg",
            mime_type="image/jpeg",
            image_blob=b"jpeg-bytes",
            extracted_json=json.dumps(
                {
                    "supermarket_name": "REWE",
                    "currency": "EUR",
                    "items": [{"item": "OLD ITEM", "price": "0,95"}],
                    "total": "4,06",
                    "date": "2026-04-02",
                }
            ),
            model_name="test-model",
        )
        api_app.db.session.add(receipt)
        api_app.db.session.commit()
        receipt_id = receipt.id

    client = api_app.app.test_client()
    res = client.patch(
        f"/api/receipts/{receipt_id}",
        json={"supermarket_name": "Rewe City Markt"},
    )

    assert res.status_code == 200
    body = res.get_json()
    assert body["success"] is True
    assert body["receipt"]["id"] == receipt_id
    assert body["receipt"]["data"]["supermarket_name"] == "Rewe City Markt"


def test_delete_receipt_removes_record():
    setup_test_db()

    with api_app.app.app_context():
        receipt = api_app.Receipt(
            filename="receipt.jpg",
            mime_type="image/jpeg",
            image_blob=b"jpeg-bytes",
            extracted_json=json.dumps(
                {
                    "supermarket_name": "REWE",
                    "currency": "EUR",
                    "items": [{"item": "OLD ITEM", "price": "0,95"}],
                    "total": "4,06",
                    "date": "2026-04-02",
                }
            ),
            model_name="test-model",
        )
        api_app.db.session.add(receipt)
        api_app.db.session.commit()
        receipt_id = receipt.id

    client = api_app.app.test_client()
    delete_res = client.delete(f"/api/receipts/{receipt_id}")

    assert delete_res.status_code == 200
    delete_body = delete_res.get_json()
    assert delete_body["success"] is True
    assert delete_body["deleted_id"] == receipt_id

    get_res = client.get(f"/api/receipts/{receipt_id}")
    assert get_res.status_code == 404


def test_auth_validate_and_api_protection():
    setup_test_db()

    original_password = api_app.APP_PASSWORD
    api_app.APP_PASSWORD = "secret-pass"

    try:
        client = api_app.app.test_client()

        invalid_res = client.post("/api/auth/validate", json={"password": "wrong-pass"})
        assert invalid_res.status_code == 401
        assert invalid_res.get_json()["success"] is False

        valid_res = client.post("/api/auth/validate", json={"password": "secret-pass"})
        assert valid_res.status_code == 200
        assert valid_res.get_json()["success"] is True

        protected_without_header = client.get("/api/receipts")
        assert protected_without_header.status_code == 401

        protected_with_header = client.get(
            "/api/receipts",
            headers={"X-App-Password": "secret-pass"},
        )
        assert protected_with_header.status_code == 200
    finally:
        api_app.APP_PASSWORD = original_password
