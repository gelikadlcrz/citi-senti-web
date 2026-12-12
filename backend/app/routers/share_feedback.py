"""Consent-based citizen submissions; no schema changes or startup DB access."""
import os
import secrets
from pathlib import Path
from typing import Literal
from urllib.parse import urlparse

import psycopg
from dotenv import load_dotenv
from fastapi import APIRouter, HTTPException, Response
from psycopg.rows import dict_row
from pwdlib import PasswordHash
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.ml.service import service
from app.routers.analysis import AnalysisResponse
from app.routers.share_analysis_signature import verify_analysis

router = APIRouter(prefix='/api/v1/share-feedback', tags=['Share Feedback'])
LANGUAGES = ['English', 'Tagalog', 'Ilocano', 'Code-Switched', 'Not Specified']
CONSENT_NOTICE_VERSION = 'share-feedback-v1'
password_hash = PasswordHash.recommended()


def get_connection():
    load_dotenv(Path(__file__).resolve().parents[2] / '.env')
    url = os.getenv('DATABASE_URL', '')
    dev = os.getenv('DEV_PROJECT_REF')
    prod = os.getenv('PROD_PROJECT_REF')
    try:
        parsed = urlparse(url)
        valid = (os.getenv('APP_ENV') == 'development' and dev and prod and dev != prod
                 and parsed.scheme in ('postgresql', 'postgres')
                 and parsed.username == f'postgres.{dev}'
                 and parsed.hostname and parsed.hostname.endswith('.pooler.supabase.com')
                 and parsed.port == 5432 and parsed.path == '/postgres'
                 and bool(parsed.password))
    except ValueError:
        valid = False
    if not valid:
        raise HTTPException(503, 'Development database configuration is invalid.', headers={'Cache-Control': 'no-store'})
    return psycopg.connect(url, connect_timeout=10, sslmode='require', row_factory=dict_row)


class ShareFeedbackRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    comment: str = Field(min_length=1, max_length=1000)
    topic_id: int | None = Field(default=None, gt=0, strict=True)
    policy_reference: str = Field(default='', max_length=255)
    language: Literal['English', 'Tagalog', 'Ilocano', 'Code-Switched', 'Not Specified'] | None = None
    consent: Literal[True]
    analysis: AnalysisResponse | None = None
    analysis_signature: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")

    @model_validator(mode="after")
    def validate_analysis_handoff(self):
        if self.analysis is None and self.analysis_signature is None:
            return self
        if (self.analysis is None or self.analysis_signature is None
                or self.analysis.comment != self.comment
                or len(self.analysis.model_version) > 100
                or not self.analysis.model_version.strip()
                or not verify_analysis(self.analysis.model_dump(), self.analysis_signature)):
            raise ValueError("Invalid analysis handoff. Analyze the comment again.")
        return self

    @field_validator('consent', mode='before')
    @classmethod
    def explicit_consent(cls, value):
        if value is not True:
            raise ValueError('Explicit consent is required.')
        return value

    @field_validator('comment', 'policy_reference')
    @classmethod
    def validate_text(cls, value, info):
        if '\x00' in value or any(0xD800 <= ord(c) <= 0xDFFF for c in value):
            raise ValueError('Invalid text character.')
        if info.field_name == 'comment' and not value.strip():
            raise ValueError('Feedback cannot be blank.')
        return value.strip()


def unavailable(detail):
    return HTTPException(503, detail, headers={'Cache-Control': 'no-store'})


@router.get('/options')
def options(response: Response):
    response.headers['Cache-Control'] = 'no-store'
    try:
        with get_connection() as conn, conn.cursor() as cur:
            cur.execute('SELECT topic_id, topic_name FROM public.policy_topics WHERE is_active = TRUE ORDER BY topic_name')
            topics = cur.fetchall()
    except psycopg.Error:
        raise unavailable('Unable to retrieve policy topics.') from None
    return {'topics': topics, 'languages': LANGUAGES}


