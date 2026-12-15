-- Unidades de potencia por auto (antes se contaba por equipo en team_finances.pu_used, pero son dos autos).
-- La sanción en la grilla mira las unidades de ESE auto: la original + reparaciones aprobadas de ese piloto con ese
-- componente + mejoras de ese componente montadas en ese auto (o en los dos). No toca team_finances.
create or replace function private.pu_penalty_on_repair()
returns trigger language plpgsql security definer set search_path = '' as $$
declare st public.settings; units int;
begin
  if new.status <> 'aprobado' or old.status = 'aprobado' or new.pu_part is null or new.season_id is null or new.team_id is null then
    return null;
  end if;
  select * into st from public.settings limit 1;
  units := 1
    + (select count(*) from public.repair_reports r where r.season_id = new.season_id and r.team_id = new.team_id
         and r.pu_part = new.pu_part and r.status = 'aprobado' and r.driver_id is not distinct from new.driver_id)
    + (select count(*) from public.rd_projects p join public.rd_catalog c on c.id = p.catalog_id
         where p.season_id = new.season_id and p.team_id = new.team_id and p.installed_at is not null and c.is_pu
           and c.part = new.pu_part and (p.driver_id is null or p.driver_id = new.driver_id));
  if units > st.pu_limit and st.pu_grid_penalty > 0
     and not exists (select 1 from public.grid_penalties where reason like 'Informe #' || new.id || ':%') then
    insert into public.grid_penalties (season_id, team_id, driver_id, places, reason)
    values (new.season_id, new.team_id, new.driver_id, st.pu_grid_penalty,
            format('Informe #%s: %s n.º %s del auto (límite %s)', new.id, new.pu_part, units, st.pu_limit));
  end if;
  return null;
end $$;
revoke all on function private.pu_penalty_on_repair() from public, anon, authenticated;
