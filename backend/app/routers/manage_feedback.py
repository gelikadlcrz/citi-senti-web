import secrets
from threading import Lock
from time import monotonic
from datetime import datetime

import psycopg
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    SecretStr,
)
from app.routers.share_feedback import (
    ShareFeedbackRequest,
    get_connection,
    password_hash,
    unavailable,
    save_analysis,
    mark_failed,
    service,
)
NO_STORE = {'Cache-Control': 'no-store'}
INVALID = 'Invalid reference number or private access code.'
DUMMY_HASH = password_hash.hash(secrets.token_urlsafe(24))


class PrivateRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def private_handler(request: Request):
            try:
                return await handler(request)
            except RequestValidationError:
                # Default validation errors can echo credential input.
                raise HTTPException(422, 'Please check your feedback credentials.',
                                    headers=NO_STORE) from None
        return private_handler


router = APIRouter(prefix='/api/v1/manage-feedback', tags=['Manage Feedback'],
                   route_class=PrivateRoute)


class FeedbackCredentials(BaseModel):
    model_config = ConfigDict(extra='forbid')
    reference_code: str = Field(min_length=1, max_length=50)
    access_code: SecretStr = Field(min_length=1, max_length=128)

class FeedbackUpdateRequest(
    FeedbackCredentials,
    ShareFeedbackRequest,
):
    expected_revision: int = Field(ge=1, strict=True)
    expected_edited_at: AwareDatetime | None

class LookupLimiter:
    """Bounded, process-local fixed-window limit for development."""
    def __init__(self):
        self.lock = Lock()
        self.window = monotonic()
        self.total = 0
        self.clients = {}

    def check(self, client: str):
        with self.lock:
            now = monotonic()
            if now - self.window >= 60:
                self.window = now
                self.total = 0
                self.clients.clear()
            if self.total >= 60 or self.clients.get(client, 0) >= 10:
                raise HTTPException(429, 'Too many attempts. Please try again later.',
                                    headers={**NO_STORE, 'Retry-After': '60'})
            self.total += 1
            self.clients[client] = self.clients.get(client, 0) + 1


limiter = LookupLimiter()


def lookup_submission(reference_code: str, access_code: str):
    try:
        with get_connection() as conn, conn.cursor() as cur:
            cur.execute('''SELECT f.reference_code, f.current_comment,
                f.comment_revision, f.topic_id, p.topic_name,
                f.citizen_policy_reference, f.self_reported_language,
                f.submitted_at, f.edited_at, f.analysis_status,
                f.moderation_status, f.access_code_hash
                FROM public.feedback_submissions AS f
                LEFT JOIN public.policy_topics AS p ON p.topic_id = f.topic_id
                WHERE f.reference_code = %s AND f.source = 'citizen_submission' ''',
                (reference_code,))
            row = cur.fetchone()
    except psycopg.Error:
        raise unavailable('Unable to retrieve feedback. Please try again later.') from None

    stored_hash = row.get('access_code_hash') if row else None
    try:
        valid = password_hash.verify(access_code, stored_hash or DUMMY_HASH)
    except (ValueError, TypeError):
        valid = False
    if not row or not stored_hash or not valid:
        raise HTTPException(401, INVALID, headers=NO_STORE)

    # Explicit allowlist: no hashes, administrator notes, or internal IDs.
    return {key: row[key] for key in (
        'reference_code', 'current_comment', 'comment_revision', 'topic_id',
        'topic_name', 'citizen_policy_reference', 'self_reported_language',
        'submitted_at', 'edited_at', 'analysis_status', 'moderation_status',
    )}


@router.post('/lookup')
def lookup_feedback(payload: FeedbackCredentials, request: Request, response: Response):
    response.headers.update(NO_STORE)
    limiter.check(request.client.host if request.client else 'unknown')
    reference = payload.reference_code.strip().upper()
    code = payload.access_code.get_secret_value()
    if not reference or not code.strip() or '\x00' in reference or '\x00' in code:
        raise HTTPException(401, INVALID, headers=NO_STORE)
    return lookup_submission(reference, code)


