-- Estrategia para la sprint, aparte de la de la carrera (en la misma fila: sprint_plan / sprint_custom).
-- Y cada estrategia se bloquea cuando se arma SU sesión: antes, al armarse la sprint quedaba bloqueada también la
-- de la carrera del domingo.
alter table public.race_strategies add column if not exists sprint_plan text
  check (sprint_plan is null or sprint_plan in ('auto', 'MH', 'SH', 'HM', 'SMS', 'MHS', 'custom'));
alter table public.race_strategies add column if not exists sprint_custom jsonb;

create or replace function private.strategy_locked(p_race smallint, p_session text)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.race_sims s where s.race_id = p_race and s.session::text = p_session and s.status <> 'anulada')
$$;

drop function if exists public.set_strategy(smallint, smallint, text);
create or replace function public.set_strategy(p_race smallint, p_driver smallint, p_plan text, p_session text default 'carrera')
returns void language plpgsql security definer set search_path to '' as $function$
declare me record; r public.races;
begin
  select * into me from private.my_team_season();
  select * into r from public.races where id = p_race;
  if r.season_id is distinct from me.season_id then raise exception 'Esa carrera no es de la temporada actual.'; end if;
  if p_session not in ('carrera', 'sprint') then raise exception 'Sesión inválida.'; end if;
  if p_session = 'sprint' and not coalesce(r.sprint, false) then raise exception 'Esta fecha no tiene sprint.'; end if;
  if private.strategy_locked(p_race, p_session) then
    raise exception 'La % ya está armada: la estrategia quedó fija. En pista mandá a boxes desde el muro de boxes.', case p_session when 'sprint' then 'sprint' else 'carrera' end;
  end if;
  if not exists (select 1 from public.season_entries where season_id = me.season_id and driver_id = p_driver and team_id = me.team_id) then
    raise exception 'Ese piloto no es de tu equipo.';
  end if;
  if p_session = 'sprint' then
    insert into public.race_strategies (race_id, driver_id, team_id, plan, sprint_plan, updated_at, updated_by_name)
    values (p_race, p_driver, me.team_id, 'auto', p_plan, now(), private.actor_name())
    on conflict (race_id, driver_id) do update set sprint_plan = excluded.sprint_plan, updated_at = now(), updated_by_name = excluded.updated_by_name;
  else
    insert into public.race_strategies (race_id, driver_id, team_id, plan, updated_at, updated_by_name)
    values (p_race, p_driver, me.team_id, p_plan, now(), private.actor_name())
    on conflict (race_id, driver_id) do update set plan = excluded.plan, updated_at = now(), updated_by_name = excluded.updated_by_name;
  end if;
end $function$;
revoke all on function public.set_strategy(smallint, smallint, text, text) from public, anon;
grant execute on function public.set_strategy(smallint, smallint, text, text) to authenticated, service_role;

drop function if exists public.set_custom_strategy(smallint, smallint, text, jsonb, text);
create or replace function public.set_custom_strategy(p_race smallint, p_driver smallint, p_start text, p_stops jsonb, p_start_set text default 'new', p_session text default 'carrera')
returns void language plpgsql security definer set search_path to '' as $function$
declare me record; r public.races; s jsonb; last_pct numeric := 0; n int := 0; stops jsonb := '[]'; v_set text; v_custom jsonb;
begin
  if not private.flag('race_strategy') then raise exception 'Esta función está desactivada.'; end if;
  select * into me from private.my_team_season();
  select * into r from public.races where id = p_race;
  if r.season_id is distinct from me.season_id then raise exception 'Esa carrera no es de la temporada actual.'; end if;
  if p_session not in ('carrera', 'sprint') then raise exception 'Sesión inválida.'; end if;
  if p_session = 'sprint' and not coalesce(r.sprint, false) then raise exception 'Esta fecha no tiene sprint.'; end if;
  if private.strategy_locked(p_race, p_session) then
    raise exception 'La % ya está armada: la estrategia quedó fija. En pista mandá a boxes desde el muro de boxes.', case p_session when 'sprint' then 'sprint' else 'carrera' end;
  end if;
  if not exists (select 1 from public.season_entries where season_id = me.season_id and driver_id = p_driver and team_id = me.team_id) then
    raise exception 'Ese piloto no es de tu equipo.';
  end if;
  if p_start not in ('S', 'M', 'H') then raise exception 'Neumático de salida inválido.'; end if;
  if coalesce(p_start_set, 'new') not in ('new', 'used') then raise exception 'Juego de salida inválido.'; end if;
  for s in select * from jsonb_array_elements(coalesce(p_stops, '[]')) loop
    n := n + 1;
    if n > 3 then raise exception 'Máximo 3 paradas.'; end if;
    if (s ->> 'tyre') not in ('S', 'M', 'H') then raise exception 'Neumático inválido.'; end if;
    v_set := coalesce(s ->> 'set', 'new');
    if v_set not in ('new', 'used') then raise exception 'Juego inválido en la parada %.', n; end if;
    if (s ->> 'pct')::numeric <= last_pct + 0.05 or (s ->> 'pct')::numeric > 0.92 then raise exception 'Las paradas tienen que estar en orden y dentro de la carrera.'; end if;
    last_pct := (s ->> 'pct')::numeric;
    stops := stops || jsonb_build_array(jsonb_build_object('pct', round(last_pct, 3), 'tyre', s ->> 'tyre', 'set', v_set));
  end loop;
  -- En la sprint se puede ir sin parar (es corta); en la carrera hace falta al menos una parada
  if n = 0 and p_session = 'carrera' then raise exception 'Agregá al menos una parada.'; end if;
  v_custom := jsonb_build_object('start', p_start, 'start_set', coalesce(p_start_set, 'new'), 'stops', stops);
  if p_session = 'sprint' then
    insert into public.race_strategies (race_id, driver_id, team_id, plan, sprint_plan, sprint_custom, updated_at, updated_by_name)
    values (p_race, p_driver, me.team_id, 'auto', 'custom', v_custom, now(), private.actor_name())
    on conflict (race_id, driver_id) do update set sprint_plan = 'custom', sprint_custom = excluded.sprint_custom, updated_at = now(), updated_by_name = excluded.updated_by_name;
  else
    insert into public.race_strategies (race_id, driver_id, team_id, plan, custom, updated_at, updated_by_name)
    values (p_race, p_driver, me.team_id, 'custom', v_custom, now(), private.actor_name())
    on conflict (race_id, driver_id) do update set plan = 'custom', custom = excluded.custom, updated_at = now(), updated_by_name = excluded.updated_by_name;
  end if;
