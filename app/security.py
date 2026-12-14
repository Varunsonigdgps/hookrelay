"""HMAC signing and verification, plus the admin API-key check."""
import hashlib
import hmac
import secrets

from fastapi import Header, HTTPException

from .config import settings


def new_secret() -> str:
    return secrets.token_hex(24)


def sign(secret: str, message: bytes) -> str:
    return "sha256=" + hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()


def verify(secret: str, message: bytes, signature: str | None) -> bool:
    """Constant-time comparison, so the check does not leak how many characters matched."""
    if not signature:
        return False
    return hmac.compare_digest(sign(secret, message), signature.strip())


def outgoing_signature(secret: str, timestamp: int, body: bytes) -> str:
    """Signature we attach to deliveries. Including the timestamp lets receivers reject replayed requests."""
    return sign(secret, f"{timestamp}.".encode() + body)


def require_admin(x_api_key: str | None = Header(default=None)) -> None:
    if not x_api_key or not hmac.compare_digest(x_api_key, settings.admin_api_key):
        raise HTTPException(status_code=401, detail="invalid or missing X-API-Key")
