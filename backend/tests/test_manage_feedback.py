"""Isolated citizen lookup tests; never connect to a real database."""
import unittest
from unittest.mock import MagicMock, patch

import psycopg
from fastapi import FastAPI
from fastapi.testclient import TestClient
from app.routers import manage_feedback as mf


class ManageFeedbackTests(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(mf.router)
        self.client = TestClient(app)
        self.url = '/api/v1/manage-feedback/lookup'
        self.payload = {'reference_code': 'CITI-TEST', 'access_code': 'test-private-code'}
        self.row = dict(reference_code='CITI-TEST', current_comment='Sample feedback',
                        comment_revision=1, topic_id=None, topic_name=None,
                        citizen_policy_reference=None, self_reported_language='English',
                        submitted_at='2026-12-02T00:00:00Z', edited_at=None,
                        analysis_status='completed', moderation_status='pending_review',
                        access_code_hash=mf.password_hash.hash(self.payload['access_code']))
        guard = patch.object(mf.psycopg, 'connect', side_effect=AssertionError('Real DB access forbidden'))
        guard.start()
        self.addCleanup(guard.stop)
        limit = patch.object(mf, 'limiter', mf.LookupLimiter())
        limit.start()
        self.addCleanup(limit.stop)
        self.conn = MagicMock()
        self.cur = self.conn.__enter__.return_value.cursor.return_value.__enter__.return_value
        self.cur.fetchone.return_value = self.row

    def test_valid_credentials(self):
        with patch.object(mf, 'get_connection', return_value=self.conn):
            res = self.client.post(self.url, json=self.payload)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()['current_comment'], 'Sample feedback')
        self.assertNotIn('access_code_hash', res.json())
        self.assertNotIn('access_code', res.json())
        self.assertEqual(res.headers['cache-control'], 'no-store')
        sql, params = self.cur.execute.call_args.args
        self.assertIn("f.source = 'citizen_submission'", sql)
        self.assertEqual(params, ('CITI-TEST',))

    def test_wrong_code_and_unknown_reference_same_error(self):
        with patch.object(mf, 'get_connection', return_value=self.conn):
            wrong = self.client.post(self.url, json={**self.payload, 'access_code': 'wrong'})
            self.cur.fetchone.return_value = None
            missing = self.client.post(self.url, json=self.payload)
        self.assertEqual(wrong.status_code, 401)
        self.assertEqual(missing.status_code, 401)
        self.assertEqual(wrong.json(), missing.json())
        self.assertEqual(wrong.headers['cache-control'], 'no-store')

    def test_missing_hash_denied(self):
        self.row['access_code_hash'] = None
        with patch.object(mf, 'get_connection', return_value=self.conn):
            res = self.client.post(self.url, json=self.payload)
        self.assertEqual(res.status_code, 401)

    def test_invalid_input_not_echoed(self):
        with patch.object(mf, 'get_connection') as connect:
            res = self.client.post(self.url, json={**self.payload, 'access_code': 'x' * 129})
        self.assertEqual(res.status_code, 422)
        self.assertNotIn('x' * 129, res.text)
        self.assertEqual(res.headers['cache-control'], 'no-store')
        connect.assert_not_called()

    def test_database_error_is_generic(self):
        with patch.object(mf, 'get_connection', side_effect=psycopg.OperationalError('private error')):
            res = self.client.post(self.url, json=self.payload)
        self.assertEqual(res.status_code, 503)
        self.assertNotIn('private error', res.text)

    def test_rate_limit(self):
        with patch.object(mf, 'lookup_submission', side_effect=mf.HTTPException(401, mf.INVALID)) as lookup:
            for _ in range(10):
                self.assertEqual(self.client.post(self.url, json=self.payload).status_code, 401)
            res = self.client.post(self.url, json=self.payload)
        self.assertEqual(res.status_code, 429)
        self.assertEqual(lookup.call_count, 10)
        self.assertIn('retry-after', res.headers)


    def update_payload(self, **changes):
        return {
            **self.payload,
            'comment': 'Sample feedback',
            'topic_id': None,
            'policy_reference': '',
            'language': 'English',
            'consent': True,
            'expected_revision': 1,
            'expected_edited_at': None,
            **changes,
        }

    def prepare_update(self):
        self.row['submission_id'] = 42

        self.cur.fetchone.side_effect = [
            self.row,
            {
                'edited_at': '2026-12-03T00:00:00Z',
                'analysis_status': 'completed',
            },
        ]

    def test_update_wrong_credentials(self):
        self.row['submission_id'] = 42

        with (
            patch.object(
                mf, 'get_connection', return_value=self.conn
            ),
            patch.object(mf.service, 'predict') as predict,
        ):
            res = self.client.post(
                '/api/v1/manage-feedback/update',
                json=self.update_payload(
                    access_code='wrong-code',
                    comment='Edited feedback',
                ),
            )

        self.assertEqual(res.status_code, 401)
        self.assertEqual(self.cur.execute.call_count, 1)
        predict.assert_not_called()

    def test_update_requires_explicit_consent(self):
        with patch.object(mf, 'get_connection') as connect:
            res = self.client.post(
                '/api/v1/manage-feedback/update',
                json=self.update_payload(consent=False),
            )

        self.assertEqual(res.status_code, 422)
        self.assertEqual(res.headers['cache-control'], 'no-store')
        connect.assert_not_called()

    def test_update_rejects_blank_comment(self):
        with patch.object(mf, 'get_connection') as connect:
            res = self.client.post(
                '/api/v1/manage-feedback/update',
                json=self.update_payload(comment='   '),
            )

        self.assertEqual(res.status_code, 422)
        connect.assert_not_called()

    def test_update_rejects_long_comment(self):
        with patch.object(mf, 'get_connection') as connect:
            res = self.client.post(
                '/api/v1/manage-feedback/update',
                json=self.update_payload(comment='x' * 1001),
            )

        self.assertEqual(res.status_code, 422)
        connect.assert_not_called()

    def test_update_rejects_stale_revision(self):
        self.row['comment_revision'] = 2

        with patch.object(
            mf, 'get_connection', return_value=self.conn
        ):
            res = self.client.post(
                '/api/v1/manage-feedback/update',
                json=self.update_payload(
                    comment='Edited feedback',
                ),
            )

        self.assertEqual(res.status_code, 409)
        self.assertEqual(self.cur.execute.call_count, 1)

    def test_update_rejects_stale_timestamp(self):
        from datetime import datetime, timezone

        self.row['edited_at'] = datetime(
            2026, 12, 3, tzinfo=timezone.utc
        )

        with patch.object(
            mf, 'get_connection', return_value=self.conn
        ):
            res = self.client.post(
                '/api/v1/manage-feedback/update',
                json=self.update_payload(
                    language='Tagalog',
                ),
            )

        self.assertEqual(res.status_code, 409)
        self.assertEqual(self.cur.execute.call_count, 1)

    def test_update_rejects_no_changes(self):
        with patch.object(
            mf, 'get_connection', return_value=self.conn
        ):
            res = self.client.post(
                '/api/v1/manage-feedback/update',
                json=self.update_payload(),
            )

        self.assertEqual(res.status_code, 422)
        self.assertEqual(self.cur.execute.call_count, 1)

    def test_metadata_update_preserves_analysis(self):
        self.prepare_update()

        with (
            patch.object(
                mf, 'get_connection', return_value=self.conn
            ),
            patch.object(mf.service, 'predict') as predict,
        ):
            res = self.client.post(
                '/api/v1/manage-feedback/update',
                json=self.update_payload(
                    language='Tagalog',
                ),
            )

        self.assertEqual(res.status_code, 200)

        body = res.json()

        self.assertTrue(body['saved'])
        self.assertFalse(body['text_changed'])
        self.assertEqual(body['comment_revision'], 1)
        self.assertEqual(body['analysis_status'], 'completed')
        self.assertEqual(
            body['moderation_status'], 'pending_review'
        )

        predict.assert_not_called()

        calls = self.cur.execute.call_args_list
        self.assertEqual(len(calls), 2)

        update_sql = calls[1].args[0]

        self.assertNotIn('original_comment', update_sql)
        self.assertNotIn('comment_revision =', update_sql)
        self.assertNotIn('analysis_status =', update_sql)
        self.assertIn(
            "moderation_status = 'pending_review'",
            update_sql,
        )

    def test_comment_update_triggers_reanalysis(self):
        self.prepare_update()

        result = {
            'model_version': 'test',
            'predictions': [],
        }

        with (
            patch.object(
                mf, 'get_connection', return_value=self.conn
            ),
            patch.object(
                mf.service, 'predict', return_value=result
            ) as predict,
            patch.object(
                mf, 'save_analysis', return_value=True
            ) as save,
        ):
            res = self.client.post(
                '/api/v1/manage-feedback/update',
                json=self.update_payload(
                    comment='Edited feedback',
                ),
            )

        self.assertEqual(res.status_code, 200)

        body = res.json()

        self.assertTrue(body['saved'])
        self.assertTrue(body['text_changed'])
        self.assertEqual(body['comment_revision'], 2)
        self.assertEqual(body['analysis_status'], 'completed')
        self.assertNotIn('access_code', body)
        self.assertNotIn('access_code_hash', body)
        self.assertEqual(res.headers['cache-control'], 'no-store')

        predict.assert_called_once_with('Edited feedback')
        save.assert_called_once_with(42, result, revision=2)

        calls = self.cur.execute.call_args_list

        self.assertEqual(len(calls), 3)
        self.assertIn('FOR UPDATE', calls[0].args[0])
        self.assertNotIn('original_comment', calls[1].args[0])

        self.assertIn(
            'DELETE FROM public.analysis_results',
            calls[2].args[0],
        )
        self.assertEqual(calls[2].args[1], (42,))

        self.conn.__exit__.assert_called_once_with(
            None, None, None
        )

    def test_update_model_failure_keeps_feedback(self):
        self.prepare_update()

        with (
            patch.object(
                mf, 'get_connection', return_value=self.conn
            ),
            patch.object(
                mf.service,
                'predict',
                side_effect=RuntimeError('Model unavailable'),
            ),
            patch.object(
                mf, 'mark_failed', return_value=True
            ) as failed,
        ):
            res = self.client.post(
                '/api/v1/manage-feedback/update',
                json=self.update_payload(
                    comment='Edited feedback',
                ),
            )

        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.json()['saved'])
        self.assertEqual(res.json()['comment_revision'], 2)
        self.assertEqual(res.json()['analysis_status'], 'failed')

        failed.assert_called_once_with(42, revision=2)

        self.conn.__exit__.assert_called_once_with(
            None, None, None
        )

    def test_update_database_failure_skips_inference(self):
        with (
            patch.object(
                mf,
                'get_connection',
                side_effect=psycopg.OperationalError(
                    'Private database error'
                ),
            ),
            patch.object(mf.service, 'predict') as predict,
        ):
            res = self.client.post(
                '/api/v1/manage-feedback/update',
                json=self.update_payload(
                    comment='Edited feedback',
                ),
            )

        self.assertEqual(res.status_code, 503)
        self.assertNotIn('Private database error', res.text)
        predict.assert_not_called()


    def delete_payload(self, **changes):
        return {
            **self.payload,
            'confirmed': True,
            'expected_revision': 1,
            'expected_edited_at': None,
            **changes,
        }

    def test_delete_valid_credentials(self):
        self.row['submission_id'] = 42
        self.cur.rowcount = 1

        with patch.object(
            mf, 'get_connection', return_value=self.conn
        ):
            res = self.client.post(
                '/api/v1/manage-feedback/delete',
                json=self.delete_payload(),
            )

        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json(), {'deleted': True})
        self.assertEqual(res.headers['cache-control'], 'no-store')

        calls = self.cur.execute.call_args_list
        self.assertEqual(len(calls), 2)

        self.assertIn('FOR UPDATE', calls[0].args[0])
        self.assertIn(
            "source = 'citizen_submission'",
            calls[0].args[0],
        )
        self.assertIn(
            'DELETE FROM public.feedback_submissions',
            calls[1].args[0],
        )
        self.assertIn(
            "source = 'citizen_submission'",
            calls[1].args[0],
        )
        self.assertEqual(calls[1].args[1], (42,))

        self.conn.__exit__.assert_called_once_with(
            None, None, None
        )

    def test_delete_wrong_credentials(self):
        with patch.object(
            mf, 'get_connection', return_value=self.conn
        ):
            res = self.client.post(
                '/api/v1/manage-feedback/delete',
                json=self.delete_payload(access_code='wrong'),
            )

        self.assertEqual(res.status_code, 401)
        self.assertEqual(self.cur.execute.call_count, 1)
        self.assertEqual(res.headers['cache-control'], 'no-store')

    def test_delete_unknown_reference(self):
        self.cur.fetchone.return_value = None

        with patch.object(
            mf, 'get_connection', return_value=self.conn
        ):
            res = self.client.post(
                '/api/v1/manage-feedback/delete',
                json=self.delete_payload(
                    reference_code='CITI-UNKNOWN'
                ),
            )

        self.assertEqual(res.status_code, 401)
        self.assertEqual(self.cur.execute.call_count, 1)
        self.assertEqual(res.json()['detail'], mf.INVALID)

    def test_delete_requires_confirmation(self):
        with patch.object(mf, 'get_connection') as connect:
            res = self.client.post(
                '/api/v1/manage-feedback/delete',
                json=self.delete_payload(confirmed=False),
            )

        self.assertEqual(res.status_code, 422)
        connect.assert_not_called()

    def test_delete_rejects_stale_revision(self):
        self.row['comment_revision'] = 2

        with patch.object(
            mf, 'get_connection', return_value=self.conn
        ):
            res = self.client.post(
                '/api/v1/manage-feedback/delete',
                json=self.delete_payload(),
            )

        self.assertEqual(res.status_code, 409)
        self.assertEqual(self.cur.execute.call_count, 1)

    def test_delete_rejects_stale_timestamp(self):
        from datetime import datetime, timezone

        self.row['edited_at'] = datetime(
            2026, 12, 3, tzinfo=timezone.utc
        )

        with patch.object(
            mf, 'get_connection', return_value=self.conn
        ):
            res = self.client.post(
                '/api/v1/manage-feedback/delete',
                json=self.delete_payload(),
            )

        self.assertEqual(res.status_code, 409)
        self.assertEqual(self.cur.execute.call_count, 1)

    def test_delete_database_failure_is_generic(self):
        with patch.object(
            mf,
            'get_connection',
            side_effect=psycopg.OperationalError(
                'Private database error'
            ),
        ):
            res = self.client.post(
                '/api/v1/manage-feedback/delete',
                json=self.delete_payload(),
            )

        self.assertEqual(res.status_code, 503)
        self.assertNotIn('Private database error', res.text)
        self.assertEqual(res.headers['cache-control'], 'no-store')

    def test_delete_missing_hash_denied(self):
        self.row['access_code_hash'] = None

        with patch.object(
            mf, 'get_connection', return_value=self.conn
        ):
            res = self.client.post(
                '/api/v1/manage-feedback/delete',
                json=self.delete_payload(),
            )

        self.assertEqual(res.status_code, 401)
        self.assertEqual(self.cur.execute.call_count, 1)

    def test_delete_unexpected_rowcount_rolls_back(self):
        self.row['submission_id'] = 42
        self.cur.rowcount = 0

        with patch.object(
            mf, 'get_connection', return_value=self.conn
        ):
            res = self.client.post(
                '/api/v1/manage-feedback/delete',
                json=self.delete_payload(),
            )

        self.assertEqual(res.status_code, 503)
        self.assertEqual(self.cur.execute.call_count, 2)

        self.assertEqual(
            self.conn.__exit__.call_args.args[0],
            RuntimeError,
        )

    def test_delete_invalid_input_not_echoed(self):
        with patch.object(mf, 'get_connection') as connect:
            res = self.client.post(
                '/api/v1/manage-feedback/delete',
                json=self.delete_payload(access_code='x' * 129),
            )

        self.assertEqual(res.status_code, 422)
        self.assertNotIn('x' * 129, res.text)
        self.assertEqual(res.headers['cache-control'], 'no-store')
        connect.assert_not_called()

if __name__ == '__main__':
    unittest.main()
