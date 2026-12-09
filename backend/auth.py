"""
AgentVault Authentication Utilities
Password hashing with bcrypt and JWT session token issuance.
"""

import os
import secrets
import time
import hmac
import hashlib
import base64
import json
from typing import Optional, Dict, Any
import bcrypt

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

try:
    import jwt as _pyjwt
    _HAS_PYJWT = hasattr(_pyjwt, "encode") and hasattr(_pyjwt, "decode")
except ImportError:
    _pyjwt = None
    _HAS_PYJWT = False

# P1 FIX (Issue 8): Generate high-entropy persistent secret if not provided in environment
DEFAULT_KEY_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".jwt_secret")

def get_jwt_secret() -> str:
    env_secret = os.environ.get("AGENTVAULT_JWT_SECRET")
    if env_secret and len(env_secret) >= 32:
        return env_secret
    if os.path.exists(DEFAULT_KEY_FILE):
        with open(DEFAULT_KEY_FILE, "r") as f:
            return f.read().strip()
    generated = secrets.token_hex(32)
    with open(DEFAULT_KEY_FILE, "w") as f:
        f.write(generated)
    return generated

JWT_SECRET = get_jwt_secret()
JWT_ALGORITHM = "HS256"
JWT_EXPIRATION_SECONDS = 7 * 24 * 3600  # 7 days


def hash_password(password: str) -> str:
    """Hashes a plaintext password using bcrypt with salt."""
    salt = bcrypt.gensalt(rounds=12)
    hashed = bcrypt.hashpw(password.encode("utf-8"), salt)
    return hashed.decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verifies a plaintext password against a stored bcrypt hash."""
    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), hashed_password.encode("utf-8"))
    except Exception:
        return False


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def create_access_token(user_id: int, email: str, role: str) -> str:
    """Generates a signed JWT access token for user sessions."""
    payload = {
        "sub": str(user_id),
        "email": email,
        "role": role,
        "iat": int(time.time()),
        "exp": int(time.time()) + JWT_EXPIRATION_SECONDS,
    }
    if _HAS_PYJWT:
        token = _pyjwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)
        return token.decode("utf-8") if isinstance(token, bytes) else token

    header_b64 = _b64url_encode(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode("utf-8"))
    payload_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    sig = hmac.new(JWT_SECRET.encode("utf-8"), signing_input, hashlib.sha256).digest()
    return f"{header_b64}.{payload_b64}.{_b64url_encode(sig)}"


def decode_access_token(token: str) -> Optional[Dict[str, Any]]:
    """Decodes and validates a JWT token."""
    try:
        if _HAS_PYJWT:
            return _pyjwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])

        parts = token.split(".")
        if len(parts) != 3:
            return None
        header_b64, payload_b64, sig_b64 = parts
        header = json.loads(_b64url_decode(header_b64).decode("utf-8"))
        if header.get("alg") != JWT_ALGORITHM:
            return None

        signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
        expected_sig = hmac.new(JWT_SECRET.encode("utf-8"), signing_input, hashlib.sha256).digest()
        actual_sig = _b64url_decode(sig_b64)
        if not hmac.compare_digest(expected_sig, actual_sig):
            return None

        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        exp = payload.get("exp")
        if exp is None or time.time() >= float(exp):
            return None
        return payload
    except Exception:
        return None
