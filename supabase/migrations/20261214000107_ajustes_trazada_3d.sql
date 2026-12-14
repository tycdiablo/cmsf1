-- Ajustes de la trazada 3D por circuito, editables desde la página (Laboratorio 3D, sólo admins).
-- Sirven para arreglar un circuito "roto" sin tocar el repo: apagar el modelo 3D, mover/girar/escalar el modelo,
-- correr el eje de la pista o la trazada en un tramo, y cambiar el margen de la trazada al borde.
-- El mapa 3D los lee al cargar (si la tabla no existe o está vacía, se usa lo del archivo tracks.json).
-- Para volver atrás se vacían los ajustes (data = '{}'); no se borra la fila.
create table if not exists public.track_3d_tweaks (
  slug text primary key check (slug ~ '^[a-z0-9-]{2,60}$'),
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object' and length(data::text) <= 20000),
  updated_by_name text,
  updated_at timestamptz not null default now()
);
alter table public.track_3d_tweaks enable row level security;

drop policy if exists "ajustes 3d ver" on public.track_3d_tweaks;
create policy "ajustes 3d ver" on public.track_3d_tweaks for select to anon, authenticated using (true);
drop policy if exists "ajustes 3d cargar" on public.track_3d_tweaks;
create policy "ajustes 3d cargar" on public.track_3d_tweaks for insert to authenticated with check ((select private.is_admin()));
drop policy if exists "ajustes 3d editar" on public.track_3d_tweaks;
create policy "ajustes 3d editar" on public.track_3d_tweaks for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

create or replace function private.track_3d_tweaks_stamp() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  new.updated_by_name := private.actor_name(); new.updated_at := now();
  return new;
end $$;
drop trigger if exists track_3d_tweaks_stamp on public.track_3d_tweaks;
create trigger track_3d_tweaks_stamp before insert or update on public.track_3d_tweaks for each row execute function private.track_3d_tweaks_stamp();

grant select on public.track_3d_tweaks to anon, authenticated;
grant insert, update on public.track_3d_tweaks to authenticated;
