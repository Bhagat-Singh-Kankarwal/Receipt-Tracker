import base64
import hashlib
import json
import math
import os
import re
import sys
import uuid
from io import BytesIO
from datetime import datetime, date, timezone, timedelta
from typing import Any

from dotenv import load_dotenv
from flask import Flask, Response, jsonify, request, g, send_from_directory
from flask_cors import CORS
from flask_jwt_extended import (
    JWTManager,
    create_access_token,
    create_refresh_token,
    get_csrf_token,
    jwt_required,
    get_jwt_identity,
    get_jwt,
    set_access_cookies,
    set_refresh_cookies,
    unset_jwt_cookies,
)
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from flask_sqlalchemy import SQLAlchemy
from groq import Groq, RateLimitError
from PIL import Image, ImageOps, UnidentifiedImageError
from werkzeug.security import generate_password_hash, check_password_hash


load_dotenv()

PROMPT = """You are a precise receipt OCR extraction agent. Analyze the provided receipt image and extract the key data into valid JSON format.

Constraints:
1. Return ONLY pure valid JSON. Do not include markdown formatting (like ```json), commentary, or preambles.
2. Use null for any field that cannot be clearly found on the receipt.
3. Maintain item ordering as listed on the receipt.
4. Keep original currency symbols or standard 3-letter codes if present (e.g., "$", "EUR", "USD").
5. IMPORTANT: Omit any leading article numbers, PLU codes, or numerical product IDs that appear before the item name. For example, for '740676 Chips Orient./Pep.', extract item as 'Chips Orient./Pep.'.

JSON Structure:
{
  "supermarket_name": string | null,
  "currency": string | null,
  "items": [
    {
      "item": string,
      "price": string
    }
  ],
  "total": string | null,
  "date": string | null
}
"""

ALLOWED_MIME_TYPES = {"image/png", "image/jpeg", "image/webp"}
MAX_UPLOAD_BYTES = 5 * 1024 * 1024
DEFAULT_MODEL = "qwen/qwen3.6-27b"
JPEG_QUALITY = int(os.getenv("JPEG_QUALITY", "75"))
MAX_IMAGE_DIMENSION = int(os.getenv("MAX_IMAGE_DIMENSION", "800"))
ALLOWED_ORIGIN = (os.getenv("ALLOWED_ORIGIN") or "").strip()
SECRET_KEY = os.getenv("SECRET_KEY")
EMAIL_REGEX = re.compile(r"^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$")

app = Flask(__name__)
app.secret_key = SECRET_KEY

app.config["SQLALCHEMY_DATABASE_URI"] = "sqlite:///receipt_tracker.db"
app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False

# Derive a 256-bit (32+ byte) HMAC secret key for JWT signing to prevent InsecureKeyLengthWarning
jwt_secret_raw = (SECRET_KEY).encode("utf-8")
JWT_SECRET_KEY = hashlib.sha256(jwt_secret_raw).hexdigest()

# JWT configuration — tokens stored in httpOnly cookies
app.config["JWT_SECRET_KEY"] = JWT_SECRET_KEY
app.config["JWT_TOKEN_LOCATION"] = ["cookies"]
app.config["JWT_COOKIE_SECURE"] = True
app.config["JWT_COOKIE_SAMESITE"] = "None"
app.config["JWT_COOKIE_CSRF_PROTECT"] = True
app.config["JWT_ACCESS_CSRF_HEADER_NAME"] = "X-CSRF-TOKEN"
app.config["JWT_ACCESS_TOKEN_EXPIRES"] = timedelta(minutes=15)
app.config["JWT_REFRESH_TOKEN_EXPIRES"] = timedelta(days=30)

JWT_COOKIE_DOMAIN = os.getenv("JWT_COOKIE_DOMAIN")
if JWT_COOKIE_DOMAIN:
    app.config["JWT_COOKIE_DOMAIN"] = JWT_COOKIE_DOMAIN

UPLOAD_FOLDER = os.path.join(app.instance_path, "uploads")

if ALLOWED_ORIGIN:
    CORS(
        app,
        resources={r"/*": {"origins": [ALLOWED_ORIGIN]}},
        methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "X-Requested-With", "X-CSRF-TOKEN"],
        supports_credentials=True,
    )
else:
    CORS(app, supports_credentials=True)

