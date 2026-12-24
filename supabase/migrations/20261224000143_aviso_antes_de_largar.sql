-- El radar y el plan del automático tienen que estar ANTES de largar. live_kick sólo llamaba al motor con la sesión ya empezada,
-- así que esos datos aparecían recién en la largada. Ahora también lo llama si falta alguno de los dos (deja de llamar al guardarse).
create or replace function private.live_kick() returns void language plpgsql security definer set search_path to '' as $$
declare v_secret text; v_last timestamptz;
begin
  if not exists (select 1 from public.race_sims where live and status in ('programada', 'en_vivo') and output_hash = 'pendiente' and starts_at <= now())
     and not exists (select 1 from private.race_resumes where new_sim is null and resume_at <= now())
     and not exists (select 1 from public.race_sims s where s.live and s.status = 'programada' and s.output_hash = 'pendiente'
                     and s.starts_at between now() and now() + interval '30 minutes'
                     and (not exists (select 1 from private.weather_plan w where w.sim_id = s.id)
                          or (s.session::text in ('carrera', 'sprint') and not exists (select 1 from private.sim_plans p where p.sim_id = s.id)))) then return; end if;
  -- La llamada anterior todavía no guardó nada: se la espera (hasta 12 s) en vez de encimarle otra
  select max(l.updated_at) into v_last from public.race_sims s join private.live_state l on l.sim_id = s.id
    where s.live and s.output_hash = 'pendiente' and s.status in ('programada', 'en_vivo');
  update private.live_kick_guard set kicked_at = clock_timestamp()
    where kicked_at is null or kicked_at < clock_timestamp() - interval '12 seconds' or kicked_at < v_last;
  if not found then return; end if;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cmsf1_cron_secret';
  perform net.http_post(
    url := 'https://ksbhhczhjxorextqynjc.supabase.co/functions/v1/live-tick',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body := '{}'::jsonb, timeout_milliseconds := 20000);
end $$;
