"""Authenticated feedback queue and audited moderation using the existing schema."""
import os
import json
from contextlib import contextmanager
from datetime import date, datetime
from typing import Literal, Optional

import psycopg
from psycopg.rows import dict_row
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field

from app.routers.admin_reporting import admin, database, no_cache, same_site

router = APIRouter(prefix='/api/v1/admin/feedback', tags=['Admin feedback'])
ReviewStatus = Literal['pending_review', 'approved', 'flagged', 'hidden']
ProcessingStatus = Literal['pending', 'processing', 'completed', 'failed', 'reanalysis']
Source = Literal['citizen_submission', 'research_corpus']
Sentiment = Literal['positive', 'neutral', 'negative']

JOIN = ''' FROM public.feedback_submissions f
 LEFT JOIN public.policy_topics t ON t.topic_id=coalesce(f.admin_topic_id,f.topic_id)'''
SUMMARY = '''f.submission_id, f.reference_code, f.source::text AS source,
 coalesce(f.admin_topic_id,f.topic_id) AS topic_id, coalesce(t.topic_name,'') AS topic, f.submitted_at, f.edited_at,
 f.comment_revision, f.analysis_status::text AS analysis_status,
 f.moderation_status::text AS moderation_status'''
DETAIL = SUMMARY + ''', f.original_comment, f.current_comment,
 f.topic_id AS submitted_topic_id, f.admin_topic_id,
 coalesce((SELECT topic_name FROM public.policy_topics WHERE topic_id=f.topic_id),'') AS submitted_topic,
 coalesce(f.citizen_policy_reference,'') AS citizen_policy_reference,
 coalesce(f.standardized_policy_name,'') AS standardized_policy_name,
 coalesce(f.self_reported_language,'') AS self_reported_language,
 f.analyzed_at, f.model_version,
 CASE WHEN f.analysis_status='failed' THEN 'Feedback inference failed. No current predictions available.' END AS analysis_error'''
ACTIONS = {'approve': 'approved', 'flag': 'flagged', 'hide': 'hidden'}


def writes_enabled():
    return os.getenv('ADMIN_ENABLE_FEEDBACK_WRITES', 'false').lower() == 'true'


@contextmanager
def write_database():
    if not writes_enabled():
        raise HTTPException(403, 'Feedback updates are disabled.')
    url = os.getenv('DATABASE_URL')
    if not url:
        raise HTTPException(503, 'Database is not configured.')
    try:
        with psycopg.connect(url, connect_timeout=10, row_factory=dict_row) as conn:
            conn.execute("SET LOCAL statement_timeout = '15s'")
            conn.execute("SET LOCAL lock_timeout = '5s'")
            yield conn
    except psycopg.Error:
        raise HTTPException(503, 'Feedback database is unavailable.') from None


def queue_where(search='', status=None, processing=None, topic_id=None,
                unspecified_topic=False, aspect='', sentiment=None,
                date_from=None, date_to=None, source=None):
    if date_from and date_to and date_from > date_to:
        raise HTTPException(422, 'Start date must be on or before end date.')
    if unspecified_topic and topic_id is not None:
        raise HTTPException(422, 'Select a topic or unspecified, not both.')
    conditions, params = ['TRUE'], []
    search = search.strip()
    if search:
        # Literal substring search: % and _ have no special wildcard meaning.
        columns = ['f.reference_code', 'f.original_comment', 'f.current_comment',
                   'f.citizen_policy_reference', 'f.standardized_policy_name', 't.topic_name']
        conditions.append('(' + ' OR '.join(
            f"strpos(lower(coalesce({column}, '')), lower(%s)) > 0" for column in columns
        ) + ')')
        params.extend([search] * len(columns))
    if status:
        conditions.append('f.moderation_status=%s')
        params.append(status)
    if processing == 'reanalysis':
        conditions.append("f.comment_revision>1 AND f.analysis_status IN ('pending','processing')")
    elif processing:
        conditions.append('f.analysis_status=%s')
        params.append(processing)
    if unspecified_topic:
        conditions.append('coalesce(f.admin_topic_id,f.topic_id) IS NULL')
    elif topic_id is not None:
        conditions.append('coalesce(f.admin_topic_id,f.topic_id)=%s')
        params.append(topic_id)
    if source:
        conditions.append('f.source=%s')
        params.append(source)
    if date_from:
        conditions.append("f.submitted_at >= (%s::date::timestamp AT TIME ZONE 'Asia/Manila')")
        params.append(date_from)
    if date_to:
        conditions.append("f.submitted_at < ((%s::date + 1)::timestamp AT TIME ZONE 'Asia/Manila')")
        params.append(date_to)
    if aspect or sentiment:
        prediction = ['r.submission_id=f.submission_id', 'r.comment_revision=f.comment_revision']
        if aspect:
            prediction.append('r.aspect_code=%s')
            params.append(aspect)
        if sentiment:
            prediction.append('r.sentiment_label=%s')
            params.append(sentiment)
        conditions.append("f.analysis_status='completed' AND EXISTS (SELECT 1 FROM public.analysis_results r WHERE " + ' AND '.join(prediction) + ')')
    return ' WHERE ' + ' AND '.join(conditions), params


