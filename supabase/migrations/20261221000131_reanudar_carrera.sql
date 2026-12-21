-- Reanudar una carrera desde un momento exacto. La original queda anulada (no se borra) y se arma otra que hasta el corte es
-- idéntica (misma semilla y órdenes) y de ahí en más se corre en vivo con una semilla nueva (features: input.resume en live.js).
create table if not exists private.race_resumes (
  id bigint generated always as identity primary key,
  from_sim bigint not null unique references public.race_sims(id),
  cut_ms integer not null, lap smallint not null, resume_at timestamptz not null, reason text not null,
  new_sim bigint references public.race_sims(id), created_by_name text, created_at timestamptz not null default now()
);

create or replace function private.live_kick() returns void
language plpgsql security definer set search_path to '' as $$
declare v_secret text; v_last timestamptz;
begin
  if not exists (select 1 from public.race_sims where live and status in ('programada', 'en_vivo') and output_hash = 'pendiente' and starts_at <= now())
     and not exists (select 1 from private.race_resumes where new_sim is null and resume_at <= now()) then return; end if;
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

create or replace function public.live_resume_pending() returns jsonb
language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'from_sim', r.from_sim, 'cut_ms', r.cut_ms, 'lap', r.lap, 'seed', x.seed,
    'input', (s.input - 'decisions') - array(select jsonb_object_keys(x.hidden)), 'hidden', x.hidden - 'decisions',
    'decisions', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 't', d.t_ms, 'driver_id', d.driver_id, 'kind', d.kind, 'value', d.value) order by d.t_ms, d.id)
                           from private.live_decisions d where d.sim_id = s.id and d.t_ms <= r.cut_ms), '[]'))), '[]')
  from private.race_resumes r join public.race_sims s on s.id = r.from_sim join private.race_sim_secrets x on x.sim_id = s.id
  where r.new_sim is null and r.resume_at <= now() and s.status = 'anulada'
$$;

create or replace function public.live_resume_store(p jsonb) returns bigint
language plpgsql security definer set search_path to '' as $$
declare r private.race_resumes; o public.race_sims; v_id bigint; v_start timestamptz;
begin
  select * into r from private.race_resumes where id = (p ->> 'id')::bigint for update;
  if r.id is null or r.new_sim is not null or r.resume_at > now() then return null; end if;
  select * into o from public.race_sims where id = r.from_sim;
  v_start := clock_timestamp() - make_interval(secs => r.cut_ms / 1000.0);
  insert into public.race_sims (race_id, session, engine_version, input, input_hash, output_hash, status, laps_total, starts_at, ends_at, live_scale, quali_reveal_at, created_by_name, live, circuit_version_id)
  values (o.race_id, o.session, o.engine_version, p -> 'input', p ->> 'input_hash', 'pendiente', 'en_vivo', o.laps_total, v_start, now() + interval '3 hours', 1, now(), r.created_by_name, true, o.circuit_version_id)
  returning id into v_id;
  insert into private.race_sim_secrets (sim_id, seed, results, fastest, hidden) values (v_id, p ->> 'seed', '[]', null, p -> 'hidden');
  insert into private.live_decisions (sim_id, t_ms, driver_id, kind, value, by_user, by_name, created_at)
    select v_id, t_ms, driver_id, kind, value, by_user, by_name, created_at from private.live_decisions where sim_id = o.id and t_ms <= r.cut_ms order by id;
  insert into private.sim_plans select v_id, driver_id, tyre, stints from private.sim_plans where sim_id = o.id;
  insert into private.weather_plan (sim_id, plan, base_ms) select v_id, plan, base_ms from private.weather_plan where sim_id = o.id;
  if public.live_commit(jsonb_build_object('sim_id', v_id, 'prev_horizon', -1, 'horizon', r.cut_ms, 'state', p -> 'state',
       'laps', p -> 'laps', 'events', p -> 'events', 'weather', p -> 'weather', 'done', false)) <> 'ok' then raise exception 'No se pudo guardar el estado.'; end if;
  update public.races set status = 'en_vivo' where id = o.race_id;
  update private.race_resumes set new_sim = v_id where id = r.id;
  return v_id;
end $$;
revoke all on function public.live_resume_pending(), public.live_resume_store(jsonb) from public, anon, authenticated;
grant execute on function public.live_resume_pending(), public.live_resume_store(jsonb) to service_role;

