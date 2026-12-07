-- Estrategia de carrera armada: en la largada y en cada parada se elige juego nuevo o usado.
-- Se guarda en race_strategies.custom como {start, start_set, stops: [{pct, tyre, set}]} y el motor lo usa
-- (si no hay juego de ese tipo, el equipo pone el más parecido que tenga).
drop function if exists public.set_custom_strategy(smallint, smallint, text, jsonb);
create or replace function public.set_custom_strategy(p_race smallint, p_driver smallint, p_start text, p_stops jsonb, p_start_set text default 'new')
returns void language plpgsql security definer set search_path to '' as $function$
declare me record; r public.races; s jsonb; last_pct numeric := 0; n int := 0; stops jsonb := '[]'; v_set text;
begin
  if not private.flag('race_strategy') then raise exception 'Esta función está desactivada.'; end if;
  select * into me from private.my_team_season();
  select * into r from public.races where id = p_race;
  if r.season_id is distinct from me.season_id then raise exception 'Esa carrera no es de la temporada actual.'; end if;
  if private.strategy_locked(p_race) then raise exception 'La carrera ya está armada: la estrategia quedó fija. En carrera mandá a boxes desde el muro de boxes.'; end if;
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
  if n = 0 then raise exception 'Agregá al menos una parada.'; end if;
  insert into public.race_strategies (race_id, driver_id, team_id, plan, custom, updated_at, updated_by_name)
  values (p_race, p_driver, me.team_id, 'custom', jsonb_build_object('start', p_start, 'start_set', coalesce(p_start_set, 'new'), 'stops', stops), now(), private.actor_name())
  on conflict (race_id, driver_id) do update set plan = 'custom', custom = excluded.custom, updated_at = now(), updated_by_name = excluded.updated_by_name;
end $function$;
revoke all on function public.set_custom_strategy(smallint, smallint, text, jsonb, text) from public, anon;
grant execute on function public.set_custom_strategy(smallint, smallint, text, jsonb, text) to authenticated, service_role;

-- El motor recibe también el juego de la largada
do $$
declare d text;
begin
  d := pg_get_functiondef('public.race_inputs_private'::regproc);
  if position($x$jsonb_build_object('driver_id', driver_id, 'start', custom ->> 'start', 'stops', custom -> 'stops')$x$ in d) = 0 then raise exception 'race_inputs_private: no encontré el texto'; end if;
  execute replace(d, $x$jsonb_build_object('driver_id', driver_id, 'start', custom ->> 'start', 'stops', custom -> 'stops')$x$,
                     $x$jsonb_build_object('driver_id', driver_id, 'start', custom ->> 'start', 'stops', custom -> 'stops') || case when custom ? 'start_set' then jsonb_build_object('start_set', custom ->> 'start_set') else '{}'::jsonb end$x$);
end $$;
