import base64
import hashlib
import json
import math
import os
import re
import sys
import unicodedata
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
from sqlalchemy import event, func, desc, text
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
6. IMPORTANT: Always capture all discounts, vouchers, coupons, savings deductions, and bottle deposits (Pfand) that impact the final total as separate line items in the 'items' list with their negative or positive amounts (e.g., {"item": "Rabatt 10%", "price": "-2,70"}, {"item": "Leergut / Pfand", "price": "-0,50"}). The sum of all item prices must match the final receipt 'total'.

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
DEFAULT_MODEL = "qwen/qwen3.8-27b"
JPEG_QUALITY = int(os.getenv("JPEG_QUALITY", "75"))
MAX_IMAGE_DIMENSION = int(os.getenv("MAX_IMAGE_DIMENSION", "800"))
ALLOWED_ORIGIN = (os.getenv("ALLOWED_ORIGIN") or "").strip()
SECRET_KEY = os.getenv("SECRET_KEY") or "default-development-receipt-tracker-secret"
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

from sqlalchemy.engine import Engine

# Performance & Concurrency tuning for SQLite (standard single-file mode, busy timeout, foreign keys)
@event.listens_for(Engine, "connect")
def set_sqlite_pragma(dbapi_connection, connection_record):
    cursor = dbapi_connection.cursor()
    try:
        cursor.execute("PRAGMA journal_mode=DELETE")
        cursor.execute("PRAGMA synchronous=NORMAL")
        cursor.execute("PRAGMA busy_timeout=5000")
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA cache_size=-64000")
    finally:
        cursor.close()

    # SQLite's built-in LOWER/UPPER only handles ASCII (A-Z).
    # Register Python's Unicode/NFC-aware lower and upper to support characters like German umlauts (e.g. Aldi Süd).
    if hasattr(dbapi_connection, "create_function"):
        dbapi_connection.create_function(
            "lower", 1, lambda s: unicodedata.normalize("NFC", str(s)).lower() if s is not None else None
        )
        dbapi_connection.create_function(
            "upper", 1, lambda s: unicodedata.normalize("NFC", str(s)).upper() if s is not None else None
        )

# Apply standard HTTP security headers
@app.after_request
def apply_security_headers(response: Response) -> Response:
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "SAMEORIGIN"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    return response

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
    __table_args__ = (
        db.Index("idx_receipts_user_date_id", "user_id", "receipt_date", "id"),
        db.Index("idx_receipts_user_store", "user_id", "supermarket_name"),
    )

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    filename = db.Column(db.String(255), nullable=False)
    mime_type = db.Column(db.String(100), nullable=False)
    image_path = db.Column(db.String(512), nullable=False)
    extracted_json = db.Column(db.Text, nullable=False)
    model_name = db.Column(db.String(120), nullable=False)
    receipt_date = db.Column(db.Date, nullable=True, index=True)
    supermarket_name = db.Column(db.String(255), nullable=True, index=True)
    total_amount = db.Column(db.Numeric(10, 2), nullable=True, index=True)
    currency = db.Column(db.String(10), nullable=True, default="EUR")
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
            "supermarket_name": self.supermarket_name,
            "total_amount": float(self.total_amount) if self.total_amount is not None else None,
            "currency": self.currency or "EUR",
            "created_at": self.created_at.isoformat(),
            "items": [it.to_dict() for it in self.items],
            "data": parsed,
        }


class ReceiptItem(db.Model):
    __tablename__ = "receipt_items"
    __table_args__ = (
        db.Index("idx_receipt_items_user_date", "user_id", "receipt_date"),
        db.Index("idx_receipt_items_user_name", "user_id", "item_name"),
    )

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
    __table_args__ = (
        db.Index("idx_token_blocklist_created", "created_at"),
    )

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


def ensure_schema_upgrades() -> None:
    """Safely adds missing columns and performance indexes to existing SQLite tables without breaking data."""
    with db.engine.connect() as conn:
        result = conn.execute(text("PRAGMA table_info(receipts)"))
        existing_cols = {row[1] for row in result.fetchall()}

        if "supermarket_name" not in existing_cols:
            conn.execute(text("ALTER TABLE receipts ADD COLUMN supermarket_name VARCHAR(255)"))
        if "total_amount" not in existing_cols:
            conn.execute(text("ALTER TABLE receipts ADD COLUMN total_amount NUMERIC(10, 2)"))
        if "currency" not in existing_cols:
            conn.execute(text("ALTER TABLE receipts ADD COLUMN currency VARCHAR(10) DEFAULT 'EUR'"))

        # Performance indexes for fast lookups & aggregations
        conn.execute(text("CREATE INDEX IF NOT EXISTS idx_receipts_user_date_id ON receipts (user_id, receipt_date, id)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS idx_receipts_supermarket ON receipts (supermarket_name)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS idx_receipts_total ON receipts (total_amount)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS idx_receipt_items_user_date ON receipt_items (user_id, receipt_date)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS idx_receipt_items_user_name ON receipt_items (user_id, item_name)"))
        conn.commit()