@router.get('')
def list_feedback(
    response: Response,
    page: int = Query(1, ge=1, le=1000000),
    page_size: int = Query(7, ge=1, le=100),
    search: str = Query('', max_length=200),
    status: Optional[ReviewStatus] = None,
    processing: Optional[ProcessingStatus] = None,
    topic_id: Optional[int] = Query(None, gt=0),
    unspecified_topic: bool = False,
    aspect: str = Query('', pattern=r'^(?:A0[1-9]|A1[01])?$'),
    sentiment: Optional[Sentiment] = None,
    date_from: Optional[date] = Query(None, alias='from'),
    date_to: Optional[date] = Query(None, alias='to'),
    source: Optional[Source] = None,
    user=Depends(admin),
):
    no_cache(response)
    where, params = queue_where(search, status, processing, topic_id,
                                unspecified_topic, aspect, sentiment, date_from, date_to, source)
    with database() as conn:
        total = conn.execute('SELECT count(*) AS total' + JOIN + where, params).fetchone()['total']
        items = conn.execute('SELECT ' + SUMMARY + JOIN + where +
                             ' ORDER BY f.submitted_at DESC, f.submission_id DESC LIMIT %s OFFSET %s',
                             [*params, page_size, (page - 1) * page_size]).fetchall()
    return {'items': items, 'total': total, 'page': page, 'page_size': page_size,
            'writes_enabled': writes_enabled()}


@router.get('/filters')
def feedback_filters(response: Response, user=Depends(admin)):
    no_cache(response)
    with database() as conn:
        topics = conn.execute('SELECT topic_id AS id, topic_name AS name, is_active FROM public.policy_topics ORDER BY topic_name').fetchall()
        aspects = conn.execute('SELECT aspect_code AS code, aspect_name AS name FROM public.aspect_categories ORDER BY aspect_code').fetchall()
    return {'topics': topics, 'aspects': aspects, 'writes_enabled': writes_enabled()}


def detail(conn, submission_id):
    row = conn.execute('SELECT ' + DETAIL + JOIN + ' WHERE f.submission_id=%s', (submission_id,)).fetchone()
    if row is None:
        raise HTTPException(404, 'Feedback record not found.')
    row['predictions'] = []
    if row['analysis_status'] == 'completed':
        row['predictions'] = conn.execute('''SELECT aspect_code, sentiment_label::text AS sentiment_label
            FROM public.analysis_results WHERE submission_id=%s AND comment_revision=%s
            ORDER BY aspect_code''', (submission_id, row['comment_revision'])).fetchall()
    row['reviews'] = conn.execute('''SELECT r.review_id, r.action_type, r.previous_value, r.new_value,
        r.review_note, r.created_at, u.full_name AS administrator,
        CASE r.action_type WHEN 'approve' THEN 'Approved' WHEN 'flag' THEN 'Flagged'
            WHEN 'hide' THEN 'Hidden' ELSE 'Policy association updated' END AS action
        FROM public.feedback_reviews r JOIN public.admin_users u ON u.user_id=r.admin_user_id
        WHERE r.submission_id=%s ORDER BY r.created_at, r.review_id''', (submission_id,)).fetchall()
    return row


@router.get('/{submission_id}')
def get_feedback(submission_id: int, response: Response, user=Depends(admin)):
    no_cache(response)
    with database() as conn:
        return detail(conn, submission_id)


