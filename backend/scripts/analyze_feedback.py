"""Analyze pending stored feedback on DEV only; dry run unless --apply.

Run from backend: python -m scripts.analyze_feedback --limit 5 --apply
Each completed record is committed atomically. Reruns skip completed records.
"""
import argparse
from pathlib import Path

import psycopg
from psycopg.conninfo import conninfo_to_dict
from psycopg.rows import dict_row
from dotenv import dotenv_values


def dev_config():
    cfg = dotenv_values(Path(__file__).resolve().parents[1] / '.env', interpolate=False)
    dev, prod, url = (cfg.get(k) for k in ('DEV_PROJECT_REF', 'PROD_PROJECT_REF', 'DATABASE_URL'))
    if cfg.get('APP_ENV') != 'development' or not dev or not prod or dev == prod or not url:
        raise SystemExit('Configure the development database and separate DEV/PROD refs in backend/.env.')
    try:
        p = conninfo_to_dict(url)
    except psycopg.Error:
        raise SystemExit('Invalid DATABASE_URL; check .env privately.') from None
    if (p.get('user') != f'postgres.{dev}' or not p.get('host', '').endswith('.pooler.supabase.com')
            or p.get('port') != '5432' or p.get('dbname') != 'postgres'
            or p.get('sslmode') not in ('require', 'verify-ca', 'verify-full')
            or 'hostaddr' in p or 'service' in p):
        raise SystemExit('Refusing: use the SSL-enabled development Session pooler URL.')
    return dev, url


def store(conn, item, result=None):
    """Check revision, text and status again under lock; never overwrite concurrent results."""
    with conn.transaction():
        current = conn.execute('''SELECT current_comment, comment_revision, analysis_status::text AS analysis_status
            FROM public.feedback_submissions WHERE submission_id=%s
            AND moderation_status<>'hidden' FOR UPDATE''', (item['submission_id'],)).fetchone()
        if current is None or any(current[k] != item[k] for k in ('current_comment','comment_revision','analysis_status')):
            return False
        if result is None:
            conn.execute("""UPDATE public.feedback_submissions SET analysis_status='failed',
                analysis_error='Feedback inference failed', analyzed_at=NULL, model_version=NULL
                WHERE submission_id=%s""", (item['submission_id'],))
            return True
        conn.execute('DELETE FROM public.analysis_results WHERE submission_id=%s', (item['submission_id'],))
        with conn.cursor() as cursor:
            cursor.executemany('''INSERT INTO public.analysis_results
                (submission_id,aspect_code,sentiment_label,comment_revision) VALUES (%s,%s,%s,%s)''',
                [(item['submission_id'], p['aspect_code'], p['sentiment'], item['comment_revision']) for p in result['predictions']])
        conn.execute("""UPDATE public.feedback_submissions SET analysis_status='completed',
            analysis_error=NULL, analyzed_at=now(), model_version=%s WHERE submission_id=%s""",
            (result['model_version'], item['submission_id']))
        return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--limit', type=int, default=0, help='Maximum records; 0 means all eligible pending records')
    parser.add_argument('--apply', action='store_true', help='Run inference and save predictions')
    parser.add_argument('--retry-failed', action='store_true', help='Include previously failed records')
    args = parser.parse_args()
    if args.limit < 0:
        parser.error('--limit must be nonnegative')
    dev, url = dev_config()
    statuses = ['pending', 'failed'] if args.retry_failed else ['pending']
    sql = '''SELECT submission_id, current_comment, comment_revision, analysis_status::text AS analysis_status
        FROM public.feedback_submissions WHERE moderation_status<>'hidden'
        AND analysis_status::text=ANY(%s::text[]) ORDER BY submission_id'''
    params = [statuses]
    if args.limit:
        sql += ' LIMIT %s'
        params.append(args.limit)
    print(f'Development project: {dev}')
    try:
        with psycopg.connect(url, connect_timeout=10, autocommit=True, row_factory=dict_row) as conn:
            items = conn.execute(sql, params).fetchall()
            print(f'Feedback records selected: {len(items)}')
            if not args.apply:
                print('Dry run: database read only. Add --apply to run model inference and save results.')
                return
            if not items:
                return
            if input('Type the DEVELOPMENT project reference to confirm: ').strip() != dev:
                raise SystemExit('Cancelled.')
            from app.ml.service import AnalysisService, ModelUnavailable
            from app.routers.analysis import AnalysisResponse
            engine = AnalysisService()
            engine._prepare()  # Validate both checkpoint paths, taxonomy and thresholds before writes.
            if engine.mode == 'sequential':
                print('Sequential mode reloads models for each comment; resident mode is faster if memory permits.')
            success = failed = skipped = assignments = 0
            for index, item in enumerate(items, 1):
                try:
                    result = AnalysisResponse.model_validate(engine.predict(item['current_comment'])).model_dump()
                except ModelUnavailable:
                    raise SystemExit('Model unavailable. Stopping without marking remaining records failed.') from None
                except Exception as exc:
                    if store(conn, item):
                        failed += 1
                    else:
                        skipped += 1
                    print(f'[{index}/{len(items)}] Inference failed ({type(exc).__name__}); no prediction stored.', flush=True)
                    # Stop on first unexpected inference failure rather than mass-marking records failed.
                    break
                if store(conn, item, result):
                    success += 1
                    assignments += len(result['predictions'])
                else:
                    skipped += 1
                print(f'[{index}/{len(items)}] Completed: {success} | Assignments: {assignments} | Skipped: {skipped}', flush=True)
            print(f'Completed: {success}; assignments: {assignments}; failed: {failed}; skipped: {skipped}')
            print('Source, moderation status, comments, and consent fields unchanged.')
            if failed:
                raise SystemExit('Stopped after inference error. Fix the model issue before retrying with --retry-failed.')
    except psycopg.Error:
        raise SystemExit('Database operation failed. Earlier committed records are preserved; check .env and migrations privately.') from None


if __name__ == '__main__':
    main()
