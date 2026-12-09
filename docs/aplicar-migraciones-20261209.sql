-- Archivo generado por scripts/bundle-migrations.mjs — NO EDITAR A MANO.
-- Aplicar en Supabase → SQL Editor (como postgres) en este orden:
--   1) 20261209000075_sugerencias_de_pilotos.sql
--   2) 20261209000076_expedientes.sql
--   3) 20261209000077_comunidad_de_equipos.sql
-- Se puede pegar todo junto: son 3 migraciones independientes.
--
-- Generado: 2026-12-09T03:37:56.055Z
-- ─────────────────────────────────────────────────────────────
-- 20261209000075_sugerencias_de_pilotos.sql
-- ─────────────────────────────────────────────────────────────
-- Sugerencias de los pilotos a su jefe: salidas a pista/rebufo y estrategia de carrera.
-- El jefe revisa y, al aprobar, se reutilizan exactamente las mismas funciones que guardan sus propias decisiones.
create table public.driver_suggestions (
  id               bigint generated always as identity primary key,
  race_id          smallint not null references public.races(id) on delete cascade,
  session          text not null,
  driver_id        smallint not null references public.drivers(id) on delete cascade,
  team_id          smallint not null references public.teams(id) on delete cascade,
  kind             text not null check (kind in ('plan', 'estrategia')),
  payload          jsonb not null default '{}'::jsonb,
  note             text check (note is null or length(note) <= 1500),
  status           text not null default 'pendiente' check (status in ('pendiente', 'aprobada', 'rechazada', 'retirada')),
  review_note      text check (review_note is null or length(review_note) <= 1500),
  created_by       uuid default auth.uid() references auth.users(id) on delete set null,
  created_by_name  text not null,
  reviewed_by      uuid references auth.users(id) on delete set null,
  reviewed_by_name text,
  reviewed_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (
    (kind = 'plan' and session in ('practica1', 'practica2', 'practica3', 'practica4', 'practica5', 'clasificacion', 'clasificacion_sprint'))
    or (kind = 'estrategia' and session in ('carrera', 'sprint'))
  )
);
-- Una sola propuesta abierta por sesión y piloto. El historial de revisadas queda guardado.
create unique index driver_suggestions_pending_unique on public.driver_suggestions(race_id, session, driver_id, kind) where status = 'pendiente';
create index driver_suggestions_team_idx on public.driver_suggestions(team_id, status, updated_at desc);
create index driver_suggestions_author_idx on public.driver_suggestions(created_by, updated_at desc);

alter table public.driver_suggestions enable row level security;
create policy "sugerencias piloto propio y jefe" on public.driver_suggestions for select to authenticated
  using (created_by = (select auth.uid())
         or (team_id = (select private.my_team()) and (select private.my_role()) in ('jefe', 'admin')));

-- Equipo del piloto en la temporada activa. La asignación de season_entries tiene prioridad sobre drivers.team_id.
create or replace function private.my_driver_context()
returns table(driver_id smallint, team_id smallint, season_id smallint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select private.my_role()) <> 'piloto' then
    raise exception 'Sólo una cuenta de piloto puede hacer una sugerencia.';
  end if;
  return query
    select p.driver_id, coalesce(e.team_id, d.team_id), s.id
    from public.profiles p
    join public.drivers d on d.id = p.driver_id
    cross join public.seasons s
    left join public.season_entries e on e.driver_id = p.driver_id and e.season_id = s.id
    where p.id = (select auth.uid()) and s.status = 'activa'
    limit 1;
end $$;
revoke all on function private.my_driver_context() from public, anon, authenticated;

