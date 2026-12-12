"""Public, aggregated feedback statistics for the citizen Public Insights page.

Only counts are returned - never comments, reference codes or per-record data.
No login is required, so every query is read-only and small groups are suppressed.
"""
import os
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

import psycopg
from dotenv import load_dotenv
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from psycopg.rows import dict_row
from psycopg.conninfo import conninfo_to_dict

load_dotenv(Path(__file__).resolve().parents[2] / '.env')

router = APIRouter(prefix='/api/v1/insights', tags=['Public insights'])

# Fewer matching submissions than this -> counts are withheld (privacy).
MIN_GROUP_SIZE = max(1, int(os.getenv('PUBLIC_INSIGHTS_MIN_GROUP_SIZE', '5')))
# Only approved citizen feedback is public by default. Research is opt-in.
TOP_ASPECTS = 5
# Moderation changes must not leave publicly cached statistics behind.
CACHE = 'no-store'

RANGES = {'7d': '6 days', '30d': '29 days', '90d': '89 days', '12m': '12 months'}


@contextmanager
def database():
    url = os.getenv('DATABASE_URL')
    if not url:
        raise HTTPException(503, 'Statistics are not configured.')
    try:
        with psycopg.connect(url, connect_timeout=10, row_factory=dict_row) as conn:
            conn.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
            conn.execute("SET LOCAL statement_timeout = '15s'")
            yield conn
    except psycopg.Error:
        raise HTTPException(503, 'Statistics are unavailable right now.') from None


def data_scope():
    """Return the configured reporting scope; refuse unsafe preview configuration."""
    if os.getenv('PUBLIC_INSIGHTS_PREVIEW_RESEARCH', 'false').lower() == 'true':
        dev = os.getenv('DEV_PROJECT_REF')
        prod = os.getenv('PROD_PROJECT_REF')
        url = os.getenv('DATABASE_URL')
        if os.getenv('APP_ENV') != 'development' or not dev or not prod or dev == prod or not url:
            raise HTTPException(503, 'Research preview requires a separate development database.')
        try:
            p = conninfo_to_dict(url)
        except (psycopg.Error, ValueError):
            raise HTTPException(503, 'Research preview database is not configured.') from None
        if (p.get('user') != f'postgres.{dev}'
                or not p.get('host', '').endswith('.pooler.supabase.com')
                or p.get('port') != '5432' or p.get('dbname') != 'postgres'
                or p.get('sslmode') not in ('require', 'verify-ca', 'verify-full')
                or 'hostaddr' in p or 'service' in p):
            raise HTTPException(503, 'Research preview requires the development Session pooler.')
        return 'development_research_preview'
    if os.getenv('PUBLIC_INSIGHTS_INCLUDE_RESEARCH', 'false').lower() == 'true':
        return 'approved_citizen_and_research'
    return 'approved_citizen'


def public_filters(
    topic_id: int | None = Query(None, gt=0),
    aspect: str = Query('', pattern=r'^(?:A0[1-9]|A1[01])?$'),
    sentiment: Literal['', 'positive', 'neutral', 'negative'] = '',
    range_: Literal['7d', '30d', '90d', '12m', 'all'] = Query('all', alias='range'),
):
    return topic_id, aspect, sentiment, range_


