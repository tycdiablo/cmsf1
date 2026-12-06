-- Borrar carreras y temporadas desde el panel (sólo admins, con confirmación escrita).
-- Pensado para limpiar carreras de prueba. Nunca toca plata: si una carrera o temporada ya tiene
-- movimientos de dinero, motores, cargos o I+D, NO se borra y se explica por qué.
-- Todo borrado queda en audit_log (los triggers existentes guardan la fila completa).

-- Qué se llevaría puesto un borrado (vista previa para los avisos del panel)
create or replace function public.admin_delete_preview(p_kind text, p_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v jsonb; v_block text[] := '{}'; s public.seasons; r public.races; v_races bigint[];
begin
  if not private.is_admin() then raise exception 'Sólo admins.'; end if;
  if p_kind = 'race' then
    select * into r from public.races where id = p_id;
    if not found then raise exception 'No existe esa carrera.'; end if;
    v_races := array[r.id];
  elsif p_kind = 'season' then
    select * into s from public.seasons where id = p_id;
    if not found then raise exception 'No existe esa temporada.'; end if;
    v_races := array(select id from public.races where season_id = s.id);
    if s.number = 99 then v_block := array_append(v_block, 'Es la temporada de pruebas que usa el sistema: se puede vaciar (borrar sus carreras) pero no borrarla.'::text); end if;
    if s.status = 'activa' then v_block := array_append(v_block, 'Es la temporada activa. Primero cerrala o activá otra.'::text); end if;
    if exists (select 1 from public.team_finances where season_id = s.id) or exists (select 1 from public.finance_ledger where season_id = s.id)
      or exists (select 1 from public.budget_adjustments where season_id = s.id) then
      v_block := array_append(v_block, 'Tiene presupuesto o movimientos de dinero cargados.'::text); end if;
    if exists (select 1 from public.team_engines where season_id = s.id) then v_block := array_append(v_block, 'Tiene motores asignados a equipos.'::text); end if;
    if exists (select 1 from public.team_charges where season_id = s.id) then v_block := array_append(v_block, 'Tiene cargos a equipos.'::text); end if;
    if exists (select 1 from public.rd_projects where season_id = s.id) or exists (select 1 from public.part_units where season_id = s.id) then
      v_block := array_append(v_block, 'Tiene proyectos de I+D o piezas fabricadas.'::text); end if;
    if exists (select 1 from public.season_prizes where season_id = s.id or credited_season_id = s.id) then v_block := array_append(v_block, 'Tiene premios de temporada.'::text); end if;
  else
    raise exception 'Tipo desconocido.';
  end if;
  if exists (select 1 from public.finance_ledger where race_id = any(v_races)) then
    v_block := array_append(v_block, 'Alguna carrera ya pagó premios o tiene movimientos de dinero.'::text); end if;
  v := jsonb_build_object(
    'kind', p_kind,
    'name', coalesce(r.name, s.name, 'Temporada ' || s.number),
    'confirm', case when p_kind = 'race' then r.name else 'BORRAR TEMPORADA ' || s.number end,
    'hidden_season', case when p_kind = 'race' then (select hidden from public.seasons where id = r.season_id) else s.hidden end,
    'races', coalesce(array_length(v_races, 1), 0),
    'finished', (select count(*) from public.races where id = any(v_races) and status = 'terminada'),
    'results', (select count(*) from public.race_results where race_id = any(v_races)),
    'sims', (select count(*) from public.race_sims where race_id = any(v_races)),
    'predictions', (select count(*) from public.predictions where race_id = any(v_races)),
    'votes', (select count(*) from public.driver_of_day_votes where race_id = any(v_races)),
    'chat', (select count(*) from public.session_chat where race_id = any(v_races)),
    'news', (select count(*) from public.news where race_id = any(v_races)),
    'entries', case when p_kind = 'season' then (select count(*) from public.season_entries where season_id = s.id) else 0 end,
    'blockers', to_jsonb(v_block));
  return v;
end $$;

create or replace function public.admin_delete_race(p_race bigint, p_confirm text)
returns void language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  v := public.admin_delete_preview('race', p_race);
  if jsonb_array_length(v -> 'blockers') > 0 then raise exception 'No se puede borrar: %', (v -> 'blockers') ->> 0; end if;
  if p_confirm is distinct from v ->> 'confirm' then raise exception 'El texto de confirmación no coincide.'; end if;
  delete from public.races where id = p_race; -- en cascada: sesiones, simulaciones, resultados, prode, votos, chat
end $$;

-- Vaciar una temporada: borra todas sus carreras (no toca pilotos inscriptos, autos ni plata)
create or replace function public.admin_clear_season_races(p_season bigint, p_confirm text)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n integer; s public.seasons;
begin
  if not private.is_admin() then raise exception 'Sólo admins.'; end if;
  select * into s from public.seasons where id = p_season;
  if not found then raise exception 'No existe esa temporada.'; end if;
  if p_confirm is distinct from 'VACIAR TEMPORADA ' || s.number then raise exception 'El texto de confirmación no coincide.'; end if;
  if exists (select 1 from public.finance_ledger f join public.races r on r.id = f.race_id where r.season_id = s.id) then
    raise exception 'No se puede: alguna carrera ya pagó premios o tiene movimientos de dinero.'; end if;
  delete from public.races where season_id = s.id;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create or replace function public.admin_delete_season(p_season bigint, p_confirm text)
returns void language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  v := public.admin_delete_preview('season', p_season);
  if jsonb_array_length(v -> 'blockers') > 0 then raise exception 'No se puede borrar: %', (v -> 'blockers') ->> 0; end if;
  if p_confirm is distinct from v ->> 'confirm' then raise exception 'El texto de confirmación no coincide.'; end if;
  delete from public.seasons where id = p_season;
end $$;

revoke all on function public.admin_delete_preview(text, bigint) from public, anon;
revoke all on function public.admin_delete_race(bigint, text) from public, anon;
revoke all on function public.admin_clear_season_races(bigint, text) from public, anon;
revoke all on function public.admin_delete_season(bigint, text) from public, anon;
grant execute on function public.admin_delete_preview(text, bigint) to authenticated;
grant execute on function public.admin_delete_race(bigint, text) to authenticated;
grant execute on function public.admin_clear_season_races(bigint, text) to authenticated;
grant execute on function public.admin_delete_season(bigint, text) to authenticated;