def backfill_receipt_metadata() -> None:
    """Populates supermarket_name, total_amount, and currency from extracted_json for existing records."""
    missing_receipts = Receipt.query.filter(
        (Receipt.supermarket_name.is_(None)) | (Receipt.total_amount.is_(None))
    ).all()
    if missing_receipts:
        for r in missing_receipts:
            try:
                data = json.loads(r.extracted_json or "{}")
                if not r.supermarket_name:
                    r.supermarket_name = (data.get("supermarket_name") or "").strip() or None
                if r.total_amount is None:
                    r.total_amount = parse_price_amount(str(data.get("total") or ""))
                if not r.currency:
                    r.currency = (data.get("currency") or "EUR").strip()
            except Exception:
                pass
        db.session.commit()


def reconcile_receipt_item_discrepancies() -> None:
    """Reconciles existing receipts so item line sums match receipt.total_amount."""
    all_receipts = Receipt.query.all()
    for r in all_receipts:
        try:
            data = json.loads(r.extracted_json or "{}")
            sync_receipt_items(r, data)
        except Exception:
            pass
    db.session.commit()


with app.app_context():
    os.makedirs(app.instance_path, exist_ok=True)
    os.makedirs(UPLOAD_FOLDER, exist_ok=True)
    db.create_all()
    try:
        ensure_schema_upgrades()
        backfill_receipt_metadata()
        reconcile_receipt_item_discrepancies()
        cleanup_expired_tokens()
    except Exception as e:
        app.logger.exception("Startup database upgrade/backfill failed: %s", e)
        db.session.rollback()


# Helper Functions
_groq_client: Groq | None = None

def get_groq_client() -> Groq:
    global _groq_client
    api_key = os.getenv("GROQ_API_KEY")
    if not api_key:
        raise RuntimeError("Missing GROQ_API_KEY in environment variables.")
    if _groq_client is None or getattr(_groq_client, "api_key", None) != api_key:
        _groq_client = Groq(api_key=api_key)
    return _groq_client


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
    """Syncs items into receipt_items table for normalized item searching, ensuring item totals reconcile with receipt total."""
    ReceiptItem.query.filter_by(receipt_id=receipt.id).delete()

    parsed_date = parse_date_string(payload_data.get("date"))
    receipt.receipt_date = parsed_date

    items = payload_data.get("items")
    items_sum = 0.0
    has_valid_items = False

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
            if price_amount is not None:
                items_sum += price_amount
                has_valid_items = True

            db_item = ReceiptItem(
                receipt_id=receipt.id,
                user_id=receipt.user_id,
                item_name=name,
                price_raw=price_raw_str,
                price_amount=price_amount,
                receipt_date=parsed_date,
            )
            db.session.add(db_item)

    # Automatically reconcile any discrepancy between line items and receipt total_amount (e.g. store discounts or extra fees)
    if has_valid_items and receipt.total_amount is not None:
        diff = round(float(receipt.total_amount) - items_sum, 2)
        if abs(diff) >= 0.01:
            adjustment_name = "Discount / Rabatt" if diff < 0 else "Tax / Extra Fees"
            db_item = ReceiptItem(
                receipt_id=receipt.id,
                user_id=receipt.user_id,
                item_name=adjustment_name,
                price_raw=f"{diff:+.2f}",
                price_amount=diff,
                receipt_date=parsed_date,
            )
            db.session.add(db_item)


# Authentication Helpers
def safe_get_csrf_token(encoded_token: str) -> str | None:
    try:
        return get_csrf_token(encoded_token)
    except (KeyError, Exception):
        return None

def load_current_user() -> User:
    """Load the authenticated user from the JWT identity. Must be called inside a @jwt_required() route."""
    user_id = get_jwt_identity()
    if not user_id:
        raise ValueError("No user identity found")
    user = db.session.get(User, int(user_id))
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
        user = db.session.get(User, int(user_id))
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
    csrf_token = safe_get_csrf_token(access_token)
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
    csrf_token = safe_get_csrf_token(access_token)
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
    try:
        cleanup_expired_tokens()
    except Exception:
        db.session.rollback()
    response = jsonify({"success": True})
    unset_jwt_cookies(response)
    return response, 200