application = app
db = SQLAlchemy(app)
jwt = JWTManager(app)

limiter = Limiter(
    get_remote_address,
    app=app,
    default_limits=[],
    storage_uri="memory://",
)


@app.errorhandler(429)
def ratelimit_handler(e: Any) -> tuple[Any, int]:
    return (
        jsonify(
            {
                "error": "Too many requests. Please wait a moment before trying again.",
                "detail": str(getattr(e, "description", e)),
            }
        ),
        429,
    )


class InvalidImageError(Exception):
    pass


# Database Models
class User(db.Model):
    __tablename__ = "users"

    id = db.Column(db.Integer, primary_key=True)
    email = db.Column(db.String(255), unique=True, nullable=False, index=True)
    password_hash = db.Column(db.String(255), nullable=False)
    created_at = db.Column(
        db.DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )

    receipts = db.relationship("Receipt", backref="user", lazy=True, cascade="all, delete-orphan")
    items = db.relationship("ReceiptItem", backref="user", lazy=True, cascade="all, delete-orphan")

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "email": self.email,
            "created_at": self.created_at.isoformat(),
        }


class Receipt(db.Model):
    __tablename__ = "receipts"

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    filename = db.Column(db.String(255), nullable=False)
    mime_type = db.Column(db.String(100), nullable=False)
    image_path = db.Column(db.String(512), nullable=False)
    extracted_json = db.Column(db.Text, nullable=False)
    model_name = db.Column(db.String(120), nullable=False)
    receipt_date = db.Column(db.Date, nullable=True, index=True)
    created_at = db.Column(
        db.DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        index=True,
    )

    items = db.relationship("ReceiptItem", backref="receipt", lazy=True, cascade="all, delete-orphan")

    def to_dict(self) -> dict[str, Any]:
        parsed: Any
        try:
            parsed = json.loads(self.extracted_json)
        except json.JSONDecodeError:
            parsed = self.extracted_json

        return {
            "id": self.id,
            "user_id": self.user_id,
            "filename": self.filename,
            "mime_type": self.mime_type,
            "image_url": f"/api/receipts/{self.id}/image",
            "model": self.model_name,
            "receipt_date": self.receipt_date.isoformat() if self.receipt_date else None,
            "created_at": self.created_at.isoformat(),
            "data": parsed,
        }


