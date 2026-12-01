"""Unit tests; no live database connections or credentials needed."""
from datetime import date, datetime, timezone
import unittest
from unittest.mock import patch

from fastapi import HTTPException
from app.routers.admin_feedback import (
    queue_where, check_expected, ModerationChange, write_database, detail,
)


class FeedbackTests(unittest.TestCase):
    def test_literal_search_bound(self):
        sql, params = queue_where(search="x%' OR 1=1 --")
        self.assertNotIn("OR 1=1 --", sql)
        self.assertEqual(params, ["x%' OR 1=1 --"] * 6)
        self.assertEqual(sql.count('%s'), len(params))

    def test_filters_current_revision_same_prediction(self):
        sql, params = queue_where(aspect='A04', sentiment='negative')
        self.assertIn("f.analysis_status='completed'", sql)
        self.assertIn('r.comment_revision=f.comment_revision', sql)
        self.assertEqual(sql.count('EXISTS'), 1)
        self.assertEqual(params, ['A04', 'negative'])

    def test_date_bounds_and_reanalysis(self):
        start, end = date(2026, 11, 1), date(2026, 11, 30)
        sql, params = queue_where(processing='reanalysis', date_from=start, date_to=end)
        self.assertIn('Asia/Manila', sql)
        self.assertIn('f.comment_revision>1', sql)
        self.assertIn('%s::date + 1', sql)
        self.assertEqual(params, [start, end])

    def test_conflicting_filters(self):
        for kwargs in ({'topic_id': 1, 'unspecified_topic': True},
                       {'date_from': date(2026, 11, 2), 'date_to': date(2026, 11, 1)}):
            with self.assertRaises(HTTPException) as error:
                queue_where(**kwargs)
            self.assertEqual(error.exception.status_code, 422)

    def test_stale_record(self):
        body = ModerationChange(action='approve', expected_revision=1,
                                expected_edited_at=None, expected_moderation_status='pending_review')
        row = {'comment_revision': 1, 'edited_at': None, 'moderation_status': 'pending_review'}
        check_expected(row, body)
        for changed in ({'comment_revision': 2}, {'edited_at': datetime.now(timezone.utc)}, {'moderation_status': 'flagged'}):
            with self.assertRaises(HTTPException) as error:
                check_expected({**row, **changed}, body)
            self.assertEqual(error.exception.status_code, 409)

    def test_writes_disabled_by_default(self):
        with patch.dict('os.environ', {}, clear=True):
            with self.assertRaises(HTTPException) as error:
                with write_database():
                    self.fail('Writes should not be enabled')
            self.assertEqual(error.exception.status_code, 403)

    def test_pending_detail_has_no_predictions(self):
        from unittest.mock import MagicMock
        conn = MagicMock()
        row = {'analysis_status': 'pending', 'comment_revision': 2}
        conn.execute.return_value.fetchone.return_value = row
        conn.execute.return_value.fetchall.return_value = []
        self.assertEqual(detail(conn, 1)['predictions'], [])
        self.assertEqual(conn.execute.call_count, 2)  # detail and audit only

    def test_moderation_update_audited(self):
        from unittest.mock import MagicMock
        from contextlib import nullcontext
        from fastapi import Response
        from app.routers import admin_feedback as module
        conn = MagicMock()
        body = ModerationChange(action='approve', expected_revision=1,
                                expected_edited_at=None, expected_moderation_status='pending_review')
        row = {'comment_revision': 1, 'edited_at': None, 'moderation_status': 'pending_review'}
        conn.execute.return_value.fetchone.return_value = row
        with patch.object(module, 'write_database', return_value=nullcontext(conn)), \
             patch.object(module, 'detail', return_value={'moderation_status': 'approved'}):
            result = module.moderate_feedback(7, body, Response(), {'user_id': 42})
        self.assertEqual(result['moderation_status'], 'approved')
        calls = conn.execute.call_args_list
        self.assertIn('FOR UPDATE', calls[0].args[0])
        self.assertEqual(calls[1].args[1], ('approved', 7))
        self.assertIn('INSERT INTO public.feedback_reviews', calls[2].args[0])
        self.assertEqual(calls[2].args[1], (7, 42, 'approve', 'pending_review', 'approved', None))

    def test_effective_topic_queue_filters(self):
        self.assertIn('coalesce(f.admin_topic_id,f.topic_id) IS NULL', queue_where(unspecified_topic=True)[0])
        sql, params = queue_where(topic_id=3)
        self.assertIn('coalesce(f.admin_topic_id,f.topic_id)=%s', sql)
        self.assertEqual(params, [3])

    def test_policy_override_preserves_submitted_topic_and_audits(self):
        import json
        from unittest.mock import MagicMock
        from contextlib import nullcontext
        from fastapi import Response
        from app.routers import admin_feedback as module
        conn = MagicMock()
        body = module.PolicyChange(standardized_policy_name='Test initiative', expected_policy_name='',
            admin_topic_id=3, expected_admin_topic_id=None, expected_submitted_topic_id=2,
            expected_revision=1, expected_edited_at=None, expected_moderation_status='pending_review')
        row = {'comment_revision': 1, 'edited_at': None, 'moderation_status': 'pending_review',
               'standardized_policy_name': '', 'topic_id': 2, 'admin_topic_id': None}
        conn.execute.return_value.fetchone.side_effect = [row, {'topic_id': 3}]
        with patch.object(module, 'write_database', return_value=nullcontext(conn)), \
             patch.object(module, 'detail', return_value={'topic_id': 3}):
            module.update_policy(7, body, Response(), {'user_id': 42})
        calls = conn.execute.call_args_list
        self.assertIn('SET standardized_policy_name=%s, admin_topic_id=%s', calls[2].args[0])
        self.assertEqual(calls[2].args[1], ('Test initiative', 3, 7))
        self.assertEqual(json.loads(calls[3].args[1][3])['effective_topic_id'], 2)
        self.assertEqual(json.loads(calls[3].args[1][4])['effective_topic_id'], 3)
        self.assertEqual(json.loads(calls[3].args[1][4])['submitted_topic_id'], 2)

    def test_stale_override_and_inactive_topic_rejected(self):
        from unittest.mock import MagicMock
        from contextlib import nullcontext
        from fastapi import Response
        from app.routers import admin_feedback as module
        body = module.PolicyChange(standardized_policy_name='', expected_policy_name='',
            admin_topic_id=3, expected_admin_topic_id=None, expected_submitted_topic_id=None,
            expected_revision=1, expected_edited_at=None, expected_moderation_status='pending_review')
        row = {'comment_revision': 1, 'edited_at': None, 'moderation_status': 'pending_review',
               'standardized_policy_name': '', 'topic_id': None, 'admin_topic_id': 2}
        for record, status in [(row, 409), ({**row, 'admin_topic_id': None}, 422)]:
            conn = MagicMock()
            conn.execute.return_value.fetchone.side_effect = [record, None]
            with patch.object(module, 'write_database', return_value=nullcontext(conn)):
                with self.assertRaises(HTTPException) as err:
                    module.update_policy(7, body, Response(), {'user_id': 42})
            self.assertEqual(err.exception.status_code, status)
            self.assertFalse(any('UPDATE public.feedback_submissions SET' in c.args[0] for c in conn.execute.call_args_list))
