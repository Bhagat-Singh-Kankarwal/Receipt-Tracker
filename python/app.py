import json
import os
from io import BytesIO
from datetime import datetime, timezone
from typing import Any

from dotenv import load_dotenv
from flask import Flask, Response, jsonify, request
from flask_cors import CORS
from flask_sqlalchemy import SQLAlchemy
from google import genai
from google.genai import types
from PIL import Image, UnidentifiedImageError


load_dotenv()

PROMPT = (
    "You are an OCR extraction agent. Read the receipt image and return only valid JSON. "
    "Do not include markdown, code fences, or commentary. Use null when a value cannot be found. "
    "The JSON shape must be: {"
    '"supermarket_name": string|null, '
    '"currency": string|null, '
    '"items": [{"item": string, "price": string}], '
    '"total": string|null, '
    '"date": string|null'
    "}. Extract the supermarket name, currency, items with prices, total, and date from this receipt image. "
    "Return only JSON."
)

ALLOWED_MIME_TYPES = {"image/png", "image/jpeg", "image/webp"}
MAX_UPLOAD_BYTES = 5 * 1024 * 1024
DEFAULT_MODEL = "gemma-4-26b-a4b-it"
JPEG_QUALITY = int(os.getenv("JPEG_QUALITY", "70"))
APP_PASSWORD = (os.getenv("PASSWORD") or "").strip()
ALLOWED_ORIGIN = (os.getenv("ALLOWED_ORIGIN") or "").strip()

app = Flask(__name__)
if ALLOWED_ORIGIN:
    CORS(
        app,
        resources={r"/*": {"origins": [ALLOWED_ORIGIN]}},
        methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "X-App-Password"],
    )
else:
    CORS(app)
application = app
app.config["SQLALCHEMY_DATABASE_URI"] = os.getenv("DATABASE_URL", "sqlite:///receipt_tracker.db")
app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False

db = SQLAlchemy(app)


class InvalidImageError(Exception):
    pass


class Receipt(db.Model):
    __tablename__ = "receipts"

    id = db.Column(db.Integer, primary_key=True)
    filename = db.Column(db.String(255), nullable=False)
    mime_type = db.Column(db.String(100), nullable=False)
    image_blob = db.Column(db.LargeBinary, nullable=False)
    extracted_json = db.Column(db.Text, nullable=False)
    model_name = db.Column(db.String(120), nullable=False)
    created_at = db.Column(
        db.DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )

    def to_dict(self) -> dict[str, Any]:
        parsed: Any
        try:
            parsed = json.loads(self.extracted_json)
        except json.JSONDecodeError:
            parsed = self.extracted_json

        return {
            "id": self.id,
            "filename": self.filename,
            "mime_type": self.mime_type,
            "model": self.model_name,
            "created_at": self.created_at.isoformat(),
            "data": parsed,
        }


with app.app_context():
    db.create_all()


def get_client() -> genai.Client:
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError("Missing GEMINI_API_KEY in environment variables.")
    return genai.Client(api_key=api_key)


def parse_json_from_text(text: str) -> dict[str, Any]:
    text = (text or "").strip()
    if not text:
        raise ValueError("Model returned an empty response.")

    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    start = text.find("{")
    end = text.rfind("}")
    if start == -1 or end == -1 or end <= start:
        raise ValueError("Model response did not contain a valid JSON object.")

    candidate = text[start : end + 1]
    parsed = json.loads(candidate)
    if not isinstance(parsed, dict):
        raise ValueError("Extracted model JSON is not an object.")
    return parsed


def normalize_receipt_payload(data: dict[str, Any]) -> dict[str, Any]:
    normalized: dict[str, Any] = {
        "supermarket_name": data.get("supermarket_name"),
        "currency": data.get("currency"),
        "items": [],
        "total": data.get("total"),
        "date": data.get("date"),
    }

    items = data.get("items")
    if isinstance(items, list):
        for item in items:
            if not isinstance(item, dict):
                continue
            normalized["items"].append(
                {
                    "item": item.get("item"),
                    "price": item.get("price"),
                }
            )

    return normalized


def infer_receipt(image_bytes: bytes, mime_type: str) -> tuple[dict[str, Any], str]:
    model_name = os.getenv("GEMINI_MODEL", DEFAULT_MODEL)
    client = get_client()

    response = client.models.generate_content(
        model=model_name,
        contents=[
            types.Part.from_bytes(data=image_bytes, mime_type=mime_type),
            PROMPT,
        ],
    )

    raw_text = (response.text or "").strip()
    parsed = parse_json_from_text(raw_text)
    return normalize_receipt_payload(parsed), raw_text


