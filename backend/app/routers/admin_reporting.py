"""Authenticated, read-only administrator reporting over the existing schema."""
import csv
import io
import os
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response, Query
from app.routers.admin_auth import admin, database, no_cache

router = APIRouter(prefix='/api/v1/admin', tags=['Admin reporting'])
LANGUAGES = ['English', 'Tagalog', 'Ilocano', 'Code-Switched', 'Not Specified']

BASE_FIELDS = """SELECT f.submission_id, f.reference_code, f.comment_revision,
 f.source::text AS source, coalesce(f.admin_topic_id,f.topic_id) AS topic_id, f.standardized_policy_name, f.self_reported_language, f.submitted_at,
 f.analysis_status, f.moderation_status, t.topic_name"""
BASE = BASE_FIELDS + """ FROM public.feedback_submissions f
 LEFT JOIN public.policy_topics t ON t.topic_id=coalesce(f.admin_topic_id,f.topic_id)
 WHERE TRUE"""


def analytics_conditions():
    # Admin reporting includes pending and approved feedback records.
    # Flagged/hidden records remain in operational counts and the review queue.
    return ["f.moderation_status IN ('pending_review','approved')"]
CURRENT = """SELECT r.submission_id, r.aspect_code, r.sentiment_label
 FROM public.analysis_results r JOIN eligible e ON e.submission_id=r.submission_id
 WHERE e.analysis_status='completed' AND r.comment_revision=e.comment_revision"""
SENTIMENT_SQL = """count(*) FILTER (WHERE sentiment_label='positive') AS positive,
 count(*) FILTER (WHERE sentiment_label='neutral') AS neutral,
 count(*) FILTER (WHERE sentiment_label='negative') AS negative"""


def aspects(conn, cte, params):
    return conn.execute(cte + f""" SELECT c.aspect_code AS code,c.aspect_name AS name,
        count(p.submission_id) AS count, {SENTIMENT_SQL}
        FROM public.aspect_categories c LEFT JOIN predictions p ON p.aspect_code=c.aspect_code
        GROUP BY c.aspect_code,c.aspect_name ORDER BY count DESC,c.aspect_code""", params).fetchall()


def totals(conn, cte, params):
    return conn.execute(cte + """ SELECT
      (SELECT count(*) FROM eligible) AS eligible_submissions,
      (SELECT count(*) FROM eligible WHERE analysis_status='completed') AS analyzed_submissions,
      (SELECT count(*) FROM predictions) AS aspect_assignments,
      (SELECT count(*) FROM (SELECT submission_id FROM predictions GROUP BY submission_id HAVING count(*)>1) m) AS multi_aspect_submissions""", params).fetchone()


def source_counts(conn, cte, params):
    return conn.execute(cte + """ SELECT source, count(*) AS count
        FROM eligible GROUP BY source ORDER BY source""", params).fetchall()


def report_cte(topic_id, initiative, language, range_, aspect='', sentiment=''):
    conditions = analytics_conditions() + ['f.submitted_at <= now()']
    params = []
    # Internal comparison sentinel 0 means genuinely unassigned, never all topics.
    if topic_id == 0:
        conditions.append('coalesce(f.admin_topic_id,f.topic_id) IS NULL')
        topic_id = None
    for column, value in [('coalesce(f.admin_topic_id,f.topic_id)', topic_id), ('f.standardized_policy_name', initiative), ("coalesce(f.self_reported_language,'Not Specified')", language)]:
        if value is not None and value != '':
            conditions.append(f'{column}=%s')
            params.append(value)
    interval = {'7d':'6 days', '30d':'29 days', '90d':'89 days', '12m':'12 months'}.get(range_)
    if interval:
        conditions.append("f.submitted_at >= ((date_trunc('day',now() AT TIME ZONE 'Asia/Manila') - %s::interval) AT TIME ZONE 'Asia/Manila')")
        params.append(interval)
    # Aspect/sentiment filters select matching submissions and matching assignments.
    pconditions, pparams = [], []
    if aspect:
        pconditions.append('r.aspect_code=%s')
        pparams.append(aspect)
    if sentiment:
        pconditions.append('r.sentiment_label=%s')
        pparams.append(sentiment)
    predicate = ''.join(' AND '+c for c in pconditions)
    if predicate:
        conditions.append("f.analysis_status='completed' AND EXISTS (SELECT 1 FROM public.analysis_results r WHERE r.submission_id=f.submission_id AND r.comment_revision=f.comment_revision" + predicate + ')')
        params.extend(pparams)
    return 'WITH eligible AS (' + BASE + ' AND ' + ' AND '.join(conditions) + '), predictions AS (' + CURRENT + predicate + ')', params + pparams


