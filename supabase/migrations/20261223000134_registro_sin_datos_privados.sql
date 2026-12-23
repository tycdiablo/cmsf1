-- Registro público sin desarrollo ni finanzas de los equipos. audit_log sigue guardando TODO (no se borra ni se cambia nada),
-- pero deja de leerse desde la página: se lee audit_public, con una lista cerrada de tablas (lo nuevo queda privado por defecto).
-- Afuera: team_finances, finance_ledger, rd_projects, car_attributes, race_strategies, team_charges, team_engines,
-- budget_adjustments, season_prizes, driver_market. De race_sims se saca `input` (autos, estrategias, desgaste y órdenes).
create or replace view public.audit_public as
  select a.id, a.at, a.actor_id, a.actor_name, a.table_name, a.row_id, a.action,
         case a.table_name when 'race_sims' then a.old_data - 'input' when 'invites' then a.old_data - 'note' else a.old_data end as old_data,
         case a.table_name when 'race_sims' then a.new_data - 'input' when 'invites' then a.new_data - 'note' else a.new_data end as new_data
  from public.audit_log a
  where a.table_name in ('seasons', 'settings', 'teams', 'drivers', 'season_entries', 'profiles', 'circuits', 'races', 'race_results',
      'historic_standings', 'historic_constructor_standings', 'points_adjustments', 'news', 'sponsors', 'team_photos', 'invites',
      'race_sims', 'race_sessions', 'rd_catalog', 'grid_penalties', 'engines', 'sanctions', 'role_changes', 'pretests',
      'feature_flags', 'press_answers', 'driver_flair')
    and (a.table_name <> 'news' or coalesce(a.new_data, a.old_data) ->> 'status' = 'publicada');
comment on view public.audit_public is 'Registro público de cambios, sin datos de desarrollo ni finanzas de los equipos.';
revoke all on public.audit_public from public, anon, authenticated;
grant select on public.audit_public to anon, authenticated;
revoke all on public.audit_log from anon, authenticated;
drop policy if exists "lectura publica" on public.audit_log;