@app.post("/api/auth/refresh")
@jwt_required(refresh=True)
def refresh_token() -> tuple[Any, int]:
    """Issue a new access token using the refresh token cookie."""
    user_id = get_jwt_identity()
    new_access_token = create_access_token(identity=str(user_id))
    csrf_token = safe_get_csrf_token(new_access_token)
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

        extracted_store_raw = (extracted.get("supermarket_name") or "").strip()
        extracted_store = unicodedata.normalize("NFC", extracted_store_raw) if extracted_store_raw else None
        extracted_total_str = (extracted.get("total") or "").strip()
        extracted_total_amount = parse_price_amount(extracted_total_str)
        extracted_date_str = (extracted.get("date") or "").strip()
        parsed_date = parse_date_string(extracted_date_str)
        extracted_currency = (extracted.get("currency") or "EUR").strip()

        force_save = (request.args.get("force") == "true") or (request.form.get("force") == "true")

        if not force_save and extracted_store and (extracted_total_amount is not None):
            dup_query = Receipt.query.filter_by(
                user_id=user.id,
                supermarket_name=extracted_store,
                total_amount=extracted_total_amount,
            )
            if parsed_date:
                dup_query = dup_query.filter_by(receipt_date=parsed_date)

            dup_receipt = dup_query.order_by(Receipt.id.desc()).first()
            if dup_receipt:
                return (
                    jsonify(
                        {
                            "error": f"Duplicate receipt detected for {extracted.get('supermarket_name')} ({extracted.get('total')}).",
                            "is_duplicate": True,
                            "existing_receipt_id": dup_receipt.id,
                            "data": extracted,
                        }
                    ),
                    409,
                )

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
        receipt.receipt_date = parsed_date
        receipt.supermarket_name = extracted_store
        receipt.total_amount = extracted_total_amount
        receipt.currency = extracted_currency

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
    limit = max(1, min(limit, 500))
    offset = request.args.get("offset", default=0, type=int) or 0
    offset = max(0, offset)
    sort_by = request.args.get("sort", default="date_desc", type=str)
    store_raw = (request.args.get("store") or "").strip()
    store_filter = unicodedata.normalize("NFC", store_raw) if store_raw else ""

    base_query = Receipt.query.filter_by(user_id=user.id)

    if store_filter:
        base_query = base_query.filter(func.lower(Receipt.supermarket_name) == store_filter.lower())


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
                "store": store_filter,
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
    raw_store = (normalized_payload.get("supermarket_name") or "").strip()
    receipt.supermarket_name = unicodedata.normalize("NFC", raw_store) if raw_store else None
    receipt.total_amount = parse_price_amount(str(normalized_payload.get("total") or ""))
    receipt.currency = (normalized_payload.get("currency") or "EUR").strip()
    receipt.receipt_date = parse_date_string(normalized_payload.get("date"))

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

    response = send_from_directory(UPLOAD_FOLDER, receipt.image_path, mimetype=receipt.mime_type)
    response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    return response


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


@app.get("/api/items/stores")
@jwt_required()
def get_available_stores() -> tuple[Any, int]:
    """Returns available store/supermarket names for filtering items."""
    user = load_current_user()
    stores = (
        db.session.query(Receipt.supermarket_name)
        .filter(
            Receipt.user_id == user.id,
            Receipt.supermarket_name.isnot(None),
            Receipt.supermarket_name != "",
        )
        .distinct()
        .order_by(Receipt.supermarket_name.asc())
        .all()
    )

    seen = set()
    store_list = []
    for (s,) in stores:
        if s and s.strip():
            clean_store = unicodedata.normalize("NFC", s.strip())
            key = clean_store.lower()
            if key not in seen:
                seen.add(key)
                store_list.append(clean_store)

    store_list.sort(key=lambda x: x.lower())
    return jsonify({"stores": store_list}), 200


