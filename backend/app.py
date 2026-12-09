"""
AgentVault Backend Server (FastAPI + SQLite)
Provides authentication, user management, and persistent activity logging with on-chain evidence provenance.
"""

from fastapi import FastAPI, HTTPException, Depends, Header
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, field_validator
from typing import Optional, List, Dict, Any
import json
import os
import time
import re

from .db import get_db, init_db
from .auth import hash_password, verify_password, create_access_token, decode_access_token
from detector.rules import AnomalyDetector

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEPLOYMENTS_PATH = os.path.join(REPO_ROOT, "deployments.json")


def load_deployments() -> Dict[str, Any]:
    """Loads root deployments.json metadata if present; returns empty dict otherwise."""
    if os.path.exists(DEPLOYMENTS_PATH):
        try:
            with open(DEPLOYMENTS_PATH, "r", encoding="utf-8") as f:
                data = json.load(f)
                if isinstance(data, dict):
                    return data
        except (OSError, json.JSONDecodeError):
            pass
    return {}


def get_default_vault_address() -> str:
    """Returns deployed vault address from deployments.json, or '' if undeployed."""
    return str(load_deployments().get("vault") or "")


def get_default_owner_address() -> str:
    """Returns deployed owner address from deployments.json, or '' if undeployed."""
    return str(load_deployments().get("owner") or "")


def get_default_chain_id() -> int:
    """Returns configured chainId from deployments.json, defaulting to Aevum Testnet (44005)."""
    try:
        return int(load_deployments().get("chainId") or 44005)
    except (TypeError, ValueError):
        return 44005

# Initialize database on startup
init_db()
anomaly_detector = AnomalyDetector()

app = FastAPI(
    title="AgentVault API",
    description="Backend API for AgentVault AI Wallet Authentication, Policy State & Activity Persistence",
    version="1.0.0",
)

# P1 FIX (Issue 7): Restrict CORS to explicit trusted origins (no wildcard with credentials)
ALLOWED_ORIGINS = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)


# -----------------------------------------------------------------------------
# Request & Response Schemas
# -----------------------------------------------------------------------------
class SignupRequest(BaseModel):
    email: str
    username: str
    password: str
    wallet_address: Optional[str] = None
    role: Optional[str] = "owner"
    
    @field_validator('role')
    @classmethod
    def validate_role(cls, v: Optional[str]) -> str:
        allowed_roles = {"owner", "agent", "viewer"}
        if v and v not in allowed_roles:
            raise ValueError(f"Role must be one of: {', '.join(allowed_roles)}")
        return v or "owner"


class LoginRequest(BaseModel):
    email: str
    password: str


class ActivityCreateRequest(BaseModel):
    vault_address: str
    sender: str
    destination: str
    amount_eth: float
    status: str
    reason_code: Optional[str] = None
    details: Optional[str] = None
    tx_hash: Optional[str] = None
    block_number: Optional[int] = None
    chain_id: Optional[int] = None
    is_on_chain: Optional[int] = 0
    event_name: Optional[str] = None


class AlertCreateRequest(BaseModel):
    vault_address: str
    type: str
    title: str
    details: str


class PolicyUpdateRequest(BaseModel):
    vault_address: Optional[str] = None
    per_tx_cap_eth: float
    daily_cap_eth: float
    tx_hash: Optional[str] = None
    is_on_chain: Optional[int] = 0
    chain_id: Optional[int] = None


class DetectorEvaluateRequest(BaseModel):
    sender: str = ""
    dest: str = ""
    amount_tusd8: float = 0.0
    success: bool = True
    reason: Optional[str] = ""
    reset: Optional[bool] = False


def validate_email_format(email: str) -> bool:
    return bool(re.match(r"^[^@]+@[^@]+\.[^@]+$", email))