create or replace function public.suggest_to_boss(
  p_race smallint, p_session text, p_kind text, p_payload jsonb, p_note text default null
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  ctx record;
  r public.races;
  clean jsonb;
  mode text;
  item jsonb;
  runs jsonb := '[]'::jsonb;
  stops jsonb := '[]'::jsonb;
  n integer := 0;
  last_pct numeric := 0;
  tow_text text;
  tow smallint;
  tow_seg smallint;
  v_id bigint;
begin
  select * into ctx from private.my_driver_context();
  if ctx.driver_id is null or ctx.team_id is null or ctx.season_id is null then
    raise exception 'Tu cuenta de piloto no tiene un equipo en la temporada activa.';
  end if;
  select * into r from public.races where id = p_race;
  if r.id is null or r.season_id <> ctx.season_id then raise exception 'Esa carrera no es de la temporada activa.'; end if;
  if p_kind not in ('plan', 'estrategia') then raise exception 'Tipo de sugerencia inválido.'; end if;
  if length(coalesce(p_note, '')) > 1500 then raise exception 'El comentario puede tener hasta 1500 caracteres.'; end if;

  if p_kind = 'plan' then
    if p_session not in ('practica1', 'practica2', 'practica3', 'practica4', 'practica5', 'clasificacion', 'clasificacion_sprint') then
      raise exception 'Esa sesión no admite un plan.';
    end if;
    if not exists (select 1 from public.race_sessions rs where rs.race_id = p_race and rs.session::text = p_session) then
      raise exception 'Esa sesión todavía no está cargada en el calendario.';
    end if;
    if exists (select 1 from public.race_sessions rs where rs.race_id = p_race and rs.session::text = p_session and rs.starts_at <= now()) then
      raise exception 'La sesión ya empezó: el plan quedó cerrado.';
    end if;
    mode := coalesce(p_payload ->> 'mode', 'auto');
    if mode not in ('auto', 'manual') then raise exception 'Modo de plan inválido.'; end if;
    if mode = 'manual' then
      for item in select value from jsonb_array_elements(coalesce(p_payload -> 'runs', '[]'::jsonb)) loop
        n := n + 1;
        if n > 6 then raise exception 'Podés sugerir hasta 6 salidas.'; end if;
        runs := runs || jsonb_build_array(jsonb_build_object(
          'seg', least(3, greatest(1, coalesce((item ->> 'seg')::integer, 1))),
          'at', round(least(1, greatest(0, coalesce((item ->> 'at')::numeric, 0.5))), 3),
          'laps', least(8, greatest(1, coalesce((item ->> 'laps')::integer, 3))),
          'tyre', case when item ->> 'tyre' in ('S', 'M', 'H') then item ->> 'tyre' else 'S' end
        ));
      end loop;
    end if;

    tow_text := nullif(p_payload ->> 'tow_for', '');
    if tow_text is not null then
      if tow_text !~ '^[0-9]+$' then raise exception 'Piloto de rebufo inválido.'; end if;
      tow := tow_text::smallint;
      if p_session not like 'clasificacion%' then raise exception 'El rebufo es sólo para la clasificación.'; end if;
      if tow = ctx.driver_id or not exists (
        select 1 from public.season_entries se where se.season_id = ctx.season_id and se.team_id = ctx.team_id and se.driver_id = tow
      ) then raise exception 'El rebufo se le da a un compañero de tu equipo.'; end if;
      tow_seg := least(3, greatest(1, coalesce((p_payload ->> 'tow_seg')::smallint, 3)));
    end if;
    clean := jsonb_build_object('mode', mode, 'runs', runs, 'tow_for', tow, 'tow_seg', case when tow is null then null else tow_seg end);
  else
    if p_session not in ('carrera', 'sprint') then raise exception 'La estrategia es para carrera o sprint.'; end if;
    if private.strategy_locked(p_race) then raise exception 'La carrera ya está armada: la estrategia quedó fija.'; end if;
    mode := coalesce(p_payload ->> 'mode', 'custom');
    if mode not in ('auto', 'custom') then raise exception 'Modo de estrategia inválido.'; end if;
    if mode = 'auto' then
      clean := jsonb_build_object('mode', 'auto');
    else
      if coalesce(p_payload ->> 'start', '') not in ('S', 'M', 'H') then raise exception 'Neumático de largada inválido.'; end if;
      if coalesce(p_payload ->> 'start_set', 'new') not in ('new', 'used') then raise exception 'Juego de largada inválido.'; end if;
      for item in select value from jsonb_array_elements(coalesce(p_payload -> 'stops', '[]'::jsonb)) loop
        n := n + 1;
        if n > 3 then raise exception 'Máximo 3 paradas.'; end if;
        if item ->> 'tyre' not in ('S', 'M', 'H') then raise exception 'Neumático inválido.'; end if;
        if coalesce(item ->> 'set', 'new') not in ('new', 'used') then raise exception 'Juego inválido en una parada.'; end if;
        if (item ->> 'pct')::numeric <= last_pct + 0.05 or (item ->> 'pct')::numeric > 0.92 then
          raise exception 'Las paradas tienen que ir en orden y dentro de la carrera.';
        end if;
        last_pct := (item ->> 'pct')::numeric;
        stops := stops || jsonb_build_array(jsonb_build_object(
          'pct', round(last_pct, 3), 'tyre', item ->> 'tyre', 'set', coalesce(item ->> 'set', 'new')
        ));
      end loop;
      if n = 0 then raise exception 'Agregá al menos una parada o pedí la estrategia automática.'; end if;
      clean := jsonb_build_object('mode', 'custom', 'start', p_payload ->> 'start',
        'start_set', coalesce(p_payload ->> 'start_set', 'new'), 'stops', stops);
    end if;
  end if;

  insert into public.driver_suggestions(race_id, session, driver_id, team_id, kind, payload, note, created_by, created_by_name)
  values (p_race, p_session, ctx.driver_id, ctx.team_id, p_kind, clean, nullif(trim(coalesce(p_note, '')), ''), auth.uid(), private.actor_name())
  on conflict (race_id, session, driver_id, kind) where status = 'pendiente'
  do update set payload = excluded.payload, note = excluded.note,
    created_by = excluded.created_by, created_by_name = excluded.created_by_name, updated_at = now()
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.withdraw_driver_suggestion(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.driver_suggestions
  set status = 'retirada', updated_at = now(), reviewed_at = null, reviewed_by = null, reviewed_by_name = null, review_note = null
  where id = p_id and created_by = (select auth.uid()) and status = 'pendiente';
  if not found then raise exception 'No hay una sugerencia pendiente tuya para retirar.'; end if;
end $$;

create or replace function public.review_driver_suggestion(p_id bigint, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me record;
  s public.driver_suggestions;
  admin boolean;
begin
  if p_approve is null then raise exception 'Tenés que aprobar o rechazar la sugerencia.'; end if;
  if length(coalesce(p_note, '')) > 1500 then raise exception 'La respuesta puede tener hasta 1500 caracteres.'; end if;
  admin := (select private.is_admin());
  if admin then
    select * into s from public.driver_suggestions where id = p_id for update;
  else
    select * into me from private.my_team_season();
    select * into s from public.driver_suggestions where id = p_id and team_id = me.team_id for update;
  end if;
  if s.id is null then raise exception 'Esa sugerencia no es de tu equipo.'; end if;
  if s.status <> 'pendiente' then raise exception 'La sugerencia ya fue revisada o retirada.'; end if;

  if p_approve then
    if s.kind = 'plan' then
      perform public.save_session_plan(s.race_id, s.session, s.driver_id, s.payload ->> 'mode',
        coalesce(s.payload -> 'runs', '[]'::jsonb), nullif(s.payload ->> 'tow_for', '')::smallint,
        nullif(s.payload ->> 'tow_seg', '')::smallint);
    elsif s.payload ->> 'mode' = 'auto' then
      perform public.set_strategy(s.race_id, s.driver_id, 'auto');
    else
      perform public.set_custom_strategy(s.race_id, s.driver_id, s.payload ->> 'start',
        coalesce(s.payload -> 'stops', '[]'::jsonb), coalesce(s.payload ->> 'start_set', 'new'));
    end if;
  end if;

  update public.driver_suggestions
  set status = case when p_approve then 'aprobada' else 'rechazada' end,
      review_note = nullif(trim(coalesce(p_note, '')), ''), reviewed_by = auth.uid(),
      reviewed_by_name = private.actor_name(), reviewed_at = now(), updated_at = now()
  where id = s.id;
end $$;

revoke all on function public.suggest_to_boss(smallint, text, text, jsonb, text),
  public.withdraw_driver_suggestion(bigint), public.review_driver_suggestion(bigint, boolean, text) from public, anon;
grant execute on function public.suggest_to_boss(smallint, text, text, jsonb, text),
  public.withdraw_driver_suggestion(bigint), public.review_driver_suggestion(bigint, boolean, text) to authenticated;
;

-- ─────────────────────────────────────────────────────────────
-- 20261209000076_expedientes.sql
-- ─────────────────────────────────────────────────────────────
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
;

-- ─────────────────────────────────────────────────────────────
-- 20261209000077_comunidad_de_equipos.sql
-- ─────────────────────────────────────────────────────────────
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
