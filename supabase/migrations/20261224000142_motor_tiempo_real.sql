-- Motor en tiempo real paso a paso (cmsf1-rt/1): nada se decide antes de que pase.
-- No cambia ninguna sesión vieja. Se prende con el interruptor rt_engine; apagado, las sesiones nuevas usan cmsf1-sim/9.

insert into public.feature_flags (key, label, description, enabled)
values ('rt_engine', 'Motor paso a paso (nada decidido antes)',
        'Las sesiones nuevas se calculan en 20 tramos por vuelta: goma, frenos, batería, clima y suerte se resuelven en el momento, y las órdenes valen a los pocos segundos. Apagado: vuelve el motor anterior (por sector). No afecta a las sesiones ya armadas.', false)
on conflict (key) do nothing;

-- ── Radar: el clima ya no está escrito de antemano; el motor actualiza lo que se ve venir
alter table private.weather_plan add column if not exists by_time boolean not null default false;

create or replace function public.live_update_radar(p_sim bigint, p_plan jsonb, p_base integer)
returns void language sql security definer set search_path to '' as $$
  insert into private.weather_plan (sim_id, plan, base_ms, by_time) values (p_sim, p_plan, greatest(1000, p_base), true)
  on conflict (sim_id) do update set plan = excluded.plan, base_ms = excluded.base_ms, by_time = true
$$;
revoke all on function public.live_update_radar(bigint, jsonb, integer) from public, anon, authenticated;
grant execute on function public.live_update_radar(bigint, jsonb, integer) to service_role;

create or replace function public.weather_outlook(p_sim bigint)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare
  s record; w record; t_ms double precision; idx int; n int; cur jsonb; k int; nxt jsonb; horizon int;
  soon jsonb := null; stops jsonb := null; early jsonb := null;
  lead_lap int; lead_t double precision; lap_avg double precision; eta double precision; v_race boolean;
begin
  select id, starts_at, coalesce(nullif(live_scale, 0), 1) sc, status, session::text as session into s from public.race_sims where id = p_sim;
  if not found then return null; end if;
  select plan || '[]'::jsonb as plan, base_ms, by_time into w from private.weather_plan where sim_id = p_sim;
  if not found then return jsonb_build_object('ready', false); end if;
  v_race := s.session in ('carrera', 'sprint');
  n := jsonb_array_length(w.plan);
  t_ms := (extract(epoch from (now() - s.starts_at)) * 1000 - 7000) / s.sc;
  horizon := ceil(12 * 60000 / w.base_ms);
  if t_ms < 0 then
    for k in 0 .. least(n - 1, ceil(15 * 60000 / w.base_ms)::int) loop
      if ((w.plan -> k ->> 'rain')::int > 0) then early := jsonb_build_object('in_min', round((k * w.base_ms) / 60000.0), 'rain', (w.plan -> k ->> 'rain')::int); exit; end if;
    end loop;
    return jsonb_build_object('ready', true, 'pre', true, 'start', w.plan -> 0, 'early', early);
  end if;
  if s.status not in ('programada', 'en_vivo') then return jsonb_build_object('ready', true, 'over', true); end if;

  if v_race and not w.by_time then
    select l.lap, l.total_ms into lead_lap, lead_t from private.race_laps l
      where l.sim_id = p_sim and l.reveal_at <= now() and l.pos = 1 and l.total_ms is not null order by l.lap desc limit 1;
    select avg(x.lap_ms) into lap_avg from (
      select l.lap_ms from private.race_laps l where l.sim_id = p_sim and l.reveal_at <= now() and l.pos = 1 and l.lap_ms > 0
      order by l.lap desc limit 3) x;
    lead_lap := coalesce(lead_lap, 0); lead_t := coalesce(lead_t, 0); lap_avg := coalesce(lap_avg, w.base_ms);
    idx := least(n - 1, lead_lap);
    cur := w.plan -> idx;
    horizon := ceil(12 * 60000 / lap_avg);
    for k in idx + 1 .. least(n - 1, idx + horizon) loop
      nxt := w.plan -> k;
      eta := lead_t + (k - lead_lap) * lap_avg - t_ms;
      if (cur ->> 'rain')::int = 0 and (nxt ->> 'rain')::int > 0 and soon is null then
        soon := jsonb_build_object('in_min', greatest(1, round(eta / 60000.0)), 'rain', (nxt ->> 'rain')::int, 'in_laps', k - lead_lap);
      end if;
      if (cur ->> 'rain')::int > 0 and (nxt ->> 'rain')::int = 0 and stops is null then
        stops := jsonb_build_object('in_min', greatest(1, round(eta / 60000.0)), 'in_laps', k - lead_lap);
      end if;
    end loop;
    return jsonb_build_object('ready', true, 'pre', false, 'now', cur, 'soon', soon, 'stops', stops);
  end if;

  -- Por tiempo: prácticas, clasificación y todas las sesiones del motor paso a paso
  idx := least(n - 1, floor(t_ms / w.base_ms)::int);
  cur := w.plan -> idx;
  for k in idx + 1 .. least(n - 1, idx + horizon) loop
    nxt := w.plan -> k;
    eta := k * w.base_ms - t_ms;
    if (cur ->> 'rain')::int = 0 and (nxt ->> 'rain')::int > 0 and soon is null then
      soon := jsonb_build_object('in_min', greatest(1, round(eta / 60000.0)), 'rain', (nxt ->> 'rain')::int)
              || case when v_race then jsonb_build_object('in_laps', greatest(1, round(eta / w.base_ms))) else '{}' end;
    end if;
    if (cur ->> 'rain')::int > 0 and (nxt ->> 'rain')::int = 0 and stops is null then
      stops := jsonb_build_object('in_min', greatest(1, round(eta / 60000.0)))
              || case when v_race then jsonb_build_object('in_laps', greatest(1, round(eta / w.base_ms))) else '{}' end;
    end if;
  end loop;
  return jsonb_build_object('ready', true, 'pre', false, 'now', cur, 'soon', soon, 'stops', stops);
