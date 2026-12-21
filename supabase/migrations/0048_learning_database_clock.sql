-- Allow server-issued learning plans to take their deadline from the database clock.
CREATE OR REPLACE FUNCTION public.start_learning_v1(
  actor_id UUID,
  operation_id UUID,
  payload_hash TEXT,
  plan JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  existing_receipt public.operation_receipts%ROWTYPE;
  session_plan JSONB;
  item_plan JSONB;
  created_session_id UUID;
  created_item_id UUID;
  version_id UUID;
  item_position INTEGER;
  created_sessions JSONB := '[]'::jsonb;
  created_item_ids JSONB;
  question_ids UUID[];
  session_count INTEGER;
  item_count INTEGER;
  mode_text TEXT;
  locale_text TEXT;
  planned_topic_id UUID;
  planned_subject_id UUID;
  version_locale TEXT;
  version_topic_id UUID;
  version_subject_id UUID;
  publication_status TEXT;
  expires_at_value TIMESTAMPTZ;
  issued_at_value TIMESTAMPTZ;
  max_duration INTERVAL;
  mock_expires_at_value TIMESTAMPTZ;
  manifest_hash_value TEXT;
  expected_manifest_hash TEXT;
  scoring_version_value TEXT;
  result JSONB;
BEGIN
  PERFORM pg_catalog.set_config('lock_timeout', '2s', true);
  PERFORM pg_catalog.set_config('statement_timeout', '5s', true);
  IF actor_id IS NULL OR operation_id IS NULL OR payload_hash IS NULL OR char_length(payload_hash) = 0 THEN
    RAISE EXCEPTION 'invalid-input' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor_id::text || ':' || operation_id::text, 0));
  PERFORM 1 FROM public.profiles WHERE id = actor_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO existing_receipt
  FROM public.operation_receipts AS receipt_row
  WHERE receipt_row.actor_id = start_learning_v1.actor_id
    AND receipt_row.operation_id = start_learning_v1.operation_id;
  IF FOUND THEN
    IF existing_receipt.kind = 'learning.start' AND existing_receipt.payload_hash = start_learning_v1.payload_hash THEN
      RETURN existing_receipt.result;
    END IF;
    RETURN jsonb_build_object('error', 'operation-conflict');
  END IF;

  IF jsonb_typeof(plan) IS DISTINCT FROM 'object' OR jsonb_typeof(plan->'sessions') IS DISTINCT FROM 'array'
    OR jsonb_array_length(plan->'sessions') < 1 OR jsonb_array_length(plan->'sessions') > 2 THEN
    RAISE EXCEPTION 'invalid-input' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(plan) AS plan_key(name)
    WHERE plan_key.name <> 'sessions'
  ) THEN
    RAISE EXCEPTION 'invalid-input' USING ERRCODE = '22023';
  END IF;
  session_count := jsonb_array_length(plan->'sessions');
  issued_at_value := clock_timestamp();

  FOR session_plan IN SELECT value FROM jsonb_array_elements(plan->'sessions') LOOP
    IF jsonb_typeof(session_plan) IS DISTINCT FROM 'object'
      OR jsonb_typeof(session_plan->'items') IS DISTINCT FROM 'array'
      OR EXISTS (
        SELECT 1
        FROM jsonb_object_keys(session_plan) AS session_key(name)
        WHERE session_key.name NOT IN ('mode', 'topicId', 'subjectId', 'locale', 'expiresAt', 'scoringVersion', 'manifestHash', 'items')
      ) THEN
      RAISE EXCEPTION 'invalid-input' USING ERRCODE = '22023';
    END IF;
    item_count := jsonb_array_length(session_plan->'items');
    IF item_count < 1 OR item_count > 80 THEN
      RAISE EXCEPTION 'invalid-input' USING ERRCODE = '22023';
    END IF;

    mode_text := session_plan->>'mode';
    locale_text := session_plan->>'locale';
    IF mode_text IS NULL OR mode_text NOT IN ('practice', 'mock_exam', 'diagnostic', 'weekly')
      OR locale_text IS NULL OR locale_text NOT IN ('ru', 'kk')
      OR session_plan->>'scoringVersion' IS DISTINCT FROM 'ent-v1'
      OR jsonb_typeof(session_plan->'manifestHash') IS DISTINCT FROM 'string'
      OR char_length(session_plan->>'manifestHash') = 0
      OR (session_plan ? 'expiresAt'
        AND jsonb_typeof(session_plan->'expiresAt') IS DISTINCT FROM 'string') THEN
      RAISE EXCEPTION 'invalid-input' USING ERRCODE = '22023';
    END IF;
    IF (mode_text = 'practice' AND (session_count <> 1 OR item_count <> 1))
      OR (mode_text = 'mock_exam' AND session_count <> 2)
      OR (mode_text IN ('diagnostic', 'weekly') AND session_count <> 1) THEN
      RAISE EXCEPTION 'invalid-input' USING ERRCODE = '22023';
    END IF;
    IF session_plan ? 'topicId' THEN
      IF jsonb_typeof(session_plan->'topicId') NOT IN ('string', 'null')
        OR session_plan->>'topicId' = '' THEN
        RAISE EXCEPTION 'invalid-input' USING ERRCODE = '22023';
      END IF;
      BEGIN
        planned_topic_id := (session_plan->>'topicId')::uuid;
      EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'invalid-input' USING ERRCODE = '22023';
      END;
    ELSE
      planned_topic_id := NULL;
    END IF;
    IF session_plan ? 'subjectId' THEN
      IF jsonb_typeof(session_plan->'subjectId') NOT IN ('string', 'null')
        OR session_plan->>'subjectId' = '' THEN
        RAISE EXCEPTION 'invalid-input' USING ERRCODE = '22023';
      END IF;
      BEGIN
        planned_subject_id := (session_plan->>'subjectId')::uuid;
      EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'invalid-input' USING ERRCODE = '22023';
      END;
    ELSE
      planned_subject_id := NULL;
    END IF;
    max_duration := CASE mode_text
      WHEN 'practice' THEN interval '2 hours'
      WHEN 'diagnostic' THEN interval '30 minutes'
      WHEN 'weekly' THEN interval '45 minutes'
      WHEN 'mock_exam' THEN interval '160 minutes'
    END;
    IF session_plan ? 'expiresAt' THEN
      -- Older deployments still send a deadline. Keep their validation intact.
      BEGIN
        expires_at_value := (session_plan->>'expiresAt')::timestamptz;
      EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'invalid-input' USING ERRCODE = '22023';
      END;
      IF expires_at_value <= issued_at_value OR expires_at_value > issued_at_value + max_duration THEN
        RAISE EXCEPTION 'expired' USING ERRCODE = '22023';
      END IF;
    ELSE
      expires_at_value := issued_at_value + max_duration;
    END IF;
    IF mode_text = 'mock_exam' THEN
      IF mock_expires_at_value IS NULL THEN
        mock_expires_at_value := expires_at_value;
      ELSIF mock_expires_at_value IS DISTINCT FROM expires_at_value THEN
        RAISE EXCEPTION 'invalid-input' USING ERRCODE = '22023';
      END IF;
    END IF;

    FOR item_plan IN SELECT value FROM jsonb_array_elements(session_plan->'items') LOOP
      IF jsonb_typeof(item_plan) IS DISTINCT FROM 'object'
        OR jsonb_typeof(item_plan->'versionId') IS DISTINCT FROM 'string'
        OR EXISTS (
          SELECT 1
          FROM jsonb_object_keys(item_plan) AS item_key(name)
          WHERE item_key.name <> 'versionId'
        ) THEN
        RAISE EXCEPTION 'invalid-input' USING ERRCODE = '22023';
      END IF;
      BEGIN
        PERFORM (item_plan->>'versionId')::uuid;
      EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'invalid-input' USING ERRCODE = '22023';
      END;
    END LOOP;

    SELECT array_agg((entry.value->>'versionId')::uuid ORDER BY entry.ordinality)
    INTO question_ids
    FROM jsonb_array_elements(session_plan->'items') WITH ORDINALITY AS entry(value, ordinality);
    IF question_ids IS NULL OR cardinality(question_ids) <> item_count
      OR EXISTS (SELECT 1 FROM unnest(question_ids) AS q(id) GROUP BY id HAVING count(*) > 1) THEN
      RAISE EXCEPTION 'invalid-input' USING ERRCODE = '22023';
    END IF;

    FOR version_id IN SELECT planned.id FROM unnest(question_ids) AS planned(id) ORDER BY planned.id LOOP
      SELECT version_row.locale, question_row.topic_id, topic_row.subject_id, publication.status
      INTO version_locale, version_topic_id, version_subject_id, publication_status
      FROM public.question_versions AS version_row
      JOIN public.questions AS question_row ON question_row.id = version_row.question_id
      JOIN public.topics AS topic_row ON topic_row.id = question_row.topic_id
      JOIN public.question_publications AS publication ON publication.question_version_id = version_row.id
      WHERE version_row.id = version_id
      FOR SHARE OF publication;
      IF NOT FOUND
        OR publication_status IS DISTINCT FROM 'approved'
        OR version_locale IS DISTINCT FROM locale_text
        OR (planned_topic_id IS NOT NULL AND version_topic_id IS DISTINCT FROM planned_topic_id)
        OR (planned_subject_id IS NOT NULL AND version_subject_id IS DISTINCT FROM planned_subject_id) THEN
        RAISE EXCEPTION 'content-unavailable' USING ERRCODE = '22023';
      END IF;
    END LOOP;

    manifest_hash_value := session_plan->>'manifestHash';
    SELECT 'sha256:' || pg_catalog.encode(
      extensions.digest(
        pg_catalog.convert_to(
          string_agg(v.id::text || ':' || v.content_hash, ',' ORDER BY array_position(question_ids, v.id)),
          'UTF8'
        ),
        'sha256'::text
      ),
      'hex'
    ) INTO expected_manifest_hash
    FROM public.question_versions AS v
    WHERE v.id = ANY(question_ids);
    IF manifest_hash_value <> expected_manifest_hash THEN
      RAISE EXCEPTION 'invalid-input' USING ERRCODE = '22023';
    END IF;
    scoring_version_value := session_plan->>'scoringVersion';
    INSERT INTO public.sessions (
      user_id, topic_id, subject_id, mode, total_questions, question_ids, started_at,
      integrity_version, operation_id, status, expires_at, scoring_version, manifest_hash
    ) VALUES (
      actor_id,
      planned_topic_id,
      planned_subject_id,
      mode_text::public.session_mode,
      item_count,
      ARRAY(SELECT v.question_id FROM public.question_versions v WHERE v.id = ANY(question_ids) ORDER BY array_position(question_ids, v.id)),
      issued_at_value, 1, operation_id, 'active', expires_at_value, scoring_version_value, manifest_hash_value
    ) RETURNING id INTO created_session_id;

    created_item_ids := '[]'::jsonb;
    item_position := 0;
    FOR item_plan IN SELECT value FROM jsonb_array_elements(session_plan->'items') LOOP
      BEGIN
        version_id := (item_plan->>'versionId')::uuid;
      EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'invalid-input' USING ERRCODE = '22023';
      END;
      INSERT INTO public.session_items (session_id, question_version_id, position)
      VALUES (created_session_id, version_id, item_position)
      RETURNING id INTO created_item_id;
      created_item_ids := created_item_ids || jsonb_build_array(created_item_id);
      item_position := item_position + 1;
    END LOOP;
    INSERT INTO public.audit_events (actor_id, actor_kind, event_type, entity_type, entity_id, operation_id, metadata)
    VALUES (actor_id, 'user', 'learning.started', 'session', created_session_id, operation_id,
      jsonb_build_object('result', 'started', 'reason_code', 'normal', 'count', item_count, 'schema_version', 'v1'));
    created_sessions := created_sessions || jsonb_build_array(jsonb_build_object(
      'id', created_session_id,
      'mode', mode_text,
      'expiresAt', expires_at_value,
      'itemIds', created_item_ids
    ));
  END LOOP;

  result := jsonb_build_object('sessions', created_sessions);
  INSERT INTO public.operation_receipts (actor_id, operation_id, kind, payload_hash, result)
  VALUES (actor_id, operation_id, 'learning.start', payload_hash, result);
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.start_learning_v1(UUID, UUID, TEXT, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_learning_v1(UUID, UUID, TEXT, JSONB) TO service_role;