-- Deja sin efecto lo que repartió la carrera (puntos y premios) y programa la reanudación. Llamarla de nuevo sólo cambia la hora.
-- El desgaste de motor, chasis y piezas NO se devuelve: es el de una carrera entera y la reanudada no lo vuelve a sumar.
create or replace function private.schedule_resume(p_sim bigint, p_cut integer, p_lap int, p_at timestamptz, p_reason text, p_by text) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare s public.race_sims; ra public.races; l record; n int := 0; tot bigint := 0;
begin
  select * into s from public.race_sims where id = p_sim for update;
  select * into ra from public.races where id = s.race_id;
  if s.session <> 'carrera' or s.output_hash = 'pendiente' then raise exception 'Sólo una carrera terminada.'; end if;
  if s.status = 'terminada' then
    for l in select * from public.finance_ledger where race_id = s.race_id and season_id = ra.season_id and kind = 'premio' and at >= s.ends_at and description not like '%(sprint)' order by id loop
      insert into public.finance_ledger (season_id, team_id, amount, kind, description, race_id)
      values (l.season_id, l.team_id, -l.amount, 'ajuste', format('Se devuelve el premio «%s»: la carrera se reanuda desde la vuelta %s', l.description, p_lap), l.race_id);
      update public.team_finances set balance = balance - l.amount, updated_at = now() where season_id = l.season_id and team_id = l.team_id;
      n := n + 1; tot := tot + l.amount;
    end loop;
    delete from public.race_results where race_id = s.race_id and session = 'carrera'; -- quedan guardados en la simulación anulada
    update public.repair_reports set status = 'descartado', admin_note = 'La carrera se reanuda: se hacen de nuevo al terminar.', reviewed_by_name = 'Sistema', reviewed_at = now()
      where sim_id = p_sim and status = 'pendiente';
    update public.news set status = 'descartada', updated_at = now() where race_id = s.race_id and kind = 'cronica' and status = 'pendiente';
    update public.race_sims set status = 'anulada', cancel_reason = p_reason where id = p_sim;
  elsif not exists (select 1 from private.race_resumes where from_sim = p_sim and new_sim is null) then raise exception 'Esa carrera no se puede reanudar.';
  end if;
  insert into private.race_resumes (from_sim, cut_ms, lap, resume_at, reason, created_by_name) values (p_sim, p_cut, p_lap, p_at, p_reason, p_by)
    on conflict (from_sim) do update set resume_at = excluded.resume_at;
  -- auto apagado: que el reloj no arme una carrera nueva desde cero
  update public.race_sessions set auto = false, starts_at = case when isfinite(p_at) then p_at else starts_at end where race_id = s.race_id and session = 'carrera';
  update public.races set status = 'programada', dotd_closed = false, driver_of_day_id = null, starts_at = case when isfinite(p_at) then p_at else starts_at end where id = s.race_id;
  return jsonb_build_object('premios', n, 'total', tot);
end $$;
revoke all on function private.schedule_resume(bigint, integer, int, timestamptz, text, text) from public, anon, authenticated;

create or replace function private.resume_cut(p_sim bigint) returns integer
language sql stable security definer set search_path to '' as $$ select cut_ms from private.race_resumes where new_sim = p_sim $$;
revoke all on function private.resume_cut(bigint) from public, anon, authenticated;

-- El desgaste de la carrera reanudada ya se sumó con la original: sólo se agregan los toques y choques nuevos.
do $$
declare d text;
begin
  d := pg_get_functiondef('private.pu_add_wear(bigint)'::regprocedure);
  d := replace(d, 'if w = 0 then return; end if;', 'if w = 0 or private.resume_cut(p_sim) is not null then return; end if;');
  if d !~ 'resume_cut' then raise exception 'pu_add_wear cambió'; end if; execute d;
  d := pg_get_functiondef('private.chassis_add_wear(bigint)'::regprocedure);
  d := replace(d, 'if w = 0 then return; end if;', 'if w = 0 then return; end if;' || chr(10) || '  if private.resume_cut(p_sim) is not null then w := 0; end if;');
  d := replace(d, 'e.kind = ''collision''', 'e.kind = ''collision'' and e.t_ms > coalesce(private.resume_cut(p_sim), -1)');
  if d !~ 'then w := 0' or d !~ 'e.t_ms > coalesce' then raise exception 'chassis_add_wear cambió'; end if; execute d;
  d := pg_get_functiondef('private.after_race_hooks(bigint)'::regprocedure);
  d := replace(d, 'condition - case when s.session = ''carrera'' then 35', 'condition - case when private.resume_cut(p_sim) is not null then 0 when s.session = ''carrera'' then 35');
  d := replace(d, 'ev.kind = ''crash'')', 'ev.kind = ''crash'' and ev.t_ms > coalesce(private.resume_cut(p_sim), -1))');
  if d !~ 'is not null then 0 when' or d !~ 'ev.t_ms > coalesce' then raise exception 'after_race_hooks cambió'; end if; execute d;
end $$;
