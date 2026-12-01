"""Explicitly authorized, temporary development-only fixtures; never runs inference.
Use `create` to print two unique references; `cleanup BATCH` removes only that
batch's two precisely marked fixtures and their cascading dependent records.
"""
import argparse
import re
import secrets
from pathlib import Path

import psycopg
from psycopg.conninfo import conninfo_to_dict
from dotenv import dotenv_values


def config():
    cfg = dotenv_values(Path(__file__).resolve().parents[1] / '.env', interpolate=False)
    dev, prod, url = (cfg.get(k) for k in ('DEV_PROJECT_REF', 'PROD_PROJECT_REF', 'DATABASE_URL'))
    if cfg.get('APP_ENV') != 'development' or not dev or not prod or dev == prod or not url:
        raise SystemExit('Configure separate development and production projects in backend/.env.')
    try:
        params = conninfo_to_dict(url)
    except psycopg.Error:
        raise SystemExit('Invalid database URL.') from None
    if (params.get('user') != f'postgres.{dev}' or not params.get('host', '').endswith('.pooler.supabase.com')
            or params.get('port') != '5432' or params.get('dbname') != 'postgres'
            or params.get('sslmode') not in ('require', 'verify-ca', 'verify-full')
            or 'hostaddr' in params or 'service' in params):
        raise SystemExit('Refusing: use the SSL-enabled development Session pooler URL.')
    if input(f'Type the DEVELOPMENT project reference ({dev}) to confirm: ').strip() != dev:
        raise SystemExit('Cancelled.')
    return url


def marker(ref):
    return f'[SYNTHETIC ADMIN QA — NOT RESEARCH DATA: {ref}] Temporary topic assignment test.'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['create', 'cleanup'])
    parser.add_argument('batch', nargs='?')
    args = parser.parse_args()
    if args.action == 'create' and args.batch is not None:
        parser.error('create does not accept a batch.')
    if args.action == 'cleanup' and not re.fullmatch(r'[0-9a-f]{16}', args.batch or ''):
        parser.error('cleanup requires the exact 16-character batch ID printed by create.')
    url = config()
    if input('Type QA to confirm team-authorized temporary fixture changes: ').strip() != 'QA':
        raise SystemExit('Cancelled.')
    batch = args.batch or secrets.token_hex(8)
    refs = [f'ADMIN-QA-{batch}-{x}' for x in ('A', 'B')]
    try:
        with psycopg.connect(url, connect_timeout=10) as conn:
            if args.action == 'create':
                topics = conn.execute('SELECT topic_id, topic_name FROM public.policy_topics WHERE is_active ORDER BY topic_name LIMIT 2').fetchall()
                if len(topics) != 2:
                    raise SystemExit('At least two active policy topics are required.')
                for i, ref in enumerate(refs):
                    # research_corpus is the existing credential-free source enum;
                    # these clearly marked fixtures must be cleaned up before analysis.
                    conn.execute('''INSERT INTO public.feedback_submissions
                        (reference_code, original_comment, current_comment, source, topic_id)
                        VALUES (%s,%s,%s,'research_corpus',%s)''',
                        (ref, marker(ref), marker(ref), None if i == 0 else topics[1][0]))
                print('Created temporary QA batch:', batch)
                print(refs[0], 'Unassigned; assign to', topics[0][1], 'during testing.')
                print(refs[1], 'Submitted topic:', topics[1][1])
                print('Do not run bulk NLP analysis or publish reports until these fixtures are removed.')
                print('Cleanup: python -m scripts.admin_comparison_test_records cleanup', batch)
            else:
                removed = 0
                for ref in refs:
                    row = conn.execute('''DELETE FROM public.feedback_submissions
                        WHERE reference_code=%s AND original_comment=%s AND source='research_corpus'
                        RETURNING reference_code''', (ref, marker(ref))).fetchone()
                    if row:
                        removed += 1
                print(f'Removed {removed} matching fixtures (dependent analysis/review rows cascade).')
    except psycopg.Error:
        raise SystemExit('Database operation failed; transaction rolled back. Check configuration privately.') from None


if __name__ == '__main__':
    main()