@app.get("/api/items/search")
@jwt_required()
def search_items() -> tuple[Any, int]:
    """Scalable database-level search for items across all user receipts with month and store filtering."""
    user = load_current_user()
    query_str = (request.args.get("q") or "").strip()
    month_filter = (request.args.get("month") or "").strip()
    store_raw = (request.args.get("store") or "").strip()
    store_filter = unicodedata.normalize("NFC", store_raw) if store_raw else ""

    limit = request.args.get("limit", default=20, type=int) or 20
    limit = max(1, min(limit, 100))
    offset = request.args.get("offset", default=0, type=int) or 0
    offset = max(0, offset)

    # Base filter conditions on ReceiptItem
    item_filters = [ReceiptItem.user_id == user.id]

    if query_str:
        escaped_query = query_str.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        item_filters.append(ReceiptItem.item_name.ilike(f"%{escaped_query}%", escape="\\"))

    start_dt = None
    end_dt = None
    if month_filter and re.match(r"^\d{4}-\d{2}$", month_filter):
        year, month = map(int, month_filter.split("-"))
        start_dt = date(year, month, 1)
        if month == 12:
            end_dt = date(year + 1, 1, 1)
        else:
            end_dt = date(year, month + 1, 1)
        item_filters.append(ReceiptItem.receipt_date >= start_dt)
        item_filters.append(ReceiptItem.receipt_date < end_dt)

    # Overall totals for the active filter
    if not query_str:
        # When viewing all items (not filtering by name), total spend is bound directly to receipts source of truth
        receipt_tot_query = db.session.query(
            func.coalesce(func.sum(Receipt.total_amount), 0.0)
        ).filter(Receipt.user_id == user.id)
        if start_dt and end_dt:
            receipt_tot_query = receipt_tot_query.filter(
                Receipt.receipt_date >= start_dt,
                Receipt.receipt_date < end_dt,
            )
        if store_filter:
            receipt_tot_query = receipt_tot_query.filter(
                func.lower(Receipt.supermarket_name) == store_filter.lower()
            )
        total_spent = float(receipt_tot_query.scalar() or 0.0)

        records_query = db.session.query(func.count(ReceiptItem.id)).filter(*item_filters)
        if store_filter:
            records_query = records_query.join(Receipt, ReceiptItem.receipt_id == Receipt.id).filter(
                func.lower(Receipt.supermarket_name) == store_filter.lower()
            )
        total_records = records_query.scalar() or 0
    else:
        stats_query = db.session.query(
            func.count(ReceiptItem.id).label("total_records"),
            func.coalesce(func.sum(ReceiptItem.price_amount), 0.0).label("total_spend"),
        ).filter(*item_filters)
        if store_filter:
            stats_query = stats_query.join(Receipt, ReceiptItem.receipt_id == Receipt.id).filter(
                func.lower(Receipt.supermarket_name) == store_filter.lower()
            )
        stats_row = stats_query.one()
        total_records = stats_row.total_records or 0
        total_spent = float(stats_row.total_spend or 0.0)

    # Aggregated items grouped by item_name
    agg_query = db.session.query(
        ReceiptItem.item_name,
        func.count(ReceiptItem.id).label("count"),
        func.coalesce(func.sum(ReceiptItem.price_amount), 0.0).label("total_spent"),
        func.min(ReceiptItem.price_amount).label("min_price"),
        func.max(ReceiptItem.price_amount).label("max_price"),
        func.avg(ReceiptItem.price_amount).label("avg_price"),
    ).filter(*item_filters)

    if store_filter:
        agg_query = agg_query.join(Receipt, ReceiptItem.receipt_id == Receipt.id).filter(
            func.lower(Receipt.supermarket_name) == store_filter.lower()
        )

    agg_query = agg_query.group_by(ReceiptItem.item_name)

    # Total unique items matching filter
    uniq_query = db.session.query(func.count(func.distinct(ReceiptItem.item_name))).filter(*item_filters)
    if store_filter:
        uniq_query = uniq_query.join(Receipt, ReceiptItem.receipt_id == Receipt.id).filter(
            func.lower(Receipt.supermarket_name) == store_filter.lower()
        )
    total_unique_items = uniq_query.scalar() or 0

    # Database-level pagination
    paginated_rows = (
        agg_query.order_by(desc("total_spent"), ReceiptItem.item_name.asc())
        .offset(offset)
        .limit(limit)
        .all()
    )

    paged_names = [row.item_name for row in paginated_rows]
    instances_by_name: dict[str, list[dict[str, Any]]] = {name: [] for name in paged_names}

    if paged_names:
        inst_filters = [
            ReceiptItem.user_id == user.id,
            ReceiptItem.item_name.in_(paged_names),
        ]
        if start_dt and end_dt:
            inst_filters.append(ReceiptItem.receipt_date >= start_dt)
            inst_filters.append(ReceiptItem.receipt_date < end_dt)
        if store_filter:
            inst_filters.append(func.lower(Receipt.supermarket_name) == store_filter.lower())

        inst_query = (
            db.session.query(
                ReceiptItem,
                func.coalesce(Receipt.supermarket_name, "Unknown Supermarket").label("supermarket"),
                func.coalesce(Receipt.currency, "EUR").label("currency"),
            )
            .join(Receipt, ReceiptItem.receipt_id == Receipt.id)
            .filter(*inst_filters)
            .order_by(ReceiptItem.receipt_date.desc().nullslast(), ReceiptItem.id.desc())
        )

        for it, store, curr in inst_query.all():
            if it.item_name in instances_by_name:
                instances_by_name[it.item_name].append(
                    {
                        "id": it.id,
                        "receipt_id": it.receipt_id,
                        "supermarket": store,
                        "currency": curr,
                        "price_raw": it.price_raw,
                        "price_amount": float(it.price_amount) if it.price_amount is not None else None,
                        "date": it.receipt_date.isoformat() if it.receipt_date else None,
                    }
                )

    output_items = []
    for row in paginated_rows:
        min_price = float(row.min_price) if row.min_price is not None else None
        max_price = float(row.max_price) if row.max_price is not None else None
        avg_price = float(row.avg_price) if row.avg_price is not None else None
        item_instances = instances_by_name.get(row.item_name, [])
        currency = item_instances[0]["currency"] if item_instances else "EUR"

        output_items.append(
            {
                "item_name": row.item_name,
                "count": row.count,
                "total_spent": round(float(row.total_spent), 2),
                "currency": currency,
                "min_price": round(min_price, 2) if min_price is not None else None,
                "max_price": round(max_price, 2) if max_price is not None else None,
                "avg_price": round(avg_price, 2) if avg_price is not None else None,
                "instances": item_instances,
            }
        )

    has_more = (offset + limit) < total_unique_items
    next_offset = offset + len(output_items)

    return (
        jsonify(
            {
                "query": query_str,
                "month": month_filter,
                "store": store_filter,
                "total_records": total_records,
                "total_unique_items": total_unique_items,
                "total_spend": round(total_spent, 2),
                "items": output_items,
                "has_more": has_more,
                "next_offset": next_offset,
            }
        ),
        200,
    )