def build_cte(topic_id=None, aspect='', sentiment='', range_='all', *, scope=None):
    """Return (sql, params) defining two CTEs: `eligible` submissions and their `predictions`."""
    scope = data_scope() if scope is None else scope
    conditions = ["f.analysis_status = 'completed'", 'f.submitted_at <= now()']
    params: list = []
    # Keep temporary ADMIN-QA fixtures out of every public reporting scope.
    conditions.append("substr(f.reference_code, 1, 9) <> 'ADMIN-QA-'")
    if scope == 'development_research_preview':
        # Only seeded corpus records may bypass pending-review in this explicit
        # local preview. Unapproved citizen submissions remain private.
        conditions.append("((f.source = 'citizen_submission' AND f.moderation_status = 'approved')"
                          " OR (f.source = 'research_corpus' AND substr(f.reference_code, 1, 5) = 'DEMO-'"
                          " AND f.moderation_status IN ('approved', 'pending_review')))")
    elif scope == 'approved_citizen_and_research':
        conditions.append("f.moderation_status = 'approved'")
    elif scope == 'approved_citizen':
        conditions.extend(["f.moderation_status = 'approved'", "f.source = 'citizen_submission'"])
    else:
        raise ValueError('Unknown Public Insights scope')
    if topic_id is not None:
        # Same "effective topic" rule as admin reporting: admin assignment wins.
        conditions.append('coalesce(f.admin_topic_id, f.topic_id) = %s')
        params.append(topic_id)
    interval = RANGES.get(range_)
    if interval:
        # Whole days in Baguio time, matching admin reporting.
        conditions.append(
            "f.submitted_at >= ((date_trunc('day', now() AT TIME ZONE 'Asia/Manila') - %s::interval)"
            " AT TIME ZONE 'Asia/Manila')"
        )
        params.append(interval)

    # Aspect/sentiment filters keep submissions with a matching current prediction
    # and count only the matching predictions.
    pred_conditions, pred_params = [], []
    if aspect:
        pred_conditions.append('r.aspect_code = %s')
        pred_params.append(aspect)
    if sentiment:
        pred_conditions.append('r.sentiment_label = %s')
        pred_params.append(sentiment)
    predicate = ''.join(' AND ' + c for c in pred_conditions)
    if predicate:
        conditions.append(
            'EXISTS (SELECT 1 FROM public.analysis_results r WHERE r.submission_id = f.submission_id'
            ' AND r.comment_revision = f.comment_revision AND r.sentiment_label IS NOT NULL' + predicate + ')'
        )
        params.extend(pred_params)

    sql = (
        'WITH eligible AS ('
        ' SELECT f.submission_id, f.comment_revision,'
        "  coalesce(f.self_reported_language, 'Not Specified') AS language"
        ' FROM public.feedback_submissions f WHERE ' + ' AND '.join(conditions) +
        '), predictions AS ('
        ' SELECT r.submission_id, r.aspect_code, r.sentiment_label::text AS sentiment'
        ' FROM public.analysis_results r JOIN eligible e ON e.submission_id = r.submission_id'
        ' WHERE r.comment_revision = e.comment_revision AND r.sentiment_label IS NOT NULL' + predicate +
        ')'
    )
    return sql, params + pred_params


def empty_summary():
    return {'eligible_submissions': 0, 'aspect_assignments': 0, 'aspect_categories': 0, 'language_groups': 0}


@router.get('/filters')
def filter_options(response: Response):
    response.headers['Cache-Control'] = CACHE
    with database() as conn:
        topics = conn.execute(
            'SELECT topic_id AS id, topic_name AS name FROM public.policy_topics ORDER BY topic_name'
        ).fetchall()
        aspects = conn.execute(
            'SELECT aspect_code AS code, aspect_name AS name FROM public.aspect_categories ORDER BY aspect_code'
        ).fetchall()
    return {'topics': topics, 'aspects': aspects}


@router.get('')
def insights(response: Response, selected=Depends(public_filters)):
    response.headers['Cache-Control'] = CACHE
    scope = data_scope()
    cte, params = build_cte(*selected, scope=scope)
    generated_at = datetime.now(timezone.utc).isoformat()
    with database() as conn:
        summary = conn.execute(cte + """
            SELECT (SELECT count(*) FROM eligible) AS eligible_submissions,
                   (SELECT count(*) FROM predictions) AS aspect_assignments,
                   (SELECT count(DISTINCT aspect_code) FROM predictions) AS aspect_categories,
                   (SELECT count(DISTINCT language) FROM eligible) AS language_groups""", params).fetchone()

        eligible = summary['eligible_submissions']
        if 0 < eligible < MIN_GROUP_SIZE:
            # Too few contributors: say only that results are hidden, not how many there are.
            return {'suppressed': True, 'min_group_size': MIN_GROUP_SIZE, 'summary': empty_summary(),
                    'sentiments': [], 'top_aspects': [], 'generated_at': generated_at, 'data_scope': scope}

        sentiments = conn.execute(cte + """
            SELECT sentiment, count(*) AS count FROM predictions
            GROUP BY sentiment ORDER BY sentiment""", params).fetchall()
        top_aspects = conn.execute(cte + """
            SELECT c.aspect_code AS code, c.aspect_name AS name, count(*) AS count
            FROM predictions p JOIN public.aspect_categories c ON c.aspect_code = p.aspect_code
            GROUP BY c.aspect_code, c.aspect_name
            ORDER BY count DESC, c.aspect_code
            LIMIT %s""", params + [TOP_ASPECTS]).fetchall()

    return {'suppressed': False, 'min_group_size': MIN_GROUP_SIZE, 'summary': summary,
            'sentiments': sentiments, 'top_aspects': top_aspects, 'generated_at': generated_at, 'data_scope': scope}
