"""Shared administrator authentication and session dependencies."""
import secrets
from threading import Lock
import os
import time
from contextlib import contextmanager
from pathlib import Path

import psycopg
from psycopg.rows import dict_row
from dotenv import load_dotenv
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from urllib.parse import urlsplit
from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher
from pwdlib.hashers.bcrypt import BcryptHasher

class AdminAuthRoute(APIRoute):
    """Do not echo submitted passwords in validation error responses."""

    def get_route_handler(self):
        original = super().get_route_handler()

        async def handler(request: Request):
            try:
                response = await original(request)
            except RequestValidationError:
                response = JSONResponse({'detail': 'Invalid account information.'}, status_code=422)
            except HTTPException as exc:
                response = JSONResponse({'detail': exc.detail}, status_code=exc.status_code, headers=exc.headers)
            response.headers['Cache-Control'] = 'no-store'
            return response

        return handler


load_dotenv(Path(__file__).resolve().parents[2] / '.env')
router = APIRouter(prefix='/api/v1/admin', tags=['Admin authentication'], route_class=AdminAuthRoute)
passwords = PasswordHash((Argon2Hasher(), BcryptHasher()))
COOKIE = 'citi_admin_session'
TTL = 8 * 3600
DUMMY_HASH = passwords.hash('not-a-real-password')

@contextmanager
def database():
    url = os.getenv('DATABASE_URL')
    if not url:
        raise HTTPException(503, 'Database is not configured.')
    try:
        with psycopg.connect(url, connect_timeout=10, row_factory=dict_row) as conn:
            conn.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
            conn.execute("SET LOCAL statement_timeout = '15s'")
            yield conn
    except psycopg.Error:
        raise HTTPException(503, 'Administrator database is unavailable.') from None


# Single-worker development sessions. Tokens are random and revoked on logout.
_sessions: dict[str, tuple[int, float]] = {}
_attempts: dict[str, list[float]] = {}
_lock = Lock()


def session_token(uid):
    now = time.time()
    token = secrets.token_urlsafe(32)
    with _lock:
        for key, (_, expiry) in list(_sessions.items()):
            if expiry <= now:
                _sessions.pop(key, None)
        _sessions[token] = (uid, now + TTL)
    return token


def limit_login(request):
    key = request.client.host if request.client else 'unknown'
    now = time.monotonic()
    with _lock:
        for address, attempts in list(_attempts.items()):
            if not attempts or attempts[-1] <= now - 300:
                _attempts.pop(address, None)
        attempts = [t for t in _attempts.get(key, []) if t > now - 300]
        if len(attempts) >= 10:
            raise HTTPException(429, 'Too many login attempts. Try again later.')
        _attempts[key] = attempts + [now]


def no_cache(response: Response):
    response.headers['Cache-Control'] = 'no-store'


def same_site(request: Request):
    if request.headers.get('sec-fetch-site') in ('cross-site', 'same-site'):
        raise HTTPException(403, 'Cross-site request denied.')
    origin = request.headers.get('origin')
    if origin:
        try:
            parsed = urlsplit(origin)
            allowed = parsed.scheme in ('http', 'https') and parsed.netloc.lower() == request.headers.get('host', '').lower()
        except ValueError:
            allowed = False
        if not allowed:
            raise HTTPException(403, 'Cross-site request denied.')


def admin(request: Request):
    token = request.cookies.get(COOKIE, '')
    with _lock:
        entry = _sessions.get(token)
        if entry is None or entry[1] <= time.time():
            _sessions.pop(token, None)
            raise HTTPException(401, 'Sign in required.')
        uid = entry[0]
    with database() as conn:
        user = conn.execute('SELECT user_id, username, full_name FROM public.admin_users WHERE user_id=%s AND is_active', (uid,)).fetchone()
    if not user:
        with _lock:
            _sessions.pop(token, None)
        raise HTTPException(401, 'Sign in required.')
    return {key: user[key] for key in ('user_id', 'username', 'full_name')}


class Credentials(BaseModel):
    username: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=1, max_length=256)


@router.post('/login', dependencies=[Depends(same_site)])
def login(body: Credentials, response: Response, request: Request):
    no_cache(response)
    limit_login(request)
    with database() as conn:
        user = conn.execute('SELECT user_id, password_hash, is_active FROM public.admin_users WHERE username=%s', (body.username.strip(),)).fetchone()
    try:
        valid = passwords.verify(body.password, user['password_hash'] if user else DUMMY_HASH)
    except Exception:
        valid = False
    if not user or not user['is_active'] or not valid:
        raise HTTPException(401, 'Invalid credentials.')
    with _lock:
        _sessions.pop(request.cookies.get(COOKIE, ''), None)
    response.set_cookie(COOKIE, session_token(user['user_id']), httponly=True,
                        secure=os.getenv('APP_ENV', 'development') != 'development',
                        samesite='strict', max_age=TTL, path='/api/v1/admin')
    return {'ok': True}


@router.post('/logout', dependencies=[Depends(same_site)])
def logout(response: Response, request: Request):
    no_cache(response)
    with _lock:
        _sessions.pop(request.cookies.get(COOKIE, ''), None)
    response.delete_cookie(COOKIE, path='/api/v1/admin', samesite='strict',
                           secure=os.getenv('APP_ENV', 'development') != 'development', httponly=True)
    return {'ok': True}


@router.get('/session')
def session(response: Response, user=Depends(admin)):
    no_cache(response)
    return user


