-- Merchandising: cada equipo (y los admins, también para la liga) arma sus productos sobre los modelos 3D
-- (remera, gorra, buzo y, cuando esté, campera): colores, logo adelante, nombre y número atrás o un diseño completo.
-- Los fans marcan "Lo quiero" y eso arma la popularidad de cada producto. No mueve plata.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('merch', 'merch', true, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

create table if not exists public.merch_items (
  id          bigint generated always as identity primary key,
  team_id     smallint references public.teams(id) on delete cascade, -- null = de la liga
  kind        text not null check (kind in ('remera', 'gorra', 'buzo', 'campera')),
  name        text not null check (length(trim(name)) between 2 and 60),
  color1      text not null default '#1b1d22' check (color1 ~ '^#[0-9a-fA-F]{6}$'),
  color2      text not null default '#ffffff' check (color2 ~ '^#[0-9a-fA-F]{6}$'),
  logo_path   text,
  back_text   text check (back_text is null or length(back_text) <= 14),
  back_number text check (back_number is null or back_number ~ '^[0-9]{1,2}$'),
  design_path text, -- diseño completo pintado sobre la plantilla (opcional)
  price       integer check (price is null or price between 0 and 1000000), -- precio de referencia, sólo para mostrar
  status      text not null default 'publicado' check (status in ('borrador', 'publicado', 'archivado')),
  want_count  integer not null default 0 check (want_count >= 0),
  created_by  uuid default auth.uid() references auth.users(id) on delete set null,
  created_by_name text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (logo_path is null or split_part(logo_path, '/', 1) = coalesce(team_id::text, 'liga')),
  check (design_path is null or split_part(design_path, '/', 1) = coalesce(team_id::text, 'liga'))
);
create index if not exists merch_items_team_idx on public.merch_items(team_id, created_at desc);

create table if not exists public.merch_wants (
  item_id    bigint not null references public.merch_items(id) on delete cascade,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (item_id, user_id)
);

alter table public.merch_items enable row level security;
alter table public.merch_wants enable row level security;

create policy "merch lectura" on public.merch_items for select to anon, authenticated
  using (status = 'publicado' or (select private.is_admin()) or (team_id = (select private.my_team()) and (select private.my_role()) = 'jefe'));
create policy "merch crea su equipo o admin" on public.merch_items for insert to authenticated
  with check ((select private.is_admin()) or (team_id = (select private.my_team()) and (select private.my_role()) = 'jefe'));
create policy "merch edita su equipo o admin" on public.merch_items for update to authenticated
  using ((select private.is_admin()) or (team_id = (select private.my_team()) and (select private.my_role()) = 'jefe'))
  with check ((select private.is_admin()) or (team_id = (select private.my_team()) and (select private.my_role()) = 'jefe'));
-- No se borran: se archivan.

create policy "merch wants lectura" on public.merch_wants for select to authenticated using (user_id = auth.uid());
create policy "merch wants marca" on public.merch_wants for insert to authenticated with check (user_id = auth.uid());
create policy "merch wants desmarca" on public.merch_wants for delete to authenticated using (user_id = auth.uid());

-- Contador de "Lo quiero" y quién/cuándo editó
create or replace function private.merch_want_count() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then update public.merch_items set want_count = want_count + 1 where id = new.item_id;
  else update public.merch_items set want_count = greatest(0, want_count - 1) where id = old.item_id; end if;
  return null;
end $$;
create trigger merch_want_count after insert or delete on public.merch_wants for each row execute function private.merch_want_count();

create or replace function private.merch_touch() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then new.created_by_name := private.actor_name(); new.want_count := 0;
  else
    -- el contador sólo lo cambia el disparador de "Lo quiero" (profundidad 2), no una edición
    if pg_trigger_depth() <= 1 then new.want_count := old.want_count; end if;
    new.created_by := old.created_by; new.created_by_name := old.created_by_name; new.team_id := old.team_id;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger merch_touch before insert or update on public.merch_items for each row execute function private.merch_touch();

create policy "merch lectura publica" on storage.objects for select to anon, authenticated using (bucket_id = 'merch');
create policy "merch sube su equipo o admin" on storage.objects for insert to authenticated
  with check (bucket_id = 'merch' and ((select private.is_admin()) or
    ((storage.foldername(name))[1] = ((select private.my_team()))::text and (select private.my_role()) = 'jefe')));
create policy "merch borra su equipo o admin" on storage.objects for delete to authenticated
  using (bucket_id = 'merch' and ((select private.is_admin()) or
    ((storage.foldername(name))[1] = ((select private.my_team()))::text and (select private.my_role()) = 'jefe')));
