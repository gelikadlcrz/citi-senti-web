"""Read-only local diagnosis of Public Insights eligibility; prints counts only.

Run from backend: python -m scripts.check_public_insights
"""
from fastapi import HTTPException

from app.routers.insights import MIN_GROUP_SIZE, build_cte, data_scope, database


def main():
    try:
        scope = data_scope()
        with database() as conn:
            print(f'Public Insights scope: {scope}')
            print('Source | Moderation | Analysis | Records')
            for row in conn.execute('''SELECT source::text, moderation_status::text,
                analysis_status::text, count(*) AS records
                FROM public.feedback_submissions GROUP BY 1,2,3 ORDER BY 1,2,3'''):
                print(' | '.join(str(row[k]) for k in ('source', 'moderation_status', 'analysis_status', 'records')))
            for date_range in ('all', '30d'):
                cte, params = build_cte(range_=date_range, scope=scope)
                row = conn.execute(cte + ''' SELECT (SELECT count(*) FROM eligible) AS submissions,
                    (SELECT count(*) FROM predictions) AS predictions''', params).fetchone()
                print(f'{date_range}: {row["submissions"]} eligible submissions; {row["predictions"]} valid aspect predictions')
                if 0 < row['submissions'] < MIN_GROUP_SIZE:
                    print(f'  Public results suppressed (minimum {MIN_GROUP_SIZE} submissions).')
    except HTTPException as exc:
        raise SystemExit(f'Public Insights check failed: {exc.detail}') from None


if __name__ == '__main__':
    main()
