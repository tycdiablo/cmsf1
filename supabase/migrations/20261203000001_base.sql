-- CM'S F1 · Esquema base (etapa 1)
-- Tablas de contenido, perfiles e invitaciones, auditoría pública,
-- ajustes de puntos con doble aprobación, vistas de campeonato y storage.

create extension if not exists pgcrypto with schema extensions;

-- ─────────────────────────────────────────────────────────────
-- Esquema privado para helpers que no deben exponerse por la API
-- ─────────────────────────────────────────────────────────────
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────────
-- Tipos
-- ─────────────────────────────────────────────────────────────
create type public.user_role as enum ('fan', 'piloto', 'jefe', 'admin');
create type public.race_status as enum ('programada', 'en_vivo', 'terminada', 'cancelada');
create type public.session_kind as enum ('carrera', 'sprint');
create type public.result_status as enum ('fin', 'dnf', 'dns', 'dsq');
create type public.season_status as enum ('historica', 'activa', 'futura');
create type public.news_status as enum ('borrador', 'pendiente', 'publicada', 'descartada');
create type public.adjustment_status as enum ('pendiente', 'aprobado', 'rechazado');
create type public.circuit_kind as enum ('velocidad', 'mixto', 'lento');

-- ─────────────────────────────────────────────────────────────
-- Temporadas y reglamento
-- ─────────────────────────────────────────────────────────────
create table public.seasons (
  id            smallint generated always as identity primary key,
  number        smallint not null unique,
  name          text not null,
  year          smallint,
  status        public.season_status not null default 'futura',
  source        text not null default 'cmsf1' check (source in ('cmsf1', 'fgc')),
  points_race   smallint[] not null default '{25,18,15,12,10,8,6,4,2,1}',
  points_sprint smallint[] not null default '{8,7,6,5,4,3,2,1}',
  fastest_lap_point boolean not null default true,
  fastest_lap_max_pos smallint not null default 10,
  notes         text,
  created_at    timestamptz not null default now()
);
create unique index seasons_one_active on public.seasons ((true)) where status = 'activa';

create table public.settings (
  id                  boolean primary key default true check (id),
  parc_ferme_hours    smallint not null default 24 check (parc_ferme_hours between 0 and 168),
  race_distance_pct   smallint not null default 28 check (race_distance_pct between 5 and 100),
  live_minutes        smallint not null default 22 check (live_minutes between 5 and 120),
  budget_cap          bigint   not null default 140000000,
  summary_every_laps  smallint not null default 5 check (summary_every_laps between 1 and 50),
  updated_at          timestamptz not null default now()
);
insert into public.settings default values;

-- ─────────────────────────────────────────────────────────────
-- Equipos, pilotos, perfiles
-- ─────────────────────────────────────────────────────────────
create table public.teams (
  id              smallint generated always as identity primary key,
  slug            text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name            text not null,
  full_name       text,
  principal_name  text,
  color_primary   text not null default '#888888' check (color_primary ~ '^#[0-9A-Fa-f]{6}$'),
  color_secondary text not null default '#333333' check (color_secondary ~ '^#[0-9A-Fa-f]{6}$'),
  logo_url        text,
  base            text,
  founded         text,
  history         text,
  livery_url      text,
  suit_url        text,
  sponsor_title   text,
  active          boolean not null default true,
  created_at      timestamptz not null default now()
);

create table public.drivers (
  id           smallint generated always as identity primary key,
  slug         text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name         text not null,
  number       smallint check (number between 0 and 99),
  code         text check (code ~ '^[A-Z]{3}$'),
  nationality  text,
  team_id      smallint references public.teams (id) on delete set null,
  rating       smallint not null default 70 check (rating between 1 and 100),
  photo_url    text,
  helmet_url   text,
  bio          text,
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);
create index drivers_team_idx on public.drivers (team_id);
create unique index drivers_active_number on public.drivers (number) where active and number is not null;

