BEGIN;

CREATE TABLE public.tutor_staff (
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  role text CHECK (role IN ('tutor', 'operator')),
  PRIMARY KEY (user_id, role)
);

CREATE TABLE public.tutor_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tutor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 80),
  locale text NOT NULL CHECK (locale IN ('ru', 'kk')),
  seats int NOT NULL CHECK (seats BETWEEN 1 AND 20)
);
CREATE INDEX tutor_groups_tutor_idx ON public.tutor_groups (tutor_id);

CREATE TABLE public.tutor_access_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.tutor_groups(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  payment_reference text NOT NULL UNIQUE CHECK (payment_reference ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{2,79}$'),
  period_days int NOT NULL CHECK (period_days BETWEEN 1 AND 90),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  revoked_at timestamptz
);
CREATE INDEX tutor_access_by_group_idx ON public.tutor_access_grants (group_id, student_id, ends_at)
  WHERE revoked_at IS NULL;
CREATE INDEX tutor_access_by_student_idx ON public.tutor_access_grants (student_id, group_id, ends_at)
  WHERE revoked_at IS NULL;

CREATE TABLE public.tutor_lessons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.tutor_groups(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 100),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at AND ends_at <= starts_at + interval '60 minutes'),
  meet_url text NOT NULL CHECK (meet_url ~ '^https://meet[.]google[.]com/[a-z]{3}-[a-z]{4}-[a-z]{3}$'),
  cancelled_at timestamptz
);
CREATE INDEX tutor_lessons_group_time_idx ON public.tutor_lessons (group_id, starts_at)
  WHERE cancelled_at IS NULL;

-- Browser access is through these actor-scoped RPCs only.
ALTER TABLE public.tutor_staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tutor_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tutor_access_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tutor_lessons ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.tutor_staff, public.tutor_groups, public.tutor_access_grants, public.tutor_lessons
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.tutor_staff TO service_role;

CREATE FUNCTION public.tutor_create_group_v1(group_name text, group_locale text, group_seats int)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE new_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.tutor_staff WHERE user_id = auth.uid() AND role = 'tutor') THEN
    RAISE EXCEPTION 'Tutor role required' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.tutor_groups(tutor_id, name, locale, seats)
    VALUES (auth.uid(), btrim(group_name), group_locale, group_seats) RETURNING id INTO new_id;
  RETURN new_id;
END;
$$;

CREATE FUNCTION public.tutor_record_payment_v1(target_group uuid, student_email text, reference text, days int)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  group_seats int;
  student uuid;
  existing public.tutor_access_grants%ROWTYPE;
  period_start timestamptz;
  recorded_at timestamptz;
  grant_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.tutor_staff WHERE user_id = auth.uid() AND role = 'operator') THEN
    RAISE EXCEPTION 'Operator role required' USING ERRCODE = '42501';
  END IF;
  SELECT seats INTO group_seats FROM public.tutor_groups WHERE id = target_group FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Group not found' USING ERRCODE = 'P0002'; END IF;
  SELECT id INTO student FROM auth.users
    WHERE lower(email) = lower(btrim(student_email)) AND email_confirmed_at IS NOT NULL
      AND deleted_at IS NULL AND is_anonymous = false;
  IF NOT FOUND THEN RAISE EXCEPTION 'Verified student account not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO existing FROM public.tutor_access_grants WHERE payment_reference = reference;
  IF FOUND THEN
    IF existing.group_id = target_group AND existing.student_id = student AND existing.period_days = days THEN
      RETURN existing.id;
    END IF;
    RAISE EXCEPTION 'Payment reference already used' USING ERRCODE = '23505';
  END IF;
  recorded_at := clock_timestamp();
  SELECT max(ends_at) INTO period_start FROM public.tutor_access_grants
    WHERE group_id = target_group AND student_id = student AND revoked_at IS NULL AND ends_at > recorded_at;
  IF period_start IS NULL AND (
    SELECT count(DISTINCT student_id) FROM public.tutor_access_grants
    WHERE group_id = target_group AND revoked_at IS NULL AND ends_at > recorded_at
  ) >= group_seats THEN
    RAISE EXCEPTION 'Group is full' USING ERRCODE = 'P0001';
  END IF;
  period_start := COALESCE(period_start, recorded_at);
  INSERT INTO public.tutor_access_grants(group_id, student_id, recorded_by, payment_reference, period_days, starts_at, ends_at)
    VALUES (target_group, student, auth.uid(), reference, days, period_start, period_start + days * interval '24 hours')
    RETURNING id INTO grant_id;
  RETURN grant_id;
END;
$$;

CREATE FUNCTION public.tutor_revoke_payment_v1(reference text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.tutor_staff WHERE user_id = auth.uid() AND role = 'operator') THEN
    RAISE EXCEPTION 'Operator role required' USING ERRCODE = '42501';
  END IF;
  UPDATE public.tutor_access_grants SET revoked_at = COALESCE(revoked_at, clock_timestamp())
    WHERE payment_reference = reference;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment not found' USING ERRCODE = 'P0002'; END IF;
END;
$$;

