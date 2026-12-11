"""Authenticated multi-policy reporting. Uses existing reporting eligibility rules."""
import csv
import io
import os
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response

from app.routers.admin_auth import admin, database, no_cache
from app.routers.admin_reporting import filters, report, report_cte, safe_cell

router = APIRouter(prefix='/api/v1/admin/insights/comparison', tags=['Admin comparison'])
MAX_TOPICS = 4
MAX_EXPORT_ROWS = 100_000
SENTIMENTS = ('positive', 'neutral', 'negative')


def comparison_filters(topic_ids: list[int] = Query(...), selected=Depends(filters)):
    if not 2 <= len(topic_ids) <= MAX_TOPICS or len(set(topic_ids)) != len(topic_ids) or min(topic_ids) < 0:
        raise HTTPException(422, 'Select two to four distinct policy topics.')
    if selected[0] is not None or selected[1]:
        raise HTTPException(422, 'Comparison accepts policy topic IDs, not a single topic or initiative.')
    return topic_ids, selected[2:]


def resolve_topics(conn, ids):
    rows = conn.execute('SELECT topic_id AS id, topic_name AS name FROM public.policy_topics WHERE topic_id = ANY(%s::bigint[])', (ids,)).fetchall()
    by_id = {r['id']: r for r in rows}
    # Virtual bucket; no fake row is inserted into policy_topics.
    by_id[0] = {'id': 0, 'name': 'Unassigned / General Feedback'}
    if any(i not in by_id for i in ids):
        raise HTTPException(422, 'One or more selected policy topics no longer exist.')
    return [by_id[i] for i in ids]


def selected_for(topic_id, common):
    return (topic_id, '', *common)


@router.get('')
def comparison(response: Response, selection=Depends(comparison_filters), user=Depends(admin)):
    no_cache(response)
    ids, common = selection
    with database() as conn:
        topics = resolve_topics(conn, ids)
        return {'policies': [{**t, 'report': report(conn, selected_for(t['id'], common))} for t in topics]}


@router.get('/records')
def supporting_records(response: Response, policy_id: int = Query(..., ge=0),
                       page: int = Query(1, ge=1, le=100000), page_size: int = Query(10, ge=1, le=50),
                       selection=Depends(comparison_filters), user=Depends(admin)):
    no_cache(response)
    ids, common = selection
    if policy_id not in ids:
        raise HTTPException(422, 'Select a policy included in this comparison.')
    with database() as conn:
        resolve_topics(conn, ids)
        cte, params = report_cte(*selected_for(policy_id, common))
        total = conn.execute(cte + ' SELECT count(*) AS total FROM eligible', params).fetchone()['total']
        items = conn.execute(cte + """, page_rows AS (
            SELECT * FROM eligible ORDER BY submitted_at DESC, submission_id DESC LIMIT %s OFFSET %s
        ) SELECT e.submission_id, e.reference_code, coalesce(e.topic_name, 'Unassigned / General Feedback') AS topic_name, e.submitted_at, e.source,
            coalesce(e.self_reported_language, 'Not Specified') AS language,
            e.analysis_status::text AS analysis_status, f.original_comment, f.current_comment,
            coalesce((SELECT json_agg(json_build_object('aspect_code', p.aspect_code,
                'sentiment_label', p.sentiment_label::text) ORDER BY p.aspect_code)
                FROM predictions p WHERE p.submission_id=e.submission_id), '[]'::json) AS predictions
            FROM page_rows e JOIN public.feedback_submissions f USING(submission_id)
            ORDER BY e.submitted_at DESC, e.submission_id DESC""", [*params, page_size, (page-1)*page_size]).fetchall()
    return {'items': items, 'total': total, 'page': page, 'page_size': page_size}


AGG_KEYS = ['eligible_submissions', 'analyzed_submissions', 'multi_aspect_submissions', 'aspect_assignments',
            'aspect_submission_count', 'aspect_share_pct', *SENTIMENTS, 'valid_predictions',
            'positive_pct', 'neutral_pct', 'negative_pct']


def aggregate_rows(topic, data, common):
    def row(section, code, name, values):
        values = dict(values)
        if all(k in values for k in SENTIMENTS):
            n = sum(values[k] for k in SENTIMENTS)
            values['valid_predictions'] = n
            for k in SENTIMENTS:
                values[k+'_pct'] = round(values[k]*100/n, 2) if n else ''
        return [topic['id'], topic['name'], section, code, name, *[values.get(k, '') for k in AGG_KEYS], *common, data['generated_at']]
    summary = data['summary']
    yield row('summary', '', '', dict(summary, **{k: sum(a[k] for a in data['aspects']) for k in SENTIMENTS}))
    for source in data['sources']:
        yield row('source', source['source'], source['source'], {'eligible_submissions': source['count']})
    for a in data['aspects']:
        if common[2] and common[2] != a['code']:
            continue
        n = summary['eligible_submissions']
        yield row('aspect', a['code'], a['name'], dict(a, eligible_submissions=n, aspect_assignments=a['count'],
                  aspect_submission_count=a['count'], aspect_share_pct=round(a['count']*100/n, 2) if n else ''))
    for m in data['monthly']:
        yield row('month', m['month'], '', m)


@router.get('/export')
def export_comparison(kind: Literal['aggregated', 'records'] = 'aggregated',
                      selection=Depends(comparison_filters), user=Depends(admin)):
    ids, common = selection
    if kind == 'records' and os.getenv('ADMIN_ENABLE_RECORD_EXPORT', 'false').lower() != 'true':
        raise HTTPException(403, 'Record export is disabled.')
    output = io.StringIO(newline='')
    writer = csv.writer(output)
    def row(values):
        writer.writerow([safe_cell(v) for v in values])
    filter_columns = ['language_filter', 'date_range', 'aspect_filter', 'sentiment_filter']
    with database() as conn:
        topics = resolve_topics(conn, ids)
        if kind == 'aggregated':
            row(['topic_id', 'policy_topic', 'section', 'code_or_month', 'name', *AGG_KEYS, *filter_columns, 'generated_at_utc'])
            for t in topics:
                for values in aggregate_rows(t, report(conn, selected_for(t['id'], common)), common):
                    row(values)
        else:
            columns = ['source', 'reference_code', 'policy_topic', 'initiative', 'language', 'submitted_at', 'analysis_status', 'aspect_code', 'sentiment']
            row(['topic_id', *columns, *filter_columns])
            remaining = MAX_EXPORT_ROWS
            for t in topics:
                cte, params = report_cte(*selected_for(t['id'], common))
                records = conn.execute(cte + """ SELECT e.source,e.reference_code,coalesce(e.topic_name, 'Unassigned / General Feedback') AS policy_topic,
                    e.standardized_policy_name AS initiative,coalesce(e.self_reported_language,'Not Specified') AS language,
                    e.submitted_at,e.analysis_status::text AS analysis_status,p.aspect_code,p.sentiment_label::text AS sentiment
                    FROM eligible e LEFT JOIN predictions p USING(submission_id)
                    ORDER BY e.submitted_at DESC,e.submission_id,p.aspect_code LIMIT %s""", [*params, remaining+1]).fetchall()
                if len(records) > remaining:
                    raise HTTPException(413, 'Narrow the filters before exporting.')
                remaining -= len(records)
                for r in records:
                    row([t['id'], *[r[k] for k in columns], *common])
    return Response(content='\ufeff'+output.getvalue(), media_type='text/csv; charset=utf-8',
                    headers={'Content-Disposition': f'attachment; filename="citi-senti-comparison-{kind}.csv"', 'Cache-Control':'no-store'})
