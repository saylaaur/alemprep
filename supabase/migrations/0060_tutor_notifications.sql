BEGIN;

CREATE TABLE tutor_private.notification_reads (
  student_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL,
  homework_id uuid REFERENCES public.tutor_homework(id) ON DELETE CASCADE,
  lesson_id uuid REFERENCES public.tutor_lessons(id) ON DELETE CASCADE,
  source_id uuid GENERATED ALWAYS AS (coalesce(homework_id, lesson_id)) STORED,
  PRIMARY KEY (student_id, kind, source_id),
  CHECK (
    (kind = 'lesson' AND lesson_id IS NOT NULL AND homework_id IS NULL)
    OR (kind IN ('newHomework', 'deadline') AND homework_id IS NOT NULL AND lesson_id IS NULL)
  )
);
CREATE INDEX tutor_notification_reads_homework_idx ON tutor_private.notification_reads (homework_id) WHERE homework_id IS NOT NULL;
CREATE INDEX tutor_notification_reads_lesson_idx ON tutor_private.notification_reads (lesson_id) WHERE lesson_id IS NOT NULL;
ALTER TABLE tutor_private.notification_reads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON tutor_private.notification_reads FROM PUBLIC, anon, authenticated;

CREATE FUNCTION tutor_private.notification_candidates()
RETURNS TABLE (kind text, source_id uuid, title text, event_at timestamptz, group_name text)
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH active_groups AS (
    SELECT g.id, g.name, max(p.ends_at) AS access_until
    FROM public.tutor_access_grants p JOIN public.tutor_groups g ON g.id = p.group_id
    WHERE p.student_id = auth.uid() AND p.revoked_at IS NULL
      AND p.starts_at <= statement_timestamp() AND p.ends_at > statement_timestamp()
      AND NOT (g.tutor_id = auth.uid() AND EXISTS (
        SELECT 1 FROM public.tutor_staff s WHERE s.user_id = auth.uid() AND s.role = 'tutor'
      ))
    GROUP BY g.id, g.name
  )
  SELECT 'lesson', l.id, l.title, l.starts_at, g.name
  FROM active_groups g JOIN public.tutor_lessons l ON l.group_id = g.id
  WHERE l.cancelled_at IS NULL AND l.ends_at > statement_timestamp()
    AND l.starts_at <= statement_timestamp() + interval '10 minutes' AND g.access_until > l.starts_at
  UNION ALL
  SELECT CASE WHEN statement_timestamp() >= greatest(
    h.due_at - interval '24 hours', h.created_at + least(interval '15 minutes', (h.due_at - h.created_at) / 2)
  ) THEN 'deadline' ELSE 'newHomework' END, h.id, h.title, h.due_at, g.name
  FROM public.tutor_homework_recipients r
  JOIN public.tutor_homework h ON h.id = r.homework_id
  JOIN active_groups g ON g.id = h.group_id
  WHERE r.student_id = auth.uid() AND h.created_at <= statement_timestamp() AND h.due_at > statement_timestamp()
    AND NOT EXISTS (SELECT 1 FROM public.tutor_homework_submissions s
      WHERE s.homework_id = h.id AND s.student_id = r.student_id);
$$;

CREATE FUNCTION tutor_private.notifications()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', notice.source_id, 'kind', notice.kind, 'title', notice.title, 'groupName', notice.group_name, 'eventAt', notice.event_at
  ) ORDER BY notice.priority, notice.event_at, notice.source_id), '[]'::jsonb)
  FROM (
    SELECT n.*, CASE n.kind WHEN 'lesson' THEN 0 WHEN 'deadline' THEN 1 ELSE 2 END AS priority
    FROM tutor_private.notification_candidates() n
    WHERE NOT EXISTS (
      SELECT 1 FROM tutor_private.notification_reads r
      WHERE r.student_id = auth.uid() AND r.source_id = n.source_id AND r.kind = n.kind
    )
    ORDER BY priority, n.event_at, n.source_id LIMIT 20
  ) notice;
$$;

CREATE FUNCTION tutor_private.dismiss_notification(target_kind text, target_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO tutor_private.notification_reads(student_id, kind, homework_id, lesson_id)
    SELECT auth.uid(), n.kind, CASE WHEN n.kind <> 'lesson' THEN n.source_id END,
      CASE WHEN n.kind = 'lesson' THEN n.source_id END
    FROM tutor_private.notification_candidates() n
    WHERE n.source_id = target_id AND n.kind = target_kind
    ON CONFLICT DO NOTHING;
$$;

CREATE FUNCTION public.tutor_notifications_v1()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT tutor_private.notifications();
$$;

CREATE FUNCTION public.tutor_dismiss_notification_v1(target_kind text, target_id uuid)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT tutor_private.dismiss_notification(target_kind, target_id);
$$;

REVOKE ALL ON FUNCTION tutor_private.notification_candidates(), tutor_private.notifications(),
  tutor_private.dismiss_notification(text, uuid), public.tutor_notifications_v1(), public.tutor_dismiss_notification_v1(text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION tutor_private.notifications(), tutor_private.dismiss_notification(text, uuid),
  public.tutor_notifications_v1(), public.tutor_dismiss_notification_v1(text, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
