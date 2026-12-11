-- Admin: descalificar a un piloto de una carrera/sprint ya corrida (y revertirlo).
-- El piloto pasa a estado 'dsq', sin posición ni puntos; los de atrás suben un puesto
-- y se les recalculan los puntos con la escala de la temporada (mismo criterio que
-- admin_set_race_order). La posición original queda guardada en dsq_position para poder
-- revertir. El punto de vuelta rápida del descalificado se pierde (no se transfiere).
-- No toca la plata ya pagada (team_finances) ni las valoraciones ya aplicadas.
-- Todo cambio queda en el registro público (trigger de auditoría sobre race_results).

alter table public.race_results add column if not exists dsq_position smallint;

create or replace function public.admin_disqualify_driver(p_race smallint, p_session text, p_driver smallint, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.seasons; v_season smallint; v_row public.race_results;
begin
  if not (select private.is_admin()) then raise exception 'Sólo un admin puede descalificar a un piloto.'; end if;
  if p_session not in ('carrera', 'sprint') then raise exception 'La descalificación es en la carrera o el sprint.'; end if;
  if length(coalesce(trim(p_reason), '')) < 10 then raise exception 'El motivo de la descalificación es obligatorio (mínimo 10 caracteres).'; end if;
  select season_id into v_season from public.races where id = p_race;
  if v_season is null then raise exception 'Esa carrera no existe.'; end if;
  select * into s from public.seasons where id = v_season;

  select * into v_row from public.race_results
  where race_id = p_race and session = p_session::public.session_kind and driver_id = p_driver
  for update;
  if v_row.driver_id is null then raise exception 'Ese piloto no tiene resultado en esa carrera.'; end if;
  if v_row.status <> 'fin' or v_row.position is null then raise exception 'Ese piloto ya no está clasificado en esa carrera (estado: %s).', v_row.status; end if;

  perform 1 from public.race_results
  where race_id = p_race and session = p_session::public.session_kind and status = 'fin' and driver_id <> p_driver
  for update;

  update public.race_results
  set status = 'dsq', position = null, points = 0, fastest_lap = false,
      dsq_position = v_row.position,
      time_text = 'DSQ: ' || left(trim(p_reason), 120)
  where race_id = p_race and session = p_session::public.session_kind and driver_id = p_driver;

  update public.race_results rr
  set position = rr.position - 1,
      points = coalesce((case when p_session = 'sprint' then s.points_sprint else s.points_race end)[rr.position - 1], 0)
             + (case when p_session = 'carrera' and s.fastest_lap_point and rr.fastest_lap and rr.position - 1 <= 10 then 1 else 0 end)
  where rr.race_id = p_race and rr.session = p_session::public.session_kind
    and rr.status = 'fin' and rr.position > v_row.position;
end $$;
revoke all on function public.admin_disqualify_driver(smallint, text, smallint, text) from public, anon;
grant execute on function public.admin_disqualify_driver(smallint, text, smallint, text) to authenticated;

create or replace function public.admin_undisqualify_driver(p_race smallint, p_session text, p_driver smallint)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.seasons; v_season smallint; v_row public.race_results; v_from boolean;
begin
  if not (select private.is_admin()) then raise exception 'Sólo un admin puede revertir una descalificación.'; end if;
  if p_session not in ('carrera', 'sprint') then raise exception 'Esto es para la carrera o el sprint.'; end if;
  select season_id into v_season from public.races where id = p_race;
  if v_season is null then raise exception 'Esa carrera no existe.'; end if;
  select * into s from public.seasons where id = v_season;

  select * into v_row from public.race_results
  where race_id = p_race and session = p_session::public.session_kind and driver_id = p_driver
  for update;
  if v_row.driver_id is null or v_row.status <> 'dsq' then raise exception 'Ese piloto no está descalificado en esa carrera.'; end if;
  if v_row.dsq_position is null then raise exception 'No se conoce la posición original de la descalificación.'; end if;

  -- Recuperar el tiempo original y si tenía vuelta rápida, del registro de auditoría
  select (a.old_data ->> 'fastest_lap')::boolean into v_from
  from public.audit_log a
  where a.table_name = 'race_results' and a.action = 'UPDATE'
    and (a.new_data ->> 'driver_id')::smallint = p_driver
    and (a.new_data ->> 'race_id')::smallint = p_race
    and a.new_data ->> 'session' = p_session
    and a.old_data ->> 'status' = 'fin' and a.new_data ->> 'status' = 'dsq'
  order by a.id desc limit 1;

  perform 1 from public.race_results
  where race_id = p_race and session = p_session::public.session_kind and status = 'fin'
  for update;

  update public.race_results rr
  set position = rr.position + 1,
      points = coalesce((case when p_session = 'sprint' then s.points_sprint else s.points_race end)[rr.position + 1], 0)
             + (case when p_session = 'carrera' and s.fastest_lap_point and rr.fastest_lap and rr.position + 1 <= 10 then 1 else 0 end)
  where rr.race_id = p_race and rr.session = p_session::public.session_kind
    and rr.status = 'fin' and rr.position >= v_row.dsq_position;

  update public.race_results
  set status = 'fin', position = v_row.dsq_position,
      points = coalesce((case when p_session = 'sprint' then s.points_sprint else s.points_race end)[v_row.dsq_position], 0)
             + (case when p_session = 'carrera' and s.fastest_lap_point and coalesce(v_from, false) and v_row.dsq_position <= 10 then 1 else 0 end),
      fastest_lap = coalesce(v_from, false), dsq_position = null,
      time_text = (select a.old_data ->> 'time_text' from public.audit_log a
                   where a.table_name = 'race_results' and a.action = 'UPDATE'
                     and (a.new_data ->> 'driver_id')::smallint = p_driver
                     and (a.new_data ->> 'race_id')::smallint = p_race
                     and a.new_data ->> 'session' = p_session
                     and a.old_data ->> 'status' = 'fin' and a.new_data ->> 'status' = 'dsq'
                   order by a.id desc limit 1)
  where race_id = p_race and session = p_session::public.session_kind and driver_id = p_driver;
end $$;
revoke all on function public.admin_undisqualify_driver(smallint, text, smallint) from public, anon;
grant execute on function public.admin_undisqualify_driver(smallint, text, smallint) to authenticated;