create table public.driver_rating_history (
  id          bigint generated always as identity primary key,
  driver_id   smallint not null references public.drivers (id) on delete cascade,
  old_rating  smallint,
  new_rating  smallint not null,
  changed_by  uuid,
  changed_by_name text,
  changed_at  timestamptz not null default now()
);
create index driver_rating_history_driver_idx on public.driver_rating_history (driver_id, changed_at desc);

-- Qué piloto corrió para qué equipo en cada temporada
create table public.season_entries (
  season_id smallint not null references public.seasons (id) on delete cascade,
  driver_id smallint not null references public.drivers (id) on delete cascade,
  team_id   smallint not null references public.teams (id) on delete cascade,
  primary key (season_id, driver_id, team_id)
);
create index season_entries_team_idx on public.season_entries (team_id);
create index season_entries_driver_idx on public.season_entries (driver_id);

create table public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  display_name  text not null default 'Fan',
  role          public.user_role not null default 'fan',
  team_id       smallint references public.teams (id) on delete set null,
  driver_id     smallint references public.drivers (id) on delete set null,
  created_at    timestamptz not null default now()
);
create index profiles_team_idx on public.profiles (team_id);
create index profiles_driver_idx on public.profiles (driver_id);

create table public.invites (
  code          text primary key check (length(code) >= 8),
  role          public.user_role not null,
  team_id       smallint references public.teams (id) on delete cascade,
  driver_id     smallint references public.drivers (id) on delete cascade,
  display_name  text not null,
  note          text,
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null default now() + interval '30 days',
  used_by       uuid references auth.users (id) on delete set null,
  used_at       timestamptz,
  check (role <> 'fan'),
  check (role <> 'jefe' or team_id is not null),
  check (role <> 'piloto' or driver_id is not null)
);
create index invites_team_idx on public.invites (team_id);
create index invites_driver_idx on public.invites (driver_id);
create index invites_created_by_idx on public.invites (created_by);
create index invites_used_by_idx on public.invites (used_by);

-- ─────────────────────────────────────────────────────────────
-- Circuitos, carreras, resultados
-- ─────────────────────────────────────────────────────────────
create table public.circuits (
  id            smallint generated always as identity primary key,
  slug          text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name          text not null,
  country       text,
  city          text,
  length_km     numeric(5,3),
  laps          smallint,
  kind          public.circuit_kind not null default 'mixto',
  overtaking    smallint not null default 50 check (overtaking between 0 and 100),
  base_lap_s    numeric(6,3),
  layout_path   text,
  layout_viewbox text,
  drs_zones     jsonb not null default '[]',
  corners       jsonb not null default '[]',
  pit           jsonb,
  created_at    timestamptz not null default now()
);

create table public.races (
  id            smallint generated always as identity primary key,
  season_id     smallint not null references public.seasons (id) on delete cascade,
  round         smallint not null,
  name          text not null,
  circuit_id    smallint references public.circuits (id) on delete set null,
  starts_at     timestamptz,
  sprint_at     timestamptz,
  laps          smallint,
  sprint        boolean not null default false,
  status        public.race_status not null default 'programada',
  pole_driver_id smallint references public.drivers (id) on delete set null,
  notes         text,
  unique (season_id, round)
);
create index races_circuit_idx on public.races (circuit_id);
create index races_pole_idx on public.races (pole_driver_id);
create index races_starts_idx on public.races (starts_at);

create table public.race_results (
  id            bigint generated always as identity primary key,
  race_id       smallint not null references public.races (id) on delete cascade,
  session       public.session_kind not null default 'carrera',
  driver_id     smallint not null references public.drivers (id) on delete cascade,
  team_id       smallint references public.teams (id) on delete set null,
  position      smallint check (position > 0),
  status        public.result_status not null default 'fin',
  grid          smallint,
  fastest_lap   boolean not null default false,
  points        numeric(6,1) not null default 0,
  time_text     text,
  unique (race_id, session, driver_id),
  check (status <> 'fin' or position is not null)
);
create index race_results_driver_idx on public.race_results (driver_id);
create index race_results_team_idx on public.race_results (team_id);

