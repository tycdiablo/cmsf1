-- Un piloto que cambia de equipo durante la temporada queda en season_entries con los dos (hace falta para la historia y los
-- puntos), y los controles aceptaban a cualquiera de los dos: el jefe anterior podía seguir eligiéndole gomas, estrategia,
-- setup, planes y piezas. Ahora, para todo lo que se decide o se cobra hoy, vale sólo el equipo actual del piloto.
create or replace view private.current_entries as
  select e.season_id, e.driver_id, e.team_id
  from public.season_entries e
  join public.drivers d on d.id = e.driver_id
  join public.seasons s on s.id = e.season_id
  where s.status is distinct from 'activa' or d.team_id is null or d.team_id = e.team_id;
revoke all on private.current_entries from public, anon, authenticated;

create or replace function private.my_driver_check(p_driver smallint, p_team smallint)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.drivers d where d.id = p_driver and d.team_id = p_team)
      or exists (select 1 from private.current_entries e where e.driver_id = p_driver and e.team_id = p_team
                 and e.season_id = (select id from public.seasons where status = 'activa' limit 1))
$$;

-- El resto de las funciones queda igual: sólo cambia de dónde sacan los pilotos del equipo.
do $mig$
declare f record; def text; n int := 0; nc int := 0;
begin
  for f in select p.oid, p.proname from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname in ('public', 'private') and p.proname = any (array['set_strategy', 'set_custom_strategy', 'rd_assign', 'part_use', 'pu_replace',
      'chassis_replace', 'pu_on_rd_install', 'chassis_on_rd_install', 'team_drivers', 'recompute_car', 'make_repair_reports', 'after_race_hooks',
      'my_deleg', 'deleg_clean', 'deleg_can', 'deleg_drivers', 'deleg_redeem', 'my_driver_context', 'suggest_to_boss', 'chat_team_member',
      'ai_boss_manage', 'ai_boss_tick']) and p.prosrc like '%public.season_entries%' loop
    execute replace(pg_get_functiondef(f.oid), 'public.season_entries', 'private.current_entries');
    n := n + 1;
  end loop;
  if n <> 22 then raise exception 'Se esperaban 22 funciones y hubo %', n; end if;
  -- Si la fila ya existía con otro equipo, pasa al equipo que la guarda (si no, el jefe nuevo no la veía y el anterior sí)
  for f in select p.oid, p.proname from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public' and p.proname in ('set_strategy', 'set_custom_strategy', 'save_setup', 'save_session_plan', 'approve_auto_tyres') loop
    def := pg_get_functiondef(f.oid);
    if def not like '%team_id = excluded.team_id%' then
      if def not like '%do update set %' then raise exception 'Sin "do update set" en %', f.proname; end if;
      execute replace(def, 'do update set ', 'do update set team_id = excluded.team_id, ');
      nc := nc + 1;
    end if;
  end loop;
end $mig$;
