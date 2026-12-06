-- Circuitos versionados: cada cambio del trazado (SVG, encuadre o zonas de DRS) guarda una versión nueva.
-- Cada sesión guarda la versión con la que se corrió: editar un circuito nunca cambia resultados ni mapas pasados.
create table if not exists public.circuit_versions (
  id              bigint generated always as identity primary key,
  circuit_id      smallint not null references public.circuits (id) on delete cascade,
  version         integer not null,
  layout_path     text,
  layout_viewbox  text,
  drs_zones       jsonb not null default '[]',
  created_at      timestamptz not null default now(),
  created_by_name text,
  unique (circuit_id, version)
);
create index if not exists circuit_versions_circuit_idx on public.circuit_versions (circuit_id, version desc);
alter table public.circuit_versions enable row level security;
create policy "lectura publica" on public.circuit_versions for select to anon, authenticated using (true);
-- Sin políticas de escritura: sólo la escribe el trigger (security definer).

create or replace function private.circuit_version()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.layout_path is not distinct from old.layout_path
     and new.layout_viewbox is not distinct from old.layout_viewbox and new.drs_zones is not distinct from old.drs_zones then
    return new;
  end if;
  insert into public.circuit_versions (circuit_id, version, layout_path, layout_viewbox, drs_zones, created_by_name)
  values (new.id, coalesce((select max(version) from public.circuit_versions where circuit_id = new.id), 0) + 1,
          new.layout_path, new.layout_viewbox, coalesce(new.drs_zones, '[]'), private.actor_name());
  return new;
end $$;
drop trigger if exists circuits_version on public.circuits;
create trigger circuits_version after insert or update on public.circuits for each row execute function private.circuit_version();

-- Versión 1 de cada circuito con el trazado de hoy
insert into public.circuit_versions (circuit_id, version, layout_path, layout_viewbox, drs_zones, created_by_name)
select c.id, 1, c.layout_path, c.layout_viewbox, coalesce(c.drs_zones, '[]'), 'Inicial'
from public.circuits c where not exists (select 1 from public.circuit_versions v where v.circuit_id = c.id);

alter table public.race_sims add column if not exists circuit_version_id bigint references public.circuit_versions (id);
create index if not exists race_sims_circuit_version_idx on public.race_sims (circuit_version_id);