-- Totales oficiales de temporadas importadas (FGC). Las tablas históricas
-- muestran estos valores tal cual figuraban en la app, aunque el recálculo
-- carrera por carrera dé distinto (se muestran los dos).
create table public.historic_standings (
  season_id smallint not null references public.seasons (id) on delete cascade,
  driver_id smallint not null references public.drivers (id) on delete cascade,
  points    numeric(6,1) not null,
  primary key (season_id, driver_id)
);
create index historic_standings_driver_idx on public.historic_standings (driver_id);

-- ─────────────────────────────────────────────────────────────
-- Ajustes de puntos (doble aprobación)
-- ─────────────────────────────────────────────────────────────
create table public.points_adjustments (
  id            bigint generated always as identity primary key,
  season_id     smallint not null references public.seasons (id) on delete cascade,
  race_id       smallint references public.races (id) on delete set null,
  driver_id     smallint references public.drivers (id) on delete cascade,
  team_id       smallint references public.teams (id) on delete cascade,
  delta         numeric(6,1) not null check (delta <> 0),
  reason        text not null check (length(trim(reason)) >= 10),
  status        public.adjustment_status not null default 'pendiente',
  proposed_by   uuid not null references auth.users (id),
  proposed_by_name text not null,
  proposed_at   timestamptz not null default now(),
  reviewed_by   uuid references auth.users (id),
  reviewed_by_name text,
  reviewed_at   timestamptz,
  review_note   text,
  check (num_nonnulls(driver_id, team_id) = 1)
);
create index points_adjustments_season_idx on public.points_adjustments (season_id, status);
create index points_adjustments_race_idx on public.points_adjustments (race_id);
create index points_adjustments_driver_idx on public.points_adjustments (driver_id);
create index points_adjustments_team_idx on public.points_adjustments (team_id);
create index points_adjustments_proposed_by_idx on public.points_adjustments (proposed_by);
create index points_adjustments_reviewed_by_idx on public.points_adjustments (reviewed_by);

-- ─────────────────────────────────────────────────────────────
-- Noticias, sponsors, fotos
-- ─────────────────────────────────────────────────────────────
create table public.news (
  id            bigint generated always as identity primary key,
  slug          text not null unique check (slug ~ '^[a-z0-9-]+$'),
  title         text not null,
  dek           text,
  body          text not null default '',
  image_url     text,
  team_id       smallint references public.teams (id) on delete set null,
  race_id       smallint references public.races (id) on delete set null,
  status        public.news_status not null default 'borrador',
  ai_generated  boolean not null default false,
  publish_at    timestamptz,
  published_at  timestamptz,
  author_id     uuid references auth.users (id) on delete set null,
  author_name   text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index news_public_idx on public.news (status, published_at desc);
create index news_team_idx on public.news (team_id);
create index news_race_idx on public.news (race_id);
create index news_author_idx on public.news (author_id);

create table public.sponsors (
  id        smallint generated always as identity primary key,
  team_id   smallint not null references public.teams (id) on delete cascade,
  name      text not null,
  logo_url  text,
  url       text,
  sort      smallint not null default 0
);
create index sponsors_team_idx on public.sponsors (team_id, sort);

create table public.team_photos (
  id        bigint generated always as identity primary key,
  team_id   smallint not null references public.teams (id) on delete cascade,
  url       text not null,
  caption   text,
  sort      smallint not null default 0
);
create index team_photos_team_idx on public.team_photos (team_id, sort);

-- ─────────────────────────────────────────────────────────────
-- Registro de cambios (solo triggers escriben)
-- ─────────────────────────────────────────────────────────────
create table public.audit_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  actor_id    uuid,
  actor_name  text not null,
  table_name  text not null,
  row_id      text,
  action      text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  old_data    jsonb,
  new_data    jsonb
);
create index audit_log_at_idx on public.audit_log (at desc);
create index audit_log_table_idx on public.audit_log (table_name, at desc);

