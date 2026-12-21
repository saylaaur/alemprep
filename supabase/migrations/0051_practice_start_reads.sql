BEGIN;

-- Read the prior operation or the topic's bounded history in one request.
CREATE FUNCTION public.prepare_practice_start_v1(actor_id UUID, operation_id UUID, topic_slug TEXT)
RETURNS JSONB
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH prior AS MATERIALIZED (
    SELECT jsonb_build_object('kind', r.kind, 'payload_hash', r.payload_hash, 'result', r.result) AS receipt
    FROM public.operation_receipts AS r
    WHERE r.actor_id = $1 AND r.operation_id = $2
  )
  SELECT jsonb_build_object(
    'receipt', (SELECT p.receipt FROM prior AS p),
    'recentFamilies', CASE
    WHEN EXISTS (SELECT 1 FROM prior) THEN '[]'::jsonb
    -- Slugs are unique within a subject. For an ambiguous slug, the caller
    -- uses its catalog-selected topic UUID for the history read.
    WHEN (SELECT count(*) FROM public.topics AS t WHERE t.slug = $3) > 1 THEN NULL
    ELSE COALESCE((
      SELECT jsonb_agg(v.family_id ORDER BY recent.started_at DESC, recent.id, item.position)
      FROM (
        SELECT s.id, s.started_at
        FROM public.sessions AS s
        JOIN public.topics AS t ON t.id = s.topic_id
        WHERE s.user_id = $1 AND t.slug = $3 AND s.mode = 'practice' AND s.integrity_version = 1
        ORDER BY s.started_at DESC, s.id
        LIMIT 200
      ) AS recent
      JOIN public.session_items AS item ON item.session_id = recent.id
      JOIN public.question_versions AS v ON v.id = item.question_version_id
    ), '[]'::jsonb) END
  );
$$;

-- Check the same active-state guard before loading immutable session items.
-- A separate statement can see work that completed while checking eligibility.
CREATE FUNCTION public.load_learning_state_v1(actor_id UUID, session_id UUID)
RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  active_allowed BOOLEAN := false;
  result JSONB;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.sessions AS s
    WHERE s.id = $2 AND s.user_id = $1 AND s.integrity_version = 1
      AND s.status = 'active' AND s.expires_at > clock_timestamp()
  ) THEN
    active_allowed := public.learning_active_session_access_v1($1, $2);
  END IF;

  SELECT jsonb_build_object(
    'id', s.id, 'user_id', s.user_id,
    'status', CASE WHEN s.status = 'active' AND s.expires_at <= statement_clock.at
      THEN 'expired' ELSE s.status END,
    'mode', s.mode, 'expires_at', s.expires_at, 'receipt', s.receipt, 'scoring_version', s.scoring_version,
    'session_items', items.content
  ) INTO result
  FROM public.sessions AS s
  CROSS JOIN (SELECT clock_timestamp() AS at) AS statement_clock
  CROSS JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object(
      'id', item.id, 'position', item.position,
      'question_versions', jsonb_build_object(
        'id', v.id, 'question_id', v.question_id, 'family_id', v.family_id, 'revision', v.revision,
        'locale', v.locale, 'type', v.type, 'public_body', v.public_body, 'grading_body', v.grading_body,
        'explanation', v.explanation, 'context_snapshot', v.context_snapshot, 'content_hash', v.content_hash,
        'question_publications', jsonb_build_object('status', publication.status),
        'questions', jsonb_build_object('topic_id', q.topic_id, 'topics', jsonb_build_object(
          'slug', t.slug, 'subject_id', t.subject_id, 'subjects', jsonb_build_object('slug', subject.slug)
        ))
      )
    ) ORDER BY item.position) AS content
    FROM public.session_items AS item
    JOIN public.question_versions AS v ON v.id = item.question_version_id
    JOIN public.question_publications AS publication ON publication.question_version_id = v.id
    JOIN public.questions AS q ON q.id = v.question_id
    JOIN public.topics AS t ON t.id = q.topic_id
    JOIN public.subjects AS subject ON subject.id = t.subject_id
    WHERE item.session_id = s.id
  ) AS items
  WHERE s.id = $2 AND s.user_id = $1 AND s.integrity_version = 1 AND items.content IS NOT NULL
    AND (s.status <> 'active' OR s.expires_at <= statement_clock.at OR active_allowed);

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.prepare_practice_start_v1(UUID, UUID, TEXT),
  public.load_learning_state_v1(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_practice_start_v1(UUID, UUID, TEXT),
  public.load_learning_state_v1(UUID, UUID) TO service_role;
NOTIFY pgrst, 'reload schema';

COMMIT;