# -----------------------------------------------------------------------------
# Dependency: Authenticated User (P1 FIX Issue 6)
# -----------------------------------------------------------------------------
def get_current_user(authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authentication required: Bearer token missing")

    token = authorization.split(" ")[1]
    payload = decode_access_token(token)
    if not payload:
        raise HTTPException(status_code=401, detail="Token is expired or invalid")

    try:
        user_id = int(payload["sub"])
    except (KeyError, TypeError, ValueError):
        raise HTTPException(status_code=401, detail="Token payload invalid")

    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT id, email, username, wallet_address, role, created_at FROM users WHERE id = ?", (user_id,))
    row = cursor.fetchone()
    conn.close()

    if not row:
        raise HTTPException(status_code=404, detail="User account not found")

    return dict(row)


# Optional user for public feeds with degraded permissions
def get_optional_user(authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        return None
    token = authorization.split(" ")[1]
    payload = decode_access_token(token)
    if not payload:
        return None
    try:
        user_id = int(payload["sub"])
    except (KeyError, TypeError, ValueError):
        return None
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT id, email, username, wallet_address, role, created_at FROM users WHERE id = ?", (user_id,))
    row = cursor.fetchone()
    conn.close()
    return dict(row) if row else None


# -----------------------------------------------------------------------------
# Auth Endpoints
# -----------------------------------------------------------------------------
@app.post("/api/auth/signup")
def signup(req: SignupRequest):
    if not validate_email_format(req.email):
        raise HTTPException(status_code=400, detail="Invalid email format")
    if len(req.password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters")

    conn = get_db()
    cursor = conn.cursor()

    clean_email = req.email.lower().strip()
    cursor.execute("SELECT id FROM users WHERE email = ?", (clean_email,))
    if cursor.fetchone():
        conn.close()
        raise HTTPException(status_code=400, detail="An account with this email already exists")

    hashed_pw = hash_password(req.password)
    cursor.execute("""
    INSERT INTO users (email, username, password_hash, wallet_address, role)
    VALUES (?, ?, ?, ?, ?)
    """, (clean_email, req.username.strip(), hashed_pw, req.wallet_address, req.role or "owner"))
    conn.commit()
    user_id = cursor.lastrowid
    conn.close()

    token = create_access_token(user_id, clean_email, req.role or "owner")

    return {
        "success": True,
        "token": token,
        "user": {
            "id": user_id,
            "email": clean_email,
            "username": req.username.strip(),
            "wallet_address": req.wallet_address,
            "role": req.role or "owner",
        },
    }


@app.post("/api/auth/login")
def login(req: LoginRequest):
    conn = get_db()
    cursor = conn.cursor()

    clean_email = req.email.lower().strip()
    cursor.execute("SELECT id, email, username, password_hash, wallet_address, role FROM users WHERE email = ?", (clean_email,))
    row = cursor.fetchone()
    conn.close()

    if not row or not verify_password(req.password, row["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password")

    token = create_access_token(row["id"], row["email"], row["role"])

    return {
        "success": True,
        "token": token,
        "user": {
            "id": row["id"],
            "email": row["email"],
            "username": row["username"],
            "wallet_address": row["wallet_address"],
            "role": row["role"],
        },
    }


@app.get("/api/auth/me")
def me(current_user: dict = Depends(get_current_user)):
    return {"success": True, "user": current_user}


# -----------------------------------------------------------------------------
# Activity & Alert Database Endpoints (P1 FIX Issue 6 & 15)
# -----------------------------------------------------------------------------
@app.get("/api/activity")
def get_activities(limit: int = 50, user: Optional[dict] = Depends(get_optional_user)):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("""
    SELECT id, vault_address, sender, destination, amount_eth, status, reason_code, details,
           tx_hash, block_number, chain_id, is_on_chain, event_name, timestamp
    FROM activity_logs
    ORDER BY id DESC
    LIMIT ?
    """, (limit,))
    rows = cursor.fetchall()
    conn.close()

    return {"success": True, "activities": [dict(r) for r in rows]}


@app.post("/api/activity")
def create_activity(req: ActivityCreateRequest, current_user: dict = Depends(get_current_user)):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("""
    INSERT INTO activity_logs (
        vault_address, sender, destination, amount_eth, status, reason_code, details,
        tx_hash, block_number, chain_id, is_on_chain, event_name
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (
        req.vault_address,
        req.sender,
        req.destination,
        req.amount_eth,
        req.status,
        req.reason_code,
        req.details,
        req.tx_hash,
        req.block_number,
        req.chain_id if req.chain_id is not None else get_default_chain_id(),
        req.is_on_chain or 0,
        req.event_name,
    ))
    conn.commit()
    new_id = cursor.lastrowid
    conn.close()

    return {"success": True, "id": new_id}


@app.get("/api/alerts")
def get_alerts(current_user: dict = Depends(get_current_user)):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("""
    SELECT id, vault_address, type, title, details, resolved, timestamp
    FROM security_alerts
    ORDER BY id DESC
    """)
    rows = cursor.fetchall()
    conn.close()

    return {"success": True, "alerts": [dict(r) for r in rows]}


@app.post("/api/alerts")
def create_alert(req: AlertCreateRequest, current_user: dict = Depends(get_current_user)):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("""
    INSERT INTO security_alerts (vault_address, type, title, details)
    VALUES (?, ?, ?, ?)
    """, (req.vault_address, req.type, req.title, req.details))
    conn.commit()
    new_id = cursor.lastrowid
    conn.close()

    return {"success": True, "id": new_id}


# -----------------------------------------------------------------------------
# Policy Management Endpoints
# -----------------------------------------------------------------------------
@app.get("/api/policy")
def get_policy(vault_address: Optional[str] = None, user: Optional[dict] = Depends(get_optional_user)):
    resolved_vault = vault_address if vault_address is not None else get_default_vault_address()
    default_owner = get_default_owner_address()

    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("""
    SELECT vault_address, owner_address, status, per_tx_cap_eth, daily_cap_eth, created_at
    FROM vaults
    WHERE vault_address = ?
    """, (resolved_vault,))
    row = cursor.fetchone()
    if not row:
        if resolved_vault:
            cursor.execute("""
            INSERT INTO vaults (vault_address, owner_address, status, per_tx_cap_eth, daily_cap_eth)
            VALUES (?, ?, 'ACTIVE', 0.1, 0.3)
            """, (resolved_vault, default_owner))
            conn.commit()
        conn.close()
        return {
            "success": True,
            "vault_address": resolved_vault,
            "owner_address": default_owner,
            "status": "ACTIVE",
            "per_tx_cap_eth": 0.1,
            "daily_cap_eth": 0.3,
        }
    conn.close()
    return {
        "success": True,
        "vault_address": row["vault_address"],
        "owner_address": row["owner_address"],
        "status": row["status"],
        "per_tx_cap_eth": row["per_tx_cap_eth"],
        "daily_cap_eth": row["daily_cap_eth"],
    }


@app.post("/api/policy")
def update_policy(req: PolicyUpdateRequest, current_user: dict = Depends(get_current_user)):
    if req.per_tx_cap_eth > req.daily_cap_eth:
        raise HTTPException(status_code=400, detail="perTxCap cannot exceed dailyCap")

    resolved_vault = req.vault_address if req.vault_address is not None else get_default_vault_address()
    default_owner = get_default_owner_address()
    resolved_chain_id = req.chain_id or get_default_chain_id()

    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT id FROM vaults WHERE vault_address = ?", (resolved_vault,))
    exists = cursor.fetchone()
    if exists:
        cursor.execute("""
        UPDATE vaults
        SET per_tx_cap_eth = ?, daily_cap_eth = ?
        WHERE vault_address = ?
        """, (req.per_tx_cap_eth, req.daily_cap_eth, resolved_vault))
    else:
        cursor.execute("""
        INSERT INTO vaults (vault_address, owner_address, status, per_tx_cap_eth, daily_cap_eth)
        VALUES (?, ?, 'ACTIVE', ?, ?)
        """, (resolved_vault, default_owner, req.per_tx_cap_eth, req.daily_cap_eth))

    cursor.execute("""
    INSERT INTO activity_logs (
        vault_address, sender, destination, amount_eth, status, reason_code, details,
        tx_hash, chain_id, is_on_chain, event_name
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (
        resolved_vault,
        current_user.get("email") if current_user else "VaultOwner",
        resolved_vault,
        0.0,
        "ALLOWED",
        "POLICY_UPDATED",
        f"tUSD8 policy limits updated: perTxCap=${req.per_tx_cap_eth:.2f} tUSD8, dailyCap=${req.daily_cap_eth:.2f} tUSD8",
        req.tx_hash,
        resolved_chain_id,
        req.is_on_chain or 0,
        "PolicyUpdated"
    ))

    conn.commit()
    conn.close()

    return {
        "success": True,
        "vault_address": resolved_vault,
        "per_tx_cap_eth": req.per_tx_cap_eth,
        "daily_cap_eth": req.daily_cap_eth,
        "message": "Policy successfully updated and persisted in SQLite database."
    }


@app.get("/api/detector/status")
def detector_status():
    return {
        "success": True,
        "consecutive_rejections": anomaly_detector.consecutive_rejections,
        "recent_window_count": len(anomaly_detector.recent_request_timestamps),
        "max_rejections_threshold": anomaly_detector.max_rejections_threshold,
        "burst_rate_limit": anomaly_detector.burst_rate_limit,
        "burst_window_seconds": anomaly_detector.burst_window_seconds,
        "history_count": len(anomaly_detector.history),
    }


@app.post("/api/detector/evaluate")
def detector_evaluate(req: DetectorEvaluateRequest, current_user: dict = Depends(get_current_user)):
    if req.reset:
        anomaly_detector.reset()
        return {
            "success": True,
            "should_freeze": False,
            "freeze_reason": "",
            "consecutive_rejections": 0,
            "recent_window_count": 0,
        }

    should_freeze, freeze_reason = anomaly_detector.record_attempt(
        tx_hash="",
        sender=req.sender,
        dest=req.dest,
        value_wei=int(max(0.0, req.amount_tusd8) * 1_000_000),
        success=req.success,
        reason=req.reason or "",
    )
    return {
        "success": True,
        "should_freeze": should_freeze,
        "freeze_reason": freeze_reason,
        "consecutive_rejections": anomaly_detector.consecutive_rejections,
        "recent_window_count": len(anomaly_detector.recent_request_timestamps),
    }


@app.get("/api/health")
def health():
    return {
        "status": "healthy",
        "service": "AgentVault Backend",
        "database": "SQLite connected",
        "timestamp": int(time.time()),
    }