-- ─────────────────────────────────────────────────────────────
-- Helpers de rol (privados, security definer para no recursar en RLS)
-- ─────────────────────────────────────────────────────────────
create or replace function private.my_role()
returns public.user_role
language sql stable security definer set search_path = ''
as $$ select coalesce((select role from public.profiles where id = auth.uid()), 'fan'::public.user_role) $$;

create or replace function private.is_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') $$;

create or replace function private.my_team()
returns smallint
language sql stable security definer set search_path = ''
as $$ select team_id from public.profiles where id = auth.uid() $$;

create or replace function private.actor_name()
returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select display_name from public.profiles where id = auth.uid()),
    case when auth.uid() is null then 'Sistema' else 'Usuario ' || left(auth.uid()::text, 8) end)
$$;

grant usage on schema private to anon, authenticated;
grant execute on function private.my_role(), private.is_admin(), private.my_team(), private.actor_name() to anon, authenticated;

-- Para que el frontend sepa el rol sin leer tablas ajenas
create or replace function public.me()
returns table (id uuid, display_name text, role public.user_role, team_id smallint, driver_id smallint)
language sql stable security definer set search_path = ''
as $$ select p.id, p.display_name, p.role, p.team_id, p.driver_id from public.profiles p where p.id = auth.uid() $$;
revoke execute on function public.me() from public, anon;
grant execute on function public.me() to authenticated;

-- ─────────────────────────────────────────────────────────────
-- Trigger de auditoría
-- ─────────────────────────────────────────────────────────────
create or replace function private.audit()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
begin
  if tg_op = 'UPDATE' and v_old = v_new then
    return new;
  end if;
  if tg_table_name = 'invites' then  -- nunca exponer el código de invitación
    v_old := v_old - 'code';
    v_new := v_new - 'code';
  end if;
  insert into public.audit_log (actor_id, actor_name, table_name, row_id, action, old_data, new_data)
  values (auth.uid(), private.actor_name(), tg_table_name,
          coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'display_name', v_old ->> 'display_name'),
          tg_op, v_old, v_new);
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['seasons','settings','teams','drivers','season_entries','profiles','circuits',
                           'races','race_results','historic_standings','points_adjustments','news',
                           'sponsors','team_photos','invites']
  loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$I
                    for each row execute function private.audit()', t);
  end loop;
end $$;

-- Historial de valoraciones
create or replace function private.track_rating()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.rating is distinct from old.rating then
    insert into public.driver_rating_history (driver_id, old_rating, new_rating, changed_by, changed_by_name)
    values (new.id, case when tg_op = 'UPDATE' then old.rating end, new.rating, auth.uid(), private.actor_name());
  end if;
  return new;
end $$;
create trigger drivers_rating_history after insert or update of rating on public.drivers
  for each row execute function private.track_rating();

-- Perfiles: nadie cambia su propio rol/equipo; sólo admins (y queda auditado)
create or replace function private.guard_profile()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (new.role, new.team_id, new.driver_id) is distinct from (old.role, old.team_id, old.driver_id)
     and auth.uid() is not null and not private.is_admin() then
    raise exception 'Sólo un admin puede cambiar rol, equipo o piloto';
  end if;
  if new.role = 'admin' and old.role <> 'admin' and auth.uid() is not null then
    raise exception 'El rol admin sólo se otorga con invitación';
  end if;
  return new;
end $$;
create trigger profiles_guard before update on public.profiles
  for each row execute function private.guard_profile();

-- Noticias: updated_at y published_at
create or replace function private.news_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if new.status = 'publicada' and (tg_op = 'INSERT' or old.status <> 'publicada') then
    new.published_at := coalesce(new.publish_at, now());
  end if;
  return new;
end $$;
create trigger news_touch before insert or update on public.news
  for each row execute function private.news_touch();

