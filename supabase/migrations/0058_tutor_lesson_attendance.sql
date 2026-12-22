BEGIN;

CREATE TABLE public.tutor_attendance_rosters (
  lesson_id uuid PRIMARY KEY REFERENCES public.tutor_lessons(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision >= 0),
  captured_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE TABLE public.tutor_attendance_entries (
  lesson_id uuid NOT NULL REFERENCES public.tutor_attendance_rosters(lesson_id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'unmarked' CHECK (status IN ('unmarked', 'present', 'absent')),
  PRIMARY KEY (lesson_id, student_id)
);
ALTER TABLE public.tutor_attendance_rosters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tutor_attendance_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tutor_attendance_rosters, public.tutor_attendance_entries FROM PUBLIC, anon, authenticated;

-- Before the first save, reconstruct the roster at the scheduled start.
-- Renewals and later revocations do not change the saved roster.
CREATE FUNCTION public.tutor_attendance_students(target_lesson uuid)
RETURNS TABLE(student_id uuid) LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT entry.student_id FROM public.tutor_attendance_entries entry WHERE entry.lesson_id = target_lesson
  UNION
  SELECT grant_row.student_id
  FROM public.tutor_lessons lesson JOIN public.tutor_access_grants grant_row ON grant_row.group_id = lesson.group_id
  WHERE lesson.id = target_lesson AND grant_row.starts_at <= lesson.starts_at AND grant_row.ends_at > lesson.starts_at
    AND (grant_row.revoked_at IS NULL OR grant_row.revoked_at > lesson.starts_at)
    AND NOT EXISTS (SELECT 1 FROM public.tutor_attendance_rosters roster WHERE roster.lesson_id = lesson.id);
$$;

CREATE FUNCTION public.tutor_attendance_lesson_v1(target_lesson uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('title', lesson.title, 'groupId', lesson.group_id, 'startsAt', lesson.starts_at,
    'revision', coalesce(roster.revision, 0), 'students', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', pupil.student_id, 'name', profile.full_name, 'status', coalesce(entry.status, 'unmarked'))
        ORDER BY profile.full_name NULLS LAST, pupil.student_id)
      FROM public.tutor_attendance_students(lesson.id) pupil
      LEFT JOIN public.profiles profile ON profile.id = pupil.student_id
      LEFT JOIN public.tutor_attendance_entries entry ON entry.lesson_id = lesson.id AND entry.student_id = pupil.student_id
    ), '[]'::jsonb))
  FROM public.tutor_lessons lesson
  LEFT JOIN public.tutor_attendance_rosters roster ON roster.lesson_id = lesson.id
  WHERE lesson.id = target_lesson AND lesson.cancelled_at IS NULL AND lesson.starts_at <= statement_timestamp()
    AND public.tutor_homework_group_role(auth.uid(), lesson.group_id) = 'tutor';
$$;

CREATE FUNCTION public.tutor_attendance_group_v1(target_group uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  actor_role text := public.tutor_homework_group_role(actor, target_group);
  group_name text;
BEGIN
  IF actor_role IS NULL THEN RETURN NULL; END IF;
  SELECT name INTO group_name FROM public.tutor_groups WHERE id = target_group;
  RETURN jsonb_build_object('name', group_name, 'managed', actor_role = 'tutor', 'lessons', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', lesson.id, 'title', lesson.title, 'startsAt', lesson.starts_at,
      'totals', CASE WHEN actor_role = 'tutor' THEN (
        SELECT jsonb_build_object(
          'present', count(*) FILTER (WHERE entry.status = 'present'),
          'absent', count(*) FILTER (WHERE entry.status = 'absent'),
          'unmarked', count(*) FILTER (WHERE coalesce(entry.status, 'unmarked') = 'unmarked')
        )
        FROM public.tutor_attendance_students(lesson.id) pupil
        LEFT JOIN public.tutor_attendance_entries entry ON entry.lesson_id = lesson.id AND entry.student_id = pupil.student_id
      ) ELSE NULL END,
      'ownStatus', CASE WHEN actor_role = 'student' THEN coalesce(own.status, 'unmarked') ELSE NULL END
    ) ORDER BY lesson.starts_at DESC, lesson.id)
    FROM (
      SELECT l.id, l.title, l.starts_at FROM public.tutor_lessons l
      WHERE l.group_id = target_group AND l.cancelled_at IS NULL AND l.starts_at <= statement_timestamp()
        AND (actor_role = 'tutor' OR EXISTS (
          SELECT 1 FROM public.tutor_attendance_students(l.id) pupil WHERE pupil.student_id = actor
        ))
      ORDER BY l.starts_at DESC, l.id LIMIT 50
    ) lesson
    LEFT JOIN public.tutor_attendance_entries own ON actor_role = 'student' AND own.lesson_id = lesson.id AND own.student_id = actor
  ), '[]'::jsonb));
