-- ═══════════════════════════════════════════════════════════════════
-- Motor EN TIEMPO REAL (cmsf1-sim/9), detrás de la flag `live_engine` (apagada).
--   · La carrera ya no se simula entera antes de largar: la función `live-tick` la avanza
--     cada 5 segundos hasta "ahora" y guarda sólo lo que ya pasó.
--   · Antes de largar se publica el hash de semilla + entradas. Las decisiones de los jefes
--     quedan en un registro con el instante en que llegaron. Al terminar se publican la semilla
--     y el registro, y /verificar recalcula la carrera.
--   · Con la flag apagada todo funciona como antes (motor v8, sellado previo).
-- ═══════════════════════════════════════════════════════════════════

insert into public.feature_flags (key, label, description, enabled) values
  ('live_engine', 'Motor en tiempo real', 'Las carreras se calculan mientras pasan (cada 5 s), con las órdenes que dan los jefes en vivo. Apagado: se simulan y sellan antes de largar, como siempre.', false)
on conflict (key) do nothing;

alter table public.race_sims add column live boolean not null default false;

-- Estado actual de cada carrera en vivo (se pisa en cada paso; no se guarda historia por paso)
create table private.live_state (
  sim_id      bigint primary key references public.race_sims (id) on delete cascade,
  state       jsonb,
  horizon_ms  integer not null default -1,
  ticks       integer not null default 0,
  last_error  text,
  updated_at  timestamptz not null default now()
);

-- Registro de decisiones (commit–reveal): se publica entero cuando termina la carrera
create table private.live_decisions (
  id          bigint generated always as identity primary key,
  sim_id      bigint not null references public.race_sims (id) on delete cascade,
  t_ms        integer not null,
  driver_id   smallint not null references public.drivers (id),
  kind        text not null check (kind in ('box', 'cancel_box', 'pace', 'plan', 'auto')),
  value       jsonb,
  by_user     uuid,
  by_name     text,
  created_at  timestamptz not null default clock_timestamp()
);
create index live_decisions_sim_idx on private.live_decisions (sim_id, t_ms, id);
create index live_decisions_driver_idx on private.live_decisions (driver_id);

-- ¿Este usuario manda sobre este piloto en esta simulación? (jefe de su equipo en esa temporada, o admin)
create or replace function private.can_command(p_sim bigint, p_driver smallint)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_admin() or exists (
    select 1 from public.race_sims s
    join public.profiles pr on pr.id = auth.uid() and pr.role in ('jefe', 'admin') and pr.team_id is not null
    where s.id = p_sim
      and ((s.input -> 'drivers') @> jsonb_build_array(jsonb_build_object('id', p_driver, 'team_id', pr.team_id)))
  )
$$;

-- Orden de un jefe en plena carrera. Vale desde el sector que empieza después de que llega.
create or replace function public.live_decide(p_sim bigint, p_driver smallint, p_kind text, p_value jsonb default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare s public.race_sims; v_id bigint;
begin
  if auth.uid() is null then raise exception 'Iniciá sesión.'; end if;
  if not private.flag('live_engine') then raise exception 'El motor en tiempo real está apagado.'; end if;
  select * into s from public.race_sims where id = p_sim;
  if s.id is null or not s.live then raise exception 'Esa sesión no se corre en tiempo real.'; end if;
  if s.status not in ('programada', 'en_vivo') or s.output_hash <> 'pendiente' then raise exception 'La sesión ya terminó.'; end if;
  if p_kind not in ('box', 'cancel_box', 'pace', 'plan', 'auto') then raise exception 'Orden desconocida.'; end if;
  if p_kind = 'box' and p_value is not null and coalesce(p_value ->> 'tyre', '') not in ('', 'S', 'M', 'H', 'I', 'W') then raise exception 'Compuesto inválido.'; end if;
  if p_kind = 'pace' and coalesce(p_value #>> '{}', '') not in ('push', 'normal', 'conserve') then raise exception 'Ritmo inválido.'; end if;
  if not private.can_command(p_sim, p_driver) then raise exception 'Sólo el jefe de ese equipo puede darle órdenes a ese piloto.'; end if;
  insert into private.live_decisions (sim_id, t_ms, driver_id, kind, value, by_user, by_name)
  values (p_sim, greatest(0, floor(extract(epoch from (clock_timestamp() - s.starts_at)) * 1000)::integer), p_driver, p_kind, p_value,
          auth.uid(), private.actor_name())
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.live_decide(bigint, smallint, text, jsonb) from public, anon;
grant execute on function public.live_decide(bigint, smallint, text, jsonb) to authenticated;

-- Las órdenes que dio mi equipo en esta sesión (los rivales no las ven hasta el final)
create or replace function public.my_live_decisions(p_sim bigint)
returns table (id bigint, t_ms integer, driver_id smallint, kind text, value jsonb, by_name text)
language sql stable security definer set search_path = '' as $$
  select d.id, d.t_ms, d.driver_id, d.kind, d.value, d.by_name from private.live_decisions d
  where d.sim_id = p_sim and private.can_command(p_sim, d.driver_id) order by d.t_ms, d.id
$$;
revoke all on function public.my_live_decisions(bigint) from public, anon;
grant execute on function public.my_live_decisions(bigint) to authenticated;

-- ───────────── Uso exclusivo de la función live-tick (service_role)
create or replace function public.live_running()
returns table (sim_id bigint) language sql stable security definer set search_path = '' as $$
  select s.id from public.race_sims s
  where s.live and s.status in ('programada', 'en_vivo') and s.output_hash = 'pendiente' and s.starts_at <= now()
$$;

create or replace function public.live_load(p_sim bigint)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'sim', jsonb_build_object('id', s.id, 'race_id', s.race_id, 'session', s.session, 'starts_at', s.starts_at),
    'input', s.input || x.hidden, 'seed', x.seed,
    'state', st.state, 'horizon_ms', coalesce(st.horizon_ms, -1), 'now_ms', floor(extract(epoch from (now() - s.starts_at)) * 1000)::bigint,
    'decisions', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 't', d.t_ms, 'driver_id', d.driver_id, 'kind', d.kind, 'value', d.value) order by d.t_ms, d.id)
                           from private.live_decisions d where d.sim_id = s.id), '[]'))
  from public.race_sims s join private.race_sim_secrets x on x.sim_id = s.id
  left join private.live_state st on st.sim_id = s.id
  where s.id = p_sim
