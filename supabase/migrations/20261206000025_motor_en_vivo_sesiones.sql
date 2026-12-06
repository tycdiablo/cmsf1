-- Motor en tiempo real también para prácticas, tests y clasificación.
-- live_commit guarda la tanda de cada vuelta (Q1/Q2/Q3/FP) y si se la borraron, y al terminar
-- carga la tabla oficial de la sesión (qualifying_results) antes de que el reloj la cierre.
-- Nuevas órdenes: 'manual' (el jefe decide), 'go' (salir a pista con compuesto y tipo de tanda).
alter table private.live_decisions drop constraint live_decisions_kind_check;
alter table private.live_decisions add constraint live_decisions_kind_check
  check (kind in ('box', 'cancel_box', 'pace', 'plan', 'auto', 'manual', 'go'));

create or replace function public.live_decide(p_sim bigint, p_driver smallint, p_kind text, p_value jsonb default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare s public.race_sims; v_id bigint;
begin
  if auth.uid() is null then raise exception 'Iniciá sesión.'; end if;
  if not private.flag('live_engine') then raise exception 'El motor en tiempo real está apagado.'; end if;
  select * into s from public.race_sims where id = p_sim;
  if s.id is null or not s.live then raise exception 'Esa sesión no se corre en tiempo real.'; end if;
  if s.status not in ('programada', 'en_vivo') or s.output_hash <> 'pendiente' then raise exception 'La sesión ya terminó.'; end if;
  if p_kind not in ('box', 'cancel_box', 'pace', 'plan', 'auto', 'manual', 'go') then raise exception 'Orden desconocida.'; end if;
  if p_kind in ('box', 'go') and p_value is not null and coalesce(p_value ->> 'tyre', '') not in ('', 'S', 'M', 'H', 'I', 'W') then raise exception 'Compuesto inválido.'; end if;
  if p_kind = 'go' and coalesce(p_value ->> 'kind', 'push') not in ('push', 'long') then raise exception 'Tipo de tanda inválido.'; end if;
  if p_kind = 'pace' and coalesce(p_value #>> '{}', '') not in ('push', 'normal', 'conserve') then raise exception 'Ritmo inválido.'; end if;
  if not private.can_command(p_sim, p_driver) then raise exception 'Sólo el jefe de ese equipo puede darle órdenes a ese piloto.'; end if;
  insert into private.live_decisions (sim_id, t_ms, driver_id, kind, value, by_user, by_name)
  values (p_sim, greatest(0, floor(extract(epoch from (clock_timestamp() - s.starts_at)) * 1000)::integer), p_driver, p_kind, p_value,
          auth.uid(), private.actor_name())
  returning id into v_id;
  return v_id;
end $$;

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

  insert into private.race_laps (sim_id, lap, driver_id, pos, lap_ms, total_ms, gap_ms, int_ms, tyre, tyre_age, pits, status, pen_ms, segment, deleted, reveal_at)
  select v_sim, (l ->> 'lap')::smallint, (l ->> 'driver_id')::smallint, (l ->> 'pos')::smallint, (l ->> 'lap_ms')::integer,
         (l ->> 'total_ms')::integer, (l ->> 'gap_ms')::integer, (l ->> 'int_ms')::integer, l ->> 'tyre', (l ->> 'tyre_age')::smallint,
         (l ->> 'pits')::smallint, l ->> 'status', (l ->> 'pen_ms')::integer, l ->> 'segment', coalesce((l ->> 'deleted')::boolean, false),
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
revoke all on function public.live_commit(jsonb) from public, anon, authenticated;
grant execute on function public.live_commit(jsonb) to service_role;
