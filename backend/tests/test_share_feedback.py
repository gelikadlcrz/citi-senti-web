import os
import unittest
from unittest.mock import MagicMock, patch

import psycopg
from fastapi import FastAPI
from fastapi.testclient import TestClient
from app.routers import share_feedback as sf


class ShareFeedbackTests(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(sf.router)
        self.client = TestClient(app)
        self.base = '/api/v1/share-feedback'
        self.payload = {
            'comment': 'Synthetic feedback',
            'consent': True,
        }

        # Every test fails closed against real DB access.
        guard = patch.object(
            sf.psycopg,
            'connect',
            side_effect=AssertionError('Real DB access forbidden'),
        )
        guard.start()
        self.addCleanup(guard.stop)

    def fake_connection(self):
        manager = MagicMock()
        cursor = (
            manager.__enter__.return_value
            .cursor.return_value.__enter__.return_value
        )
        return manager, cursor

    def test_analyze_then_submit_reuses_signed_result(self):
        from app.routers.analysis import router, get_analysis_service
        app = FastAPI()
        app.include_router(router)
        app.include_router(sf.router)
        engine = MagicMock()
        result = {'comment': self.payload['comment'], 'model_version': 'test',
                  'predictions': [{'aspect_code': 'A01', 'sentiment': 'positive'},
                                  {'aspect_code': 'A02', 'sentiment': 'negative'}],
                  'mode': 'live', 'truncation': {'acd': False, 'acsa_aspects': []}}
        engine.predict.return_value = result
        app.dependency_overrides[get_analysis_service] = lambda: engine
        with TestClient(app) as client:
            analyzed = client.post('/api/v1/analysis', json={'comment': result['comment']})
            self.assertEqual(analyzed.status_code, 200)
            payload = {**self.payload, 'analysis': analyzed.json(),
                       'analysis_signature': analyzed.headers['X-Share-Analysis-Signature']}
            with (patch.object(sf, 'create_submission', return_value=42) as create,
                  patch.object(sf, 'save_analysis', return_value=True) as save,
                  patch.object(sf.service, 'predict') as predict):
                response = client.post(self.base + '/submit', json=payload)
                self.assertEqual(response.status_code, 201)
                self.assertEqual(response.json()['analysis_status'], 'completed')
                save.assert_called_once_with(42, result)
                predict.assert_not_called()
                create.assert_called_once()
                create.reset_mock()
                for invalid in ({**payload, 'comment': 'Edited'},
                                {**payload, 'analysis_signature': '0' * 64},
                                {**payload, 'analysis_signature': None},
                                {**payload, 'analysis': {**result, 'predictions': []}}):
                    self.assertEqual(client.post(self.base + '/submit', json=invalid).status_code, 422)
                create.assert_not_called()
        engine.predict.assert_called_once_with(result['comment'])

    @unittest.skipUnless(os.getenv('CITI_TEST_LIVE_MODEL') == '1',
                         'Requires configured local trained model checkpoints')
    def test_live_model_share_handoff(self):
        from app.routers.analysis import router, get_analysis_service
        from app.ml.service import service
        self.assertIs(get_analysis_service(), service)
        self.assertIs(sf.service, service)
        app = FastAPI()
        app.include_router(router)
        app.include_router(sf.router)
        # Real ACD/ACSA service; no real database writes or citizen data.
        comment = 'Public transportation is affordable, but traffic enforcement is poor.'
        with TestClient(app) as client, patch.object(service, 'predict', wraps=service.predict) as predict:
            analyzed = client.post('/api/v1/analysis', json={'comment': comment})
            self.assertEqual(analyzed.status_code, 200, analyzed.text)
            result = analyzed.json()
            self.assertEqual(result['mode'], 'live')
            self.assertEqual(result['comment'], comment)
            self.assertTrue(result['model_version'])
            payload = {'comment': comment, 'consent': True, 'analysis': result,
                       'analysis_signature': analyzed.headers['X-Share-Analysis-Signature']}
            with (patch.object(sf, 'create_submission', return_value=42),
                  patch.object(sf, 'save_analysis', return_value=True) as save):
                response = client.post(self.base + '/submit', json=payload)
                self.assertEqual(response.status_code, 201, response.text)
                self.assertEqual(response.json()['analysis_status'], 'completed')
                save.assert_called_once_with(42, result)
            predict.assert_called_once_with(comment)

    def test_zero_and_multiple_predictions_complete_once(self):
        for predictions in ([], [{'aspect_code': 'A01', 'sentiment': 'positive'},
                                 {'aspect_code': 'A02', 'sentiment': 'negative'}]):
            with self.subTest(predictions=predictions):
                manager, cursor = self.fake_connection()
                cursor.fetchone.return_value = {'submission_id': 42}
                cursor.rowcount = 1
                with patch.object(sf, 'get_connection', return_value=manager):
                    self.assertTrue(sf.save_analysis(42, {'model_version': 'test', 'predictions': predictions}))
                calls = cursor.execute.call_args_list
                self.assertEqual(len(calls), len(predictions) + 2)
                self.assertEqual(sum('UPDATE public.feedback_submissions' in c.args[0] for c in calls), 1)
                self.assertEqual(calls[-1].args[1], ('test', 42, 1))

    def test_options(self):
        manager, cursor = self.fake_connection()
        cursor.fetchall.return_value = [
            {'topic_id': 1, 'topic_name': 'Traffic'}
        ]

        with patch.object(sf, 'get_connection', return_value=manager):
            res = self.client.get(self.base + '/options')

        self.assertEqual(res.status_code, 200)
        self.assertEqual(
            res.json()['topics'],
            [{'topic_id': 1, 'topic_name': 'Traffic'}],
        )
        self.assertIn(
            'is_active = TRUE',
            cursor.execute.call_args.args[0],
        )
        self.assertEqual(res.headers['cache-control'], 'no-store')

    def test_invalid_input_never_writes(self):
        invalid_payloads = [
            {'comment': ' '},
            {'comment': 'x' * 1001},
            {'consent': False},
            {'consent': 1},
            {'topic_id': 0},
            {'language': 'invalid'},
            {'predictions': []},
            {'comment': 'a\x00b'},
        ]

        with patch.object(sf, 'create_submission') as create:
            for invalid in invalid_payloads:
                with self.subTest(invalid=invalid):
                    res = self.client.post(
                        self.base + '/submit',
                        json={**self.payload, **invalid},
                    )
                    self.assertEqual(res.status_code, 422)

            create.assert_not_called()

    def test_submit_returns_real_credentials_and_hash(self):
        result = {
            'model_version': 'test',
            'predictions': [],
        }

        with (
            patch.object(
                sf, 'create_submission', return_value=42
            ) as create,
            patch.object(
                sf.service, 'predict', return_value=result
            ) as predict,
            patch.object(
                sf, 'save_analysis', return_value=True
            ) as save,
        ):
            res = self.client.post(
                self.base + '/submit',
                json=self.payload,
            )

        self.assertEqual(res.status_code, 201)

        body = res.json()

        self.assertTrue(body['saved'])
        self.assertEqual(body['analysis_status'], 'completed')
        self.assertEqual(body['moderation_status'], 'pending_review')
        self.assertEqual(res.headers['cache-control'], 'no-store')

        _, reference, hashed = create.call_args.args

        self.assertEqual(reference, body['reference_code'])
        self.assertNotEqual(hashed, body['access_code'])
        self.assertTrue(
            sf.password_hash.verify(body['access_code'], hashed)
        )

        predict.assert_called_once_with('Synthetic feedback')
        save.assert_called_once_with(42, result)

    def test_db_failure_never_calls_inference(self):
        with (
            patch.object(
                sf,
                'create_submission',
                side_effect=psycopg.OperationalError('private error'),
            ),
            patch.object(sf.service, 'predict') as predict,
        ):
            res = self.client.post(
                self.base + '/submit',
                json=self.payload,
            )

        self.assertEqual(res.status_code, 503)
        self.assertNotIn('private error', res.text)
        predict.assert_not_called()

    def test_inference_failure_keeps_submission(self):
        with (
            patch.object(
                sf, 'create_submission', return_value=42
            ),
            patch.object(
                sf.service,
                'predict',
                side_effect=RuntimeError('model error'),
            ),
            patch.object(
                sf, 'mark_failed', return_value=True
            ) as failed,
        ):
            res = self.client.post(
                self.base + '/submit',
                json=self.payload,
            )

        self.assertEqual(res.status_code, 201)
        self.assertTrue(res.json()['saved'])
        self.assertEqual(res.json()['analysis_status'], 'failed')

        failed.assert_called_once_with(42)

    def test_status_failure_still_returns_credentials(self):
        with (
            patch.object(
                sf, 'create_submission', return_value=42
            ),
            patch.object(
                sf.service,
                'predict',
                side_effect=RuntimeError(),
            ),
            patch.object(
                sf,
                'mark_failed',
                side_effect=psycopg.OperationalError(),
            ),
        ):
            res = self.client.post(
                self.base + '/submit',
                json=self.payload,
            )

        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.json()['analysis_status'], 'unknown')
        self.assertTrue(res.json()['access_code'])

    def test_insert_uses_existing_schema_and_consent(self):
        manager, cursor = self.fake_connection()

        cursor.fetchone.side_effect = [
            {'topic_id': 1},
            {'submission_id': 42},
        ]

        payload = sf.ShareFeedbackRequest(
            **self.payload,
            topic_id=1,
            language='Code-Switched',
        )

        with patch.object(sf, 'get_connection', return_value=manager):
            self.assertEqual(
                sf.create_submission(payload, 'CITI-TEST', 'hash'),
                42,
            )

        sql, params = cursor.execute.call_args.args

        self.assertIn('INSERT INTO public.feedback_submissions', sql)
        self.assertIn('citizen_submission', sql)
        self.assertIn('pending_review', sql)
        self.assertIn('storage_consent_at', sql)
        self.assertIn('hash', params)
        self.assertIn('Code-Switched', params)

        manager.__exit__.assert_called_once_with(None, None, None)

    def test_inactive_topic_does_not_insert(self):
        manager, cursor = self.fake_connection()
        cursor.fetchone.return_value = None

        with patch.object(sf, 'get_connection', return_value=manager):
            with self.assertRaises(sf.HTTPException):
                sf.create_submission(
                    sf.ShareFeedbackRequest(
                        **self.payload,
                        topic_id=1,
                    ),
                    'ref',
                    'hash',
                )

        self.assertEqual(cursor.execute.call_count, 1)

    def test_results_are_revision_guarded_and_transactional(self):
        manager, cursor = self.fake_connection()
        cursor.fetchone.return_value = {'submission_id': 42}
        cursor.rowcount = 1

        result = {
            'model_version': 'test',
            'predictions': [
                {
                    'aspect_code': 'A10',
                    'sentiment': 'positive',
                }
            ],
        }

        with patch.object(sf, 'get_connection', return_value=manager):
            self.assertTrue(sf.save_analysis(42, result))

        calls = cursor.execute.call_args_list

        self.assertEqual(len(calls), 3)

        # SELECT: lock and verify the current revision.
        self.assertIn('FOR UPDATE', calls[0].args[0])
        self.assertIn('comment_revision = %s', calls[0].args[0])
        self.assertEqual(calls[0].args[1], (42, 1))

        # INSERT: associate predictions with the correct revision.
        self.assertIn('sentiment_label', calls[1].args[0])
        self.assertIn('comment_revision', calls[1].args[0])
        self.assertEqual(
            calls[1].args[1],
            (42, 'A10', 'positive', 1),
        )

        # UPDATE: complete only the matching revision.
        self.assertIn('comment_revision = %s', calls[2].args[0])
        self.assertEqual(calls[2].args[1], ('test', 42, 1))

        manager.__exit__.assert_called_once_with(None, None, None)

    def test_changed_revision_skips_writes(self):
        manager, cursor = self.fake_connection()
        cursor.fetchone.return_value = None

        result = {
            'model_version': 'test',
            'predictions': [],
        }

        with patch.object(sf, 'get_connection', return_value=manager):
            self.assertFalse(
                sf.save_analysis(42, result, revision=2)
            )

        self.assertEqual(cursor.execute.call_count, 1)

        sql, params = cursor.execute.call_args.args

        self.assertIn('comment_revision = %s', sql)
        self.assertIn('FOR UPDATE', sql)
        self.assertEqual(params, (42, 2))

    def test_invalid_predictions_do_not_connect(self):
        with patch.object(sf, 'get_connection') as connect:
            with self.assertRaises(ValueError):
                sf.save_analysis(
                    42,
                    {
                        'model_version': 'test',
                        'predictions': [
                            {
                                'aspect_code': 'A99',
                                'sentiment': 'positive',
                            }
                        ],
                    },
                )

            connect.assert_not_called()

    def test_production_configuration_rejected(self):
        with patch.dict(
            sf.os.environ,
            {
                'APP_ENV': 'production',
                'DEV_PROJECT_REF': 'dev',
                'PROD_PROJECT_REF': 'prod',
                'DATABASE_URL': (
                    'postgresql://postgres.prod:fake'
                    '@fake.pooler.supabase.com:5432/postgres'
                ),
            },
            clear=True,
        ):
            with self.assertRaises(sf.HTTPException):
                sf.get_connection()


    def test_save_analysis_supports_higher_revision(self):
        manager, cursor = self.fake_connection()
        cursor.fetchone.return_value = {'submission_id': 42}
        cursor.rowcount = 1

        result = {
            'model_version': 'test',
            'predictions': [
                {
                    'aspect_code': 'A10',
                    'sentiment': 'negative',
                }
            ],
        }

        with patch.object(sf, 'get_connection', return_value=manager):
            self.assertTrue(
                sf.save_analysis(42, result, revision=3)
            )

        calls = cursor.execute.call_args_list

        self.assertEqual(len(calls), 3)

        self.assertIn('FOR UPDATE', calls[0].args[0])
        self.assertIn('comment_revision = %s', calls[0].args[0])
        self.assertEqual(calls[0].args[1], (42, 3))

        self.assertIn('comment_revision', calls[1].args[0])
        self.assertEqual(
            calls[1].args[1],
            (42, 'A10', 'negative', 3),
        )

        self.assertIn('comment_revision = %s', calls[2].args[0])
        self.assertEqual(calls[2].args[1], ('test', 42, 3))

        manager.__exit__.assert_called_once_with(None, None, None)

    def test_mark_failed_supports_higher_revision(self):
        manager, cursor = self.fake_connection()
        cursor.rowcount = 1

        with patch.object(sf, 'get_connection', return_value=manager):
            self.assertTrue(
                sf.mark_failed(42, revision=3)
            )

        self.assertEqual(cursor.execute.call_count, 1)

        sql, params = cursor.execute.call_args.args

        self.assertIn("analysis_status = 'failed'", sql)
        self.assertIn("analysis_status = 'processing'", sql)
        self.assertIn("source = 'citizen_submission'", sql)
        self.assertIn('comment_revision = %s', sql)
        self.assertEqual(params, (42, 3))

        manager.__exit__.assert_called_once_with(None, None, None)

    def test_mark_failed_skips_stale_revision(self):
        manager, cursor = self.fake_connection()
        cursor.rowcount = 0

        with patch.object(sf, 'get_connection', return_value=manager):
            self.assertFalse(
                sf.mark_failed(42, revision=2)
            )

        self.assertEqual(cursor.execute.call_count, 1)

        sql, params = cursor.execute.call_args.args

        self.assertIn('comment_revision = %s', sql)
        self.assertIn("analysis_status = 'processing'", sql)
        self.assertEqual(params, (42, 2))


if __name__ == '__main__':
    unittest.main()
