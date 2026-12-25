-- A Vercel-változat ütemezett feladatai: a napi összefoglaló óránként, a Google
-- Naptár push-csatornáinak megújítása naponta. A pg_cron hívja meg az alkalmazás
-- útvonalait a pg_net-tel, Authorization: Bearer <titok> fejléccel.
--
-- FIGYELEM: a Supabase-projekt közös a többi tesztváltozattal. Ezt a migrációt csak
-- abban a változatban szabad felvinni, amelyik a napi levelet küldi, különben dupla
-- levelek mennek ki.
--
-- A cím és a titok nincs a migrációban, a Supabase Vaultból jön. Felvitel előtt, egyszer:
--   select vault.create_secret('https://<app-cím>', 'brightday_app_url');
--   select vault.create_secret('<ugyanaz, mint a Vercel CRON_SECRET>', 'brightday_cron_secret');
-- Csere: select vault.update_secret(id, '<új érték>') a vault.secrets id-jával.

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- Egy hívás: POST <app-cím><útvonal>, a titokkal. A napi kör sokáig is tarthat,
-- ezért a pg_net 2 percig vár a válaszra.
CREATE OR REPLACE FUNCTION public.call_app_job(path text)
RETURNS bigint
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT net.http_post(
    url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'brightday_app_url') || path,
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'brightday_cron_secret'),
      'Content-Type',
      'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
$$;

-- Csak az ütemező (postgres) hívhatja, a böngésző szerepkörei nem.
REVOKE EXECUTE ON FUNCTION public.call_app_job(text) FROM PUBLIC, anon, authenticated;

-- Óránként, minden óra elején: a napi összefoglaló annak megy ki, akinél eljött a saját órája.
SELECT cron.schedule(
  'brightday-daily-summary',
  '0 * * * *',
  $$ SELECT public.call_app_job('/api/public/jobs/daily-summary') $$
);

-- Naponta egyszer (03:15 UTC): a Google Naptár push-csatornák megújítása.
SELECT cron.schedule(
  'brightday-google-calendar-channels',
  '15 3 * * *',
  $$ SELECT public.call_app_job('/api/public/jobs/google-calendar-channels') $$
);