@app.get("/api/dashboard/summary")
@jwt_required()
def get_dashboard_summary() -> tuple[Any, int]:
    """Computes total spend, average spend, top stores, and monthly spend breakdown across ALL user receipts using native SQL aggregations."""
    user = load_current_user()

    # 1. Total spend, avg spend, total receipts
    summary_row = (
        db.session.query(
            func.count(Receipt.id).label("total_receipts"),
            func.coalesce(func.sum(Receipt.total_amount), 0.0).label("total_spend"),
            func.coalesce(func.avg(Receipt.total_amount), 0.0).label("avg_spend"),
        )
        .filter(Receipt.user_id == user.id)
        .one()
    )

    total_receipts = summary_row.total_receipts or 0
    total_spend = float(summary_row.total_spend or 0.0)
    average_spend = float(summary_row.avg_spend or 0.0)

    # 2. Primary currency
    first_currency = (
        db.session.query(Receipt.currency)
        .filter(Receipt.user_id == user.id, Receipt.currency.isnot(None))
        .first()
    )
    primary_currency = first_currency[0] if first_currency and first_currency[0] else "EUR"

    # 3. Top stores
    top_stores_query = (
        db.session.query(
            func.coalesce(Receipt.supermarket_name, "Unknown Supermarket").label("store_name"),
            func.sum(Receipt.total_amount).label("store_spend"),
        )
        .filter(Receipt.user_id == user.id)
        .group_by("store_name")
        .order_by(desc("store_spend"))
        .limit(5)
        .all()
    )

    top_stores = [
        {"name": store, "value": round(float(val or 0.0), 2)}
        for store, val in top_stores_query
    ]

    # 4. Monthly spend totals
    month_col = func.strftime("%Y-%m", Receipt.receipt_date)
    monthly_query = (
        db.session.query(
            month_col.label("month_str"),
            func.sum(Receipt.total_amount).label("month_spend"),
        )
        .filter(Receipt.user_id == user.id, Receipt.receipt_date.isnot(None))
        .group_by("month_str")
        .order_by("month_str")
        .all()
    )

    monthly_totals = {
        m: round(float(v or 0.0), 2)
        for m, v in monthly_query if m
    }

    sorted_months = sorted(monthly_totals.items(), key=lambda x: x[0])
    monthly_data = [
        {"month": m, "value": v}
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
            "monthly_spend_by_month": monthly_totals,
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
