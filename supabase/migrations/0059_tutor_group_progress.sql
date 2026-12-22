BEGIN;

CREATE SCHEMA tutor_private;
REVOKE ALL ON SCHEMA tutor_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA tutor_private TO authenticated;

CREATE FUNCTION tutor_private.group_progress(target_group uuid, period_days int, target_homework uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  report jsonb := public.tutor_homework_progress_v1(target_group, period_days);
  measured_at timestamptz := statement_timestamp();
  period_start timestamptz := measured_at - make_interval(days => period_days);
  result jsonb;
BEGIN
  -- The existing report checks auth.uid() and ownership. Learners keep their personal report.
  IF report IS NULL OR (report->>'managed')::boolean IS DISTINCT FROM true THEN RETURN report; END IF;

  WITH marks AS (
    SELECT pupil.student_id,
      count(*) FILTER (WHERE entry.status = 'present') AS present,
      count(*) FILTER (WHERE entry.status = 'absent') AS absent,
      count(*) FILTER (WHERE coalesce(entry.status, 'unmarked') = 'unmarked') AS unmarked
    FROM public.tutor_lessons lesson
    CROSS JOIN LATERAL public.tutor_attendance_students(lesson.id) pupil
    LEFT JOIN public.tutor_attendance_entries entry ON entry.lesson_id = lesson.id AND entry.student_id = pupil.student_id
    WHERE lesson.group_id = target_group AND lesson.cancelled_at IS NULL
      AND lesson.starts_at BETWEEN period_start AND measured_at
    GROUP BY pupil.student_id
  ), homework_roster AS (
    SELECT (student->>'id')::uuid AS student_id, student
    FROM jsonb_array_elements(report->'students') student
  ), people AS (
    SELECT coalesce(h.student_id, m.student_id) AS student_id, h.student,
      coalesce(m.present, 0) AS present, coalesce(m.absent, 0) AS absent, coalesce(m.unmarked, 0) AS unmarked
    FROM homework_roster h FULL JOIN marks m USING (student_id)
  ), works AS MATERIALIZED (
    SELECT id, title, created_at, due_at FROM public.tutor_homework
    WHERE group_id = target_group AND created_at >= period_start
  ), selected_work AS (
    SELECT id, due_at FROM works WHERE id = target_homework
  )
  SELECT jsonb_build_object(
    'workOptions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'title', title, 'dueAt', due_at)
      ORDER BY created_at DESC, id) FROM works), '[]'::jsonb),
    'selectedWorkId', (SELECT id FROM selected_work),
    'students', coalesce((
      SELECT jsonb_agg(
        coalesce(person.student, jsonb_build_object('id', person.student_id, 'name', profile.full_name, 'active', false,
          'assigned', 0, 'submitted', 0, 'pending', 0, 'overdue', 0, 'points', 0, 'possible', 0))
        || jsonb_build_object(
          'attendance', jsonb_build_object('present', person.present, 'absent', person.absent, 'unmarked', person.unmarked),
          'selectedResult', CASE WHEN work.id IS NOT NULL THEN jsonb_build_object(
            'status', CASE WHEN recipient.student_id IS NULL THEN 'notAssigned'
              WHEN submission.submitted_at IS NOT NULL THEN 'submitted'
              WHEN work.due_at <= measured_at THEN 'overdue' ELSE 'pending' END,
            'points', submission.points, 'possible', submission.max_points
          ) END
        )
        ORDER BY coalesce((person.student->>'overdue')::int, 0) DESC, profile.full_name NULLS LAST, person.student_id
      )
      FROM people person
      LEFT JOIN public.profiles profile ON profile.id = person.student_id
      LEFT JOIN selected_work work ON true
      LEFT JOIN public.tutor_homework_recipients recipient ON recipient.homework_id = work.id AND recipient.student_id = person.student_id
      LEFT JOIN public.tutor_homework_submissions submission ON submission.homework_id = recipient.homework_id
        AND submission.student_id = recipient.student_id
    ), '[]'::jsonb)
  ) INTO result;
  RETURN report || result;
END;
$$;

CREATE FUNCTION public.tutor_group_progress_v1(target_group uuid, period_days int, target_homework uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT tutor_private.group_progress(target_group, period_days, target_homework);
$$;

REVOKE ALL ON FUNCTION tutor_private.group_progress(uuid, int, uuid), public.tutor_group_progress_v1(uuid, int, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION tutor_private.group_progress(uuid, int, uuid), public.tutor_group_progress_v1(uuid, int, uuid)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