CREATE FUNCTION public.tutor_schedule_lesson_v1(target_group uuid, lesson_title text, lesson_start timestamptz,
  duration_minutes int, lesson_meet_url text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE new_id uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.tutor_groups g JOIN public.tutor_staff s ON s.user_id = g.tutor_id AND s.role = 'tutor'
    WHERE g.id = target_group AND g.tutor_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Group not available' USING ERRCODE = '42501';
  END IF;
  IF lesson_start IS NULL OR lesson_start < statement_timestamp()
    OR lesson_start > statement_timestamp() + interval '90 days'
    OR duration_minutes IS NULL OR duration_minutes NOT BETWEEN 15 AND 60 THEN
    RAISE EXCEPTION 'Invalid lesson time' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.tutor_lessons(group_id, title, starts_at, ends_at, meet_url)
    VALUES (target_group, btrim(lesson_title), lesson_start, lesson_start + duration_minutes * interval '1 minute', lesson_meet_url)
    RETURNING id INTO new_id;
  RETURN new_id;
END;
$$;

CREATE FUNCTION public.tutor_cancel_lesson_v1(target_lesson uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.tutor_lessons l SET cancelled_at = COALESCE(l.cancelled_at, statement_timestamp())
    FROM public.tutor_groups g JOIN public.tutor_staff s ON s.user_id = g.tutor_id AND s.role = 'tutor'
    WHERE l.id = target_lesson AND l.group_id = g.id AND g.tutor_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'Lesson not available' USING ERRCODE = '42501'; END IF;
END;
$$;

CREATE FUNCTION public.tutor_dashboard_v1()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH roles AS (
    SELECT EXISTS (SELECT 1 FROM public.tutor_staff WHERE user_id = auth.uid() AND role = 'tutor') AS tutor,
      EXISTS (SELECT 1 FROM public.tutor_staff WHERE user_id = auth.uid() AND role = 'operator') AS operator
  ), access AS (
    SELECT group_id, max(ends_at) AS ends_at FROM public.tutor_access_grants
      WHERE student_id = auth.uid() AND revoked_at IS NULL
        AND starts_at <= statement_timestamp() AND ends_at > statement_timestamp()
      GROUP BY group_id
  ), visible_groups AS (
    SELECT g.*, (r.tutor AND g.tutor_id = auth.uid()) AS managed, a.ends_at AS access_until
    FROM public.tutor_groups g CROSS JOIN roles r LEFT JOIN access a ON a.group_id = g.id
    WHERE (r.tutor AND g.tutor_id = auth.uid()) OR a.group_id IS NOT NULL
  )
  SELECT jsonb_build_object(
    'canTutor', r.tutor, 'canOperate', r.operator,
    'operatorGroups', CASE WHEN r.operator THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'locale', g.locale) ORDER BY g.name, g.id)
      FROM public.tutor_groups g
    ), '[]'::jsonb) ELSE '[]'::jsonb END,
    'groups', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'locale', g.locale, 'seats', g.seats,
        'managed', g.managed, 'accessUntil', g.access_until,
        'occupied', CASE WHEN g.managed THEN (
          SELECT count(DISTINCT p.student_id) FROM public.tutor_access_grants p
            WHERE p.group_id = g.id AND p.revoked_at IS NULL AND p.ends_at > statement_timestamp()
        ) ELSE NULL END,
        'lessons', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('id', l.id, 'title', l.title, 'startsAt', l.starts_at,
            'endsAt', l.ends_at, 'canJoin', g.managed OR (
              l.starts_at <= statement_timestamp() + interval '10 minutes'
              AND g.access_until > l.starts_at
            )) ORDER BY l.starts_at, l.id)
          FROM (
            SELECT * FROM public.tutor_lessons
            WHERE group_id = g.id AND cancelled_at IS NULL AND ends_at > statement_timestamp()
            ORDER BY starts_at, id LIMIT 30
          ) l
        ), '[]'::jsonb)
      ) ORDER BY g.name, g.id) FROM visible_groups g
    ), '[]'::jsonb)
  ) FROM roles r;
$$;

CREATE FUNCTION public.tutor_meet_link_v1(target_lesson uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT l.meet_url FROM public.tutor_lessons l JOIN public.tutor_groups g ON g.id = l.group_id
  WHERE l.id = target_lesson AND l.cancelled_at IS NULL AND l.ends_at > statement_timestamp()
  AND (
    (g.tutor_id = auth.uid() AND EXISTS (
      SELECT 1 FROM public.tutor_staff s WHERE s.user_id = auth.uid() AND s.role = 'tutor'
    ))
    OR (l.starts_at <= statement_timestamp() + interval '10 minutes' AND EXISTS (
      SELECT 1 FROM public.tutor_access_grants p
      WHERE p.group_id = l.group_id AND p.student_id = auth.uid() AND p.revoked_at IS NULL
        AND p.starts_at <= statement_timestamp() AND p.ends_at > greatest(l.starts_at, statement_timestamp())
    ))
  );
$$;

REVOKE ALL ON FUNCTION public.tutor_create_group_v1(text, text, int),
  public.tutor_record_payment_v1(uuid, text, text, int), public.tutor_revoke_payment_v1(text),
  public.tutor_schedule_lesson_v1(uuid, text, timestamptz, int, text), public.tutor_cancel_lesson_v1(uuid),
  public.tutor_dashboard_v1(), public.tutor_meet_link_v1(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tutor_create_group_v1(text, text, int),
  public.tutor_record_payment_v1(uuid, text, text, int), public.tutor_revoke_payment_v1(text),
  public.tutor_schedule_lesson_v1(uuid, text, timestamptz, int, text), public.tutor_cancel_lesson_v1(uuid),
  public.tutor_dashboard_v1(), public.tutor_meet_link_v1(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
