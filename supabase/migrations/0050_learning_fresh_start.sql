-- Let the server use its selected immutable versions for a new practice
-- session. An idempotent replay still needs to load the winning session.
CREATE FUNCTION public.start_learning_with_freshness_v1(
  actor_id UUID, operation_id UUID, payload_hash TEXT, plan JSONB
)
RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  already_issued BOOLEAN;
  issued JSONB;
BEGIN
  IF actor_id IS NULL OR operation_id IS NULL THEN
    RAISE EXCEPTION 'invalid-input' USING ERRCODE = '22023';
  END IF;

  -- Use the same lock and timeout as start_learning_v1. Inspecting a receipt
  -- before taking the lock could mislabel a concurrent winner as this plan.
  PERFORM pg_catalog.set_config('lock_timeout', '2s', true);
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor_id::text || ':' || operation_id::text, 0));
  SELECT EXISTS (
    SELECT 1 FROM public.operation_receipts AS receipt
    WHERE receipt.actor_id = start_learning_with_freshness_v1.actor_id
      AND receipt.operation_id = start_learning_with_freshness_v1.operation_id
  ) INTO already_issued;

  issued := public.start_learning_v1(actor_id, operation_id, payload_hash, plan);
  RETURN issued || pg_catalog.jsonb_build_object('newlyIssued', NOT already_issued);
END;
$$;

REVOKE ALL ON FUNCTION public.start_learning_with_freshness_v1(UUID, UUID, TEXT, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_learning_with_freshness_v1(UUID, UUID, TEXT, JSONB) TO service_role;
NOTIFY pgrst, 'reload schema';
