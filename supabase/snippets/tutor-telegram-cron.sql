-- Apply migration 0062, then set tutor_telegram_origin and tutor_telegram_cron_secret in Vault.
-- The secret must match TUTOR_TELEGRAM_CRON_SECRET on that AlemPrep deployment.
-- For protected Vercel Preview URLs, also set tutor_telegram_vercel_bypass to the staging automation secret.
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM vault.decrypted_secrets
    WHERE name = 'tutor_telegram_origin' AND decrypted_secret ~ '^https://[a-zA-Z0-9.-]+$'
  ) OR NOT EXISTS (
    SELECT 1 FROM vault.decrypted_secrets
    WHERE name = 'tutor_telegram_cron_secret' AND length(btrim(decrypted_secret)) >= 32
  ) THEN
    RAISE EXCEPTION 'Configure the HTTPS origin and scheduler secret in Vault first';
  END IF;
END;
$$;

SELECT cron.schedule('alemprep-tutor-telegram', '* * * * *', $job$
  SELECT net.http_post(
    url := site.decrypted_secret || '/api/cron/tutor-telegram',
    headers := jsonb_build_object('Authorization', 'Bearer ' || btrim(credential.decrypted_secret))
      || coalesce((
        SELECT jsonb_build_object('x-vercel-protection-bypass', btrim(protection.decrypted_secret))
        FROM vault.decrypted_secrets protection
        WHERE protection.name = 'tutor_telegram_vercel_bypass' AND btrim(protection.decrypted_secret) <> ''
      ), '{}'::jsonb),
    timeout_milliseconds := 58000
  )
  FROM vault.decrypted_secrets site, vault.decrypted_secrets credential
  WHERE site.name = 'tutor_telegram_origin' AND site.decrypted_secret ~ '^https://[a-zA-Z0-9.-]+$'
    AND credential.name = 'tutor_telegram_cron_secret' AND length(btrim(credential.decrypted_secret)) >= 32;
$job$);

COMMIT;
