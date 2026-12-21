BEGIN;

CREATE TABLE public.tutor_homework (
  id uuid PRIMARY KEY,
  group_id uuid NOT NULL REFERENCES public.tutor_groups(id) ON DELETE CASCADE,
  topic_id uuid NOT NULL REFERENCES public.topics(id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 100),
  locale text NOT NULL CHECK (locale IN ('ru', 'kk')),
  question_count int NOT NULL CHECK (question_count BETWEEN 1 AND 10),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  due_at timestamptz NOT NULL CHECK (due_at > created_at AND due_at <= created_at + interval '90 days')
);
CREATE INDEX tutor_homework_group_idx ON public.tutor_homework(group_id, created_at DESC, id);

CREATE TABLE public.tutor_homework_items (
  homework_id uuid NOT NULL REFERENCES public.tutor_homework(id) ON DELETE CASCADE,
  position int NOT NULL CHECK (position BETWEEN 1 AND 10),
  version_id uuid NOT NULL REFERENCES public.question_versions(id) ON DELETE RESTRICT,
  PRIMARY KEY (homework_id, version_id),
  UNIQUE (homework_id, position)
);

CREATE TABLE public.tutor_homework_recipients (
  homework_id uuid NOT NULL REFERENCES public.tutor_homework(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  PRIMARY KEY (homework_id, student_id)
);
CREATE INDEX tutor_homework_recipients_student_idx ON public.tutor_homework_recipients(student_id, homework_id);

CREATE TABLE public.tutor_homework_submissions (
  homework_id uuid NOT NULL,
  student_id uuid NOT NULL,
  points int NOT NULL CHECK (points >= 0),
  max_points int NOT NULL CHECK (max_points > 0 AND points <= max_points),
  answers jsonb NOT NULL CHECK (jsonb_typeof(answers) = 'object'),
  submitted_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (homework_id, student_id),
  FOREIGN KEY (homework_id, student_id) REFERENCES public.tutor_homework_recipients(homework_id, student_id) ON DELETE CASCADE
);

ALTER TABLE public.tutor_homework ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tutor_homework_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tutor_homework_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tutor_homework_submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tutor_homework, public.tutor_homework_items, public.tutor_homework_recipients,
  public.tutor_homework_submissions FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.tutor_homework_group_role(actor uuid, target_group uuid)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN g.tutor_id = actor AND EXISTS (
      SELECT 1 FROM public.tutor_staff WHERE user_id = actor AND role = 'tutor'
    ) THEN 'tutor'
    WHEN EXISTS (
      SELECT 1 FROM public.tutor_access_grants p
      WHERE p.group_id = g.id AND p.student_id = actor AND p.revoked_at IS NULL
        AND p.starts_at <= statement_timestamp() AND p.ends_at > statement_timestamp()
    ) THEN 'student'
    ELSE NULL END
  FROM public.tutor_groups g WHERE g.id = target_group;
$$;

CREATE FUNCTION public.tutor_homework_group_v1(target_group uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  actor_role text := public.tutor_homework_group_role(actor, target_group);
  group_row public.tutor_groups%ROWTYPE;
BEGIN
  IF actor_role IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO group_row FROM public.tutor_groups WHERE id = target_group;
  RETURN jsonb_build_object(
    'name', group_row.name, 'locale', group_row.locale, 'managed', actor_role = 'tutor',
    'topics', CASE WHEN actor_role = 'tutor' THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', selected.id, 'name', selected.name, 'questions', selected.total)
          ORDER BY selected.name, selected.id)
      FROM (
        SELECT t.id, CASE WHEN group_row.locale = 'kk' THEN COALESCE(t.name_kk, t.name_ru) ELSE t.name_ru END AS name,
          count(DISTINCT v.family_id) AS total
        FROM public.question_versions v JOIN public.question_publications p ON p.question_version_id = v.id
        JOIN public.questions q ON q.id = v.question_id JOIN public.topics t ON t.id = q.topic_id
        WHERE p.status = 'approved' AND v.locale = group_row.locale
        GROUP BY t.id
      ) selected
    ), '[]'::jsonb) ELSE '[]'::jsonb END,
    'works', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', h.id, 'title', h.title, 'dueAt', h.due_at,
        'questionCount', h.question_count, 'recipientCount', totals.recipients, 'submittedCount', totals.submitted,
        'submitted', own.student_id IS NOT NULL) ORDER BY h.created_at DESC, h.id)
      FROM (
        SELECT hw.* FROM public.tutor_homework hw WHERE hw.group_id = target_group
          AND (actor_role = 'tutor' OR EXISTS (
            SELECT 1 FROM public.tutor_homework_recipients r WHERE r.homework_id = hw.id AND r.student_id = actor
          ))
        ORDER BY hw.created_at DESC, hw.id LIMIT 100
      ) h
      LEFT JOIN public.tutor_homework_submissions own ON own.homework_id = h.id AND own.student_id = actor
      LEFT JOIN LATERAL (
        SELECT count(*) AS recipients, count(s.student_id) AS submitted
        FROM public.tutor_homework_recipients r
        LEFT JOIN public.tutor_homework_submissions s ON s.homework_id = h.id AND s.student_id = r.student_id
        WHERE actor_role = 'tutor' AND r.homework_id = h.id
      ) totals ON true
    ), '[]'::jsonb)
  );