def normalize_filename_to_jpg(filename: str) -> str:
    stem, _ = os.path.splitext(filename or "receipt")
    return f"{stem or 'receipt'}.jpg"


def compress_image_to_jpeg(image_bytes: bytes) -> bytes:
    quality = max(30, min(JPEG_QUALITY, 95))
    input_buffer = BytesIO(image_bytes)

    try:
        with Image.open(input_buffer) as img:
            if img.mode in ("RGBA", "LA"):
                background = Image.new("RGB", img.size, (255, 255, 255))
                background.paste(img, mask=img.getchannel("A"))
                working = background
            else:
                working = img.convert("RGB")

            output_buffer = BytesIO()
            working.save(output_buffer, format="JPEG", optimize=True, quality=quality)
            return output_buffer.getvalue()
    except UnidentifiedImageError as exc:
        raise InvalidImageError("Uploaded file is not a valid image.") from exc


@app.get("/")
def root() -> tuple[Any, int]:
    return jsonify({"message": "Receipt API is running."}), 200


@app.get("/health")
def health() -> tuple[Any, int]:
    return jsonify({"status": "ok"}), 200


@app.before_request
def protect_api_routes() -> Response | tuple[Any, int] | None:
    if not APP_PASSWORD:
        return None

    if request.method == "OPTIONS":
        return None

    path = request.path or ""
    if not path.startswith("/api/"):
        return None

    if path == "/api/auth/validate":
        return None

    provided_password = request.headers.get("X-App-Password", "")
    if provided_password != APP_PASSWORD:
        return jsonify({"error": "Unauthorized."}), 401

    return None


@app.post("/api/auth/validate")
def validate_password() -> tuple[Any, int]:
    if not APP_PASSWORD:
        return jsonify({"success": True, "password_required": False}), 200

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"error": "Request body must be a JSON object.", "success": False}), 400

    provided_password = payload.get("password")
    if not isinstance(provided_password, str):
        return jsonify({"error": "Password is required.", "success": False}), 400

    if provided_password != APP_PASSWORD:
        return jsonify({"error": "Invalid password.", "success": False}), 401

    return jsonify({"success": True, "password_required": True}), 200


@app.post("/api/receipts/extract")
def extract_receipt() -> tuple[Any, int]:
    if "file" not in request.files:
        return jsonify({"error": "No file uploaded. Use form-data field named 'file'."}), 400

    uploaded_file = request.files["file"]
    if not uploaded_file or not uploaded_file.filename:
        return jsonify({"error": "Uploaded file is empty."}), 400

    mime_type = (uploaded_file.mimetype or "").lower()
    if mime_type not in ALLOWED_MIME_TYPES:
        return jsonify({"error": "Unsupported file type. Use PNG, JPEG, or WEBP."}), 400

    original_image_bytes = uploaded_file.read()
    if not original_image_bytes:
        return jsonify({"error": "File contents are empty."}), 400

    if len(original_image_bytes) > MAX_UPLOAD_BYTES:
        return jsonify({"error": "File too large. Max allowed size is 5 MB."}), 413

    try:
        compressed_image_bytes = compress_image_to_jpeg(original_image_bytes)
        compressed_mime_type = "image/jpeg"

        if len(compressed_image_bytes) > MAX_UPLOAD_BYTES:
            return jsonify({"error": "Compressed image is too large. Try a smaller image."}), 413

        extracted, raw_text = infer_receipt(
            image_bytes=compressed_image_bytes,
            mime_type=compressed_mime_type,
        )

        receipt = Receipt()
        receipt.filename = normalize_filename_to_jpg(uploaded_file.filename)
        receipt.mime_type = compressed_mime_type
        receipt.image_blob = compressed_image_bytes
        receipt.extracted_json = json.dumps(extracted, ensure_ascii=False)
        receipt.model_name = os.getenv("GEMINI_MODEL", DEFAULT_MODEL)
        db.session.add(receipt)
        db.session.commit()

        return (
            jsonify(
                {
                    "success": True,
                    "receipt_id": receipt.id,
                    "model": os.getenv("GEMINI_MODEL", DEFAULT_MODEL),
                    "original_size_bytes": len(original_image_bytes),
                    "compressed_size_bytes": len(compressed_image_bytes),
                    "data": extracted,
                    "raw": raw_text,
                }
            ),
            200,
        )
    except InvalidImageError as exc:
        db.session.rollback()
        return jsonify({"error": str(exc)}), 400
    except json.JSONDecodeError as exc:
        db.session.rollback()
        return jsonify({"error": "LLM did not return parseable JSON.", "detail": str(exc)}), 502
    except Exception as exc:
        db.session.rollback()
        return jsonify({"error": "Receipt extraction failed.", "detail": str(exc)}), 500