-- Puntos de un resultado según el reglamento de su temporada
create or replace function private.result_points()
returns trigger language plpgsql security definer set search_path = '' as $$
declare s public.seasons;
begin
  select se.* into s from public.seasons se join public.races r on r.season_id = se.id where r.id = new.race_id;
  new.points := 0;
  if new.status = 'fin' and new.position is not null then
    if new.session = 'carrera' and new.position <= coalesce(array_length(s.points_race, 1), 0) then
      new.points := s.points_race[new.position];
    elsif new.session = 'sprint' and new.position <= coalesce(array_length(s.points_sprint, 1), 0) then
      new.points := s.points_sprint[new.position];
    end if;
    if new.session = 'carrera' and new.fastest_lap and s.fastest_lap_point
       and new.position <= s.fastest_lap_max_pos then
      new.points := new.points + 1;
    end if;
  end if;
  return new;
end $$;
create trigger race_results_points before insert or update on public.race_results
  for each row execute function private.result_points();

-- ─────────────────────────────────────────────────────────────
-- Registro por invitación
-- ─────────────────────────────────────────────────────────────
create or replace function private.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_code text := nullif(upper(trim(new.raw_user_meta_data ->> 'invite_code')), '');
  v_inv  public.invites;
  v_name text := coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1));
begin
  if v_code is not null then
    select * into v_inv from public.invites
     where code = v_code and used_at is null and expires_at > now()
     for update;
  end if;

  if v_inv.code is not null then
    insert into public.profiles (id, display_name, role, team_id, driver_id)
    values (new.id, v_inv.display_name, v_inv.role, v_inv.team_id, v_inv.driver_id);
    update public.invites set used_by = new.id, used_at = now() where code = v_inv.code;
  else
    insert into public.profiles (id, display_name) values (new.id, left(v_name, 40));
  end if;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