END;
$$;

CREATE FUNCTION public.tutor_publish_homework_v1(work_id uuid, target_group uuid, topic uuid, work_title text,
  question_limit int, work_due_at timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  group_locale text;
  saved public.tutor_homework%ROWTYPE;
  inserted int;
BEGIN
  SELECT g.locale INTO group_locale FROM public.tutor_groups g WHERE g.id = target_group FOR UPDATE;
  IF public.tutor_homework_group_role(auth.uid(), target_group) IS DISTINCT FROM 'tutor' THEN
    RAISE EXCEPTION 'Group not available' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO saved FROM public.tutor_homework WHERE id = work_id;
  IF FOUND THEN
    IF saved.group_id = target_group AND saved.topic_id = topic AND saved.title = btrim(work_title)
      AND saved.question_count = question_limit AND saved.due_at = work_due_at THEN RETURN saved.id; END IF;
    RAISE EXCEPTION 'Work ID already used' USING ERRCODE = '23505';
  END IF;
  INSERT INTO public.tutor_homework(id, group_id, topic_id, title, locale, question_count, due_at)
    VALUES (work_id, target_group, topic, btrim(work_title), group_locale, question_limit, work_due_at);

  INSERT INTO public.tutor_homework_items(homework_id, position, version_id)
  SELECT work_id, row_number() OVER (ORDER BY chosen.family_id)::int, chosen.id
  FROM (
    SELECT DISTINCT ON (v.family_id) v.family_id, v.id
    FROM public.question_versions v JOIN public.questions q ON q.id = v.question_id
    JOIN public.question_publications p ON p.question_version_id = v.id
    WHERE q.topic_id = topic AND v.locale = group_locale AND p.status = 'approved'
    ORDER BY v.family_id, v.revision DESC, v.id
    LIMIT question_limit
  ) chosen;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  IF inserted <> question_limit THEN
    RAISE EXCEPTION 'Too few approved questions' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.tutor_homework_recipients(homework_id, student_id)
  SELECT DISTINCT work_id, p.student_id FROM public.tutor_access_grants p
    WHERE p.group_id = target_group AND p.revoked_at IS NULL AND p.starts_at <= statement_timestamp()
      AND p.ends_at > statement_timestamp();
  IF NOT FOUND THEN RAISE EXCEPTION 'No active students' USING ERRCODE = 'P0001'; END IF;
  RETURN work_id;
END;
$$;

-- This result contains private grading bodies. Only the application service
-- may call it, using the verified account ID. The public DTO is built in TS.
CREATE FUNCTION public.tutor_homework_detail_v1(actor uuid, work_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  work public.tutor_homework%ROWTYPE;
  actor_role text;
  work_items jsonb;
  student_result jsonb;
  tutor_report jsonb;
BEGIN
  SELECT * INTO work FROM public.tutor_homework WHERE id = work_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  actor_role := public.tutor_homework_group_role(actor, work.group_id);
  IF actor_role = 'student' AND EXISTS (
    SELECT 1 FROM public.tutor_homework_recipients r WHERE r.homework_id = work.id AND r.student_id = actor
  ) THEN
    SELECT jsonb_build_object('points', s.points, 'maxPoints', s.max_points, 'submittedAt', s.submitted_at, 'answers', s.answers)
      INTO student_result FROM public.tutor_homework_submissions s WHERE s.homework_id = work.id AND s.student_id = actor;
    SELECT jsonb_agg(jsonb_build_object(
      'id', v.id, 'question_id', v.question_id, 'family_id', v.family_id, 'revision', v.revision,
      'locale', v.locale, 'type', v.type, 'public_body', v.public_body, 'grading_body', v.grading_body,
      'explanation', v.explanation, 'context_snapshot', v.context_snapshot, 'content_hash', v.content_hash,
      'question_publications', jsonb_build_object('status', p.status),
      'questions', jsonb_build_object('topic_id', t.id, 'topics', jsonb_build_object(
        'slug', t.slug, 'subject_id', t.subject_id, 'subjects', jsonb_build_object('slug', subject.slug)
      ))
    ) ORDER BY i.position) INTO work_items
    FROM public.tutor_homework_items i JOIN public.question_versions v ON v.id = i.version_id
    JOIN public.question_publications p ON p.question_version_id = v.id
    JOIN public.questions q ON q.id = v.question_id JOIN public.topics t ON t.id = q.topic_id
    JOIN public.subjects subject ON subject.id = t.subject_id
    WHERE i.homework_id = work.id;
  ELSIF actor_role = 'tutor' THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', r.student_id, 'name', profile.full_name,
      'points', s.points, 'maxPoints', s.max_points, 'submittedAt', s.submitted_at
    ) ORDER BY profile.full_name NULLS LAST, r.student_id), '[]'::jsonb) INTO tutor_report
      FROM public.tutor_homework_recipients r LEFT JOIN public.profiles profile ON profile.id = r.student_id
      LEFT JOIN public.tutor_homework_submissions s ON s.homework_id = r.homework_id AND s.student_id = r.student_id
      WHERE r.homework_id = work.id;
  ELSE
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object('id', work.id, 'groupId', work.group_id, 'title', work.title, 'locale', work.locale,
    'questionCount', work.question_count, 'dueAt', work.due_at, 'managed', actor_role = 'tutor',
    'items', COALESCE(work_items, '[]'::jsonb), 'receipt', student_result, 'report', COALESCE(tutor_report, '[]'::jsonb));