class ExpectedState(BaseModel):
    model_config = ConfigDict(extra='forbid')
    expected_revision: int = Field(ge=1)
    expected_edited_at: Optional[datetime]  # Explicit null for an unedited record.
    expected_moderation_status: ReviewStatus
    review_note: Optional[str] = Field(None, max_length=1000)


class ModerationChange(ExpectedState):
    action: Literal['approve', 'flag', 'hide']


class PolicyChange(ExpectedState):
    standardized_policy_name: str = Field(max_length=255)
    expected_policy_name: str = Field(max_length=255)
    admin_topic_id: Optional[int] = Field(ge=1)
    expected_admin_topic_id: Optional[int] = Field(ge=1)
    expected_submitted_topic_id: Optional[int] = Field(ge=1)


def check_expected(row, body):
    if (row['comment_revision'] != body.expected_revision
            or row['edited_at'] != body.expected_edited_at
            or row['moderation_status'] != body.expected_moderation_status):
        raise HTTPException(409, 'Feedback changed. Reload before submitting another update.')


def lock_record(conn, submission_id, body):
    row = conn.execute('''SELECT comment_revision, edited_at, moderation_status::text AS moderation_status,
        topic_id, admin_topic_id,
        coalesce(standardized_policy_name,'') AS standardized_policy_name
        FROM public.feedback_submissions WHERE submission_id=%s FOR UPDATE''', (submission_id,)).fetchone()
    if row is None:
        raise HTTPException(404, 'Feedback record not found.')
    check_expected(row, body)
    return row


def audit(conn, submission_id, user, action, previous, new, note):
    conn.execute('''INSERT INTO public.feedback_reviews
        (submission_id, admin_user_id, action_type, previous_value, new_value, review_note)
        VALUES (%s,%s,%s,%s,%s,%s)''', (submission_id, user['user_id'], action, previous, new,
                                        (note or '').strip() or None))


@router.patch('/{submission_id}/moderation', dependencies=[Depends(same_site)])
def moderate_feedback(submission_id: int, body: ModerationChange, response: Response, user=Depends(admin)):
    no_cache(response)
    with write_database() as conn:
        row = lock_record(conn, submission_id, body)
        previous, new = row['moderation_status'], ACTIONS[body.action]
        if previous != new:
            conn.execute('UPDATE public.feedback_submissions SET moderation_status=%s WHERE submission_id=%s', (new, submission_id))
            audit(conn, submission_id, user, body.action, previous, new, body.review_note)
        result = detail(conn, submission_id)
    return result


@router.patch('/{submission_id}/policy', dependencies=[Depends(same_site)])
def update_policy(submission_id: int, body: PolicyChange, response: Response, user=Depends(admin)):
    no_cache(response)
    with write_database() as conn:
        row = lock_record(conn, submission_id, body)
        previous, new = row['standardized_policy_name'], body.standardized_policy_name.strip()
        if (previous != body.expected_policy_name or row['admin_topic_id'] != body.expected_admin_topic_id
                or row['topic_id'] != body.expected_submitted_topic_id):
            raise HTTPException(409, 'Policy association changed. Reload before saving.')
        old_topic, new_topic = row['admin_topic_id'], body.admin_topic_id
        if new_topic is not None and new_topic != old_topic:
            topic = conn.execute('SELECT topic_id FROM public.policy_topics WHERE topic_id=%s AND is_active FOR SHARE', (new_topic,)).fetchone()
            if topic is None:
                raise HTTPException(422, 'Select an active policy topic.')
        if previous != new or old_topic != new_topic:
            def snapshot(name, override):
                effective = override if override is not None else row['topic_id']
                return json.dumps({'standardized_policy_name': name, 'admin_topic_id': override,
                                   'submitted_topic_id': row['topic_id'], 'effective_topic_id': effective})
            conn.execute('UPDATE public.feedback_submissions SET standardized_policy_name=%s, admin_topic_id=%s WHERE submission_id=%s', (new or None, new_topic, submission_id))
            audit(conn, submission_id, user, 'policy_update', snapshot(previous, old_topic),
                  snapshot(new, new_topic), body.review_note)
        result = detail(conn, submission_id)
    return result
