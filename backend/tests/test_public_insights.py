"""Public Insights regression tests. No live database or credentials required."""
import os
import sqlite3
import unittest
from contextlib import contextmanager
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import insights as mod


class FixtureDatabase:
    """Run the all-time CTE against synthetic rows in SQLite.

    Only PostgreSQL's parameter and cast syntax are adapted. Date-range SQL
    is checked separately; production PostgreSQL integration is not simulated.
    """

    def __init__(self):
        self.conn = sqlite3.connect(':memory:', check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.create_function('now', 0, lambda: '2026-12-12')
        self.conn.executescript('''
            ATTACH DATABASE ':memory:' AS public;
            CREATE TABLE public.feedback_submissions (
                submission_id INTEGER, comment_revision INTEGER, reference_code TEXT,
                source TEXT, moderation_status TEXT, analysis_status TEXT, submitted_at TEXT,
                admin_topic_id INTEGER, topic_id INTEGER, self_reported_language TEXT);
            CREATE TABLE public.analysis_results (
                submission_id INTEGER, comment_revision INTEGER, aspect_code TEXT, sentiment_label TEXT);
            CREATE TABLE public.aspect_categories (aspect_code TEXT, aspect_name TEXT);
            INSERT INTO public.aspect_categories VALUES ('A01', 'Aspect one'), ('A02', 'Aspect two');
        ''')
        rows = [
            (1, 'CIT-1', 'citizen_submission', 'approved', 'completed'),
            (2, 'CIT-2', 'citizen_submission', 'pending_review', 'completed'),
            (3, 'DEMO-3', 'research_corpus', 'pending_review', 'completed'),
            (4, 'DEMO-4', 'research_corpus', 'approved', 'completed'),
            (5, 'DEMO-5', 'research_corpus', 'flagged', 'completed'),
            (6, 'DEMO-6', 'research_corpus', 'hidden', 'completed'),
            (7, 'DEMO-7', 'research_corpus', 'pending_review', 'pending'),
            (8, 'ADMIN-QA-8', 'research_corpus', 'approved', 'completed'),
            (9, 'OTHER-9', 'research_corpus', 'pending_review', 'completed'),
            (10, 'DEMO-10', 'research_corpus', 'pending_review', 'completed'),
            (11, 'DEMO-11', 'research_corpus', 'pending_review', 'completed'),
            (12, 'CIT-12', 'citizen_submission', 'approved', 'pending'),
            (13, 'DEMO-13', 'research_corpus', 'approved', 'processing'),
            (14, 'DEMO-14', 'research_corpus', 'approved', 'failed'),
            (15, 'CIT-15', 'citizen_submission', 'hidden', 'completed'),
            (16, 'CIT-16', 'citizen_submission', 'flagged', 'completed'),
            (17, 'CIT-17', 'citizen_submission', 'approved', 'completed'),
        ]
        for n, ref, source, moderation, analysis in rows:
            self.conn.execute('INSERT INTO public.feedback_submissions VALUES (?,2,?,?,?,?,?,NULL,1,NULL)',
                              (n, ref, source, moderation, analysis, '2026-09-01'))
            self.conn.execute("INSERT INTO public.analysis_results VALUES (?,2,'A01','positive')", (n,))
        self.conn.execute("UPDATE public.feedback_submissions SET admin_topic_id=2 WHERE submission_id=3")
        self.conn.execute("UPDATE public.feedback_submissions SET submitted_at='2027-01-01' WHERE submission_id=17")
        self.conn.execute("INSERT INTO public.analysis_results VALUES (3,2,'A02','negative'), (3,1,'A02','positive'), (4,2,'A02',NULL)")

    def execute(self, sql, params=()):
        return self.conn.execute(sql.replace('::text', '').replace('%s', '?'), params)


class PublicInsightsTests(unittest.TestCase):
    def setUp(self):
        self.db = FixtureDatabase()
        self.addCleanup(self.db.conn.close)
        @contextmanager
        def fake_database():
            yield self.db
        p = patch.object(mod, 'database', fake_database)
        p.start()
        self.addCleanup(p.stop)
        app = FastAPI()
        app.include_router(mod.router)
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        self.base = '/api/v1/insights'

    def eligible(self, *args):
        cte, params = mod.build_cte(*args)
        return [r[0] for r in self.db.execute(cte + ' SELECT submission_id FROM eligible ORDER BY submission_id', params)]

    def approve(self, *ids):
        self.db.conn.executemany("UPDATE public.feedback_submissions SET moderation_status='approved' WHERE submission_id=?", [(n,) for n in ids])

    def test_only_approved_completed_records_from_both_sources(self):
        self.assertEqual(self.eligible(), [1, 4])

    def test_legacy_environment_flags_cannot_bypass_approval(self):
        with patch.dict(os.environ, {'PUBLIC_INSIGHTS_PREVIEW_RESEARCH': 'true',
                                     'PUBLIC_INSIGHTS_INCLUDE_RESEARCH': 'true', 'APP_ENV': 'development'}):
            self.assertEqual(self.eligible(), [1, 4])
            with patch.object(mod, 'MIN_GROUP_SIZE', 1):
                self.assertEqual(self.client.get(self.base).json()['summary']['eligible_submissions'], 2)

    def test_approval_and_revocation_update_public_statistics(self):
        with patch.object(mod, 'MIN_GROUP_SIZE', 1):
            self.assertEqual(self.client.get(self.base).json()['summary']['eligible_submissions'], 2)
            self.approve(2, 3)
            self.assertEqual(self.client.get(self.base).json()['summary']['eligible_submissions'], 4)
            self.db.conn.execute("UPDATE public.feedback_submissions SET moderation_status='hidden' WHERE submission_id=3")
            self.db.conn.execute("UPDATE public.feedback_submissions SET moderation_status='flagged' WHERE submission_id=2")
            self.assertEqual(self.client.get(self.base).json()['summary']['eligible_submissions'], 2)

    def test_api_returns_real_counts_and_scope_by_default_all_time(self):
        self.approve(3, 10, 11)
        with patch.object(mod, 'MIN_GROUP_SIZE', 5):
            response = self.client.get(self.base)
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data['data_scope'], 'approved_citizen_and_research')
        self.assertFalse(data['suppressed'])
        self.assertEqual(data['summary']['eligible_submissions'], 5)
        self.assertEqual(data['summary']['aspect_assignments'], 6)
        self.assertEqual(data['summary']['aspect_categories'], 2)
        self.assertEqual(data['sentiments'], [{'sentiment': 'negative', 'count': 1}, {'sentiment': 'positive', 'count': 5}])
        self.assertEqual(data['top_aspects'][0]['count'], 5)
        self.assertEqual(response.headers['cache-control'], 'no-store')

    def test_filter_matches_same_prediction_and_effective_topic(self):
        self.assertEqual(self.eligible(2, 'A02', 'negative', 'all'), [])
        self.approve(3)
        self.assertEqual(self.eligible(2, 'A02', 'negative', 'all'), [3])
        self.assertEqual(self.eligible(2, 'A02', 'positive', 'all'), [])
        self.assertEqual(self.eligible(1, 'A02', 'negative', 'all'), [])

    def test_small_group_is_suppressed_and_zero_is_not(self):
        with patch.object(mod, 'MIN_GROUP_SIZE', 5):
            small = self.client.get(self.base).json()
            empty = self.client.get(self.base, params={'aspect': 'A11'}).json()
        self.assertTrue(small['suppressed'])
        self.assertEqual(small['summary'], mod.empty_summary())
        self.assertEqual(small['sentiments'], [])
        self.assertEqual(small['top_aspects'], [])
        self.assertFalse(empty['suppressed'])
        self.assertEqual(empty['summary'], mod.empty_summary())

    def test_date_range_still_parameterized_in_manila_time(self):
        sql, params = mod.build_cte(2, 'A02', 'negative', '30d')
        self.assertIn("AT TIME ZONE 'Asia/Manila'", sql)
        self.assertEqual(params, [2, '29 days', 'A02', 'negative', 'A02', 'negative'])
        self.assertEqual(sql.count('%s'), len(params))

    def test_approval_does_not_publish_unfinished_analysis(self):
        self.approve(7)
        self.assertEqual(self.eligible(), [1, 4])
        self.db.conn.execute("UPDATE public.feedback_submissions SET analysis_status='completed' WHERE submission_id=7")
        self.assertEqual(self.eligible(), [1, 4, 7])


if __name__ == '__main__':
    unittest.main()