def filters(topic_id: int | None = Query(None, gt=0), initiative: str = Query('', max_length=255),
            language: Literal['', 'English', 'Tagalog', 'Ilocano', 'Code-Switched', 'Not Specified']='',
            range_: Literal['7d','30d','90d','12m','all']=Query('all', alias='range'),
            aspect: str = Query('', pattern=r'^(?:A0[1-9]|A1[01])?$'),
            sentiment: Literal['','positive','neutral','negative']=''):
    return topic_id, initiative, language, range_, aspect, sentiment


@router.get('/overview')
def overview(response: Response, user=Depends(admin)):
    no_cache(response)
    cte = 'WITH eligible AS (' + BASE + "), predictions AS (" + CURRENT + ')'
    with database() as conn:
        counts = totals(conn, cte, [])
        sources = source_counts(conn, cte, [])
        review = conn.execute(cte + """ SELECT count(*) FILTER (WHERE moderation_status='pending_review') AS pending,
            count(*) FILTER (WHERE moderation_status='flagged') AS flagged,
            count(*) FILTER (WHERE moderation_status='hidden') AS hidden FROM eligible""", []).fetchone()
        # Overview charts exclude flagged and hidden records.
        approved, params = report_cte(None, '', '', 'all')
        breakdown = aspects(conn, approved, params)
        recent = conn.execute(cte + """ SELECT reference_code,coalesce(topic_name,'Unspecified') AS topic,
            moderation_status::text AS status, submitted_at FROM eligible ORDER BY submitted_at DESC,submission_id DESC LIMIT 3""", []).fetchall()
        topic_counts = conn.execute(cte + """ SELECT coalesce(topic_name,'Unspecified') AS name,count(*) AS count
            FROM eligible GROUP BY 1 ORDER BY count DESC,name""", []).fetchall()
    return {'summary': counts, 'sources': sources, 'review': review, 'aspects': breakdown, 'recent': recent, 'topics': topic_counts}


@router.get('/insights/filters')
def filter_options(response: Response, user=Depends(admin)):
    no_cache(response)
    with database() as conn:
        topics = conn.execute('SELECT topic_id AS id,topic_name AS name FROM public.policy_topics ORDER BY topic_name').fetchall()
        categories = conn.execute('SELECT aspect_code AS code,aspect_name AS name FROM public.aspect_categories ORDER BY aspect_code').fetchall()
        initiatives = conn.execute(BASE.replace(BASE_FIELDS, 'SELECT DISTINCT coalesce(f.admin_topic_id,f.topic_id) AS topic_id, f.standardized_policy_name AS name') + ' AND ' + ' AND '.join(analytics_conditions()) + " AND nullif(btrim(f.standardized_policy_name),'') IS NOT NULL ORDER BY name", []).fetchall()
    return {'topics':topics, 'initiatives': initiatives, 'languages':LANGUAGES, 'aspects':categories,
            'record_export_enabled': os.getenv('ADMIN_ENABLE_RECORD_EXPORT','false').lower()=='true'}


def monthly(conn, cte, params):
    return conn.execute(cte + f""" , months AS (
        SELECT to_char(date_trunc('month',submitted_at AT TIME ZONE 'Asia/Manila'),'YYYY-MM') AS month,
        count(*) AS eligible_submissions, count(*) FILTER (WHERE analysis_status='completed') AS analyzed_submissions
        FROM eligible GROUP BY 1), pm AS (
        SELECT to_char(date_trunc('month',e.submitted_at AT TIME ZONE 'Asia/Manila'),'YYYY-MM') AS month,
        count(*) AS aspect_assignments, {SENTIMENT_SQL}
        FROM predictions p JOIN eligible e USING(submission_id) GROUP BY 1)
        SELECT m.*,coalesce(pm.aspect_assignments,0) AS aspect_assignments,
        coalesce(pm.positive,0) AS positive,coalesce(pm.neutral,0) AS neutral,coalesce(pm.negative,0) AS negative
        FROM months m LEFT JOIN pm USING(month) ORDER BY month""", params).fetchall()