def create_submission(payload, reference, hashed):
    # Connection context commits on success and rolls back on exceptions.
    with get_connection() as conn, conn.cursor() as cur:
        if payload.topic_id is not None:
            cur.execute('SELECT topic_id FROM public.policy_topics WHERE topic_id = %s AND is_active = TRUE FOR SHARE', (payload.topic_id,))
            if cur.fetchone() is None:
                raise HTTPException(422, 'Policy topic is not available.', headers={'Cache-Control': 'no-store'})
        cur.execute('''INSERT INTO public.feedback_submissions
            (reference_code, original_comment, current_comment, comment_revision, topic_id,
             citizen_policy_reference, self_reported_language, storage_consent_at,
             consent_notice_version, access_code_hash, analysis_status, moderation_status, source)
            VALUES (%s, %s, %s, 1, %s, %s, %s, now(), %s, %s,
                    'processing', 'pending_review', 'citizen_submission')
            RETURNING submission_id''',
            (reference, payload.comment, payload.comment, payload.topic_id,
             payload.policy_reference or None, payload.language, CONSENT_NOTICE_VERSION, hashed))
        submission_id = cur.fetchone()['submission_id']
    return submission_id


def save_analysis(submission_id, result, revision=1):
    version = result['model_version']
    predictions = result['predictions']
    if not isinstance(version, str) or not version.strip() or len(version) > 100 or not isinstance(predictions, list):
        raise ValueError('Invalid model output.')
    seen = set()
    for item in predictions:
        code = item['aspect_code']
        if code not in {f'A{i:02d}' for i in range(1, 12)} or code in seen or item['sentiment'] not in ('positive', 'negative', 'neutral'):
            raise ValueError('Invalid prediction.')
        seen.add(code)
    with get_connection() as conn, conn.cursor() as cur:
        cur.execute('''SELECT submission_id FROM public.feedback_submissions
            WHERE submission_id = %s AND comment_revision = %s
            AND source = 'citizen_submission'
            AND analysis_status = 'processing' FOR UPDATE''',
            (submission_id, revision))
        if cur.fetchone() is None:
            return False
        for item in predictions:
            cur.execute('''INSERT INTO public.analysis_results
                (submission_id, aspect_code, sentiment_label, comment_revision)
                VALUES (%s, %s, %s, %s)''',
                (submission_id, item['aspect_code'],
                item['sentiment'], revision))
        cur.execute('''UPDATE public.feedback_submissions
            SET analysis_status = 'completed',
                analysis_error = NULL,
                analyzed_at = now(),
                model_version = %s
            WHERE submission_id = %s AND comment_revision = %s
            AND source = 'citizen_submission'
            AND analysis_status = 'processing' ''',
            (version, submission_id, revision))
        if cur.rowcount != 1:
            raise RuntimeError('Submission changed.')
    return True


def mark_failed(submission_id, revision=1):
    with get_connection() as conn, conn.cursor() as cur:
        cur.execute('''UPDATE public.feedback_submissions
            SET analysis_status = 'failed',
                analysis_error = 'Analysis could not be completed.'
            WHERE submission_id = %s AND comment_revision = %s
              AND source = 'citizen_submission'
              AND analysis_status = 'processing' ''',
            (submission_id, revision))
        changed = cur.rowcount == 1
    return changed


@router.post('/submit', status_code=201)
def submit_feedback(payload: ShareFeedbackRequest, response: Response):
    response.headers['Cache-Control'] = 'no-store'
    access_code = secrets.token_urlsafe(24)
    hashed = password_hash.hash(access_code)
    for attempt in range(3):
        reference = 'CITI-' + secrets.token_hex(12).upper()
        try:
            submission_id = create_submission(payload, reference, hashed)
            break
        except psycopg.errors.UniqueViolation as exc:
            if exc.diag.constraint_name != 'feedback_submissions_reference_code_key' or attempt == 2:
                raise unavailable('Unable to save feedback.') from None
        except psycopg.Error:
            raise unavailable('Unable to confirm feedback storage. Do not retry blindly.') from None
    # No transaction or connection is held during blocking model inference.
    status = 'unknown'
    try:
        result = (payload.analysis.model_dump() if payload.analysis is not None
                  else service.predict(payload.comment))
        if save_analysis(submission_id, result):
            status = 'completed'
    except Exception:
        # The initial submission is already committed; return its credentials even
        # when inference or its separate persistence transaction fails.
        try:
            if mark_failed(submission_id):
                status = 'failed'
        except Exception:
            pass
    return {'saved': True, 'reference_code': reference, 'access_code': access_code,
            'analysis_status': status, 'moderation_status': 'pending_review'}