-- Admin: crear invitación con código aleatorio
create or replace function public.create_invite(
  p_role public.user_role, p_display_name text,
  p_team_id smallint default null, p_driver_id smallint default null, p_note text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_code text;
begin
  if not private.is_admin() then raise exception 'Sólo admins'; end if;
  if p_role = 'admin' then raise exception 'Las invitaciones de admin no se generan desde la web'; end if;
  v_code := upper(substr(translate(encode(extensions.gen_random_bytes(12), 'base64'), '+/=0O1Il', ''), 1, 10));
  insert into public.invites (code, role, team_id, driver_id, display_name, note, created_by)
  values (v_code, p_role, p_team_id, p_driver_id, p_display_name, p_note, auth.uid());
  return v_code;
end $$;
revoke execute on function public.create_invite from public, anon;
grant execute on function public.create_invite to authenticated;

-- Usuario: cambiar su nombre visible
create or replace function public.set_display_name(p_name text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sin sesión'; end if;
  if length(trim(p_name)) not between 2 and 40 then raise exception 'Nombre inválido'; end if;
  update public.profiles set display_name = trim(p_name) where id = auth.uid();
end $$;
revoke execute on function public.set_display_name from public, anon;
grant execute on function public.set_display_name to authenticated;

-- ─────────────────────────────────────────────────────────────
-- Ajustes de puntos: proponer / revisar
-- ─────────────────────────────────────────────────────────────
create or replace function public.propose_adjustment(
  p_season_id smallint, p_delta numeric, p_reason text,
  p_driver_id smallint default null, p_team_id smallint default null, p_race_id smallint default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  if not private.is_admin() then raise exception 'Sólo admins'; end if;
  insert into public.points_adjustments (season_id, race_id, driver_id, team_id, delta, reason, proposed_by, proposed_by_name)
  values (p_season_id, p_race_id, p_driver_id, p_team_id, p_delta, trim(p_reason), auth.uid(), private.actor_name())
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.review_adjustment(p_id bigint, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.points_adjustments;
begin
  if not private.is_admin() then raise exception 'Sólo admins'; end if;
  select * into v from public.points_adjustments where id = p_id for update;
  if v.id is null then raise exception 'No existe'; end if;
  if v.status <> 'pendiente' then raise exception 'Ya fue revisado'; end if;
  if v.proposed_by = auth.uid() then raise exception 'No podés aprobar tu propio ajuste: lo revisa el otro admin'; end if;
  update public.points_adjustments
     set status = case when p_approve then 'aprobado'::public.adjustment_status else 'rechazado'::public.adjustment_status end,
         reviewed_by = auth.uid(), reviewed_by_name = private.actor_name(), reviewed_at = now(),
         review_note = nullif(trim(p_note), '')
   where id = p_id;
end $$;
revoke execute on function public.propose_adjustment, public.review_adjustment from public, anon;
grant execute on function public.propose_adjustment, public.review_adjustment to authenticated;

-- ─────────────────────────────────────────────────────────────
-- Vistas de campeonato
-- ─────────────────────────────────────────────────────────────
create view public.driver_standings with (security_invoker = true) as
with res as (
  select r.season_id, rr.driver_id,
         sum(rr.points) as race_points,
         count(*) filter (where rr.session = 'carrera' and rr.position = 1) as wins,
         count(*) filter (where rr.session = 'carrera' and rr.position <= 3) as podiums,
         count(*) filter (where rr.session = 'carrera') as starts,
         count(*) filter (where rr.session = 'carrera' and rr.status = 'dnf') as dnfs,
         count(*) filter (where rr.session = 'carrera' and rr.fastest_lap) as fastest_laps,
         min(rr.position) filter (where rr.session = 'carrera') as best
  from public.race_results rr join public.races r on r.id = rr.race_id
  group by r.season_id, rr.driver_id
), poles as (
  select season_id, pole_driver_id as driver_id, count(*) as poles
  from public.races where pole_driver_id is not null group by 1, 2
), adj as (
  select season_id, driver_id, sum(delta) as adj
  from public.points_adjustments where status = 'aprobado' and driver_id is not null group by 1, 2
), keys as (
  select season_id, driver_id from res
  union select season_id, driver_id from adj
  union select season_id, driver_id from public.historic_standings
)
select k.season_id, k.driver_id,
       coalesce(h.points, coalesce(res.race_points, 0) + coalesce(adj.adj, 0)) as points,
       coalesce(res.race_points, 0) as computed_points,
       coalesce(adj.adj, 0) as adjustments,
       (h.points is not null) as official_total,
       coalesce(res.wins, 0) as wins, coalesce(res.podiums, 0) as podiums,
       coalesce(res.starts, 0) as starts, coalesce(res.dnfs, 0) as dnfs,
       coalesce(res.fastest_laps, 0) as fastest_laps, coalesce(poles.poles, 0) as poles,
       res.best
from keys k
left join res   on res.season_id = k.season_id and res.driver_id = k.driver_id
left join adj   on adj.season_id = k.season_id and adj.driver_id = k.driver_id
left join poles on poles.season_id = k.season_id and poles.driver_id = k.driver_id
left join public.historic_standings h on h.season_id = k.season_id and h.driver_id = k.driver_id;

create view public.constructor_standings with (security_invoker = true) as
with res as (
  select r.season_id, rr.team_id,
         sum(rr.points) as race_points,
         count(*) filter (where rr.session = 'carrera' and rr.position = 1) as wins,
         count(*) filter (where rr.session = 'carrera' and rr.position <= 3) as podiums
  from public.race_results rr join public.races r on r.id = rr.race_id
  where rr.team_id is not null
  group by r.season_id, rr.team_id
), adj as (
  select season_id, team_id, sum(delta) as adj
  from public.points_adjustments where status = 'aprobado' and team_id is not null group by 1, 2
), keys as (
  select season_id, team_id from res union select season_id, team_id from adj
)
select k.season_id, k.team_id,
       coalesce(res.race_points, 0) + coalesce(adj.adj, 0) as points,
       coalesce(res.race_points, 0) as computed_points,
       coalesce(adj.adj, 0) as adjustments,
       coalesce(res.wins, 0) as wins, coalesce(res.podiums, 0) as podiums
from keys k
left join res on res.season_id = k.season_id and res.team_id = k.team_id
left join adj on adj.season_id = k.season_id and adj.team_id = k.team_id;

grant select on public.driver_standings, public.constructor_standings to anon, authenticated;

-- ─────────────────────────────────────────────────────────────
-- RLS
-- ─────────────────────────────────────────────────────────────
alter table public.seasons               enable row level security;
alter table public.settings              enable row level security;
alter table public.teams                 enable row level security;
alter table public.drivers               enable row level security;
alter table public.driver_rating_history enable row level security;
alter table public.season_entries        enable row level security;
alter table public.profiles              enable row level security;
alter table public.invites               enable row level security;
alter table public.circuits              enable row level security;
alter table public.races                 enable row level security;
alter table public.race_results          enable row level security;
alter table public.historic_standings    enable row level security;
alter table public.points_adjustments    enable row level security;
alter table public.news                  enable row level security;
alter table public.sponsors              enable row level security;
alter table public.team_photos           enable row level security;
alter table public.audit_log             enable row level security;

-- Lectura pública
do $$
declare t text;
begin
  foreach t in array array['seasons','settings','teams','drivers','driver_rating_history','season_entries',
                           'circuits','races','race_results','historic_standings','points_adjustments',
                           'sponsors','team_photos','audit_log']
  loop
    execute format('create policy "lectura publica" on public.%I for select to anon, authenticated using (true)', t);
  end loop;
end $$;

-- Escritura admin en contenido editable desde el panel
do $$
declare t text;
begin
  foreach t in array array['seasons','teams','drivers','season_entries','circuits','races','sponsors','team_photos']
  loop
    execute format('create policy "admin inserta" on public.%I for insert to authenticated with check ((select private.is_admin()))', t);
    execute format('create policy "admin edita" on public.%I for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()))', t);
    execute format('create policy "admin borra" on public.%I for delete to authenticated using ((select private.is_admin()))', t);
  end loop;
end $$;

create policy "admin edita" on public.settings for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

-- Resultados: a mano sólo para temporadas importadas (FGC). Los de la
-- temporada en curso los escribe únicamente el proceso de simulación.
create policy "admin carga historicos" on public.race_results for insert to authenticated
  with check ((select private.is_admin()) and exists (
    select 1 from public.races r join public.seasons s on s.id = r.season_id
    where r.id = race_id and s.source = 'fgc'));
create policy "admin corrige historicos" on public.race_results for update to authenticated
  using ((select private.is_admin()) and exists (
    select 1 from public.races r join public.seasons s on s.id = r.season_id
    where r.id = race_id and s.source = 'fgc'))
  with check ((select private.is_admin()));
create policy "admin carga historicos" on public.historic_standings for insert to authenticated
  with check ((select private.is_admin()) and exists (select 1 from public.seasons s where s.id = season_id and s.source = 'fgc'));

-- Perfiles: cada uno ve el suyo; admins ven todos. Nombres públicos vía vista.
create policy "ver perfil" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.is_admin()));
create policy "admin edita perfiles" on public.profiles for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

-- Invitaciones: sólo admins las ven / borran. Se crean con create_invite().
create policy "admin ve invitaciones" on public.invites for select to authenticated
  using ((select private.is_admin()));
create policy "admin borra invitaciones" on public.invites for delete to authenticated
  using ((select private.is_admin()) and used_at is null);

-- Noticias: público ve publicadas; admins ven y editan todo.
create policy "ver noticias" on public.news for select to anon, authenticated
  using ((status = 'publicada' and published_at <= now()) or (select private.is_admin()));
create policy "admin inserta" on public.news for insert to authenticated with check ((select private.is_admin()));
create policy "admin edita" on public.news for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "admin borra" on public.news for delete to authenticated using ((select private.is_admin()));

-- audit_log, driver_rating_history, points_adjustments: sin políticas de
-- escritura → nadie escribe directo. Sólo triggers / RPC security definer.

-- ─────────────────────────────────────────────────────────────
-- Storage: bucket público de medios, escritura admin
-- ─────────────────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 8388608, array['image/png','image/jpeg','image/webp','image/svg+xml','image/gif'])
on conflict (id) do nothing;

create policy "admin sube medios" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (select private.is_admin()));
create policy "admin edita medios" on storage.objects for update to authenticated
  using (bucket_id = 'media' and (select private.is_admin()));
create policy "admin borra medios" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (select private.is_admin()));
