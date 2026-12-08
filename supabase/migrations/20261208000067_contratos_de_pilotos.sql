-- Contratos de pilotos: cada jefe sube los de su equipo (archivo privado) y los admins los ven y los aprueban o rechazan.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('contracts', 'contracts', false, 10485760,
        array['application/pdf', 'image/png', 'image/jpeg', 'image/webp',
              'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do nothing;

create table if not exists public.driver_contracts (
  id bigint generated always as identity primary key,
  season_id smallint references public.seasons(id) on delete set null,
  team_id smallint not null references public.teams(id) on delete cascade,
  driver_id smallint references public.drivers(id) on delete set null,
  title text not null check (length(trim(title)) between 3 and 120),
  notes text check (notes is null or length(notes) <= 2000),
  starts_on date,
  ends_on date,
  file_path text not null,
  file_name text,
  status text not null default 'pendiente' check (status in ('pendiente', 'aprobado', 'rechazado')),
  review_note text,
  reviewed_by_name text,
  reviewed_at timestamptz,
  uploaded_by uuid default auth.uid() references auth.users(id) on delete set null,
  uploaded_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists driver_contracts_team on public.driver_contracts(team_id, created_at desc);
alter table public.driver_contracts enable row level security;

-- Ver: los admins todos; el jefe, los de su equipo
create policy "contratos ver" on public.driver_contracts for select to authenticated
  using ((select private.is_admin()) or (team_id = (select private.my_team()) and (select private.my_role()) in ('jefe', 'admin')));
-- Subir: sólo para el equipo propio
create policy "contratos subir" on public.driver_contracts for insert to authenticated
  with check (team_id = (select private.my_team()) and (select private.my_role()) in ('jefe', 'admin')
              and uploaded_by = (select auth.uid()) and status = 'pendiente');
-- Borrar: el jefe mientras está pendiente; los admins siempre
create policy "contratos borrar" on public.driver_contracts for delete to authenticated
  using ((select private.is_admin()) or (team_id = (select private.my_team()) and status = 'pendiente'));

-- El nombre de quien sube y la revisión los pone la base (no el navegador)
create or replace function private.contract_defaults() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  new.uploaded_by_name := private.actor_name();
  new.status := 'pendiente'; new.review_note := null; new.reviewed_by_name := null; new.reviewed_at := null;
  return new;
end $$;
create trigger driver_contracts_defaults before insert on public.driver_contracts for each row execute function private.contract_defaults();

-- Revisión de los admins
create or replace function public.review_contract(p_id bigint, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path to '' as $$
begin
  if not private.is_admin() then raise exception 'Sólo admins'; end if;
  if p_status not in ('aprobado', 'rechazado', 'pendiente') then raise exception 'Estado inválido.'; end if;
  update public.driver_contracts set status = p_status, review_note = nullif(trim(coalesce(p_note, '')), ''),
         reviewed_by_name = private.actor_name(), reviewed_at = now()
  where id = p_id;
  if not found then raise exception 'No existe ese contrato.'; end if;
end $$;
revoke all on function public.review_contract(bigint, text, text) from public, anon;
grant execute on function public.review_contract(bigint, text, text) to authenticated;

-- Archivos: carpeta = id del equipo
create policy "contratos sube su equipo" on storage.objects for insert to authenticated
  with check (bucket_id = 'contracts' and (storage.foldername(name))[1] = ((select private.my_team()))::text
              and (select private.my_role()) in ('jefe', 'admin'));
create policy "contratos ve su equipo o admin" on storage.objects for select to authenticated
  using (bucket_id = 'contracts' and ((storage.foldername(name))[1] = ((select private.my_team()))::text or (select private.is_admin())));
create policy "contratos borra su equipo o admin" on storage.objects for delete to authenticated
  using (bucket_id = 'contracts' and ((storage.foldername(name))[1] = ((select private.my_team()))::text or (select private.is_admin())));
