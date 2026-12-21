BEGIN;

CREATE FUNCTION public.tutor_homework_progress_v1(target_group uuid, period_days int)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  actor_role text := public.tutor_homework_group_role(actor, target_group);
  measured_at timestamptz := statement_timestamp();
  group_name text;
  result jsonb;
BEGIN
  IF actor_role IS NULL THEN RETURN NULL; END IF;
  IF period_days IS NULL OR period_days NOT IN (7, 30, 90) THEN
    RAISE EXCEPTION 'Invalid report period' USING ERRCODE = '22023';
  END IF;
  SELECT name INTO group_name FROM public.tutor_groups WHERE id = target_group;

  WITH recent AS (
    SELECT h.id, h.title, h.created_at, h.due_at
    FROM public.tutor_homework h
    WHERE h.group_id = target_group AND h.created_at >= measured_at - make_interval(days => period_days)
  ), work AS MATERIALIZED (
    SELECT r.student_id, h.id, h.title, h.created_at, h.due_at, s.points, s.max_points,
      CASE WHEN s.submitted_at IS NOT NULL THEN 'submitted'
        WHEN h.due_at <= measured_at THEN 'overdue' ELSE 'pending' END AS status
    FROM recent h
    JOIN public.tutor_homework_recipients r ON r.homework_id = h.id
    LEFT JOIN public.tutor_homework_submissions s ON s.homework_id = r.homework_id AND s.student_id = r.student_id
    WHERE actor_role = 'tutor' OR r.student_id = actor
  ), active AS (
    SELECT DISTINCT p.student_id
    FROM public.tutor_access_grants p
    WHERE actor_role = 'tutor' AND p.group_id = target_group AND p.revoked_at IS NULL
      AND p.starts_at <= measured_at AND p.ends_at > measured_at
  ), people AS (
    SELECT student_id FROM active
    UNION
    SELECT student_id FROM work WHERE actor_role = 'tutor'
  ), by_student AS (
    SELECT person.student_id, profile.full_name, a.student_id IS NOT NULL AS active,
      count(w.id) AS assigned,
      count(*) FILTER (WHERE w.status = 'submitted') AS submitted,
      count(*) FILTER (WHERE w.status = 'pending') AS pending,
      count(*) FILTER (WHERE w.status = 'overdue') AS overdue,
      coalesce(sum(w.points), 0) AS points,
      coalesce(sum(w.max_points), 0) AS possible
    FROM people person
    LEFT JOIN active a ON a.student_id = person.student_id
    LEFT JOIN public.profiles profile ON profile.id = person.student_id
    LEFT JOIN work w ON w.student_id = person.student_id
    GROUP BY person.student_id, profile.full_name, a.student_id
  )
  SELECT jsonb_build_object(
    'name', group_name, 'managed', actor_role = 'tutor', 'measuredAt', measured_at,
    'totals', (SELECT jsonb_build_object(
      'assigned', count(*),
      'submitted', count(*) FILTER (WHERE status = 'submitted'),
      'pending', count(*) FILTER (WHERE status = 'pending'),
      'overdue', count(*) FILTER (WHERE status = 'overdue'),
      'points', coalesce(sum(points), 0),
      'possible', coalesce(sum(max_points), 0)
    ) FROM work),
    'students', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', s.student_id, 'name', s.full_name, 'active', s.active,
        'assigned', s.assigned, 'submitted', s.submitted, 'pending', s.pending, 'overdue', s.overdue,
        'points', s.points, 'possible', s.possible
      ) ORDER BY s.overdue DESC, s.full_name NULLS LAST, s.student_id) FROM by_student s
    ), '[]'::jsonb),
    'history', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', h.id, 'title', h.title, 'dueAt', h.due_at,
        'status', h.status, 'points', h.points, 'possible', h.max_points
      ) ORDER BY h.created_at DESC, h.id) FROM (
        SELECT * FROM work WHERE actor_role = 'student' ORDER BY created_at DESC, id LIMIT 30
      ) h
    ), '[]'::jsonb)
  ) INTO result;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.tutor_homework_progress_v1(uuid, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tutor_homework_progress_v1(uuid, int) TO authenticated;
NOTIFY pgrst, 'reload schema';

COMMIT;