end $$;

-- ── Posiciones: se suma `tr`, el camino reciente de cada auto [[vueltas + avance, ms, marca (1 boxes, 2 DRS)], …].
-- Sólo datos públicos: nada de desgaste, batería, temperaturas ni órdenes.
create or replace function public.live_positions(p_sim bigint)
returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object(
    'h', l.horizon_ms,
    'kind', coalesce(l.state ->> 'kind', 'race'),
    'freeze', case when l.state ? 'rfUntil' then jsonb_build_object('from', (l.state ->> 'rfFrom')::numeric, 'until', (l.state ->> 'rfUntil')::numeric) end,
    'cars', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', (e.key)::int,
        'w', x.w,
        'k', e.value ->> 'lapKind',
        's', (e.value ->> 'sec')::int,
        't0', (e.value ->> 'tStart')::numeric,
        'te', (e.value ->> 'tEnd')::numeric,
        'ls', (e.value ->> 'lapStart')::numeric,
        'sm', e.value -> 'secMs',
        'lap', coalesce((e.value ->> 'laps')::int, 0),
        'tyre', e.value ->> 'tyre', 'pin', coalesce(jsonb_typeof(e.value -> 'pitThisLap'), 'null') = 'object',
        'drs', coalesce((e.value ->> 'drs')::boolean, false))
        || case when jsonb_typeof(e.value -> 'tr') = 'array' and x.w in ('track', 'fin')
                then jsonb_build_object('tr', (e.value -> 'tr') || case when jsonb_typeof(e.value -> 'nx') = 'array' then jsonb_build_array(e.value -> 'nx') else '[]' end)
                else '{}' end order by (e.key)::int)
      from jsonb_each(l.state -> 'cars') e
      cross join lateral (select case when coalesce((e.value ->> 'out')::boolean, false) then 'out'
                  when coalesce((e.value ->> 'done')::boolean, false) then 'fin'
                  when coalesce((e.value ->> 'elim')::boolean, false) then 'elim'
                  when l.state ->> 'kind' = 'session' and e.value ->> 'where' <> 'track' then 'garage'
                  else 'track' end as w) x), '[]'))
  from public.race_sims s join private.live_state l on l.sim_id = s.id
  where s.id = p_sim and s.live and s.output_hash = 'pendiente' and private.sim_visible(p_sim) and l.state is not null
$$;

-- ── Muro: lo de live_my_cars (mismos permisos: sólo los autos propios) + temperatura de la goma y el instante exacto del dato
create or replace function public.live_wall(p_sim bigint)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare st jsonb; res jsonb;
begin
  select jsonb_agg(to_jsonb(m) order by m.driver_id) into res from public.live_my_cars(p_sim) m;
  if res is null then return '[]'; end if;
  select l.state -> 'cars' into st from private.live_state l where l.sim_id = p_sim;
  select jsonb_agg(c || jsonb_build_object('tyre_c', round((st -> (c ->> 'driver_id') ->> 'tt')::numeric),
      'at_ms', case when st -> (c ->> 'driver_id') ? 'tt' then round((st -> (c ->> 'driver_id') ->> 'a')::numeric) end) order by (c ->> 'driver_id')::int)
    into res from jsonb_array_elements(res) c;
  return res;
