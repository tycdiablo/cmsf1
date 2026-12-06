-- Sectores iguales en todas partes: el motor publica los tres parciales reales de cada vuelta (suman exacto
-- el tiempo de vuelta). La tabla de sectores, los microsectores del mapa y la telemetría se ajustan a ellos.
alter table private.race_laps add column if not exists sec_ms integer[];

create or replace function public.live_feed(p_sim bigint, p_after_lap smallint default 0, p_after_seq integer default -1)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'now', now(),
    'laps', coalesce((select jsonb_agg(jsonb_build_object('lap', lap, 'driver_id', driver_id, 'pos', pos, 'lap_ms', lap_ms,
              'total_ms', total_ms, 'gap_ms', gap_ms, 'int_ms', int_ms, 'tyre', tyre, 'tyre_age', tyre_age, 'pits', pits,
              'status', status, 'pen_ms', pen_ms, 'segment', segment, 'deleted', deleted, 'secs', sec_ms) order by lap, total_ms)
            from private.race_laps where sim_id = p_sim and private.sim_visible(p_sim) and lap > p_after_lap and reveal_at <= now()), '[]'),
    'events', coalesce((select jsonb_agg(jsonb_build_object('seq', seq, 't', t_ms, 'lap', lap, 'kind', kind, 'text', text,
              'radio', radio, 'drivers', drivers) order by seq)
            from private.race_events where sim_id = p_sim and private.sim_visible(p_sim) and seq > p_after_seq and reveal_at <= now()), '[]'),
    'weather', coalesce((select jsonb_agg(data order by lap)
            from private.race_weather where sim_id = p_sim and private.sim_visible(p_sim) and lap > p_after_lap and reveal_at <= now()), '[]')
  )
$$;


create or replace function public.live_feed_session(p_sim bigint, p_since timestamptz default null, p_after_seq integer default -1)
returns jsonb language sql stable security definer set search_path = '' as $$
  with s as (
    select now() as t0,
           case when exists (select 1 from public.pretests pt where pt.race_id = rs.race_id)
                then make_interval(secs => (coalesce((rs.input -> 'circuit' ->> 'base_lap_ms')::numeric, 90000) * 2.4 / 1000 + 15)::double precision)
                else interval '0' end as look
      from public.race_sims rs
     where rs.id = p_sim and rs.status <> 'anulada'
  )
  select jsonb_build_object(
    'now', coalesce((select t0 from s), now()),
    'until', coalesce((select t0 + look from s), now()),
    'laps', coalesce((
      select jsonb_agg(jsonb_build_object('lap', l.lap, 'driver_id', l.driver_id, 'pos', l.pos, 'lap_ms', l.lap_ms,
               'total_ms', l.total_ms, 'gap_ms', l.gap_ms, 'int_ms', l.int_ms, 'tyre', l.tyre, 'tyre_age', l.tyre_age,
               'pits', l.pits, 'status', l.status, 'pen_ms', l.pen_ms, 'segment', l.segment, 'deleted', l.deleted, 'secs', l.sec_ms)
             order by l.total_ms, l.driver_id)
        from private.race_laps l cross join s
       where l.sim_id = p_sim and l.reveal_at <= s.t0 + s.look and (p_since is null or l.reveal_at > p_since)), '[]'),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('seq', e.seq, 't', e.t_ms, 'lap', e.lap, 'kind', e.kind, 'text', e.text,
               'radio', e.radio, 'drivers', e.drivers) order by e.seq)
        from private.race_events e cross join s
       where e.sim_id = p_sim and e.seq > p_after_seq and e.reveal_at <= s.t0), '[]'),
    'weather', '[]'::jsonb
  )
$$;


create or replace function public.live_commit(p jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare v_sim bigint := (p ->> 'sim_id')::bigint; v_prev integer := (p ->> 'prev_horizon')::integer; v_start timestamptz; v_race smallint; n integer;
begin
  select starts_at, race_id into v_start, v_race from public.race_sims where id = v_sim and live and output_hash = 'pendiente' for update;
  if v_start is null then return 'cerrada'; end if;
  insert into private.live_state (sim_id) values (v_sim) on conflict do nothing;
  update private.live_state set state = p -> 'state', horizon_ms = (p ->> 'horizon')::integer, ticks = ticks + 1, last_error = null, updated_at = now()
  where sim_id = v_sim and horizon_ms = v_prev;
  get diagnostics n = row_count;
  if n = 0 then return 'conflicto'; end if;

  insert into private.race_laps (sim_id, lap, driver_id, pos, lap_ms, total_ms, gap_ms, int_ms, tyre, tyre_age, pits, status, pen_ms, segment, deleted, sec_ms, reveal_at)
  select v_sim, (l ->> 'lap')::smallint, (l ->> 'driver_id')::smallint, (l ->> 'pos')::smallint, (l ->> 'lap_ms')::integer,
         (l ->> 'total_ms')::integer, (l ->> 'gap_ms')::integer, (l ->> 'int_ms')::integer, l ->> 'tyre', (l ->> 'tyre_age')::smallint,
         (l ->> 'pits')::smallint, l ->> 'status', (l ->> 'pen_ms')::integer, l ->> 'segment', coalesce((l ->> 'deleted')::boolean, false),
         case when jsonb_typeof(l -> 'secs') = 'array' then (select array_agg((x)::integer) from jsonb_array_elements_text(l -> 'secs') x) end,
         v_start + make_interval(secs => (l ->> 'total_ms')::double precision / 1000)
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
    -- Tabla oficial de prácticas y clasificación (la grilla de la carrera sale de acá)
    insert into public.qualifying_results (sim_id, race_id, driver_id, pos, q1_ms, q2_ms, q3_ms, best_ms, laps, reveal_at)
    select v_sim, v_race, (q ->> 'driver_id')::smallint, (q ->> 'pos')::smallint, (q ->> 'q1')::integer, (q ->> 'q2')::integer,
           (q ->> 'q3')::integer, (q ->> 'best')::integer, (q ->> 'laps')::smallint, now()
    from jsonb_array_elements(coalesce(p -> 'quali', '[]')) q
    on conflict do nothing;
    update public.race_sims set output_hash = p ->> 'output_hash', laps_total = coalesce((p ->> 'laps_total')::smallint, laps_total),
           ends_at = greatest(now(), v_start + make_interval(secs => (p ->> 'end_ms')::double precision / 1000)),
           quali_reveal_at = now()
    where id = v_sim;
  end if;
  return 'ok';
end $$;

