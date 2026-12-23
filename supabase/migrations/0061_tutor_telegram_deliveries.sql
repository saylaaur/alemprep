BEGIN;

CREATE TABLE tutor_private.telegram_deliveries (
  student_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL,
  lesson_id uuid REFERENCES public.tutor_lessons(id) ON DELETE CASCADE,
  homework_id uuid REFERENCES public.tutor_homework(id) ON DELETE CASCADE,
  source_id uuid GENERATED ALWAYS AS (coalesce(lesson_id, homework_id)) STORED,
  claim_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  chat_id bigint NOT NULL,
  linked_at timestamptz NOT NULL,
  attempts smallint NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'retry', 'stopped')),
  retry_at timestamptz,
  PRIMARY KEY (student_id, kind, source_id),
  CHECK (
    (kind = 'lesson' AND lesson_id IS NOT NULL AND homework_id IS NULL)
    OR (kind IN ('newHomework', 'deadline') AND homework_id IS NOT NULL AND lesson_id IS NULL)
  )
);
CREATE INDEX tutor_telegram_deliveries_lesson_idx ON tutor_private.telegram_deliveries (lesson_id) WHERE lesson_id IS NOT NULL;
CREATE INDEX tutor_telegram_deliveries_homework_idx ON tutor_private.telegram_deliveries (homework_id) WHERE homework_id IS NOT NULL;
CREATE INDEX tutor_telegram_upcoming_lessons_idx ON public.tutor_lessons(starts_at, group_id) WHERE cancelled_at IS NULL;
CREATE INDEX tutor_telegram_homework_deadlines_idx ON public.tutor_homework(due_at);
CREATE INDEX tutor_telegram_homework_created_idx ON public.tutor_homework(created_at);

ALTER TABLE tutor_private.telegram_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON tutor_private.telegram_deliveries FROM PUBLIC, anon, authenticated;

CREATE FUNCTION tutor_private.claim_telegram_deliveries()
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  WITH events AS (
    SELECT l.id AS source_id, l.group_id, l.title, l.starts_at AS event_at, 'lesson' AS kind, 0 AS priority
    FROM public.tutor_lessons l
    WHERE l.cancelled_at IS NULL AND l.starts_at > statement_timestamp()
      AND l.starts_at <= statement_timestamp() + interval '10 minutes'
    UNION ALL
    SELECT h.id, h.group_id, h.title, h.due_at, 'deadline', 1
    FROM public.tutor_homework h
    WHERE h.due_at > statement_timestamp() AND h.due_at <= statement_timestamp() + interval '24 hours'
      AND statement_timestamp() >= h.created_at + least(interval '15 minutes', (h.due_at - h.created_at) / 2)
    UNION ALL
    SELECT h.id, h.group_id, h.title, h.due_at, 'newHomework', 2
    FROM public.tutor_homework h
    WHERE h.due_at > statement_timestamp()
      AND h.created_at BETWEEN statement_timestamp() - interval '30 minutes' AND statement_timestamp()
      AND statement_timestamp() < greatest(
        h.due_at - interval '24 hours', h.created_at + least(interval '15 minutes', (h.due_at - h.created_at) / 2)
      )
  ), recipients AS (
    SELECT e.*, link.user_id AS student_id, link.chat_id, link.linked_at, p.locale
    FROM events e
    JOIN public.tutor_groups g ON g.id = e.group_id
    CROSS JOIN LATERAL (
      SELECT DISTINCT a.student_id
      FROM public.tutor_access_grants a
      WHERE a.group_id = e.group_id AND a.revoked_at IS NULL AND a.starts_at <= statement_timestamp()
        AND a.ends_at > CASE WHEN e.kind = 'lesson' THEN e.event_at ELSE statement_timestamp() END
    ) pupil
    JOIN public.telegram_links link ON link.user_id = pupil.student_id AND link.chat_id > 0
    LEFT JOIN public.profiles p ON p.id = link.user_id
    LEFT JOIN tutor_private.telegram_deliveries d
      ON d.student_id = link.user_id AND d.kind = e.kind AND d.source_id = e.source_id
    WHERE (d.claim_id IS NULL OR (d.status = 'retry' AND d.retry_at <= statement_timestamp()))
      AND NOT (g.tutor_id = link.user_id AND EXISTS (
        SELECT 1 FROM public.tutor_staff s WHERE s.user_id = link.user_id AND s.role = 'tutor'
      ))
      AND (e.kind = 'lesson' OR (
        EXISTS (SELECT 1 FROM public.tutor_homework_recipients r
          WHERE r.student_id = link.user_id AND r.homework_id = e.source_id)
        AND NOT EXISTS (SELECT 1 FROM public.tutor_homework_submissions s
          WHERE s.student_id = link.user_id AND s.homework_id = e.source_id)
      ))
  ), candidates AS MATERIALIZED (
    SELECT * FROM (
      SELECT DISTINCT ON (student_id) * FROM recipients
      ORDER BY student_id, priority, event_at, source_id
    ) per_student
    ORDER BY priority, event_at, source_id, student_id
    LIMIT 60
  ), claims AS (
    INSERT INTO tutor_private.telegram_deliveries AS delivery
      (student_id, kind, lesson_id, homework_id, chat_id, linked_at)
    SELECT student_id, kind, CASE WHEN kind = 'lesson' THEN source_id END,
      CASE WHEN kind <> 'lesson' THEN source_id END, chat_id, linked_at
    FROM candidates
    ON CONFLICT (student_id, kind, source_id) DO UPDATE SET
      status = 'sending', retry_at = NULL, claim_id = gen_random_uuid(), attempts = delivery.attempts + 1,
      chat_id = excluded.chat_id, linked_at = excluded.linked_at
    WHERE delivery.status = 'retry' AND delivery.retry_at <= statement_timestamp()
    RETURNING delivery.student_id, delivery.kind, delivery.source_id, delivery.claim_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'claimId', c.claim_id, 'id', e.source_id, 'kind', e.kind, 'title', e.title, 'eventAt', e.event_at,
    'chatId', e.chat_id, 'locale', CASE WHEN e.locale = 'kk' THEN 'kk' ELSE 'ru' END
  ) ORDER BY e.priority, e.event_at, e.source_id, e.student_id), '[]'::jsonb)
  FROM claims c JOIN candidates e USING (student_id, kind, source_id);