def update_submission(payload: FeedbackUpdateRequest):
    reference = payload.reference_code.strip().upper()
    code = payload.access_code.get_secret_value()

    if (
        not reference
        or not code.strip()
        or '\x00' in reference
        or '\x00' in code
    ):
        raise HTTPException(401, INVALID, headers=NO_STORE)

    try:
        with get_connection() as conn, conn.cursor() as cur:
            # Lock the submission during verification and updating.
            cur.execute(
                '''SELECT submission_id, current_comment,
                    comment_revision, topic_id,
                    citizen_policy_reference,
                    self_reported_language, edited_at,
                    analysis_status, moderation_status,
                    access_code_hash
                    FROM public.feedback_submissions
                    WHERE reference_code = %s
                      AND source = 'citizen_submission'
                    FOR UPDATE''',
                (reference,),
            )

            row = cur.fetchone()

            stored_hash = (
                row.get('access_code_hash') if row else None
            )

            try:
                valid = password_hash.verify(
                    code,
                    stored_hash or DUMMY_HASH,
                )
            except (ValueError, TypeError):
                valid = False

            if not row or not stored_hash or not valid:
                raise HTTPException(
                    401,
                    INVALID,
                    headers=NO_STORE,
                )

            # Reject edits based on outdated contribution details.
            if (
                row['comment_revision']
                != payload.expected_revision
                or row['edited_at']
                != payload.expected_edited_at
            ):
                raise HTTPException(
                    409,
                    'Feedback has changed. Please verify your '
                    'credentials again before editing.',
                    headers=NO_STORE,
                )

            policy_reference = payload.policy_reference or None

            text_changed = (
                payload.comment != row['current_comment']
            )

            metadata_changed = (
                payload.topic_id != row['topic_id']
                or policy_reference
                != row['citizen_policy_reference']
                or payload.language
                != row['self_reported_language']
            )

            if not text_changed and not metadata_changed:
                raise HTTPException(
                    422,
                    'No changes were detected.',
                    headers=NO_STORE,
                )

            # Validate a newly selected policy topic.
            if (
                payload.topic_id is not None
                and payload.topic_id != row['topic_id']
            ):
                cur.execute(
                    '''SELECT topic_id
                        FROM public.policy_topics
                        WHERE topic_id = %s
                          AND is_active = TRUE
                        FOR SHARE''',
                    (payload.topic_id,),
                )

                if cur.fetchone() is None:
                    raise HTTPException(
                        422,
                        'Policy topic is not available.',
                        headers=NO_STORE,
                    )

            submission_id = row['submission_id']
            revision = row['comment_revision']

            if text_changed:
                revision += 1

                cur.execute(
                    '''UPDATE public.feedback_submissions
                        SET current_comment = %s,
                            topic_id = %s,
                            citizen_policy_reference = %s,
                            self_reported_language = %s,
                            comment_revision = %s,
                            edited_at = clock_timestamp(),
                            moderation_status = 'pending_review',
                            analysis_status = 'processing',
                            analysis_error = NULL,
                            analyzed_at = NULL,
                            model_version = NULL
                        WHERE submission_id = %s
                          AND source = 'citizen_submission'
                        RETURNING edited_at, analysis_status''',
                    (
                        payload.comment,
                        payload.topic_id,
                        policy_reference,
                        payload.language,
                        revision,
                        submission_id,
                    ),
                )

                updated = cur.fetchone()

                if updated is None:
                    raise RuntimeError('Submission changed.')

                # Remove outdated aspect-sentiment predictions.
                cur.execute(
                    '''DELETE FROM public.analysis_results
                        WHERE submission_id = %s''',
                    (submission_id,),
                )

            else:
                # Metadata-only edits preserve the existing analysis.
                cur.execute(
                    '''UPDATE public.feedback_submissions
                        SET topic_id = %s,
                            citizen_policy_reference = %s,
                            self_reported_language = %s,
                            edited_at = clock_timestamp(),
                            moderation_status = 'pending_review'
                        WHERE submission_id = %s
                          AND source = 'citizen_submission'
                        RETURNING edited_at, analysis_status''',
                    (
                        payload.topic_id,
                        policy_reference,
                        payload.language,
                        submission_id,
                    ),
                )

                updated = cur.fetchone()

                if updated is None:
                    raise RuntimeError('Submission changed.')

            analysis_status = updated['analysis_status']
            edited_at = updated['edited_at']

    except (psycopg.Error, RuntimeError):
        raise unavailable(
            'Unable to confirm feedback update. '
            'Please retrieve your feedback before retrying.'
        ) from None

    if text_changed:
        analysis_status = 'unknown'

        try:
            result = service.predict(payload.comment)

            if save_analysis(
                submission_id,
                result,
                revision=revision,
            ):
                analysis_status = 'completed'

        except Exception:
            try:
                if mark_failed(
                    submission_id,
                    revision=revision,
                ):
                    analysis_status = 'failed'

            except Exception:
                pass

    return {
        'saved': True,
        'reference_code': reference,
        'comment_revision': revision,
        'edited_at': edited_at,
        'text_changed': text_changed,
        'analysis_status': analysis_status,
        'moderation_status': 'pending_review',
    }

