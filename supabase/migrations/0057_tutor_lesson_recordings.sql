BEGIN;

INSERT INTO storage.buckets (id, name, public, allowed_mime_types)
VALUES ('tutor-lesson-recordings', 'tutor-lesson-recordings', false, ARRAY['video/mp4', 'video/webm', 'video/quicktime'])
ON CONFLICT (id) DO NOTHING;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'tutor-lesson-recordings' AND public IS DISTINCT FROM false) THEN
    RAISE EXCEPTION 'Tutor recordings require a private bucket';
  END IF;
END $$;

CREATE TABLE public.tutor_lesson_recordings (
  id uuid PRIMARY KEY,
  lesson_id uuid NOT NULL UNIQUE REFERENCES public.tutor_lessons(id) ON DELETE CASCADE,
  object_name text NOT NULL UNIQUE,
  media_type text NOT NULL CHECK (media_type IN ('video/mp4', 'video/webm', 'video/quicktime')),
  file_bytes bigint NOT NULL CHECK (file_bytes BETWEEN 1 AND 524288000),
  status text NOT NULL CHECK (status IN ('uploading', 'published', 'removing')),
  upload_until timestamptz NOT NULL,
  published_at timestamptz
);
ALTER TABLE public.tutor_lesson_recordings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tutor_lesson_recordings FROM PUBLIC, anon, authenticated;

-- Storage grants only an INSERT for the tutor's current upload reservation.
-- There are no bucket listing, public read, client overwrite or client delete policies.
CREATE FUNCTION public.tutor_recording_upload_allowed(object_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tutor_lesson_recordings r
    JOIN public.tutor_lessons l ON l.id = r.lesson_id
    WHERE r.object_name = object_path AND r.status = 'uploading'
      AND r.upload_until > statement_timestamp() AND l.cancelled_at IS NULL
      AND public.tutor_homework_group_role(auth.uid(), l.group_id) = 'tutor'
  );
$$;
REVOKE ALL ON FUNCTION public.tutor_recording_upload_allowed(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tutor_recording_upload_allowed(text) TO authenticated;

CREATE POLICY tutor_recording_reserved_upload ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'tutor-lesson-recordings' AND public.tutor_recording_upload_allowed(name));

CREATE FUNCTION public.tutor_recordings_group_v1(target_group uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor_role text := public.tutor_homework_group_role(auth.uid(), target_group);
  group_name text;
BEGIN
  IF actor_role IS NULL THEN RETURN NULL; END IF;
  SELECT name INTO group_name FROM public.tutor_groups WHERE id = target_group;
  RETURN jsonb_build_object('name', group_name, 'managed', actor_role = 'tutor', 'lessons', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', recent.id, 'title', recent.title, 'startsAt', recent.starts_at,
      'state', coalesce(recent.status, 'empty')) ORDER BY recent.starts_at DESC, recent.id)
    FROM (
      SELECT l.id, l.title, l.starts_at, r.status FROM public.tutor_lessons l
      LEFT JOIN public.tutor_lesson_recordings r ON r.lesson_id = l.id
      WHERE l.group_id = target_group AND l.ends_at <= statement_timestamp() AND (
        (actor_role = 'tutor' AND (l.cancelled_at IS NULL OR r.id IS NOT NULL))
        OR (actor_role = 'student' AND l.cancelled_at IS NULL AND r.status = 'published')
      )
      ORDER BY l.starts_at DESC, l.id LIMIT 100
    ) recent
  ), '[]'::jsonb));
END;
$$;

