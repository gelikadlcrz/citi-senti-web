"""Read-only report eligibility diagnostic; never prints comment text or secrets."""
import os
from pathlib import Path
import psycopg
from dotenv import load_dotenv

BASE = "TRUE"
ELIGIBLE = BASE + " AND f.moderation_status IN ('pending_review','approved') AND f.submitted_at <= now()"
CURRENT = "f.analysis_status='completed' AND r.comment_revision=f.comment_revision"

def main():
    load_dotenv(Path(__file__).resolve().parents[1] / '.env')
    try:
        with psycopg.connect(os.environ['DATABASE_URL'], connect_timeout=10) as conn:
            conn.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
            print('Moderation | Analysis | Feedback records')
            for row in conn.execute('SELECT moderation_status, analysis_status, count(*) FROM public.feedback_submissions GROUP BY 1,2 ORDER BY 1,2'):
                print(' | '.join(map(str,row)))
            n = conn.execute('SELECT count(*) FROM public.feedback_submissions f WHERE '+BASE).fetchone()[0]
            a,b = conn.execute("SELECT count(*), count(*) FILTER (WHERE analysis_status='completed') FROM public.feedback_submissions f WHERE "+ELIGIBLE).fetchone()
            p,s = conn.execute('SELECT count(*),count(r.sentiment_label) FROM public.analysis_results r JOIN public.feedback_submissions f USING(submission_id) WHERE '+ELIGIBLE+' AND '+CURRENT).fetchone()
            print(f'Admin dashboard total submissions: {n}')
            print(f'Admin policy analytics eligible submissions: {a}')
            print(f'Eligible analyzed submissions: {b}')
            print(f'Eligible current-revision aspect assignments: {p}')
            print(f'Eligible valid sentiment predictions: {s}')
    except (psycopg.Error, KeyError):
        raise SystemExit('Reporting data check failed. Verify backend/.env and migrations.') from None

if __name__ == '__main__':
    main()
