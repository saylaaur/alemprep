BEGIN;

CREATE TABLE public.tutor_lesson_boards (
  lesson_id uuid PRIMARY KEY REFERENCES public.tutor_lessons(id) ON DELETE CASCADE,
  drawing jsonb NOT NULL CHECK ((
    jsonb_typeof(drawing) = 'object' AND drawing->'version' = '1'::jsonb
    AND jsonb_typeof(drawing->'strokes') = 'array' AND octet_length(drawing::text) <= 380000
  ) IS TRUE),
  revision integer NOT NULL CHECK (revision > 0),
  updated_at timestamptz NOT NULL
);

ALTER TABLE public.tutor_lesson_boards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tutor_lesson_boards FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.tutor_lesson_board_v1(target_lesson uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('title', lesson.title, 'drawing', board.drawing,
    'revision', coalesce(board.revision, 0), 'updatedAt', board.updated_at)
  FROM public.tutor_lessons lesson
  LEFT JOIN public.tutor_lesson_boards board ON board.lesson_id = lesson.id
  WHERE lesson.id = target_lesson
    AND public.tutor_homework_group_role(auth.uid(), lesson.group_id) = 'tutor';
$$;

CREATE FUNCTION public.tutor_board_archive_v1(target_group uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE group_name text;
BEGIN
  IF public.tutor_homework_group_role(auth.uid(), target_group) IS DISTINCT FROM 'tutor' THEN
    RETURN NULL;
  END IF;
  SELECT name INTO group_name FROM public.tutor_groups WHERE id = target_group;
  RETURN jsonb_build_object('groupName', group_name, 'boards', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', recent.id, 'title', recent.title, 'startsAt', recent.starts_at,
      'updatedAt', recent.updated_at) ORDER BY recent.starts_at DESC, recent.id)
    FROM (
      SELECT lesson.id, lesson.title, lesson.starts_at, board.updated_at
      FROM public.tutor_lessons lesson JOIN public.tutor_lesson_boards board ON board.lesson_id = lesson.id
      WHERE lesson.group_id = target_group
      ORDER BY lesson.starts_at DESC, lesson.id LIMIT 100
    ) recent
  ), '[]'::jsonb));
END;
$$;

-- The application verifies the caller and validates the complete drawing
-- before using this service-only writer. The lock serializes edits per lesson.
CREATE FUNCTION public.tutor_save_lesson_board_v1(actor uuid, target_lesson uuid, expected_revision int, next_drawing jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  board public.tutor_lesson_boards%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.tutor_lessons lesson WHERE lesson.id = target_lesson
    AND public.tutor_homework_group_role(actor, lesson.group_id) = 'tutor' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'denied'); END IF;
  IF expected_revision IS NULL OR expected_revision < 0 THEN
    RAISE EXCEPTION 'Invalid board revision' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO board FROM public.tutor_lesson_boards WHERE lesson_id = target_lesson;

  -- An acknowledgement may be lost after the commit. A repeat of the
  -- identical drawing returns the existing revision without another write.
  IF board.drawing = next_drawing THEN
    RETURN jsonb_build_object('status', 'saved', 'revision', board.revision, 'updatedAt', board.updated_at);
  END IF;
  IF coalesce(board.revision, 0) <> expected_revision THEN
    RETURN jsonb_build_object('status', 'conflict');
  END IF;
  INSERT INTO public.tutor_lesson_boards (lesson_id, drawing, revision, updated_at)
    VALUES (target_lesson, next_drawing, expected_revision + 1, clock_timestamp())
    ON CONFLICT (lesson_id) DO UPDATE SET drawing = excluded.drawing, revision = excluded.revision, updated_at = excluded.updated_at
    RETURNING * INTO board;
  RETURN jsonb_build_object('status', 'saved', 'revision', board.revision, 'updatedAt', board.updated_at);
END;
$$;

REVOKE ALL ON FUNCTION public.tutor_lesson_board_v1(uuid), public.tutor_board_archive_v1(uuid),
  public.tutor_save_lesson_board_v1(uuid, uuid, int, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tutor_lesson_board_v1(uuid), public.tutor_board_archive_v1(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.tutor_save_lesson_board_v1(uuid, uuid, int, jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