CREATE FUNCTION public.tutor_recording_lesson_v1(target_lesson uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('title', l.title, 'groupId', l.group_id,
    'managed', scope.role = 'tutor', 'canUpload', l.cancelled_at IS NULL,
    'state', coalesce(r.status, 'empty'))
  FROM public.tutor_lessons l LEFT JOIN public.tutor_lesson_recordings r ON r.lesson_id = l.id
  CROSS JOIN LATERAL (SELECT public.tutor_homework_group_role(auth.uid(), l.group_id) AS role) scope
  WHERE l.id = target_lesson AND l.ends_at <= statement_timestamp() AND (
    scope.role = 'tutor' OR (scope.role = 'student' AND l.cancelled_at IS NULL AND r.status = 'published')
  );
$$;

CREATE FUNCTION public.tutor_reserve_recording_v1(actor uuid, target_lesson uuid, media text, bytes bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  lesson public.tutor_lessons%ROWTYPE;
  recording public.tutor_lesson_recordings%ROWTYPE;
  recording_id uuid;
  extension text;
BEGIN
  SELECT * INTO lesson FROM public.tutor_lessons WHERE id = target_lesson FOR UPDATE;
  IF NOT FOUND OR public.tutor_homework_group_role(actor, lesson.group_id) IS DISTINCT FROM 'tutor' THEN
    RETURN jsonb_build_object('status', 'denied');
  END IF;
  IF lesson.cancelled_at IS NOT NULL OR lesson.ends_at > statement_timestamp() THEN
    RETURN jsonb_build_object('status', 'notEnded');
  END IF;
  extension := CASE media WHEN 'video/mp4' THEN '.mp4' WHEN 'video/webm' THEN '.webm' WHEN 'video/quicktime' THEN '.mov' END;
  IF extension IS NULL OR bytes IS NULL OR bytes NOT BETWEEN 1 AND 524288000 THEN
    RETURN jsonb_build_object('status', 'invalidFile');
  END IF;
  SELECT * INTO recording FROM public.tutor_lesson_recordings WHERE lesson_id = target_lesson FOR UPDATE;
  IF FOUND THEN
    IF recording.status = 'published' THEN RETURN jsonb_build_object('status', 'published'); END IF;
    IF recording.status <> 'uploading' OR recording.media_type <> media OR recording.file_bytes <> bytes THEN
      RETURN jsonb_build_object('status', 'conflict');
    END IF;
    UPDATE public.tutor_lesson_recordings SET upload_until = statement_timestamp() + interval '1 hour' WHERE id = recording.id;
  ELSE
    recording_id := gen_random_uuid();
    INSERT INTO public.tutor_lesson_recordings (id, lesson_id, object_name, media_type, file_bytes, status, upload_until)
      VALUES (recording_id, target_lesson, target_lesson::text || '/' || recording_id::text || extension, media, bytes,
        'uploading', statement_timestamp() + interval '1 hour') RETURNING * INTO recording;
  END IF;
  IF EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'tutor-lesson-recordings' AND o.name = recording.object_name) THEN
    RETURN jsonb_build_object('status', 'uploaded', 'id', recording.id);
  END IF;
  RETURN jsonb_build_object('status', 'reserved', 'path', recording.object_name, 'id', recording.id);
END;
$$;

CREATE FUNCTION public.tutor_publish_recording_v1(actor uuid, target_lesson uuid, target_recording uuid DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  lesson public.tutor_lessons%ROWTYPE;
  recording public.tutor_lesson_recordings%ROWTYPE;
  uploaded jsonb;
BEGIN
  SELECT * INTO lesson FROM public.tutor_lessons WHERE id = target_lesson FOR UPDATE;
  IF NOT FOUND OR public.tutor_homework_group_role(actor, lesson.group_id) IS DISTINCT FROM 'tutor' THEN RETURN 'denied'; END IF;
  IF lesson.cancelled_at IS NOT NULL OR lesson.ends_at > statement_timestamp() THEN RETURN 'notEnded'; END IF;
  SELECT * INTO recording FROM public.tutor_lesson_recordings WHERE lesson_id = target_lesson FOR UPDATE;
  IF NOT FOUND THEN RETURN 'notUploaded'; END IF;
  IF target_recording IS NOT NULL AND recording.id <> target_recording THEN RETURN 'conflict'; END IF;
  IF recording.status = 'published' THEN RETURN 'published'; END IF;
  IF recording.status <> 'uploading' THEN RETURN 'conflict'; END IF;
  SELECT metadata INTO uploaded FROM storage.objects o
    WHERE o.bucket_id = 'tutor-lesson-recordings' AND o.name = recording.object_name;
  IF NOT FOUND THEN RETURN 'notUploaded'; END IF;
  IF uploaded->>'size' IS DISTINCT FROM recording.file_bytes::text OR uploaded->>'mimetype' IS DISTINCT FROM recording.media_type THEN
    RETURN 'invalidFile';
  END IF;
  UPDATE public.tutor_lesson_recordings SET status = 'published', published_at = statement_timestamp() WHERE id = recording.id;
  RETURN 'published';
END;
$$;

CREATE FUNCTION public.tutor_recording_playback_v1(actor uuid, target_lesson uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH permitted AS (
    SELECT r.object_name, CASE WHEN scope.role = 'tutor' THEN 300 ELSE least(300, coalesce((
      SELECT floor(extract(epoch FROM max(p.ends_at) - statement_timestamp())) - 2
      FROM public.tutor_access_grants p
      WHERE p.student_id = actor AND p.group_id = l.group_id AND p.revoked_at IS NULL
        AND p.starts_at <= statement_timestamp() AND p.ends_at > statement_timestamp()
    ), 0))::int END AS seconds
    FROM public.tutor_lesson_recordings r JOIN public.tutor_lessons l ON l.id = r.lesson_id
    CROSS JOIN LATERAL (SELECT public.tutor_homework_group_role(actor, l.group_id) AS role) scope
    WHERE l.id = target_lesson AND r.status = 'published'
      AND (scope.role = 'tutor' OR (scope.role = 'student' AND l.cancelled_at IS NULL))
  )
  SELECT jsonb_build_object('path', object_name, 'seconds', seconds) FROM permitted WHERE seconds > 0;
$$;

-- Hide the recording before touching Storage and keep the operation retryable.
CREATE FUNCTION public.tutor_remove_recording_v1(actor uuid, target_lesson uuid, removed_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  group_id uuid;
  recording public.tutor_lesson_recordings%ROWTYPE;
BEGIN
  SELECT l.group_id INTO group_id FROM public.tutor_lessons l WHERE id = target_lesson FOR UPDATE;
  IF NOT FOUND OR public.tutor_homework_group_role(actor, group_id) IS DISTINCT FROM 'tutor' THEN
    RETURN jsonb_build_object('status', 'denied');
  END IF;
  SELECT * INTO recording FROM public.tutor_lesson_recordings WHERE lesson_id = target_lesson FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'removed'); END IF;
  IF removed_id IS NOT NULL THEN
    IF removed_id <> recording.id OR recording.status <> 'removing' OR EXISTS (
      SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'tutor-lesson-recordings' AND o.name = recording.object_name
    ) THEN RETURN jsonb_build_object('status', 'conflict'); END IF;
    DELETE FROM public.tutor_lesson_recordings WHERE id = removed_id;
    RETURN jsonb_build_object('status', 'removed');
  END IF;
  UPDATE public.tutor_lesson_recordings SET status = 'removing' WHERE id = recording.id;
  RETURN jsonb_build_object('status', 'removing', 'id', recording.id, 'path', recording.object_name);
END;
$$;

REVOKE ALL ON FUNCTION public.tutor_recordings_group_v1(uuid), public.tutor_recording_lesson_v1(uuid),
  public.tutor_reserve_recording_v1(uuid, uuid, text, bigint), public.tutor_publish_recording_v1(uuid, uuid, uuid),
  public.tutor_recording_playback_v1(uuid, uuid), public.tutor_remove_recording_v1(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tutor_recordings_group_v1(uuid), public.tutor_recording_lesson_v1(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.tutor_reserve_recording_v1(uuid, uuid, text, bigint),
  public.tutor_publish_recording_v1(uuid, uuid, uuid), public.tutor_recording_playback_v1(uuid, uuid),
  public.tutor_remove_recording_v1(uuid, uuid, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
