-- Match the scoped history read in prepare_practice_start_v1 and keep
-- its LIMIT useful as each learner accumulates work across more topics.
CREATE INDEX IF NOT EXISTS sessions_practice_user_topic_recent_idx
  ON public.sessions (user_id, topic_id, started_at DESC, id)
  WHERE mode = 'practice' AND integrity_version = 1;