class ReceiptItem(db.Model):
    __tablename__ = "receipt_items"

    id = db.Column(db.Integer, primary_key=True)
    receipt_id = db.Column(db.Integer, db.ForeignKey("receipts.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    item_name = db.Column(db.String(512), nullable=False, index=True)
    price_raw = db.Column(db.String(64), nullable=True)
    price_amount = db.Column(db.Numeric(10, 2), nullable=True, index=True)
    receipt_date = db.Column(db.Date, nullable=True, index=True)
    created_at = db.Column(
        db.DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "receipt_id": self.receipt_id,
            "item_name": self.item_name,
            "price_raw": self.price_raw,
            "price_amount": float(self.price_amount) if self.price_amount is not None else None,
            "receipt_date": self.receipt_date.isoformat() if self.receipt_date else None,
        }


class TokenBlocklist(db.Model):
    """Stores revoked JWT jti values so logout truly invalidates tokens server-side."""
    __tablename__ = "token_blocklist"

    id = db.Column(db.Integer, primary_key=True)
    jti = db.Column(db.String(36), nullable=False, unique=True, index=True)
    created_at = db.Column(
        db.DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )


@jwt.token_in_blocklist_loader
def check_if_token_revoked(jwt_header: dict, jwt_payload: dict) -> bool:
    jti = jwt_payload["jti"]
    return db.session.query(TokenBlocklist.id).filter_by(jti=jti).scalar() is not None


def cleanup_expired_tokens() -> None:
    """Deletes revoked JWT jti entries older than 30 days (max refresh token age)."""
    cutoff = datetime.now(timezone.utc) - timedelta(days=30)
    TokenBlocklist.query.filter(TokenBlocklist.created_at < cutoff).delete()
    db.session.commit()


with app.app_context():
    os.makedirs(app.instance_path, exist_ok=True)
    os.makedirs(UPLOAD_FOLDER, exist_ok=True)
    db.create_all()
    try:
        cleanup_expired_tokens()
    except Exception:
        db.session.rollback()


# Helper Functions
def get_groq_client() -> Groq:
    api_key = os.getenv("GROQ_API_KEY")
    if not api_key:
        raise RuntimeError("Missing GROQ_API_KEY in environment variables.")
    return Groq(api_key=api_key)


def clean_llm_output(text: str) -> tuple[str, str | None]:
    if not text:
        return "", None

    # Try to extract a properly closed <think>...</think> block
    think_match = re.search(r"<think>(.*?)</think>", text, flags=re.DOTALL | re.IGNORECASE)
    thinking_process = think_match.group(1).strip() if think_match else None

    # Remove properly closed <think>...</think> blocks first
    cleaned = re.sub(r"<think>.*?</think>", "", text, flags=re.DOTALL | re.IGNORECASE).strip()

    # If an unclosed <think> block remains (truncated output), strip everything from it onwards.
    # This happens when the model runs out of tokens mid-thought and never writes the final JSON.
    unclosed_match = re.search(r"<think>", cleaned, flags=re.IGNORECASE)
    if unclosed_match:
        cleaned = cleaned[: unclosed_match.start()].strip()

    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*```$", "", cleaned).strip()

    return cleaned, thinking_process


class LLMParseError(Exception):
    def __init__(self, message: str, raw_text: str = "", cleaned_text: str = ""):
        super().__init__(message)
        self.message = message
        self.raw_text = raw_text
        self.cleaned_text = cleaned_text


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

    # Try matching first {...} block using regex
    json_match = re.search(r"\{[\s\S]*\}", text)
    if json_match:
        try:
            parsed = json.loads(json_match.group(0))
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass

    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        candidate = text[start : end + 1]
        try:
            parsed = json.loads(candidate)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass

    raise ValueError("Model response did not contain a valid JSON object.")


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


def parse_date_string(date_str: str | None) -> date | None:
    if not date_str or not isinstance(date_str, str):
        return None
    text = date_str.strip()
    if not text:
        return None

    # YYYY-MM-DD
    match = re.match(r"^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})", text)
    if match:
        try:
            return date(int(match.group(1)), int(match.group(2)), int(match.group(3)))
        except ValueError:
            pass

    # DD.MM.YYYY or DD/MM/YYYY
    match = re.match(r"^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})", text)
    if match:
        try:
            y = int(match.group(3))
            if y < 100:
                y += 2000
            return date(y, int(match.group(2)), int(match.group(1)))
        except ValueError:
            pass

    return None


def parse_price_amount(price_str: str | None) -> float | None:
    if not price_str or not isinstance(price_str, str):
        return None
    cleaned = re.sub(r"[^\d,.-]", "", price_str.strip())
    if not cleaned:
        return None

    if "," in cleaned and "." in cleaned:
        if cleaned.rfind(",") > cleaned.rfind("."):
            cleaned = cleaned.replace(".", "").replace(",", ".")
        else:
            cleaned = cleaned.replace(",", "")
    elif "," in cleaned:
        cleaned = cleaned.replace(",", ".")

    try:
        val = float(cleaned)
        return val if not math.isnan(val) else None
    except ValueError:
        return None


def infer_receipt(image_bytes: bytes, mime_type: str) -> tuple[dict[str, Any], str]:
    model_name = os.getenv("GROQ_MODEL", DEFAULT_MODEL)
    client = get_groq_client()

    base64_image = base64.b64encode(image_bytes).decode("utf-8")
    data_url = f"data:{mime_type};base64,{base64_image}"

    completion = client.chat.completions.create(
        model=model_name,
        messages=[
            {
                "role": "system",
                "content": PROMPT,
            },
            {
                "role": "user",
                "content": [
                    {
                        "type": "text",
                        "text": "Extract all data from this supermarket receipt.",
                    },
                    {
                        "type": "image_url",
                        "image_url": {
                            "url": data_url,
                        },
                    },
                ],
            },
        ],
        temperature=0.2,
        max_completion_tokens=4096,
        top_p=0.95,
        stream=False,
    )

    raw_text = (completion.choices[0].message.content or "").strip()
    cleaned_text, _ = clean_llm_output(raw_text)
    try:
        parsed = parse_json_from_text(cleaned_text)
    except Exception as exc:
        raise LLMParseError(str(exc), raw_text=raw_text, cleaned_text=cleaned_text) from exc
    return normalize_receipt_payload(parsed), raw_text


def normalize_filename_to_jpg(filename: str) -> str:
    stem, _ = os.path.splitext(filename or "receipt")
    return f"{stem or 'receipt'}.jpg"


def compress_image_to_jpeg(image_bytes: bytes) -> bytes:
    """Compresses image to JPEG while automatically processing EXIF orientation."""
    quality = max(30, min(JPEG_QUALITY, 95))
    input_buffer = BytesIO(image_bytes)

    try:
        with Image.open(input_buffer) as img:
            img = ImageOps.exif_transpose(img)

            if img.mode in ("RGBA", "LA"):
                background = Image.new("RGB", img.size, (255, 255, 255))
                background.paste(img, mask=img.getchannel("A"))
                working = background
            else:
                working = img.convert("RGB")

            if MAX_IMAGE_DIMENSION > 0 and max(working.width, working.height) > MAX_IMAGE_DIMENSION:
                resample = getattr(Image, "Resampling", Image).LANCZOS
                working.thumbnail((MAX_IMAGE_DIMENSION, MAX_IMAGE_DIMENSION), resample)

            output_buffer = BytesIO()
            working.save(output_buffer, format="JPEG", optimize=True, quality=quality)
            return output_buffer.getvalue()
    except UnidentifiedImageError as exc:
        raise InvalidImageError("Uploaded file is not a valid image.") from exc


def sync_receipt_items(receipt: Receipt, payload_data: dict[str, Any]) -> None:
    """Syncs items into receipt_items table for normalized item searching."""
    ReceiptItem.query.filter_by(receipt_id=receipt.id).delete()

    parsed_date = parse_date_string(payload_data.get("date"))
    receipt.receipt_date = parsed_date

    items = payload_data.get("items")
    if isinstance(items, list):
        for item_entry in items:
            if not isinstance(item_entry, dict):
                continue
            name = (item_entry.get("item") or "").strip()
            if not name:
                continue

            price_raw = item_entry.get("price")
            price_raw_str = str(price_raw).strip() if price_raw is not None else None
            price_amount = parse_price_amount(price_raw_str)

            db_item = ReceiptItem(
                receipt_id=receipt.id,
                user_id=receipt.user_id,
                item_name=name,
                price_raw=price_raw_str,
                price_amount=price_amount,
                receipt_date=parsed_date,
            )
            db.session.add(db_item)


# Authentication Helpers
def load_current_user() -> User:
    """Load the authenticated user from the JWT identity. Must be called inside a @jwt_required() route."""
    user_id = get_jwt_identity()
    if not user_id:
        raise ValueError("No user identity found")
    user = User.query.get(int(user_id))
    if not user:
        raise ValueError("User not found")
    return user

# Authentication Endpoints
@app.get("/")
def root() -> tuple[Any, int]:
    return jsonify({"message": "Receipt API is running."}), 200


@app.get("/health")
def health() -> tuple[Any, int]:
    return jsonify({"status": "ok"}), 200


@app.get("/api/auth/me")
@jwt_required(optional=True)
def auth_me() -> tuple[Any, int]:
    user_id = get_jwt_identity()
    if not user_id:
        return jsonify({"authenticated": False}), 401
    try:
        user = User.query.get(int(user_id))
    except (ValueError, TypeError):
        return jsonify({"authenticated": False}), 401
    if not user:
        return jsonify({"authenticated": False}), 401

    raw_jwt = get_jwt()
    csrf_token = raw_jwt.get("csrf") if isinstance(raw_jwt, dict) else None
    return jsonify({"authenticated": True, "user": user.to_dict(), "csrf_token": csrf_token}), 200


@app.post("/api/auth/register")
@limiter.limit("5 per hour")
def register() -> tuple[Any, int]:
    payload = request.get_json(silent=True) or {}
    email = (payload.get("email") or "").strip().lower()
    password = payload.get("password") or ""

    if not email or not EMAIL_REGEX.match(email):
        return jsonify({"error": "A valid email address is required."}), 400

    if len(password) < 8:
        return jsonify({"error": "Password must be at least 8 characters long."}), 400

    if User.query.filter_by(email=email).first():
        return jsonify({"error": "An account with this email already exists."}), 400

    user = User(
        email=email,
        password_hash=generate_password_hash(password),
    )
    db.session.add(user)
    db.session.commit()

    access_token = create_access_token(identity=str(user.id))
    refresh_token = create_refresh_token(identity=str(user.id))
    csrf_token = get_csrf_token(access_token)
    response = jsonify({"success": True, "user": user.to_dict(), "csrf_token": csrf_token})
    set_access_cookies(response, access_token)
    set_refresh_cookies(response, refresh_token)
    return response, 201


@app.post("/api/auth/login")
@limiter.limit("5 per minute")
def login() -> tuple[Any, int]:
    payload = request.get_json(silent=True) or {}
    email = (payload.get("email") or "").strip().lower()
    password = payload.get("password") or ""

    user = User.query.filter_by(email=email).first()
    if not user or not check_password_hash(user.password_hash, password):
        return jsonify({"error": "Invalid email or password."}), 401

    access_token = create_access_token(identity=str(user.id))
    refresh_token = create_refresh_token(identity=str(user.id))
    csrf_token = get_csrf_token(access_token)
    response = jsonify({"success": True, "user": user.to_dict(), "csrf_token": csrf_token})
    set_access_cookies(response, access_token)
    set_refresh_cookies(response, refresh_token)
    return response, 200


@app.post("/api/auth/logout")
@jwt_required(verify_type=False)
def logout() -> tuple[Any, int]:
    jti = get_jwt()["jti"]
    blocklist_entry = TokenBlocklist(jti=jti)
    db.session.add(blocklist_entry)
    db.session.commit()
    response = jsonify({"success": True})
    unset_jwt_cookies(response)
    return response, 200


@app.post("/api/auth/refresh")
@jwt_required(refresh=True)
def refresh_token() -> tuple[Any, int]:
    """Issue a new access token using the refresh token cookie."""
    user_id = get_jwt_identity()
    new_access_token = create_access_token(identity=str(user_id))
    csrf_token = get_csrf_token(new_access_token)
    response = jsonify({"refreshed": True, "csrf_token": csrf_token})
    set_access_cookies(response, new_access_token)
    return response, 200


# Receipt API Endpoints
@app.post("/api/receipts/extract")
@jwt_required()
def extract_receipt() -> tuple[Any, int]:
    user = load_current_user()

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

        force_save = (request.args.get("force") == "true") or (request.form.get("force") == "true")

        if not force_save:
            extracted_store = (extracted.get("supermarket_name") or "").strip().lower()
            extracted_total = (extracted.get("total") or "").strip()
            extracted_date_str = (extracted.get("date") or "").strip()
            parsed_date = parse_date_string(extracted_date_str)

            if extracted_store and extracted_total:
                # Query target user receipts directly by receipt_date if available
                query = Receipt.query.filter_by(user_id=user.id)
                if parsed_date:
                    query = query.filter_by(receipt_date=parsed_date)

                recent_candidate_receipts = query.order_by(Receipt.id.desc()).limit(50).all()
                for r in recent_candidate_receipts:
                    try:
                        r_data = json.loads(r.extracted_json or "{}")
                        r_store = (r_data.get("supermarket_name") or "").strip().lower()
                        r_total = (r_data.get("total") or "").strip()

                        if r_store == extracted_store and r_total == extracted_total:
                            return (
                                jsonify(
                                    {
                                        "error": f"Duplicate receipt detected for {extracted.get('supermarket_name')} ({extracted.get('total')}).",
                                        "is_duplicate": True,
                                        "existing_receipt_id": r.id,
                                        "data": extracted,
                                    }
                                ),
                                409,
                            )
                    except Exception:
                        continue

        disk_filename = f"user_{user.id}_{int(datetime.now(timezone.utc).timestamp())}_{uuid.uuid4().hex[:8]}.jpg"
        filepath = os.path.join(UPLOAD_FOLDER, disk_filename)
        with open(filepath, "wb") as f:
            f.write(compressed_image_bytes)

        receipt = Receipt()
        receipt.user_id = user.id
        receipt.filename = normalize_filename_to_jpg(uploaded_file.filename)
        receipt.mime_type = compressed_mime_type
        receipt.image_path = disk_filename
        receipt.extracted_json = json.dumps(extracted, ensure_ascii=False)
        receipt.model_name = os.getenv("GROQ_MODEL", DEFAULT_MODEL)

        db.session.add(receipt)
        db.session.flush()

        sync_receipt_items(receipt, extracted)
        db.session.commit()

        return (
            jsonify(
                {
                    "success": True,
                    "receipt_id": receipt.id,
                    "data": extracted,
                }
            ),
            200,
        )
    except LLMParseError as exc:
        db.session.rollback()
        return jsonify({"error": "Receipt extraction failed.", "detail": exc.message}), 500
    except InvalidImageError as exc:
        db.session.rollback()
        return jsonify({"error": str(exc)}), 400
    except RateLimitError as exc:
        db.session.rollback()
        return jsonify({
            "error": "Groq rate limit exceeded. Please wait a moment.",
            "retry_after": 6,
            "detail": str(exc),
        }), 429
    except json.JSONDecodeError as exc:
        db.session.rollback()
        return jsonify({"error": "LLM did not return parseable JSON.", "detail": str(exc)}), 502
    except Exception as exc:
        db.session.rollback()
        error_msg = str(exc)
        if "429" in error_msg or "rate limit" in error_msg.lower():
            return jsonify({
                "error": "Groq rate limit exceeded. Please wait a moment.",
                "retry_after": 6,
                "detail": error_msg,
            }), 429
        return jsonify({"error": "Receipt extraction failed.", "detail": error_msg}), 500


@app.get("/api/receipts")
@jwt_required()
def list_receipts() -> tuple[Any, int]:
    user = load_current_user()

    limit = request.args.get("limit", default=20, type=int) or 20
    limit = max(1, min(limit, 100))
    offset = request.args.get("offset", default=0, type=int) or 0
    offset = max(0, offset)
    sort_by = request.args.get("sort", default="date_desc", type=str)

    base_query = Receipt.query.filter_by(user_id=user.id)

    if sort_by == "date_asc":
        base_query = base_query.order_by(Receipt.receipt_date.asc().nullslast(), Receipt.id.asc())
    elif sort_by == "uploaded":
        base_query = base_query.order_by(Receipt.created_at.desc(), Receipt.id.desc())
    else:  # date_desc
        base_query = base_query.order_by(Receipt.receipt_date.desc().nullslast(), Receipt.id.desc())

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
                "sort": sort_by,
                "receipts": [r.to_dict() for r in receipts],
            }
        ),
        200,
    )


@app.get("/api/receipts/<int:receipt_id>")
@jwt_required()
def get_receipt(receipt_id: int) -> tuple[Any, int]:
    user = load_current_user()
    receipt = Receipt.query.filter_by(id=receipt_id, user_id=user.id).first()
    if not receipt:
        return jsonify({"error": "Receipt not found."}), 404
    return jsonify(receipt.to_dict()), 200


@app.patch("/api/receipts/<int:receipt_id>")
@jwt_required()
def update_receipt(receipt_id: int) -> tuple[Any, int]:
    user = load_current_user()
    receipt = Receipt.query.filter_by(id=receipt_id, user_id=user.id).first()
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

    normalized_payload = normalize_receipt_payload(merged_data)
    receipt.extracted_json = json.dumps(normalized_payload, ensure_ascii=False)

    sync_receipt_items(receipt, normalized_payload)
    db.session.commit()

    return jsonify({"success": True, "receipt": receipt.to_dict()}), 200


@app.delete("/api/receipts/<int:receipt_id>")
@jwt_required()
def delete_receipt(receipt_id: int) -> tuple[Any, int]:
    user = load_current_user()
    receipt = Receipt.query.filter_by(id=receipt_id, user_id=user.id).first()
    if not receipt:
        return jsonify({"error": "Receipt not found."}), 404

    if receipt.image_path:
        file_path = os.path.join(UPLOAD_FOLDER, receipt.image_path)
        if os.path.exists(file_path):
            try:
                os.remove(file_path)
            except OSError:
                pass

    db.session.delete(receipt)
    db.session.commit()

    return jsonify({"success": True, "deleted_id": receipt_id}), 200


@app.get("/api/receipts/<int:receipt_id>/image")
@jwt_required()
def get_receipt_image(receipt_id: int) -> Response | tuple[Any, int]:
    user = load_current_user()
    receipt = Receipt.query.filter_by(id=receipt_id, user_id=user.id).first()
    if not receipt or not receipt.image_path:
        return jsonify({"error": "Receipt not found."}), 404

    if not os.path.exists(os.path.join(UPLOAD_FOLDER, receipt.image_path)):
        return jsonify({"error": "Image file missing on server."}), 404

    return send_from_directory(UPLOAD_FOLDER, receipt.image_path, mimetype=receipt.mime_type)


# Scalable Items Search & Analytics Endpoints
@app.get("/api/items/months")
@jwt_required()
def get_available_months() -> tuple[Any, int]:
    """Returns available YYYY-MM months for filtering items."""
    user = load_current_user()
    dates = (
        db.session.query(ReceiptItem.receipt_date)
        .filter(ReceiptItem.user_id == user.id, ReceiptItem.receipt_date.isnot(None))
        .distinct()
        .order_by(ReceiptItem.receipt_date.desc())
        .all()
    )

    months_set = set()
    for (d,) in dates:
        if d:
            months_set.add(d.strftime("%Y-%m"))

    months_list = sorted(list(months_set), reverse=True)
    return jsonify({"months": months_list}), 200


@app.get("/api/items/search")
@jwt_required()
def search_items() -> tuple[Any, int]:
    """Scalable database-level search for items across all user receipts with month filtering."""
    user = load_current_user()
    query_str = (request.args.get("q") or "").strip()
    month_filter = (request.args.get("month") or "").strip()

    items_query = db.session.query(ReceiptItem, Receipt.filename, Receipt.extracted_json).join(
        Receipt, ReceiptItem.receipt_id == Receipt.id
    ).filter(ReceiptItem.user_id == user.id)

    if query_str:
        escaped_query = query_str.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        items_query = items_query.filter(ReceiptItem.item_name.ilike(f"%{escaped_query}%", escape="\\"))

    if month_filter and re.match(r"^\d{4}-\d{2}$", month_filter):
        year, month = map(int, month_filter.split("-"))
        start_dt = date(year, month, 1)
        if month == 12:
            end_dt = date(year + 1, 1, 1)
        else:
            end_dt = date(year, month + 1, 1)
        items_query = items_query.filter(
            ReceiptItem.receipt_date >= start_dt,
            ReceiptItem.receipt_date < end_dt,
        )

    results = items_query.order_by(ReceiptItem.receipt_date.desc().nullslast(), ReceiptItem.id.desc()).all()

    aggregated: dict[str, dict[str, Any]] = {}
    total_spent = 0.0

    for item, filename, extracted_json_str in results:
        parsed_json = {}
        try:
            parsed_json = json.loads(extracted_json_str)
        except json.JSONDecodeError:
            pass

        supermarket = parsed_json.get("supermarket_name") or "Unknown Supermarket"
        currency = parsed_json.get("currency") or "EUR"

        item_key = item.item_name.strip()
        price_val = float(item.price_amount) if item.price_amount is not None else None

        if price_val is not None:
            total_spent += price_val

        if item_key not in aggregated:
            aggregated[item_key] = {
                "item_name": item_key,
                "count": 0,
                "total_spent": 0.0,
                "prices": [],
                "currency": currency,
                "instances": [],
            }

        entry = aggregated[item_key]
        entry["count"] += 1

        if price_val is not None:
            entry["total_spent"] += price_val
            entry["prices"].append(price_val)

        entry["instances"].append(
            {
                "id": item.id,
                "receipt_id": item.receipt_id,
                "supermarket": supermarket,
                "currency": currency,
                "price_raw": item.price_raw,
                "price_amount": price_val,
                "date": item.receipt_date.isoformat() if item.receipt_date else None,
            }
        )

    output_items = []
    for item_key, entry in sorted(aggregated.items(), key=lambda x: x[1]["total_spent"], reverse=True):
        prices = entry["prices"]
        min_price = min(prices) if prices else None
        max_price = max(prices) if prices else None
        avg_price = (sum(prices) / len(prices)) if prices else None

        output_items.append(
            {
                "item_name": entry["item_name"],
                "count": entry["count"],
                "total_spent": round(entry["total_spent"], 2),
                "currency": entry["currency"],
                "min_price": round(min_price, 2) if min_price is not None else None,
                "max_price": round(max_price, 2) if max_price is not None else None,
                "avg_price": round(avg_price, 2) if avg_price is not None else None,
                "instances": entry["instances"],
            }
        )

    limit = request.args.get("limit", default=20, type=int) or 20
    limit = max(1, min(limit, 100))
    offset = request.args.get("offset", default=0, type=int) or 0
    offset = max(0, offset)

    total_unique_items = len(output_items)
    paginated_items = output_items[offset : offset + limit]
    has_more = (offset + limit) < total_unique_items
    next_offset = offset + len(paginated_items)

    return (
        jsonify(
            {
                "query": query_str,
                "month": month_filter,
                "total_records": len(results),
                "total_unique_items": total_unique_items,
                "total_spend": round(total_spent, 2),
                "items": paginated_items,
                "has_more": has_more,
                "next_offset": next_offset,
            }
        ),
        200,
    )


@app.get("/api/dashboard/summary")
@jwt_required()
def get_dashboard_summary() -> tuple[Any, int]:
    """Computes total spend, average spend, top stores, and monthly spend breakdown across ALL user receipts."""
    user = load_current_user()
    receipts = Receipt.query.filter_by(user_id=user.id).all()

    total_receipts = len(receipts)
    total_spend = 0.0
    store_totals: dict[str, float] = {}
    monthly_totals: dict[str, float] = {}
    primary_currency = "EUR"

    for r in receipts:
        parsed_data = {}
        try:
            parsed_data = json.loads(r.extracted_json or "{}")
        except Exception:
            pass

        if parsed_data.get("currency") and primary_currency == "EUR":
            primary_currency = parsed_data.get("currency")

        # Calculate amount from parsed_data or items
        total_str = parsed_data.get("total")
        amount = parse_price_amount(str(total_str) if total_str is not None else None)

        if amount is None:
            # Sum from receipt items if total unavailable
            item_sum = sum(
                float(it.price_amount) for it in r.items if it.price_amount is not None
            )
            amount = item_sum if item_sum > 0 else 0.0

        total_spend += amount

        store = (parsed_data.get("supermarket_name") or "Unknown Supermarket").strip() or "Unknown Supermarket"
        store_totals[store] = store_totals.get(store, 0.0) + amount

        trip_date = r.receipt_date or parse_date_string(parsed_data.get("date")) or (r.created_at.date() if r.created_at else None)
        if trip_date:
            month_key = trip_date.strftime("%Y-%m")
            monthly_totals[month_key] = monthly_totals.get(month_key, 0.0) + amount

    average_spend = total_spend / total_receipts if total_receipts > 0 else 0.0

    top_stores = [
        {"name": store, "value": round(val, 2)}
        for store, val in sorted(store_totals.items(), key=lambda x: x[1], reverse=True)[:5]
    ]

    sorted_months = sorted(monthly_totals.items(), key=lambda x: x[0])
    monthly_data = [
        {"month": m, "value": round(v, 2)}
        for m, v in sorted_months[-6:]
    ]

    return jsonify(
        {
            "currency": primary_currency,
            "total_spend": round(total_spend, 2),
            "average_spend": round(average_spend, 2),
            "total_receipts": total_receipts,
            "top_stores": top_stores,
            "monthly_data": monthly_data,
            "monthly_spend_by_month": {m: round(v, 2) for m, v in monthly_totals.items()},
        }
    ), 200


@app.get("/api/dashboard/top-items")
@jwt_required()
def get_top_items() -> tuple[Any, int]:
    """Returns top 5 most purchased items for the authenticated user."""
    user = load_current_user()
    top_query = (
        db.session.query(
            ReceiptItem.item_name,
            db.func.count(ReceiptItem.id).label("purchase_count"),
            db.func.sum(ReceiptItem.price_amount).label("total_spent"),
        )
        .filter(ReceiptItem.user_id == user.id)
        .group_by(ReceiptItem.item_name)
        .order_by(db.desc("purchase_count"), db.desc("total_spent"))
        .limit(5)
        .all()
    )

    top_items = [
        {
            "item_name": item_name,
            "purchase_count": purchase_count,
            "total_spent": round(float(total_spent), 2) if total_spent is not None else 0.0,
        }
        for item_name, purchase_count, total_spent in top_query
    ]

    return jsonify({"top_items": top_items}), 200


if __name__ == "__main__":
    app.run(debug=True)
