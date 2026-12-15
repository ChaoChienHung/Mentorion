from __future__ import annotations

from datetime import timedelta
from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.orm import Session

from ....core.config import settings
from ....core.security import create_access_token, get_password_hash, verify_password
from ....db.dependency import get_db
from ....db.models import User as DBUser
from ....schemas.user import Token, UserCreate, UserResponse, UserUpdate
from ..dependencies import get_current_user_required
from .helpers import _utc_now_iso

router = APIRouter()


@router.post("/auth/register", response_model=UserResponse, status_code=201)
def register_user(payload: UserCreate, db: Session = Depends(get_db)):
    user = db.query(DBUser).filter((DBUser.email == payload.email) | (DBUser.username == payload.username)).first()
    if user:
        raise HTTPException(
            status_code=400,
            detail="A user with this email or username already exists.",
        )

    user = DBUser(
        username=payload.username,
        email=payload.email,
        hashed_password=get_password_hash(payload.password),
        is_active=True,
        created_at=_utc_now_iso(),
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@router.post("/auth/login", response_model=Token)
def login_access_token(
    db: Session = Depends(get_db),
    form_data: OAuth2PasswordRequestForm = Depends(),
):
    user = (
        db.query(DBUser)
        .filter((DBUser.email == form_data.username) | (DBUser.username == form_data.username))
        .first()
    )
    if not user or not verify_password(form_data.password, user.hashed_password):
        raise HTTPException(status_code=400, detail="Incorrect username/email or password")
    if not user.is_active:
        raise HTTPException(status_code=400, detail="Inactive user")

    access_token_expires = timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    return {
        "access_token": create_access_token(user.id, expires_delta=access_token_expires),
        "token_type": "bearer",
    }


@router.post("/auth/test-token", response_model=UserResponse)
def test_token(current_user: DBUser = Depends(get_current_user_required)):
    return current_user


@router.put("/auth/me", response_model=UserResponse)
def update_user(
    payload: UserUpdate,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_required),
):
    if payload.username:
        existing = db.query(DBUser).filter(DBUser.username == payload.username).first()
        if existing and existing.id != current_user.id:
            raise HTTPException(status_code=400, detail="Username already taken")
        current_user.username = payload.username
    if payload.password:
        current_user.hashed_password = get_password_hash(payload.password)
    db.commit()
    db.refresh(current_user)
    return current_user


@router.delete("/auth/me")
def delete_user(
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_required),
):
    db.delete(current_user)
    db.commit()
    return {"success": True}
