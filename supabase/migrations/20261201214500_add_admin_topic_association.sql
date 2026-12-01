
-- NULL admin_topic_id means use the submitted topic (which may itself be NULL).
BEGIN;
ALTER TABLE public.feedback_submissions
    ADD COLUMN admin_topic_id bigint REFERENCES public.policy_topics(topic_id) ON DELETE SET NULL;
COMMENT ON COLUMN public.feedback_submissions.admin_topic_id IS
    'Administrator-assigned topic for admin reporting; original topic_id remains unchanged.';
CREATE INDEX idx_feedback_effective_topic ON public.feedback_submissions ((coalesce(admin_topic_id, topic_id)));
COMMIT;
