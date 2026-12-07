-- La estrategia de carrera se puede cambiar en parc fermé (como en la F1: el parc fermé congela el auto, no la estrategia).
-- Se cierra cuando ya se armó la sesión de la carrera (ahí queda fija en las entradas del motor; en carrera se
-- manda a boxes desde el muro).
create or replace function private.strategy_locked(p_race smallint) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.race_sims s where s.race_id = p_race and s.session::text in ('carrera', 'sprint') and s.status <> 'anulada')
$$;
revoke all on function private.strategy_locked(smallint) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_custom_strategy(p_race smallint, p_driver smallint, p_start text, p_stops jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me record; r public.races; s jsonb; last_pct numeric := 0; n int := 0; stops jsonb := '[]';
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
  for s in select * from jsonb_array_elements(coalesce(p_stops, '[]')) loop
    n := n + 1;
    if n > 3 then raise exception 'Máximo 3 paradas.'; end if;
    if (s ->> 'tyre') not in ('S', 'M', 'H') then raise exception 'Neumático inválido.'; end if;
    if (s ->> 'pct')::numeric <= last_pct + 0.05 or (s ->> 'pct')::numeric > 0.92 then raise exception 'Las paradas tienen que estar en orden y dentro de la carrera.'; end if;
    last_pct := (s ->> 'pct')::numeric;
    stops := stops || jsonb_build_array(jsonb_build_object('pct', round(last_pct, 3), 'tyre', s ->> 'tyre'));
  end loop;
  if n = 0 then raise exception 'Agregá al menos una parada.'; end if;
  insert into public.race_strategies (race_id, driver_id, team_id, plan, custom, updated_at, updated_by_name)
  values (p_race, p_driver, me.team_id, 'custom', jsonb_build_object('start', p_start, 'stops', stops), now(), private.actor_name())
  on conflict (race_id, driver_id) do update set plan = 'custom', custom = excluded.custom, updated_at = now(), updated_by_name = excluded.updated_by_name;
end $function$;

CREATE OR REPLACE FUNCTION public.set_strategy(p_race smallint, p_driver smallint, p_plan text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me record; r public.races;
begin
  select * into me from private.my_team_season();
  select * into r from public.races where id = p_race;
  if r.season_id is distinct from me.season_id then raise exception 'Esa carrera no es de la temporada actual.'; end if;
  if private.strategy_locked(p_race) then raise exception 'La carrera ya está armada: la estrategia quedó fija. En carrera mandá a boxes desde el muro de boxes.'; end if;
  if not exists (select 1 from public.season_entries where season_id = me.season_id and driver_id = p_driver and team_id = me.team_id) then
    raise exception 'Ese piloto no es de tu equipo.';
  end if;
  insert into public.race_strategies (race_id, driver_id, team_id, plan, updated_at, updated_by_name)
  values (p_race, p_driver, me.team_id, p_plan, now(), private.actor_name())
  on conflict (race_id, driver_id) do update set plan = excluded.plan, updated_at = now(), updated_by_name = excluded.updated_by_name;
end $function$;