end $function$;
revoke all on function public.set_custom_strategy(smallint, smallint, text, jsonb, text, text) from public, anon;
grant execute on function public.set_custom_strategy(smallint, smallint, text, jsonb, text, text) to authenticated, service_role;

-- Para simulate-race: también las estrategias de la sprint
create or replace function public.race_inputs_private(p_race smallint)
 returns jsonb language plpgsql security definer set search_path to '' as $function$
declare r public.races; v jsonb;
begin
  select * into r from public.races where id = p_race;
  select jsonb_build_object(
    'strategies', coalesce((select jsonb_agg(jsonb_build_object('driver_id', driver_id, 'plan', plan) order by driver_id)
                           from public.race_strategies where race_id = p_race and plan not in ('auto', 'custom')), '[]'),
    'custom_strategies', case when private.flag('race_strategy') then coalesce((
        select jsonb_agg(jsonb_build_object('driver_id', driver_id, 'start', custom ->> 'start', 'stops', custom -> 'stops') || case when custom ? 'start_set' then jsonb_build_object('start_set', custom ->> 'start_set') else '{}'::jsonb end order by driver_id)
        from public.race_strategies where race_id = p_race and plan = 'custom' and custom is not null), '[]') else '[]'::jsonb end,
    'sprint_strategies', coalesce((select jsonb_agg(jsonb_build_object('driver_id', driver_id, 'plan', sprint_plan) order by driver_id)
                           from public.race_strategies where race_id = p_race and sprint_plan is not null and sprint_plan not in ('auto', 'custom')), '[]'),
    'sprint_custom_strategies', case when private.flag('race_strategy') then coalesce((
        select jsonb_agg(jsonb_build_object('driver_id', driver_id, 'start', sprint_custom ->> 'start', 'stops', sprint_custom -> 'stops') || case when sprint_custom ? 'start_set' then jsonb_build_object('start_set', sprint_custom ->> 'start_set') else '{}'::jsonb end order by driver_id)
        from public.race_strategies where race_id = p_race and sprint_plan = 'custom' and sprint_custom is not null), '[]') else '[]'::jsonb end,
    'penalties', coalesce((select jsonb_agg(jsonb_build_object('team_id', team_id, 'places', places, 'id', id)
                              || case when driver_id is not null then jsonb_build_object('driver_id', driver_id, 'reason', 'cambio de unidad de potencia') else '{}'::jsonb end order by id)
                          from public.grid_penalties where season_id = r.season_id and applied_race_id is null), '[]'),
    'setups', case when private.flag('setups') then coalesce((
        select jsonb_agg(jsonb_build_object('driver_id', cs.driver_id, 'bonus', private.setup_bonus(cs.race_id, cs.driver_id, cs.setup)) order by cs.driver_id)
        from public.car_setups cs where cs.race_id = p_race), '[]') else '[]'::jsonb end,
    'plans', case when private.flag('session_control') or private.flag('tow') then coalesce((
        select jsonb_agg(jsonb_build_object('session', sp.session, 'driver_id', sp.driver_id,
                 'mode', case when private.flag('session_control') then sp.mode else 'auto' end,
                 'runs', sp.runs, 'tow_for', case when private.flag('tow') then sp.tow_for end, 'tow_seg', sp.tow_seg) order by sp.session, sp.driver_id)
        from public.session_plans sp where sp.race_id = p_race and (sp.mode = 'manual' or sp.tow_for is not null)), '[]') else '[]'::jsonb end
  ) into v;
  return v;
end $function$;