$$;

CREATE FUNCTION tutor_private.confirm_telegram_claims(target_claims uuid[])
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(array_agg(d.claim_id), ARRAY[]::uuid[])
  FROM tutor_private.telegram_deliveries d
  JOIN public.telegram_links link ON link.user_id = d.student_id AND link.chat_id = d.chat_id AND link.linked_at = d.linked_at
  LEFT JOIN public.tutor_lessons l ON l.id = d.lesson_id
  LEFT JOIN public.tutor_homework h ON h.id = d.homework_id
  WHERE d.claim_id = ANY(target_claims) AND d.status = 'sending'
    AND EXISTS (SELECT 1 FROM public.tutor_access_grants a
      WHERE a.student_id = d.student_id AND a.group_id = coalesce(l.group_id, h.group_id)
        AND a.revoked_at IS NULL AND a.starts_at <= statement_timestamp()
        AND a.ends_at > greatest(l.starts_at, statement_timestamp()))
    AND ((l.id IS NOT NULL AND l.cancelled_at IS NULL AND l.starts_at > statement_timestamp())
      OR (h.id IS NOT NULL AND h.due_at > statement_timestamp()
        AND EXISTS (SELECT 1 FROM public.tutor_homework_recipients r
          WHERE r.homework_id = h.id AND r.student_id = d.student_id)
        AND NOT EXISTS (SELECT 1 FROM public.tutor_homework_submissions s
          WHERE s.homework_id = h.id AND s.student_id = d.student_id)));
$$;

CREATE FUNCTION tutor_private.finish_telegram_delivery(target_claim uuid, outcome text, retry_seconds int)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  WITH finished AS (
    UPDATE tutor_private.telegram_deliveries
    SET status = CASE WHEN outcome = 'sent' THEN 'sent'
      WHEN outcome = 'retry' AND attempts < 5 THEN 'retry' ELSE 'stopped' END,
      retry_at = CASE WHEN outcome = 'retry' AND attempts < 5
        THEN statement_timestamp() + make_interval(secs => least(greatest(retry_seconds, 60), 86400)) END
    WHERE claim_id = target_claim AND status = 'sending' AND outcome IN ('sent', 'retry', 'blocked', 'stopped')
    RETURNING student_id, chat_id, linked_at
  )
  DELETE FROM public.telegram_links link USING finished f
  WHERE outcome = 'blocked' AND link.user_id = f.student_id AND link.chat_id = f.chat_id AND link.linked_at = f.linked_at;
$$;

CREATE FUNCTION public.tutor_claim_telegram_deliveries_v1()
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT tutor_private.claim_telegram_deliveries();
$$;

CREATE FUNCTION public.tutor_confirm_telegram_claims_v1(target_claims uuid[])
RETURNS uuid[] LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT tutor_private.confirm_telegram_claims(target_claims);
$$;

CREATE FUNCTION public.tutor_finish_telegram_delivery_v1(target_claim uuid, outcome text, retry_seconds int)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT tutor_private.finish_telegram_delivery(target_claim, outcome, retry_seconds);
$$;

GRANT USAGE ON SCHEMA tutor_private TO service_role;
REVOKE ALL ON FUNCTION tutor_private.claim_telegram_deliveries(), tutor_private.confirm_telegram_claims(uuid[]),
  tutor_private.finish_telegram_delivery(uuid, text, int), public.tutor_claim_telegram_deliveries_v1(),
  public.tutor_confirm_telegram_claims_v1(uuid[]), public.tutor_finish_telegram_delivery_v1(uuid, text, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION tutor_private.claim_telegram_deliveries(), tutor_private.confirm_telegram_claims(uuid[]),
  tutor_private.finish_telegram_delivery(uuid, text, int), public.tutor_claim_telegram_deliveries_v1(),
  public.tutor_confirm_telegram_claims_v1(uuid[]), public.tutor_finish_telegram_delivery_v1(uuid, text, int) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
