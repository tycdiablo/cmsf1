-- La carrera de Portugal (27/12) se trabó porque TODO pasaba por la base: el motor arrancaba de cero cada 3 s, hacía 9 consultas por
-- paso y recién transmitía cuando la base terminaba de guardar. Con la base ahogada (5 a 40 s por consulta) se frenaba la transmisión.
-- Ahora un mismo motor queda prendido ~2 minutos con la carrera en memoria: transmite primero y guarda después. Si la base se
-- pone lenta, la transmisión sigue. Interruptor `live_loop` (apagado = como antes).
insert into public.feature_flags (key, label, description, enabled) values
  ('live_loop', 'Motor siempre prendido', 'El motor en vivo queda prendido y transmite sin esperar a la base (apagado: arranca de cero cada 3 segundos, como antes).', false)
on conflict (key) do nothing;

alter table private.live_kick_guard add column if not exists busy_until timestamptz, add column if not exists worker uuid;

-- Un motor pide el turno: sólo uno a la vez. Devuelve las sesiones que están corriendo o largan en segundos.
create or replace function public.live_claim(p_worker uuid) returns jsonb language plpgsql security definer set search_path to '' as $$
begin
  update private.live_kick_guard set worker = p_worker, busy_until = clock_timestamp() + interval '40 seconds'
    where worker is null or worker = p_worker or busy_until is null or busy_until < clock_timestamp();
  if not found then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true, 'sims', coalesce((select jsonb_agg(s.id order by s.id) from public.race_sims s
    where s.live and s.status in ('programada', 'en_vivo') and s.output_hash = 'pendiente' and s.starts_at <= now() + interval '20 seconds'), '[]'));
end $$;

-- En cada paso: renueva el turno y trae las órdenes nuevas (las últimas 20 se repiten por si dos se guardaron cruzadas).
create or replace function public.live_sync(p_sim bigint, p_worker uuid, p_after bigint) returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_start timestamptz;
begin
  update private.live_kick_guard set busy_until = clock_timestamp() + interval '40 seconds' where worker = p_worker;
  if not found then return jsonb_build_object('ok', false); end if;
  select s.starts_at into v_start from public.race_sims s where s.id = p_sim and s.live and s.output_hash = 'pendiente' and s.status in ('programada', 'en_vivo');
  if v_start is null then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true, 'now_ms', floor(extract(epoch from (clock_timestamp() - v_start)) * 1000)::bigint,
    'decisions', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 't', d.t_ms, 'driver_id', d.driver_id, 'kind', d.kind, 'value', d.value) order by d.t_ms, d.id)
                           from private.live_decisions d where d.sim_id = p_sim and d.id > p_after - 20), '[]'));
end $$;

create or replace function public.live_release(p_worker uuid) returns void language sql security definer set search_path to '' as $$
  update private.live_kick_guard set worker = null, busy_until = null, kicked_at = null where worker = p_worker
$$;

revoke all on function public.live_claim(uuid), public.live_sync(bigint, uuid, bigint), public.live_release(uuid) from public, anon, authenticated;
grant execute on function public.live_claim(uuid), public.live_sync(bigint, uuid, bigint), public.live_release(uuid) to service_role;

create or replace function private.live_kick() returns void language plpgsql security definer set search_path to '' as $$
declare v_secret text; v_last timestamptz; v_loop boolean; v_now timestamptz := clock_timestamp();
begin
  -- Con un motor prendido no hay nada que hacer (es lo que pasa casi siempre durante una carrera)
  if exists (select 1 from private.live_kick_guard where busy_until > v_now) then return; end if;
  v_loop := coalesce((select enabled from public.feature_flags where key = 'live_loop'), false);
  if not exists (select 1 from public.race_sims where live and status in ('programada', 'en_vivo') and output_hash = 'pendiente'
                 and starts_at <= now() + case when v_loop then interval '15 seconds' else interval '0' end)
     and not exists (select 1 from private.race_resumes where new_sim is null and resume_at <= now())
     and not exists (select 1 from public.race_sims s where s.live and s.status = 'programada' and s.output_hash = 'pendiente'
                     and s.starts_at between now() and now() + interval '30 minutes'
                     and (not exists (select 1 from private.weather_plan w where w.sim_id = s.id)
                          or (s.session::text in ('carrera', 'sprint') and not exists (select 1 from private.sim_plans p where p.sim_id = s.id)))) then return; end if;
  if v_loop then
    update private.live_kick_guard set kicked_at = v_now, worker = null, busy_until = v_now + interval '12 seconds';
  else
    -- La llamada anterior todavía no guardó nada: se la espera (hasta 12 s) en vez de encimarle otra
    select max(l.updated_at) into v_last from public.race_sims s join private.live_state l on l.sim_id = s.id
      where s.live and s.output_hash = 'pendiente' and s.status in ('programada', 'en_vivo');
    update private.live_kick_guard set kicked_at = v_now
      where kicked_at is null or kicked_at < v_now - interval '12 seconds' or kicked_at < v_last;
  end if;
  if not found then return; end if;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cmsf1_cron_secret';
  perform net.http_post(
    url := 'https://ksbhhczhjxorextqynjc.supabase.co/functions/v1/live-tick',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body := jsonb_build_object('loop', v_loop), timeout_milliseconds := 20000);
end $$;

-- El reloj del motor corría cada 3 s las 24 horas (30.000 arranques por día). Ahora sólo cerca de una sesión; el resto, una vez por minuto.
create or replace function private.live_pace() returns void language plpgsql security definer set search_path to '' as $$
declare v_want text; v_job bigint; v_is text;
begin
  v_want := case when exists (select 1 from public.race_sims where live and status in ('programada', 'en_vivo') and output_hash = 'pendiente' and starts_at <= now() + interval '35 minutes')
                   or exists (select 1 from private.race_resumes where new_sim is null and resume_at <= now() + interval '3 minutes') then '3 seconds' else '* * * * *' end;
  select jobid, schedule into v_job, v_is from cron.job where jobname = 'cmsf1-live-tick';
  if v_job is not null and v_is <> v_want then perform cron.alter_job(v_job, schedule := v_want); end if;
end $$;
select cron.schedule('cmsf1-live-pace', '* * * * *', 'select private.live_pace()');
create or replace function private.live_pace_now() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  begin perform private.live_pace(); exception when others then null; end; -- que nunca impida armar una sesión
  return null;
end $$;
drop trigger if exists live_pace on public.race_sims;
create trigger live_pace after insert on public.race_sims for each statement execute function private.live_pace_now();

-- Chat de la transmisión: avisa por el mismo WebSocket cuando hay un mensaje nuevo, en vez de que cada pantalla pregunte cada 7 s.
-- El aviso no lleva el texto; el chat de equipo no se avisa por acá.
create or replace function private.chat_ping() returns trigger language plpgsql security definer set search_path to '' as $$
declare v_sim bigint;
begin
  if new.team_id is not null then return null; end if;
  begin
    select s.id into v_sim from public.race_sims s where s.race_id = new.race_id and s.session = new.session and s.live and s.status in ('programada', 'en_vivo') order by s.id desc limit 1;
    if v_sim is not null then perform realtime.send(jsonb_build_object('id', new.id), 'chat', 'live:' || v_sim, true); end if;
  exception when others then null; end;
  return null;
end $$;
drop trigger if exists chat_ping on public.session_chat;
create trigger chat_ping after insert on public.session_chat for each row execute function private.chat_ping();