end $$;
revoke all on function public.live_wall(bigint) from public, anon;
grant execute on function public.live_wall(bigint) to authenticated;

-- ── Reanudar una carrera: como ya no se puede recalcular desde una semilla, se guarda una foto del estado por vuelta del líder
create table if not exists private.live_snapshots (
  sim_id bigint not null references public.race_sims (id) on delete cascade,
  lap integer not null, horizon_ms integer not null, state jsonb not null, created_at timestamptz not null default now(),
  primary key (sim_id, lap)
);
create or replace function private.live_snapshot() returns trigger language plpgsql security definer set search_path to '' as $$
declare v_lap int := (new.state ->> 'leaderLap')::int;
begin
  if v_lap is null or new.state ->> 'wx' is null or v_lap is not distinct from (old.state ->> 'leaderLap')::int then return null; end if;
  insert into private.live_snapshots (sim_id, lap, horizon_ms, state) values (new.sim_id, v_lap, new.horizon_ms, new.state) on conflict do nothing;
  if v_lap = 1 then delete from private.live_snapshots where created_at < now() - interval '10 days'; end if; -- sólo estas fotos, que son temporales
  return null;
end $$;
drop trigger if exists live_snapshot on private.live_state;
create trigger live_snapshot after update of state on private.live_state for each row when (new.state is not null) execute function private.live_snapshot();

-- El punto de reanudación se acomoda a la última foto anterior
create or replace function private.resume_to_snapshot() returns trigger language plpgsql security definer set search_path to '' as $$
declare v int;
begin
  if (select engine_version from public.race_sims where id = new.from_sim) like 'cmsf1-rt/%' then
    select max(horizon_ms) into v from private.live_snapshots where sim_id = new.from_sim and horizon_ms <= new.cut_ms;
    if v is null then raise exception 'No hay un estado guardado de antes de ese momento: no se puede reanudar.'; end if;
    new.cut_ms := v;
  end if;
  return new;
end $$;
drop trigger if exists resume_to_snapshot on private.race_resumes;
create trigger resume_to_snapshot before insert on private.race_resumes for each row execute function private.resume_to_snapshot();

create or replace function public.live_resume_pending()
returns jsonb language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'from_sim', r.from_sim, 'cut_ms', r.cut_ms, 'lap', r.lap, 'seed', x.seed,
    'input', s.input - 'decisions', 'hidden', x.hidden - 'decisions',
    'decisions', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 't', d.t_ms, 'driver_id', d.driver_id, 'kind', d.kind, 'value', d.value) order by d.t_ms, d.id)
                           from private.live_decisions d where d.sim_id = s.id and d.t_ms <= r.cut_ms), '[]'))
    || case when s.engine_version like 'cmsf1-rt/%' then jsonb_build_object(
      'state', (select n.state from private.live_snapshots n where n.sim_id = s.id and n.horizon_ms = r.cut_ms limit 1),
      'laps', coalesce((select jsonb_agg(to_jsonb(l) - 'sec_ms' || jsonb_build_object('secs', l.sec_ms)) from private.race_laps l where l.sim_id = s.id and l.total_ms <= r.cut_ms), '[]'),
      'events', coalesce((select jsonb_agg(to_jsonb(e) - 't_ms' || jsonb_build_object('t', e.t_ms) order by e.seq) from private.race_events e
                          where e.sim_id = s.id and e.seq < (select (n.state ->> 'seq')::int from private.live_snapshots n where n.sim_id = s.id and n.horizon_ms = r.cut_ms limit 1)), '[]'),
      'weather', coalesce((select jsonb_agg(w.data || jsonb_build_object('lap', w.lap, 't', greatest(0, extract(epoch from (w.reveal_at - s.starts_at)) * 1000))) from private.race_weather w
                           where w.sim_id = s.id and w.reveal_at <= s.starts_at + make_interval(secs => r.cut_ms / 1000.0)), '[]')) else '{}' end), '[]')
  from private.race_resumes r join public.race_sims s on s.id = r.from_sim join private.race_sim_secrets x on x.sim_id = s.id
  where r.new_sim is null and r.resume_at <= now() and s.status = 'anulada'
$$;