def report(conn, selected):
    cte, params = report_cte(*selected)
    return {'summary': totals(conn, cte, params), 'sources': source_counts(conn, cte, params), 'aspects': aspects(conn, cte, params), 'monthly': monthly(conn, cte, params),
            'generated_at': datetime.now(timezone.utc).isoformat()}


@router.get('/insights')
def insights(response: Response, selected=Depends(filters), user=Depends(admin)):
    no_cache(response)
    with database() as conn:
        return report(conn, selected)


def safe_cell(value):
    if isinstance(value,str) and (value.startswith(('\t', '\r', '\n')) or value.lstrip().startswith(('=', '+', '-', '@'))):
        return "'" + value
    return value


@router.get('/insights/export')
def export(kind: Literal['aggregated','records']='aggregated', selected=Depends(filters), user=Depends(admin)):
    output = io.StringIO(newline='')
    writer = csv.writer(output)
    def row(values):
        writer.writerow([safe_cell(value) for value in values])
    with database() as conn:
        if kind=='records':
            if os.getenv('ADMIN_ENABLE_RECORD_EXPORT','false').lower()!='true':
                raise HTTPException(403,'Record export is disabled.')
            cte, params = report_cte(*selected)
            records = conn.execute(cte + """ SELECT e.source,e.reference_code,e.topic_name,e.standardized_policy_name,
                coalesce(e.self_reported_language,'Not Specified') AS language,e.submitted_at,e.analysis_status::text AS analysis_status,
                p.aspect_code,p.sentiment_label::text AS sentiment_label FROM eligible e LEFT JOIN predictions p USING(submission_id)
                ORDER BY e.submitted_at DESC,e.submission_id,p.aspect_code LIMIT 100001""", params).fetchall()
            if len(records)>100000:
                raise HTTPException(413,'Narrow the filters before exporting.')
            row(['source','reference_code','policy_topic','initiative','language','submitted_at','analysis_status','aspect_code','sentiment'])
            for r in records:
                row([r['source'],r['reference_code'],r['topic_name'],r['standardized_policy_name'],r['language'],r['submitted_at'],r['analysis_status'],r['aspect_code'],r['sentiment_label']])
        else:
            data=report(conn,selected)
            keys=['eligible_submissions','analyzed_submissions','multi_aspect_submissions','aspect_assignments','positive','neutral','negative','valid_predictions','positive_pct','neutral_pct','negative_pct']
            row(['section','code_or_month','name',*keys,'topic_id_filter','initiative_filter','language_filter','date_range','aspect_filter','sentiment_filter','generated_at_utc'])
            def aggregate(section, code, name, values):
                values=dict(values)
                if all(k in values for k in ('positive','neutral','negative')):
                    n=sum(values[k] for k in ('positive','neutral','negative'))
                    values['valid_predictions']=n
                    for k in ('positive','neutral','negative'): values[k+'_pct']=round(values[k]*100/n,2) if n else ''
                row([section,code,name,*[values.get(k,'') for k in keys],*selected,data['generated_at']])
            aggregate('summary','','',dict(data['summary'], **{k:sum(a[k] for a in data['aspects']) for k in ('positive','neutral','negative')}))
            for item in data['sources']: aggregate('source',item['source'],item['source'],{'eligible_submissions':item['count']})
            for a in data['aspects']: aggregate('aspect',a['code'],a['name'],dict(a,aspect_assignments=a['count']))
            for m in data['monthly']: aggregate('month',m['month'],'',m)
    return Response(content='\ufeff'+output.getvalue(),media_type='text/csv; charset=utf-8',headers={'Content-Disposition':f'attachment; filename="citi-senti-feedback-{kind}.csv"','Cache-Control':'no-store'})