$$;

-- Guarda un paso. Si otro paso ya avanzó (dos llamadas a la vez), no hace nada: no hay duplicados.
create or replace function public.live_commit(p jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare v_sim bigint := (p ->> 'sim_id')::bigint; v_prev integer := (p ->> 'prev_horizon')::integer; v_start timestamptz; n integer;
begin
  select starts_at into v_start from public.race_sims where id = v_sim and live and output_hash = 'pendiente' for update;
  if v_start is null then return 'cerrada'; end if;
  insert into private.live_state (sim_id) values (v_sim) on conflict do nothing;
  update private.live_state set state = p -> 'state', horizon_ms = (p ->> 'horizon')::integer, ticks = ticks + 1, last_error = null, updated_at = now()
  where sim_id = v_sim and horizon_ms = v_prev;
  get diagnostics n = row_count;
  if n = 0 then return 'conflicto'; end if;

  insert into private.race_laps (sim_id, lap, driver_id, pos, lap_ms, total_ms, gap_ms, int_ms, tyre, tyre_age, pits, status, pen_ms, reveal_at)
  select v_sim, (l ->> 'lap')::smallint, (l ->> 'driver_id')::smallint, (l ->> 'pos')::smallint, (l ->> 'lap_ms')::integer,
         (l ->> 'total_ms')::integer, (l ->> 'gap_ms')::integer, (l ->> 'int_ms')::integer, l ->> 'tyre', (l ->> 'tyre_age')::smallint,
         (l ->> 'pits')::smallint, l ->> 'status', (l ->> 'pen_ms')::integer, v_start + make_interval(secs => (l ->> 'total_ms')::double precision / 1000)
  from jsonb_array_elements(coalesce(p -> 'laps', '[]')) l
  on conflict do nothing;

  insert into private.race_events (sim_id, seq, t_ms, lap, kind, text, radio, drivers, reveal_at)
  select v_sim, (e ->> 'seq')::integer, (e ->> 't')::integer, (e ->> 'lap')::smallint, e ->> 'kind', e ->> 'text', e ->> 'radio',
         coalesce((select array_agg(x::smallint) from jsonb_array_elements_text(e -> 'drivers') x), '{}'),
         v_start + make_interval(secs => (e ->> 't')::double precision / 1000)
  from jsonb_array_elements(coalesce(p -> 'events', '[]')) e
  on conflict do nothing;

  insert into private.race_weather (sim_id, lap, data, reveal_at)
  select v_sim, (w ->> 'lap')::smallint, w - 't', v_start + make_interval(secs => (w ->> 't')::double precision / 1000)
  from jsonb_array_elements(coalesce(p -> 'weather', '[]')) w
  on conflict do nothing;

  if (p ->> 'done')::boolean then
    update private.race_sim_secrets set results = p -> 'results', fastest = p -> 'fastest',
           hidden = hidden || jsonb_build_object('decisions', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 't', d.t_ms, 'driver_id', d.driver_id, 'kind', d.kind, 'value', d.value) order by d.t_ms, d.id)
                                                              from private.live_decisions d where d.sim_id = v_sim), '[]'))
    where sim_id = v_sim;
    -- La hora real de fin; el reloj de carrera publica el resultado oficial y recién ahí revela la semilla
    update public.race_sims set output_hash = p ->> 'output_hash', laps_total = coalesce((p ->> 'laps_total')::smallint, laps_total),
           ends_at = greatest(now(), v_start + make_interval(secs => (p ->> 'end_ms')::double precision / 1000))
    where id = v_sim;
  end if;
  return 'ok';
