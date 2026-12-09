-- Comunidad de equipos: posteos con texto/foto/video, me gusta, comentarios y favoritos.
-- Los jefes publican en nombre de su equipo; cualquier usuario registrado puede participar.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('social-media', 'social-media', true, 52428800,
        array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'video/quicktime'])
on conflict (id) do nothing;

create table public.social_posts (
  id            bigint generated always as identity primary key,
  team_id       smallint not null references public.teams(id) on delete cascade,
  author_id     uuid default auth.uid() references auth.users(id) on delete set null,
  author_name   text not null,
  body          text check (body is null or length(body) <= 3000),
  media_path    text,
  media_kind    text check (media_kind is null or media_kind in ('image', 'video')),
  like_count    integer not null default 0 check (like_count >= 0),
  comment_count integer not null default 0 check (comment_count >= 0),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (length(trim(coalesce(body, ''))) > 0 or media_path is not null),
  check ((media_path is null and media_kind is null) or (media_path is not null and media_kind is not null)),
  check (media_path is null or split_part(media_path, '/', 1) = team_id::text)
);
create index social_posts_feed_idx on public.social_posts(created_at desc, id desc);
create index social_posts_team_idx on public.social_posts(team_id, created_at desc);
create index social_posts_author_idx on public.social_posts(author_id);

create table public.social_post_likes (
  post_id    bigint not null references public.social_posts(id) on delete cascade,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index social_post_likes_user_idx on public.social_post_likes(user_id, created_at desc);

create table public.social_comments (
  id          bigint generated always as identity primary key,
  post_id     bigint not null references public.social_posts(id) on delete cascade,
  user_id     uuid default auth.uid() references auth.users(id) on delete set null,
  author_name text not null,
  team_id     smallint references public.teams(id) on delete set null,
  body        text not null check (length(trim(body)) between 1 and 1000),
  created_at  timestamptz not null default now()
);
create index social_comments_post_idx on public.social_comments(post_id, created_at, id);
create index social_comments_user_idx on public.social_comments(user_id, created_at desc);

create table public.social_favorites (
  post_id    bigint not null references public.social_posts(id) on delete cascade,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index social_favorites_user_idx on public.social_favorites(user_id, created_at desc);

-- Quién publica y qué puede editar: el navegador nunca puede inventar autor ni tocar los contadores.
create or replace function private.social_post_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.author_id := auth.uid();
    new.author_name := private.actor_name();
    new.like_count := 0;
    new.comment_count := 0;
    new.updated_at := now();
    return new;
  end if;
  -- Las actualizaciones de contadores vienen de los triggers de likes/comentarios (profundidad 2).
  if pg_trigger_depth() = 1 then
    if new.team_id is distinct from old.team_id or new.author_id is distinct from old.author_id
       or new.author_name is distinct from old.author_name or new.created_at is distinct from old.created_at
       or new.like_count is distinct from old.like_count or new.comment_count is distinct from old.comment_count then
      raise exception 'No se puede cambiar el autor, el equipo ni los contadores del posteo.';
    end if;
    new.updated_at := now();
  end if;
  return new;
end $$;
create trigger social_posts_guard before insert or update on public.social_posts
for each row execute function private.social_post_guard();

create or replace function private.social_comment_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.user_id := auth.uid();
  new.author_name := private.actor_name();
  new.team_id := private.my_team();
  new.body := trim(new.body);
  if (select count(*) from public.social_comments c
      where c.user_id = (select auth.uid()) and c.created_at > now() - interval '1 minute') >= 20 then
    raise exception 'Estás comentando muy seguido. Esperá un minuto y probá de nuevo.';
  end if;
  return new;
end $$;
create trigger social_comments_guard before insert on public.social_comments
for each row execute function private.social_comment_guard();

create or replace function private.social_count()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'social_post_likes' then
    if tg_op = 'INSERT' then
      update public.social_posts set like_count = like_count + 1 where id = new.post_id;
    elsif tg_op = 'DELETE' then
      update public.social_posts set like_count = greatest(0, like_count - 1) where id = old.post_id;
    end if;
  elsif tg_table_name = 'social_comments' then
    if tg_op = 'INSERT' then
      update public.social_posts set comment_count = comment_count + 1 where id = new.post_id;
    elsif tg_op = 'DELETE' then
      update public.social_posts set comment_count = greatest(0, comment_count - 1) where id = old.post_id;
    end if;
  end if;
  return coalesce(new, old);
end $$;
create trigger social_likes_count after insert or delete on public.social_post_likes
for each row execute function private.social_count();
create trigger social_comments_count after insert or delete on public.social_comments
for each row execute function private.social_count();

alter table public.social_posts enable row level security;
alter table public.social_post_likes enable row level security;
alter table public.social_comments enable row level security;
alter table public.social_favorites enable row level security;

create policy "social posteos publicos" on public.social_posts for select to anon, authenticated using (true);
create policy "social publica su equipo" on public.social_posts for insert to authenticated
  with check ((select private.is_admin()) or (team_id = (select private.my_team()) and (select private.my_role()) = 'jefe'));
create policy "social edita su equipo o admin" on public.social_posts for update to authenticated
  using ((select private.is_admin()) or (team_id = (select private.my_team()) and (select private.my_role()) = 'jefe'))
  with check ((select private.is_admin()) or (team_id = (select private.my_team()) and (select private.my_role()) = 'jefe'));
create policy "social borra su equipo o admin" on public.social_posts for delete to authenticated
  using ((select private.is_admin()) or (team_id = (select private.my_team()) and (select private.my_role()) = 'jefe'));

create policy "social ve sus likes" on public.social_post_likes for select to authenticated
  using (user_id = (select auth.uid()));
create policy "social like propio" on public.social_post_likes for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "social quita su like" on public.social_post_likes for delete to authenticated
  using (user_id = (select auth.uid()));

create policy "social comentarios publicos" on public.social_comments for select to anon, authenticated using (true);
create policy "social comenta con sesion" on public.social_comments for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "social borra su comentario o admin" on public.social_comments for delete to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()));

create policy "social ve sus favoritos" on public.social_favorites for select to authenticated
  using (user_id = (select auth.uid()));
create policy "social guarda favorito" on public.social_favorites for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "social quita su favorito" on public.social_favorites for delete to authenticated
  using (user_id = (select auth.uid()));

-- Multimedia: lectura pública; cada jefe sube dentro de la carpeta numérica de su equipo.
create policy "social media lectura publica" on storage.objects for select to anon, authenticated
  using (bucket_id = 'social-media');
create policy "social media sube su equipo" on storage.objects for insert to authenticated
  with check (bucket_id = 'social-media' and ((select private.is_admin()) or
    ((storage.foldername(name))[1] = ((select private.my_team()))::text and (select private.my_role()) = 'jefe')));
create policy "social media edita su equipo o admin" on storage.objects for update to authenticated
  using (bucket_id = 'social-media' and ((select private.is_admin()) or
    ((storage.foldername(name))[1] = ((select private.my_team()))::text and (select private.my_role()) = 'jefe')))
  with check (bucket_id = 'social-media' and ((select private.is_admin()) or
    ((storage.foldername(name))[1] = ((select private.my_team()))::text and (select private.my_role()) = 'jefe')));
create policy "social media borra su equipo o admin" on storage.objects for delete to authenticated
  using (bucket_id = 'social-media' and ((select private.is_admin()) or
    ((storage.foldername(name))[1] = ((select private.my_team()))::text and (select private.my_role()) = 'jefe')));
