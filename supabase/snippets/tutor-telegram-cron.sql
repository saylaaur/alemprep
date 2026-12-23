-- In the selected project's Vault, set tutor_telegram_origin and tutor_telegram_cron_secret first.
-- The secret must match TUTOR_TELEGRAM_CRON_SECRET on that AlemPrep deployment.
BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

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
    headers := jsonb_build_object('Authorization', 'Bearer ' || btrim(credential.decrypted_secret)),
    timeout_milliseconds := 58000
  )
  FROM vault.decrypted_secrets site, vault.decrypted_secrets credential
  WHERE site.name = 'tutor_telegram_origin' AND site.decrypted_secret ~ '^https://[a-zA-Z0-9.-]+$'
    AND credential.name = 'tutor_telegram_cron_secret' AND length(btrim(credential.decrypted_secret)) >= 32;
$job$);

COMMIT;
