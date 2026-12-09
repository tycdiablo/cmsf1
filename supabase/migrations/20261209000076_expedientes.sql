-- Expedientes administrativos: los carga un admin y cualquier visitante consulta los publicados.
-- Los archivos quedan en un bucket privado; la web abre una URL firmada sólo si el expediente está publicado.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('expedientes', 'expedientes', false, 20971520,
        array['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/plain',
              'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do nothing;

create sequence public.expedientes_ref_seq start 1;
create table public.expedientes (
  id               bigint generated always as identity primary key,
  reference        text not null unique default ('EXP-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.expedientes_ref_seq')::text, 4, '0')),
  title            text not null check (length(trim(title)) between 3 and 180),
  category         text not null default 'General' check (length(trim(category)) between 2 and 60),
  summary          text check (summary is null or length(summary) <= 1200),
  body             text check (body is null or length(body) <= 20000),
  season_id        smallint references public.seasons(id) on delete set null,
  team_id          smallint references public.teams(id) on delete set null,
  driver_id        smallint references public.drivers(id) on delete set null,
  race_id          smallint references public.races(id) on delete set null,
  file_path        text not null unique,
  file_name        text not null,
  file_size        bigint check (file_size is null or file_size between 0 and 20971520),
  mime_type        text,
  status           text not null default 'publicado' check (status in ('borrador', 'publicado', 'archivado')),
  created_by       uuid default auth.uid() references auth.users(id) on delete set null,
  created_by_name  text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index expedientes_public_idx on public.expedientes(status, created_at desc);
create index expedientes_team_idx on public.expedientes(team_id);
create index expedientes_driver_idx on public.expedientes(driver_id);
grant usage, select on sequence public.expedientes_ref_seq to authenticated;

alter table public.expedientes enable row level security;
create policy "expedientes publicados o admin" on public.expedientes for select to anon, authenticated
  using (status = 'publicado' or (select private.is_admin()));
create policy "expedientes admin carga" on public.expedientes for insert to authenticated
  with check ((select private.is_admin()) and created_by = (select auth.uid()));
create policy "expedientes admin edita" on public.expedientes for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
-- No hay borrado desde la web: se archiva y queda el historial.

create or replace function private.expediente_touch()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_by_name := private.actor_name();
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger expedientes_touch before insert or update on public.expedientes
for each row execute function private.expediente_touch();

create policy "expedientes admin sube" on storage.objects for insert to authenticated
  with check (bucket_id = 'expedientes' and (storage.foldername(name))[1] = 'docs' and (select private.is_admin()));
create policy "expedientes publicado o admin" on storage.objects for select to anon, authenticated
  using (bucket_id = 'expedientes' and ((select private.is_admin()) or exists (
    select 1 from public.expedientes e where e.file_path = name and e.status = 'publicado'
  )));
create policy "expedientes admin reemplaza" on storage.objects for update to authenticated
  using (bucket_id = 'expedientes' and (select private.is_admin()))
  with check (bucket_id = 'expedientes' and (select private.is_admin()));
create policy "expedientes admin limpia" on storage.objects for delete to authenticated
  using (bucket_id = 'expedientes' and (select private.is_admin()));
