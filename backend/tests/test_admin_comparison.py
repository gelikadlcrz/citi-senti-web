import csv
import io
import os
import unittest
from contextlib import contextmanager
from unittest.mock import Mock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import admin_comparison as mod

TOPICS = [{'id': 1, 'name': 'Policy A'}, {'id': 2, 'name': 'Policy B'}]
COMMON = ('', 'all', '', '')
REPORT = {
    'summary': {'eligible_submissions': 8, 'analyzed_submissions': 2, 'aspect_assignments': 2, 'multi_aspect_submissions': 1},
    'sources': [{'source': 'research_corpus', 'count': 8}],
    'aspects': [{'code': 'A01', 'name': 'Benefits', 'count': 1, 'positive': 0, 'neutral': 0, 'negative': 0},
                {'code': 'A02', 'name': 'Enforcement', 'count': 1, 'positive': 1, 'neutral': 0, 'negative': 0}],
    'monthly': [{'month': '2026-11', 'eligible_submissions': 8, 'analyzed_submissions': 2, 'aspect_assignments': 2, 'positive': 1, 'neutral': 0, 'negative': 0}],
    'generated_at': '2026-12-01T00:00:00+00:00',
}


def csv_rows(response):
    return list(csv.DictReader(io.StringIO(response.content.decode('utf-8-sig'))))


class ComparisonTests(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(mod.router)
        self.app = app
        self.client = TestClient(app)
        app.dependency_overrides[mod.admin] = lambda: {'user_id': 1, 'full_name': 'Test admin'}
        self.conn = Mock()
        self.conn.execute.return_value.fetchall.return_value = TOPICS
        @contextmanager
        def fake_database():
            yield self.conn
        p = patch.object(mod, 'database', fake_database)
        p.start(); self.addCleanup(p.stop)
        self.base = '/api/v1/admin/insights/comparison'
        self.q = [('topic_ids', '1'), ('topic_ids', '2')]

    def test_authentication_required(self):
        self.app.dependency_overrides.clear()
        self.assertEqual(self.client.get(self.base, params=self.q).status_code, 401)

    def test_duplicate_and_missing_topics_rejected(self):
        for ids in ([1], [1, 1], [-1, 2], [1, 2, 3, 4, 5]):
            with self.subTest(ids=ids):
                self.assertEqual(self.client.get(self.base, params=[('topic_ids', x) for x in ids]).status_code, 422)
        self.assertEqual(self.client.get(self.base, params=[('topic_ids', 1), ('topic_ids', 3)]).status_code, 422)

    def test_unassigned_is_distinct_from_all_topics(self):
        from app.routers.admin_reporting import report_cte
        sql, params = report_cte(0, '', '', 'all')
        self.assertIn('coalesce(f.admin_topic_id,f.topic_id) IS NULL', sql)
        self.assertEqual(params, [])
        sql, params = report_cte(1, '', '', 'all')
        self.assertIn('coalesce(f.admin_topic_id,f.topic_id)=%s', sql)
        self.assertEqual(params, [1])
        with patch.object(mod, 'report', return_value=REPORT) as report:
            r = self.client.get(self.base, params=[('topic_ids',0),('topic_ids',1)])
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()['policies'][0]['name'], 'Unassigned / General Feedback')
        self.assertEqual(report.call_args_list[0].args[1][0], 0)

    def test_unassigned_supporting_records_and_export(self):
        q = [('topic_ids',0),('topic_ids',1)]
        self.conn.execute.return_value.fetchone.return_value = {'total': 0}
        # Mock rows are only used to exercise the route, not a live SQL test.
        r = self.client.get(self.base+'/records', params=[*q,('policy_id',0)])
        self.assertEqual(r.status_code, 200)
        self.assertIn('coalesce(f.admin_topic_id,f.topic_id) IS NULL', self.conn.execute.call_args.args[0])
        with patch.object(mod, 'report', return_value=REPORT):
            r = self.client.get(self.base+'/export', params=q)
        self.assertEqual(r.status_code, 200)
        self.assertIn('Unassigned / General Feedback', r.text)

    def test_reports_reuse_selected_filters_and_order(self):
        with patch.object(mod, 'report', return_value=REPORT) as report:
            r = self.client.get(self.base, params=[('topic_ids',2),('topic_ids',1),('language','English'),('aspect','A01'),('sentiment','positive'),('range','30d')])
        self.assertEqual(r.status_code, 200)
        self.assertEqual([p['id'] for p in r.json()['policies']], [2,1])
        self.assertEqual(report.call_args_list[0].args[1], (2,'','English','30d','A01','positive'))
        self.assertEqual(report.call_args_list[1].args[1][0], 1)

    def test_aggregated_export_has_denominators_and_blank_missing_sentiment(self):
        with patch.object(mod, 'report', return_value=REPORT):
            r=self.client.get(self.base+'/export', params=self.q)
        self.assertEqual(r.status_code,200)
        rows=csv_rows(r)
        summary=next(x for x in rows if x['section']=='summary')
        self.assertEqual(summary['eligible_submissions'],'8')
        self.assertEqual(summary['valid_predictions'],'1')
        a=next(x for x in rows if x['section']=='aspect' and x['code_or_month']=='A01')
        self.assertEqual(a['aspect_share_pct'],'12.5')
        self.assertEqual(a['valid_predictions'],'0')
        self.assertEqual(a['neutral_pct'],'')
        self.assertEqual({x['topic_id'] for x in rows},{'1','2'})

    def test_record_export_requires_permission(self):
        with patch.dict(os.environ, {'ADMIN_ENABLE_RECORD_EXPORT':'false'}):
            r=self.client.get(self.base+'/export',params=[*self.q,('kind','records')])
        self.assertEqual(r.status_code,403)

    def test_record_export_includes_pending_and_escapes_formulas(self):
        sample=dict(source='research_corpus', reference_code='=1+1', policy_topic='Policy A', initiative=None, language='Not Specified', submitted_at='2026-11-01', analysis_status='pending', aspect_code=None, sentiment=None)
        topic_result=Mock();topic_result.fetchall.return_value=TOPICS
        records=Mock();records.fetchall.return_value=[sample]
        self.conn.execute.side_effect=[topic_result, records, records]
        with patch.dict(os.environ,{'ADMIN_ENABLE_RECORD_EXPORT':'true'}):
            r=self.client.get(self.base+'/export',params=[*self.q,('kind','records')])
        self.assertEqual(r.status_code,200)
        row=csv_rows(r)[0]
        self.assertEqual(row['reference_code'],"'=1+1")
        self.assertEqual(row['analysis_status'],'pending')
        self.assertEqual(row['sentiment'],'')
        self.assertNotIn('original_comment',row)
        self.assertNotIn('access_code_hash',row)

    def test_supporting_records_selected_policy_only_and_page(self):
        self.assertEqual(self.client.get(self.base+'/records',params=[*self.q,('policy_id',3)]).status_code,422)
        topic_result=Mock();topic_result.fetchall.return_value=TOPICS
        total=Mock();total.fetchone.return_value={'total':12}
        records=Mock();records.fetchall.return_value=[]
        self.conn.execute.side_effect=[topic_result,total,records]
        r=self.client.get(self.base+'/records',params=[*self.q,('policy_id',2),('page',2),('page_size',5)])
        self.assertEqual(r.status_code,200)
        self.assertEqual(r.json()['total'],12)
        sql, params=self.conn.execute.call_args.args
        self.assertIn('r.comment_revision=e.comment_revision',sql)
        self.assertIn('f.original_comment',sql)
        self.assertEqual(params,[2,5,5])

if __name__=='__main__':
    unittest.main()
