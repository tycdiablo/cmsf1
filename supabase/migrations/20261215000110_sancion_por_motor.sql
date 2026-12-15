-- Sanción en la grilla por pasarse del límite de unidades de potencia.
-- Hasta ahora, cuando un admin aprobaba un informe de reparación que cambiaba una parte de la unidad de potencia,
-- se sumaba en team_finances.pu_used pero nunca se sancionaba (pu_grid_penalty existía y no se usaba).
-- Ahora: al aprobarse, si ese auto pasa a usar más unidades que settings.pu_limit (la original cuenta como la 1),
-- se carga una sanción de settings.pu_grid_penalty lugares en la grilla de la próxima carrera, SÓLO para ese piloto.
-- No toca team_finances: sólo lo lee al confirmar la transacción (cuando review_repair ya sumó la unidad).

alter table public.grid_penalties add column if not exists driver_id smallint references public.drivers(id);

create or replace function private.pu_penalty_on_repair()
returns trigger language plpgsql security definer set search_path = '' as $$
declare st public.settings; used int; units int;
begin
  if new.status <> 'aprobado' or old.status = 'aprobado' or new.pu_part is null or new.season_id is null or new.team_id is null then
    return null;
  end if;
  select * into st from public.settings limit 1;
  select coalesce((pu_used ->> new.pu_part)::int, 0) into used
    from public.team_finances where season_id = new.season_id and team_id = new.team_id;
  units := coalesce(used, 0) + 1; -- la unidad original + las cambiadas
  if units > st.pu_limit and st.pu_grid_penalty > 0
     and not exists (select 1 from public.grid_penalties where reason like 'Informe #' || new.id || ':%') then
    insert into public.grid_penalties (season_id, team_id, driver_id, places, reason)
    values (new.season_id, new.team_id, new.driver_id, st.pu_grid_penalty,
            format('Informe #%s: %s n.º %s (límite %s)', new.id, new.pu_part, units, st.pu_limit));
  end if;
  return null;
end $$;
revoke all on function private.pu_penalty_on_repair() from public, anon, authenticated;

-- Se evalúa al confirmar: para entonces review_repair ya sumó la unidad en pu_used
drop trigger if exists pu_penalty_on_repair on public.repair_reports;
create constraint trigger pu_penalty_on_repair after update of status on public.repair_reports
  deferrable initially deferred for each row execute function private.pu_penalty_on_repair();

-- La simulación recibe a qué piloto va la sanción (sin driver_id: los dos autos del equipo, como antes)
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