END;
$$;

CREATE FUNCTION public.tutor_save_attendance_v1(target_lesson uuid, expected_revision integer, marks jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  lesson public.tutor_lessons%ROWTYPE;
  current_revision integer;
  eligible uuid[];
  changed boolean;
BEGIN
  SELECT * INTO lesson FROM public.tutor_lessons WHERE id = target_lesson FOR UPDATE;
  IF NOT FOUND OR public.tutor_homework_group_role(auth.uid(), lesson.group_id) IS DISTINCT FROM 'tutor'
      OR lesson.cancelled_at IS NOT NULL OR lesson.starts_at > statement_timestamp() THEN
    RETURN jsonb_build_object('status', 'denied');
  END IF;
  IF expected_revision IS NULL OR expected_revision < 0 OR jsonb_typeof(marks) IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;
  IF jsonb_array_length(marks) NOT BETWEEN 1 AND 20 OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(marks) as item(id uuid, status text)
    GROUP BY item.id HAVING item.id IS NULL OR count(*) > 1
      OR count(*) FILTER (WHERE item.status IN ('present', 'absent', 'unmarked')) <> count(*)
  ) THEN RETURN jsonb_build_object('status', 'invalid'); END IF;

  SELECT coalesce(array_agg(pupil.student_id), ARRAY[]::uuid[]) INTO eligible FROM public.tutor_attendance_students(target_lesson) pupil;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(marks) AS item(id uuid, status text) WHERE item.id <> ALL(eligible)) THEN
    RETURN jsonb_build_object('status', 'conflict');
  END IF;
  SELECT roster.revision INTO current_revision FROM public.tutor_attendance_rosters roster WHERE roster.lesson_id = target_lesson;
  current_revision := coalesce(current_revision, 0);
  SELECT EXISTS (
    SELECT 1 FROM jsonb_to_recordset(marks) AS item(id uuid, status text)
    LEFT JOIN public.tutor_attendance_entries entry ON entry.lesson_id = target_lesson AND entry.student_id = item.id
    WHERE coalesce(entry.status, 'unmarked') <> item.status
  ) INTO changed;
  IF NOT changed THEN RETURN jsonb_build_object('status', 'saved', 'revision', current_revision); END IF;
  IF current_revision <> expected_revision THEN RETURN jsonb_build_object('status', 'conflict'); END IF;

  IF current_revision = 0 THEN
    INSERT INTO public.tutor_attendance_rosters(lesson_id, revision) VALUES (target_lesson, 0);
    INSERT INTO public.tutor_attendance_entries(lesson_id, student_id)
      SELECT target_lesson, student_id FROM unnest(eligible) AS student_id;
  END IF;
  UPDATE public.tutor_attendance_entries entry SET status = item.status
    FROM jsonb_to_recordset(marks) AS item(id uuid, status text)
    WHERE entry.lesson_id = target_lesson AND entry.student_id = item.id AND entry.status <> item.status;
  UPDATE public.tutor_attendance_rosters SET revision = current_revision + 1 WHERE lesson_id = target_lesson;
  RETURN jsonb_build_object('status', 'saved', 'revision', current_revision + 1);
END;
$$;

REVOKE ALL ON FUNCTION public.tutor_attendance_students(uuid), public.tutor_attendance_lesson_v1(uuid),
  public.tutor_attendance_group_v1(uuid), public.tutor_save_attendance_v1(uuid, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tutor_attendance_lesson_v1(uuid), public.tutor_attendance_group_v1(uuid),
  public.tutor_save_attendance_v1(uuid, integer, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