end $$;

create or replace function public.live_error(p_sim bigint, p_msg text)
returns void language sql security definer set search_path = '' as $$
  insert into private.live_state (sim_id, last_error) values (p_sim, left(p_msg, 500))
  on conflict (sim_id) do update set last_error = left(p_msg, 500), updated_at = now()
$$;

revoke all on function public.live_running(), public.live_load(bigint), public.live_commit(jsonb), public.live_error(bigint, text) from public, anon, authenticated;
grant execute on function public.live_running(), public.live_load(bigint), public.live_commit(jsonb), public.live_error(bigint, text) to service_role;

-- ───────────── Reloj: cada 5 s, si hay carreras en tiempo real, llama a live-tick
create or replace function private.live_kick()
returns void language plpgsql security definer set search_path = '' as $$
declare v_secret text;
begin
  if not exists (select 1 from public.race_sims where live and status in ('programada', 'en_vivo') and output_hash = 'pendiente' and starts_at <= now()) then return; end if;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cmsf1_cron_secret';
  perform net.http_post(
    url := 'https://ksbhhczhjxorextqynjc.supabase.co/functions/v1/live-tick',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body := '{}'::jsonb, timeout_milliseconds := 20000);
end $$;
select cron.schedule('cmsf1-live-tick', '5 seconds', 'select private.live_kick()');

-- El reloj de carrera no cierra una carrera en tiempo real hasta que el motor terminó (output_hash calculado)
create or replace function private.race_clock()
returns void language plpgsql security definer set search_path = '' as $$
declare s record; rc record;
begin
  for s in select * from public.race_sims where status = 'programada' and starts_at <= now() loop
    update public.race_sims set status = 'en_vivo' where id = s.id;
    update public.races set status = 'en_vivo' where id = s.race_id and status = 'programada';
  end loop;
  for s in select * from public.race_sims where status = 'en_vivo' and ends_at <= now() and (not live or output_hash <> 'pendiente') loop
    if s.session in ('carrera', 'sprint') then
      delete from public.race_results where race_id = s.race_id and session = s.session;
      insert into public.race_results (race_id, session, driver_id, team_id, position, status, grid, fastest_lap, time_text)
      select s.race_id, s.session, (r ->> 'driver_id')::smallint, (r ->> 'team_id')::smallint, (r ->> 'position')::smallint,
             (r ->> 'status')::public.result_status, (r ->> 'grid')::smallint, coalesce((r ->> 'fastest_lap')::boolean, false),
             r ->> 'time_text'
      from private.race_sim_secrets x cross join jsonb_array_elements(x.results) r
      where x.sim_id = s.id;
    end if;
    update public.race_sims set status = 'terminada' where id = s.id;
    perform private.reveal_sim(s.id);
    if s.session = 'carrera' then
      update public.races set status = 'terminada',
             pole_driver_id = coalesce(pole_driver_id, (select driver_id from public.qualifying_results where sim_id = s.id and pos = 1))
      where id = s.race_id;
    else
      update public.races set status = 'programada' where id = s.race_id and status = 'en_vivo';
      if s.session = 'clasificacion' then
        update public.races set pole_driver_id = (select driver_id from public.qualifying_results where sim_id = s.id and pos = 1)
        where id = s.race_id;
      end if;
    end if;
    perform private.race_money(s.id);
    if s.session = 'carrera' and not exists (
      select 1 from public.races ra join public.seasons se on se.id = ra.season_id where ra.id = s.race_id and se.hidden
    ) then
      perform private.request_news(s.race_id, 'cronica');
    end if;
  end loop;
  for rc in
    select ra.id, w.closes from public.races ra cross join lateral private.dotd_window(ra.id) w
    where not ra.dotd_closed and ra.status = 'terminada' and w.closes <= now()
  loop
    update public.races set dotd_closed = true,
      driver_of_day_id = coalesce((select v.driver_id from public.driver_of_day_votes v where v.race_id = rc.id
                                   group by v.driver_id order by count(*) desc, min(v.created_at) limit 1), driver_of_day_id)
    where id = rc.id;
  end loop;
end $$;