END;
$$;

CREATE FUNCTION public.tutor_commit_homework_v1(actor uuid, work_id uuid, submitted_answers jsonb, earned int, possible int)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  work public.tutor_homework%ROWTYPE;
  receipt public.tutor_homework_submissions%ROWTYPE;
  checked_at timestamptz;
  approved_count int;
BEGIN
  SELECT * INTO work FROM public.tutor_homework WHERE id = work_id;
  IF NOT FOUND OR public.tutor_homework_group_role(actor, work.group_id) IS DISTINCT FROM 'student' THEN
    RAISE EXCEPTION 'Work not available' USING ERRCODE = '42501';
  END IF;
  -- Serialize duplicate submits for a recipient. The saved receipt wins.
  PERFORM 1 FROM public.tutor_homework_recipients r WHERE r.homework_id = work_id AND r.student_id = actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Work not assigned' USING ERRCODE = '42501'; END IF;
  SELECT * INTO receipt FROM public.tutor_homework_submissions s WHERE s.homework_id = work_id AND s.student_id = actor;
  IF NOT FOUND THEN
    checked_at := clock_timestamp();
    IF work.due_at <= checked_at THEN RAISE EXCEPTION 'Deadline passed' USING ERRCODE = '22023'; END IF;
    PERFORM 1 FROM public.tutor_access_grants p WHERE p.group_id = work.group_id AND p.student_id = actor
      AND p.revoked_at IS NULL AND p.starts_at <= checked_at AND p.ends_at > checked_at FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Access ended' USING ERRCODE = '42501'; END IF;
    PERFORM 1 FROM public.tutor_homework_items i JOIN public.question_publications p ON p.question_version_id = i.version_id
      WHERE i.homework_id = work_id AND p.status = 'approved' ORDER BY i.position FOR SHARE OF p;
    GET DIAGNOSTICS approved_count = ROW_COUNT;
    IF approved_count <> work.question_count THEN RAISE EXCEPTION 'Questions unavailable' USING ERRCODE = 'P0002'; END IF;
    IF jsonb_typeof(submitted_answers) IS DISTINCT FROM 'object' OR EXISTS (
      SELECT 1 FROM public.tutor_homework_items i WHERE i.homework_id = work_id
        AND NOT (submitted_answers ? i.version_id::text)
    ) THEN RAISE EXCEPTION 'Incomplete work' USING ERRCODE = '23514'; END IF;
    INSERT INTO public.tutor_homework_submissions(homework_id, student_id, points, max_points, answers, submitted_at)
      VALUES (work_id, actor, earned, possible, submitted_answers, checked_at)
      RETURNING * INTO receipt;
  END IF;
  RETURN jsonb_build_object('points', receipt.points, 'maxPoints', receipt.max_points, 'submittedAt', receipt.submitted_at);
END;
$$;

REVOKE ALL ON FUNCTION public.tutor_homework_group_role(uuid, uuid), public.tutor_homework_group_v1(uuid),
  public.tutor_publish_homework_v1(uuid, uuid, uuid, text, int, timestamptz), public.tutor_homework_detail_v1(uuid, uuid),
  public.tutor_commit_homework_v1(uuid, uuid, jsonb, int, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tutor_homework_group_v1(uuid),
  public.tutor_publish_homework_v1(uuid, uuid, uuid, text, int, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.tutor_homework_group_role(uuid, uuid), public.tutor_homework_detail_v1(uuid, uuid),
  public.tutor_commit_homework_v1(uuid, uuid, jsonb, int, int) TO service_role;
GRANT SELECT ON public.tutor_groups, public.tutor_access_grants, public.tutor_homework, public.tutor_homework_items,
  public.tutor_homework_recipients, public.tutor_homework_submissions TO service_role;
-- Required by the row locks, with the table's write path kept service-only.
GRANT UPDATE ON public.tutor_homework_recipients, public.tutor_access_grants TO service_role;
GRANT INSERT ON public.tutor_homework_submissions TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