@router.post('/update')
def update_feedback(
    payload: FeedbackUpdateRequest,
    request: Request,
    response: Response,
):
    response.headers.update(NO_STORE)

    limiter.check(
        request.client.host
        if request.client
        else 'unknown'
    )

    return update_submission(payload)



class FeedbackDeleteRequest(FeedbackCredentials):
    expected_revision: int = Field(ge=1, strict=True)
    expected_edited_at: AwareDatetime | None
    confirmed: bool = Field(strict=True)


@router.post('/delete')
def delete_feedback(payload: FeedbackDeleteRequest, request: Request, response: Response):
    response.headers.update(NO_STORE)
    limiter.check(request.client.host if request.client else 'unknown')
    reference = payload.reference_code.strip().upper()
    code = payload.access_code.get_secret_value()
    if not reference or not code.strip() or '\x00' in reference or '\x00' in code:
        raise HTTPException(401, INVALID, headers=NO_STORE)
    if not payload.confirmed:
        raise HTTPException(422, 'Deletion must be confirmed.', headers=NO_STORE)
    try:
        with get_connection() as conn, conn.cursor() as cur:
            cur.execute('''SELECT submission_id, access_code_hash, comment_revision, edited_at
                FROM public.feedback_submissions
                WHERE reference_code = %s AND source = 'citizen_submission'
                FOR UPDATE''', (reference,))
            row = cur.fetchone()
            stored_hash = row.get('access_code_hash') if row else None
            try:
                valid = password_hash.verify(code, stored_hash or DUMMY_HASH)
            except (ValueError, TypeError):
                valid = False
            if not row or not stored_hash or not valid:
                raise HTTPException(401, INVALID, headers=NO_STORE)
            if row['comment_revision'] != payload.expected_revision or row['edited_at'] != payload.expected_edited_at:
                raise HTTPException(409, 'Feedback has changed. Verify again before deleting.', headers=NO_STORE)
            # Existing foreign keys cascade to analysis_results and feedback_reviews.
            cur.execute('''DELETE FROM public.feedback_submissions
                WHERE submission_id = %s AND source = 'citizen_submission' ''', (row['submission_id'],))
            if cur.rowcount != 1:
                raise RuntimeError('Submission changed.')
    except (psycopg.Error, RuntimeError):
        raise unavailable('Unable to confirm deletion. Verify your feedback before retrying.') from None
    return {'deleted': True}