@app.get("/api/receipts")
def list_receipts() -> tuple[Any, int]:
    limit = request.args.get("limit", default=20, type=int) or 20
    limit = max(1, min(limit, 100))
    offset = request.args.get("offset", default=0, type=int) or 0
    offset = max(0, offset)

    base_query = Receipt.query.order_by(Receipt.created_at.desc(), Receipt.id.desc())
    total = base_query.count()
    receipts = base_query.offset(offset).limit(limit).all()

    next_offset = offset + len(receipts)
    has_more = next_offset < total

    return (
        jsonify(
            {
                "count": len(receipts),
                "total": total,
                "limit": limit,
                "offset": offset,
                "has_more": has_more,
                "next_offset": next_offset if has_more else None,
                "receipts": [r.to_dict() for r in receipts],
            }
        ),
        200,
    )


@app.get("/api/receipts/<int:receipt_id>")
def get_receipt(receipt_id: int) -> tuple[Any, int]:
    receipt = Receipt.query.get(receipt_id)
    if not receipt:
        return jsonify({"error": "Receipt not found."}), 404
    return jsonify(receipt.to_dict()), 200


@app.patch("/api/receipts/<int:receipt_id>")
def update_receipt(receipt_id: int) -> tuple[Any, int]:
    receipt = Receipt.query.get(receipt_id)
    if not receipt:
        return jsonify({"error": "Receipt not found."}), 404

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"error": "Request body must be a JSON object."}), 400

    try:
        current_data = json.loads(receipt.extracted_json)
    except json.JSONDecodeError:
        current_data = {}

    if not isinstance(current_data, dict):
        current_data = {}

    merged_data = normalize_receipt_payload(current_data)
    did_update = False

    for field in ("supermarket_name", "currency", "total", "date"):
        if field not in payload:
            continue

        value = payload[field]
        if value is not None and not isinstance(value, str):
            return jsonify({"error": f"Field '{field}' must be a string or null."}), 400

        if isinstance(value, str):
            value = value.strip() or None

        merged_data[field] = value
        did_update = True

    if "items" in payload:
        items = payload["items"]
        if not isinstance(items, list):
            return jsonify({"error": "Field 'items' must be an array."}), 400

        normalized_items: list[dict[str, Any]] = []
        for index, item in enumerate(items):
            if not isinstance(item, dict):
                return jsonify({"error": f"Item at index {index} must be an object."}), 400

            item_name = item.get("item")
            item_price = item.get("price")

            if item_name is not None and not isinstance(item_name, str):
                return jsonify({"error": f"items[{index}].item must be a string or null."}), 400
            if item_price is not None and not isinstance(item_price, str):
                return jsonify({"error": f"items[{index}].price must be a string or null."}), 400

            if isinstance(item_name, str):
                item_name = item_name.strip() or None
            if isinstance(item_price, str):
                item_price = item_price.strip() or None

            normalized_items.append({"item": item_name, "price": item_price})

        merged_data["items"] = normalized_items
        did_update = True

    if not did_update:
        return jsonify({"error": "No updatable fields provided."}), 400

    receipt.extracted_json = json.dumps(normalize_receipt_payload(merged_data), ensure_ascii=False)
    db.session.commit()

    return jsonify({"success": True, "receipt": receipt.to_dict()}), 200


@app.delete("/api/receipts/<int:receipt_id>")
def delete_receipt(receipt_id: int) -> tuple[Any, int]:
    receipt = Receipt.query.get(receipt_id)
    if not receipt:
        return jsonify({"error": "Receipt not found."}), 404

    db.session.delete(receipt)
    db.session.commit()

    return jsonify({"success": True, "deleted_id": receipt_id}), 200


@app.get("/api/receipts/<int:receipt_id>/image")
def get_receipt_image(receipt_id: int) -> Response | tuple[Any, int]:
    receipt = Receipt.query.get(receipt_id)
    if not receipt:
        return jsonify({"error": "Receipt not found."}), 404

    response = Response(receipt.image_blob, mimetype=receipt.mime_type)
    response.headers["Content-Disposition"] = f'inline; filename="{receipt.filename}"'
    return response


if __name__ == "__main__":
    app.run(debug=True)
