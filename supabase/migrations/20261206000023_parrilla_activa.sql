-- Parrilla de la temporada activa: los titulares activos con equipo quedan inscriptos solos.
-- Antes, cargar un piloto en Panel → Pilotos no lo inscribía en season_entries, y las tablas,
-- el prode y el Piloto del Día sólo mostraban a los 2 inscriptos a mano. Los reservas no se inscriben.

-- 1) Inscribir a los titulares que ya están cargados (idempotente, no borra nada)
insert into public.season_entries (season_id, driver_id, team_id)
select s.id, d.id, d.team_id
from public.drivers d
cross join (select id from public.seasons where status = 'activa' and not hidden order by number desc limit 1) s
where d.active and d.team_id is not null and coalesce(d.role_kind, 'titular') = 'titular'
on conflict do nothing;

-- 2) De acá en adelante: al cargar o pasar a titular un piloto con equipo, se inscribe en la temporada activa
create or replace function private.sync_season_entry()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.active and new.team_id is not null and coalesce(new.role_kind, 'titular') = 'titular' then
    insert into public.season_entries (season_id, driver_id, team_id)
    select s.id, new.id, new.team_id
    from public.seasons s where s.status = 'activa' and not s.hidden
    on conflict do nothing;
  end if;
  return new;
end $$;
create trigger drivers_season_entry after insert or update of active, team_id, role_kind on public.drivers
  for each row execute function private.sync_season_entry();
