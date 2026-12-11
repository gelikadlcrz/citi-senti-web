"""Administrator-only account provisioning using the existing admin_users table."""
import os
from contextlib import contextmanager
from datetime import datetime
from typing import Annotated

import psycopg
from psycopg.rows import dict_row
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, StringConstraints, field_validator

from app.routers.admin_auth import AdminAuthRoute, admin, database, no_cache, passwords, same_site

router = APIRouter(prefix='/api/v1/admin/accounts', tags=['Admin accounts'], route_class=AdminAuthRoute)


class AccountCreate(BaseModel):
    model_config = ConfigDict(extra='forbid')
    username: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=100,
                                               pattern=r'^[A-Za-z0-9_.-]+$')]
    full_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    password: Annotated[str, StringConstraints(min_length=12, max_length=256)]

    @field_validator('password', 'full_name')
    @classmethod
    def nonblank(cls, value: str) -> str:
        if not value.strip() or '\x00' in value:
            raise ValueError('Enter a nonblank value.')
        return value


class Account(BaseModel):
    user_id: int
    username: str
    full_name: str
    is_active: bool
    created_at: datetime


class AccountPage(BaseModel):
    accounts: list[Account]
    has_more: bool


FIELDS = 'user_id, username, full_name, is_active, created_at'
PAGE_SIZE = 25


@contextmanager
def account_database():
    url = os.getenv('DATABASE_URL')
    if not url:
        raise HTTPException(503, 'Database is not configured.')
    try:
        with psycopg.connect(url, connect_timeout=10, row_factory=dict_row) as conn:
            conn.execute("SET LOCAL statement_timeout = '15s'")
            conn.execute("SET LOCAL lock_timeout = '5s'")
            yield conn
    except psycopg.Error:
        raise HTTPException(503, 'Administrator database is unavailable.') from None


@router.get('', response_model=AccountPage)
def list_accounts(response: Response, offset: int = Query(0, ge=0), user=Depends(admin)):
    no_cache(response)
    with database() as conn:
        rows = conn.execute(f'SELECT {FIELDS} FROM public.admin_users ORDER BY user_id DESC LIMIT %s OFFSET %s',
                            (PAGE_SIZE + 1, offset)).fetchall()
    return {'accounts': rows[:PAGE_SIZE], 'has_more': len(rows) > PAGE_SIZE}


@router.post('', status_code=201, response_model=Account, dependencies=[Depends(same_site)])
def create_account(body: AccountCreate, response: Response, user=Depends(admin)):
    no_cache(response)
    # Argon2 is the first configured hasher; existing bcrypt logins remain supported.
    password_hash = passwords.hash(body.password)
    with account_database() as conn:
        # Check active creator again inside the write transaction. A concurrent
        # deactivation must serialize with the creation request.
        creator = conn.execute('SELECT user_id FROM public.admin_users WHERE user_id=%s AND is_active FOR SHARE',
                               (user['user_id'],)).fetchone()
        if not creator:
            raise HTTPException(401, 'Sign in required.')
        row = conn.execute(f'''INSERT INTO public.admin_users (username, full_name, password_hash)
            VALUES (%s, %s, %s) ON CONFLICT (username) DO NOTHING RETURNING {FIELDS}''',
                           (body.username, body.full_name, password_hash)).fetchone()
        if row is None:
            raise HTTPException(409, 'That username is already in use.')
    return row
