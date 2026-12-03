-- Etapa 4: motores, sanciones, cobros entre equipos (doble aprobación), chat de sesiones,
-- noticias con destacada y varias imágenes, fichas de piloto ampliadas, historial de imagen,
-- cambios de rol, fusión de equipos y prode abierto antes de tener fecha.
-- No toca nada de lo existente salvo agregar columnas / ampliar el check de finance_ledger.

-- ───────────── Ajustes nuevos (editables desde el panel)
alter table public.settings
  add column if not exists engine_works_pct   smallint not null default 50  check (engine_works_pct between 0 and 100),
  add column if not exists engine_sale_pct    smallint not null default 25  check (engine_sale_pct between 0 and 100),
  add column if not exists engine_customer_pct smallint not null default 100 check (engine_customer_pct between 0 and 200),
  add column if not exists show_flags         boolean  not null default true,
  add column if not exists chat_enabled       boolean  not null default true;
comment on column public.settings.engine_works_pct is 'Porcentaje del precio de un motor que paga el equipo que lo fabrica cuando lo usa él mismo (50 = la mitad).';
comment on column public.settings.engine_sale_pct is 'Porcentaje del precio que cobra el fabricante por cada motor que vende a otro equipo.';
comment on column public.settings.engine_customer_pct is 'Porcentaje del precio que paga un equipo cliente.';

alter table public.finance_ledger drop constraint if exists finance_ledger_kind_check;
alter table public.finance_ledger add constraint finance_ledger_kind_check
  check (kind in ('fondo', 'premio', 'diseño', 'fabricación', 'reparación', 'reintegro', 'ajuste', 'motor', 'sanción', 'traspaso'));

-- ───────────── Motores
create table public.engines (
  id              smallint generated always as identity primary key,
  name            text not null,
  builder_team_id smallint references public.teams (id) on delete set null,
  profile         text,
  description     text,
  price           bigint not null default 0 check (price >= 0),
  power           smallint not null default 50 check (power between 0 and 100),
  top_speed       smallint not null default 50 check (top_speed between 0 and 100),
  acceleration    smallint not null default 50 check (acceleration between 0 and 100),
  durability      smallint not null default 50 check (durability between 0 and 100),
  efficiency      smallint not null default 50 check (efficiency between 0 and 100),
  drivability     smallint not null default 50 check (drivability between 0 and 100),
  cooling         smallint not null default 50 check (cooling between 0 and 100),
  active          boolean not null default true,
  created_at      timestamptz not null default now()
);
create index engines_builder_idx on public.engines (builder_team_id);

create table public.team_engines (
  season_id   smallint not null references public.seasons (id) on delete cascade,
  team_id     smallint not null references public.teams (id) on delete cascade,
  engine_id   smallint not null references public.engines (id) on delete restrict,
  price_paid  bigint not null default 0,
  income_to   smallint references public.teams (id) on delete set null,
  income      bigint not null default 0,
  assigned_at timestamptz not null default now(),
  assigned_by_name text,
  primary key (season_id, team_id)
);
create index team_engines_engine_idx on public.team_engines (engine_id);
create index team_engines_income_idx on public.team_engines (income_to);
create index team_engines_team_idx on public.team_engines (team_id);

alter table public.engines enable row level security;
alter table public.team_engines enable row level security;
create policy "lectura publica" on public.engines for select to anon, authenticated using (true);
create policy "lectura publica" on public.team_engines for select to anon, authenticated using (true);
create policy "admin inserta" on public.engines for insert to authenticated with check ((select private.is_admin()));
create policy "admin edita" on public.engines for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "admin borra" on public.engines for delete to authenticated using ((select private.is_admin()));
create trigger audit_engines after insert or update or delete on public.engines for each row execute function private.audit();
create trigger audit_team_engines after insert or update or delete on public.team_engines for each row execute function private.audit();

-- Asigna un motor a un equipo en una temporada y mueve la plata según el reglamento.
create or replace function public.assign_engine(p_season smallint, p_team smallint, p_engine smallint)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.engines; st public.settings; v_pay bigint; v_inc bigint := 0; v_to smallint;
begin
  if not private.is_admin() then raise exception 'Sólo admins'; end if;
  select * into e from public.engines where id = p_engine;
  if e.id is null then raise exception 'No existe ese motor'; end if;
  select * into st from public.settings limit 1;
  if exists (select 1 from public.team_engines where season_id = p_season and team_id = p_team) then
    raise exception 'El equipo ya tiene motor en esta temporada: sacáselo primero.';
  end if;
  if e.builder_team_id = p_team then
    v_pay := round(e.price * st.engine_works_pct / 100.0);
  else
    v_pay := round(e.price * st.engine_customer_pct / 100.0);
    if e.builder_team_id is not null then v_inc := round(e.price * st.engine_sale_pct / 100.0); v_to := e.builder_team_id; end if;
  end if;

  insert into public.team_finances (season_id, team_id) values (p_season, p_team) on conflict do nothing;
  update public.team_finances set balance = balance - v_pay, updated_at = now() where season_id = p_season and team_id = p_team;
  insert into public.finance_ledger (season_id, team_id, amount, kind, description)
  values (p_season, p_team, -v_pay, 'motor', 'Motor ' || e.name);
  if v_inc > 0 then
    insert into public.team_finances (season_id, team_id) values (p_season, v_to) on conflict do nothing;
    update public.team_finances set balance = balance + v_inc, updated_at = now() where season_id = p_season and team_id = v_to;
    insert into public.finance_ledger (season_id, team_id, amount, kind, description)
    values (p_season, v_to, v_inc, 'motor', 'Venta del motor ' || e.name);
  end if;
  insert into public.team_engines (season_id, team_id, engine_id, price_paid, income_to, income, assigned_by_name)
  values (p_season, p_team, p_engine, v_pay, v_to, v_inc, private.actor_name());
end $$;

create or replace function public.remove_engine(p_season smallint, p_team smallint)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.team_engines; n text;
begin
  if not private.is_admin() then raise exception 'Sólo admins'; end if;
  select * into t from public.team_engines where season_id = p_season and team_id = p_team for update;
  if t.engine_id is null then raise exception 'El equipo no tiene motor asignado'; end if;
  select name into n from public.engines where id = t.engine_id;
  update public.team_finances set balance = balance + t.price_paid, updated_at = now() where season_id = p_season and team_id = p_team;
  insert into public.finance_ledger (season_id, team_id, amount, kind, description)
  values (p_season, p_team, t.price_paid, 'reintegro', 'Reintegro del motor ' || n);
  if t.income > 0 and t.income_to is not null then
    update public.team_finances set balance = balance - t.income, updated_at = now() where season_id = p_season and team_id = t.income_to;
    insert into public.finance_ledger (season_id, team_id, amount, kind, description)
    values (p_season, t.income_to, -t.income, 'reintegro', 'Se anuló la venta del motor ' || n);
  end if;
  delete from public.team_engines where season_id = p_season and team_id = p_team;
end $$;

-- ───────────── Sanciones (registro público)
create table public.sanctions (
  id          bigint generated always as identity primary key,
  season_id   smallint not null references public.seasons (id) on delete cascade,
  race_id     smallint references public.races (id) on delete set null,
  target_race_id smallint references public.races (id) on delete set null,
  driver_id   smallint references public.drivers (id) on delete cascade,
  team_id     smallint references public.teams (id) on delete cascade,
  kind        text not null check (kind in ('advertencia', 'multa', 'puntos', 'tiempo', 'posiciones_carrera', 'grilla', 'superlicencia', 'descalificacion', 'pitlane')),
  incident    text,
  amount      numeric(8,1) not null default 0,
  reason      text not null check (length(trim(reason)) >= 10),
  status      text not null default 'aplicada' check (status in ('aplicada', 'revocada')),
  created_by  uuid references auth.users (id) on delete set null,
  created_by_name text not null,
  created_at  timestamptz not null default now(),
  revoked_by_name text,
  revoked_at  timestamptz,
  revoke_note text,
  check (driver_id is not null or team_id is not null)
);
create index sanctions_season_idx on public.sanctions (season_id, created_at desc);
create index sanctions_race_idx on public.sanctions (race_id);
create index sanctions_target_race_idx on public.sanctions (target_race_id);
create index sanctions_driver_idx on public.sanctions (driver_id);
create index sanctions_team_idx on public.sanctions (team_id);
create index sanctions_created_by_idx on public.sanctions (created_by);

alter table public.drivers add column if not exists superlicense_points smallint not null default 0 check (superlicense_points between 0 and 99);

create or replace function public.apply_sanction(
  p_kind text, p_reason text, p_season smallint, p_driver smallint default null, p_team smallint default null,
  p_amount numeric default 0, p_race smallint default null, p_target_race smallint default null, p_incident text default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_id bigint; v_team smallint; v_money bigint;
begin
  if not private.is_admin() then raise exception 'Sólo admins'; end if;
  if p_driver is null and p_team is null then raise exception 'Elegí un piloto o un equipo.'; end if;
  if length(trim(coalesce(p_reason, ''))) < 10 then raise exception 'Explicá el motivo (mínimo 10 caracteres).'; end if;
  v_team := coalesce(p_team, (select team_id from public.drivers where id = p_driver));
  insert into public.sanctions (season_id, race_id, target_race_id, driver_id, team_id, kind, incident, amount, reason, created_by, created_by_name)
  values (p_season, p_race, p_target_race, p_driver, p_team, p_kind, nullif(trim(p_incident), ''), coalesce(p_amount, 0), trim(p_reason), auth.uid(), private.actor_name())
  returning id into v_id;

  if p_kind = 'puntos' and p_amount > 0 then
    insert into public.points_adjustments (season_id, race_id, driver_id, team_id, delta, reason, status, proposed_by, proposed_by_name, reviewed_by, reviewed_by_name, reviewed_at, review_note)
    values (p_season, p_race, p_driver, case when p_driver is null then p_team end, -p_amount,
            'Sanción #' || v_id || ': ' || trim(p_reason), 'aprobado', auth.uid(), private.actor_name(), auth.uid(), private.actor_name(), now(), 'Sanción');
  elsif p_kind = 'grilla' and p_amount > 0 and v_team is not null then
    insert into public.grid_penalties (season_id, team_id, places, reason)
    values (p_season, v_team, p_amount::smallint, 'Sanción #' || v_id || ': ' || trim(p_reason));
  elsif p_kind = 'superlicencia' and p_amount > 0 and p_driver is not null then
    update public.drivers set superlicense_points = least(99, superlicense_points + p_amount::smallint) where id = p_driver;
  elsif p_kind = 'multa' and p_amount > 0 and v_team is not null then
    v_money := round(p_amount * 1000000);
    insert into public.team_finances (season_id, team_id) values (p_season, v_team) on conflict do nothing;
    update public.team_finances set balance = balance - v_money, updated_at = now() where season_id = p_season and team_id = v_team;
    insert into public.finance_ledger (season_id, team_id, amount, kind, description)
    values (p_season, v_team, -v_money, 'sanción', 'Multa (sanción #' || v_id || ')');
  end if;
  return v_id;
end $$;

create or replace function public.revoke_sanction(p_id bigint, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.sanctions; v_team smallint; v_money bigint;
begin
  if not private.is_admin() then raise exception 'Sólo admins'; end if;
  select * into s from public.sanctions where id = p_id for update;
  if s.id is null then raise exception 'No existe'; end if;
  if s.status = 'revocada' then raise exception 'Ya estaba revocada'; end if;
  v_team := coalesce(s.team_id, (select team_id from public.drivers where id = s.driver_id));
  if s.kind = 'puntos' and s.amount > 0 then
    insert into public.points_adjustments (season_id, race_id, driver_id, team_id, delta, reason, status, proposed_by, proposed_by_name, reviewed_by, reviewed_by_name, reviewed_at, review_note)
    values (s.season_id, s.race_id, s.driver_id, case when s.driver_id is null then s.team_id end, s.amount,
            'Se revocó la sanción #' || s.id, 'aprobado', auth.uid(), private.actor_name(), auth.uid(), private.actor_name(), now(), 'Revocación');
  elsif s.kind = 'superlicencia' and s.driver_id is not null then
    update public.drivers set superlicense_points = greatest(0, superlicense_points - s.amount::smallint) where id = s.driver_id;
  elsif s.kind = 'grilla' and v_team is not null then
    delete from public.grid_penalties where season_id = s.season_id and team_id = v_team and applied_race_id is null and reason like 'Sanción #' || s.id || ':%';
  elsif s.kind = 'multa' and v_team is not null and s.amount > 0 then
    v_money := round(s.amount * 1000000);
    update public.team_finances set balance = balance + v_money, updated_at = now() where season_id = s.season_id and team_id = v_team;
    insert into public.finance_ledger (season_id, team_id, amount, kind, description)
    values (s.season_id, v_team, v_money, 'reintegro', 'Se revocó la multa #' || s.id);
  end if;
  update public.sanctions set status = 'revocada', revoked_by_name = private.actor_name(), revoked_at = now(), revoke_note = nullif(trim(p_note), '') where id = p_id;
end $$;

-- ───────────── Cobros entre equipos (los dos admins tienen que aprobar)
create table public.team_charges (
  id            bigint generated always as identity primary key,
  season_id     smallint not null references public.seasons (id) on delete cascade,
  from_team_id  smallint not null references public.teams (id) on delete cascade,
  to_team_id    smallint references public.teams (id) on delete cascade,
  amount        bigint not null check (amount > 0),
  reason        text not null check (length(trim(reason)) >= 10),
  status        text not null default 'pendiente' check (status in ('pendiente', 'aprobado', 'rechazado')),
  proposed_by   uuid not null references auth.users (id),
  proposed_by_name text not null,
  proposed_at   timestamptz not null default now(),
  reviewed_by   uuid references auth.users (id),
  reviewed_by_name text,
  reviewed_at   timestamptz,
  review_note   text
);
create index team_charges_season_idx on public.team_charges (season_id, status);
create index team_charges_from_idx on public.team_charges (from_team_id);
create index team_charges_to_idx on public.team_charges (to_team_id);
create index team_charges_proposed_by_idx on public.team_charges (proposed_by);
create index team_charges_reviewed_by_idx on public.team_charges (reviewed_by);

create or replace function public.propose_charge(p_season smallint, p_from smallint, p_to smallint, p_amount bigint, p_reason text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  if not private.is_admin() then raise exception 'Sólo admins'; end if;
  if p_to is not null and p_to = p_from then raise exception 'El equipo que paga y el que cobra no pueden ser el mismo.'; end if;
  insert into public.team_charges (season_id, from_team_id, to_team_id, amount, reason, proposed_by, proposed_by_name)
  values (p_season, p_from, p_to, p_amount, trim(p_reason), auth.uid(), private.actor_name()) returning id into v_id;
  return v_id;
end $$;

create or replace function public.review_charge(p_id bigint, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.team_charges;
begin
  if not private.is_admin() then raise exception 'Sólo admins'; end if;
  select * into c from public.team_charges where id = p_id for update;
  if c.id is null then raise exception 'No existe'; end if;
  if c.status <> 'pendiente' then raise exception 'Ya fue revisado'; end if;
  if c.proposed_by = auth.uid() then raise exception 'No podés aprobar tu propio cobro: lo revisa el otro admin'; end if;
  if p_approve then
    insert into public.team_finances (season_id, team_id) values (c.season_id, c.from_team_id) on conflict do nothing;
    update public.team_finances set balance = balance - c.amount, updated_at = now() where season_id = c.season_id and team_id = c.from_team_id;
    insert into public.finance_ledger (season_id, team_id, amount, kind, description)
    values (c.season_id, c.from_team_id, -c.amount, 'traspaso', 'Cobro #' || c.id || ': ' || c.reason);
    if c.to_team_id is not null then
      insert into public.team_finances (season_id, team_id) values (c.season_id, c.to_team_id) on conflict do nothing;
      update public.team_finances set balance = balance + c.amount, updated_at = now() where season_id = c.season_id and team_id = c.to_team_id;
      insert into public.finance_ledger (season_id, team_id, amount, kind, description)
      values (c.season_id, c.to_team_id, c.amount, 'traspaso', 'Cobro #' || c.id || ': ' || c.reason);
    end if;
  end if;
  update public.team_charges set status = case when p_approve then 'aprobado' else 'rechazado' end,
         reviewed_by = auth.uid(), reviewed_by_name = private.actor_name(), reviewed_at = now(), review_note = nullif(trim(p_note), '')
   where id = p_id;
end $$;

alter table public.sanctions enable row level security;
alter table public.team_charges enable row level security;
create policy "lectura publica" on public.sanctions for select to anon, authenticated using (true);
create policy "lectura publica" on public.team_charges for select to anon, authenticated using (true);
create trigger audit_sanctions after insert or update or delete on public.sanctions for each row execute function private.audit();
create trigger audit_team_charges after insert or update or delete on public.team_charges for each row execute function private.audit();

-- ───────────── Chat de las sesiones
create table public.session_chat (
  id         bigint generated always as identity primary key,
  race_id    smallint not null references public.races (id) on delete cascade,
  session    public.session_kind not null,
  user_id    uuid not null references auth.users (id) on delete cascade,
  user_name  text not null default 'Fan',
  team_id    smallint references public.teams (id) on delete set null,
  kind       text not null default 'texto' check (kind in ('texto', 'imagen', 'sticker', 'audio')),
  body       text check (body is null or length(body) <= 500),
  media_url  text,
  created_at timestamptz not null default now(),
  check (kind <> 'texto' or length(trim(coalesce(body, ''))) > 0),
  check (kind = 'texto' or media_url is not null)
);
create index session_chat_room_idx on public.session_chat (race_id, session, id desc);
create index session_chat_user_idx on public.session_chat (user_id);
create index session_chat_team_idx on public.session_chat (team_id);

create table public.chat_stickers (
  id         bigint generated always as identity primary key,
  name       text not null default 'Sticker',
  url        text not null,
  created_by uuid not null references auth.users (id) on delete cascade,
  created_by_name text not null default 'Fan',
  created_at timestamptz not null default now()
);
create index chat_stickers_user_idx on public.chat_stickers (created_by);

create or replace function private.chat_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.user_id := auth.uid();
  new.user_name := private.actor_name();
  new.team_id := private.my_team();
  if not (select chat_enabled from public.settings limit 1) then raise exception 'El chat está desactivado.'; end if;
  if (select count(*) from public.session_chat where user_id = new.user_id and created_at > now() - interval '6 seconds') >= 4 then
    raise exception 'Despacio: esperá unos segundos antes de mandar otro mensaje.';
  end if;
  return new;
end $$;
create trigger session_chat_guard before insert on public.session_chat for each row execute function private.chat_guard();

create or replace function private.sticker_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.created_by := auth.uid();
  new.created_by_name := private.actor_name();
  return new;
end $$;
create trigger chat_stickers_guard before insert on public.chat_stickers for each row execute function private.sticker_guard();

alter table public.session_chat enable row level security;
alter table public.chat_stickers enable row level security;
create policy "lectura publica" on public.session_chat for select to anon, authenticated using (true);
create policy "escribe con sesion" on public.session_chat for insert to authenticated with check (user_id = (select auth.uid()));
create policy "borra el suyo o admin" on public.session_chat for delete to authenticated using (user_id = (select auth.uid()) or (select private.is_admin()));
create policy "lectura publica" on public.chat_stickers for select to anon, authenticated using (true);
create policy "crea sticker" on public.chat_stickers for insert to authenticated with check (created_by = (select auth.uid()));
create policy "borra sticker propio o admin" on public.chat_stickers for delete to authenticated using (created_by = (select auth.uid()) or (select private.is_admin()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat', 'chat', true, 5242880, array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/x-m4a'])
on conflict (id) do nothing;
create policy "chat sube propio" on storage.objects for insert to authenticated
  with check (bucket_id = 'chat' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "chat borra propio" on storage.objects for delete to authenticated
  using (bucket_id = 'chat' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.is_admin())));

-- ───────────── Noticias: destacada y varias imágenes
alter table public.news add column if not exists featured boolean not null default false;
alter table public.news add column if not exists images text[] not null default '{}';
create index if not exists news_featured_idx on public.news (featured) where featured;

create or replace function private.one_featured()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.news set featured = false where id <> new.id and featured;
  return null;
end $$;
create trigger news_one_featured after insert or update of featured on public.news
  for each row when (new.featured) execute function private.one_featured();

-- ───────────── Pilotos y equipos: ficha ampliada
alter table public.drivers
  add column if not exists role_kind text not null default 'titular' check (role_kind in ('titular', 'reserva')),
  add column if not exists confirm_status text not null default 'confirmado' check (confirm_status in ('confirmado', 'a_confirmar')),
  add column if not exists car_slot smallint check (car_slot in (1, 2)),
  add column if not exists radio_style text,
  add column if not exists attrs jsonb not null default '{}',
  add column if not exists principal_team_id smallint references public.teams (id) on delete set null,
  add column if not exists aliases jsonb not null default '[]';
create index if not exists drivers_principal_team_idx on public.drivers (principal_team_id);
comment on column public.drivers.attrs is 'Atributos 0-100: pace, qualy, aggression, defense, overtaking, consistency, starts, wet, tyres.';
comment on column public.drivers.radio_style is 'Estilo de las radios del piloto (para que la IA las escriba acorde).';
alter table public.teams
  add column if not exists confirm_status text not null default 'confirmado' check (confirm_status in ('confirmado', 'a_confirmar')),
  add column if not exists merged_into smallint references public.teams (id) on delete set null;
create index if not exists teams_merged_idx on public.teams (merged_into);

-- ───────────── Cambios de rol (piloto ↔ jefe de equipo) y de imagen
create table public.role_changes (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  person_name text not null,
  driver_id   smallint references public.drivers (id) on delete set null,
  team_id     smallint references public.teams (id) on delete set null,
  from_role   text not null check (from_role in ('piloto', 'jefe', 'piloto y jefe', 'ninguno')),
  to_role     text not null check (to_role in ('piloto', 'jefe', 'piloto y jefe', 'ninguno')),
  note        text
);
create index role_changes_driver_idx on public.role_changes (driver_id);
create index role_changes_team_idx on public.role_changes (team_id);
alter table public.role_changes enable row level security;
create policy "lectura publica" on public.role_changes for select to anon, authenticated using (true);
create policy "admin inserta" on public.role_changes for insert to authenticated with check ((select private.is_admin()));
create policy "admin edita" on public.role_changes for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "admin borra" on public.role_changes for delete to authenticated using ((select private.is_admin()));
create trigger audit_role_changes after insert or update or delete on public.role_changes for each row execute function private.audit();

create table public.branding_changes (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  team_id    smallint references public.teams (id) on delete cascade,
  driver_id  smallint references public.drivers (id) on delete cascade,
  field      text not null,
  old_value  text,
  new_value  text,
  note       text,
  actor_name text,
  check (team_id is not null or driver_id is not null)
);
create index branding_changes_team_idx on public.branding_changes (team_id, at desc);
create index branding_changes_driver_idx on public.branding_changes (driver_id, at desc);
alter table public.branding_changes enable row level security;
create policy "lectura publica" on public.branding_changes for select to anon, authenticated using (true);
create policy "admin inserta" on public.branding_changes for insert to authenticated with check ((select private.is_admin()));
create policy "admin borra" on public.branding_changes for delete to authenticated using ((select private.is_admin()));

create or replace function private.track_team_branding()
returns trigger language plpgsql security definer set search_path = '' as $$
declare f text;
begin
  foreach f in array array['name', 'logo_url', 'livery_url', 'color_primary', 'color_secondary'] loop
    if to_jsonb(new)->>f is distinct from to_jsonb(old)->>f then
      insert into public.branding_changes (team_id, field, old_value, new_value, actor_name)
      values (new.id, f, to_jsonb(old)->>f, to_jsonb(new)->>f, private.actor_name());
    end if;
  end loop;
  return null;
end $$;
create trigger teams_branding after update on public.teams for each row execute function private.track_team_branding();

create or replace function private.track_driver_branding()
returns trigger language plpgsql security definer set search_path = '' as $$
declare f text;
begin
  foreach f in array array['name', 'number', 'photo_url', 'helmet_url'] loop
    if to_jsonb(new)->>f is distinct from to_jsonb(old)->>f then
      insert into public.branding_changes (driver_id, field, old_value, new_value, actor_name)
      values (new.id, f, to_jsonb(old)->>f, to_jsonb(new)->>f, private.actor_name());
    end if;
  end loop;
  return null;
end $$;
create trigger drivers_branding after update on public.drivers for each row execute function private.track_driver_branding();

-- ───────────── Estadísticas de temporadas pasadas: los admins pueden corregir los totales
drop policy if exists "admin edita hist" on public.historic_standings;
drop policy if exists "admin borra hist" on public.historic_standings;
create policy "admin edita hist" on public.historic_standings for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "admin borra hist" on public.historic_standings for delete to authenticated using ((select private.is_admin()));
drop policy if exists "admin edita hist" on public.historic_constructor_standings;
drop policy if exists "admin borra hist" on public.historic_constructor_standings;
create policy "admin edita hist" on public.historic_constructor_standings for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "admin borra hist" on public.historic_constructor_standings for delete to authenticated using ((select private.is_admin()));

-- ───────────── Fusión de equipos (cambio de branding): el viejo queda como alias del nuevo
create or replace function public.merge_teams(p_from smallint, p_into smallint)
returns void language plpgsql security definer set search_path = '' as $$
declare f public.teams; seasons_arr int[]; v_alias jsonb;
begin
  if not private.is_admin() then raise exception 'Sólo admins'; end if;
  if p_from = p_into then raise exception 'Elegí dos equipos distintos.'; end if;
  select * into f from public.teams where id = p_from;
  if f.id is null or not exists (select 1 from public.teams where id = p_into) then raise exception 'No existe el equipo'; end if;
  select coalesce(array_agg(distinct s.number order by s.number), '{}') into seasons_arr
    from public.season_entries e join public.seasons s on s.id = e.season_id where e.team_id = p_from;
  if array_length(seasons_arr, 1) is not null then
    v_alias := jsonb_build_object('name', f.name, 'logo_url', f.logo_url, 'seasons', to_jsonb(seasons_arr));
    update public.teams set aliases = aliases || jsonb_build_array(v_alias) || coalesce(f.aliases, '[]'::jsonb) where id = p_into;
  end if;

  insert into public.season_entries (season_id, driver_id, team_id)
    select season_id, driver_id, p_into from public.season_entries where team_id = p_from on conflict do nothing;
  delete from public.season_entries where team_id = p_from;
  update public.race_results set team_id = p_into where team_id = p_from;
  update public.drivers set team_id = p_into where team_id = p_from;
  update public.sponsors set team_id = p_into where team_id = p_from;
  update public.team_photos set team_id = p_into where team_id = p_from;
  update public.profiles set team_id = p_into where team_id = p_from;
  update public.news set team_id = p_into where team_id = p_from;
  update public.points_adjustments set team_id = p_into where team_id = p_from;
  update public.finance_ledger set team_id = p_into where team_id = p_from;
  update public.rd_projects set team_id = p_into where team_id = p_from;
  update public.race_strategies set team_id = p_into where team_id = p_from;
  update public.grid_penalties set team_id = p_into where team_id = p_from;
  update public.sanctions set team_id = p_into where team_id = p_from;
  update public.engines set builder_team_id = p_into where builder_team_id = p_from;
  update public.historic_constructor_standings h set team_id = p_into
    where team_id = p_from and not exists (select 1 from public.historic_constructor_standings x where x.season_id = h.season_id and x.team_id = p_into);
  delete from public.historic_constructor_standings where team_id = p_from;
  update public.car_attributes c set team_id = p_into
    where team_id = p_from and not exists (select 1 from public.car_attributes x where x.season_id = c.season_id and x.team_id = p_into);
  delete from public.car_attributes where team_id = p_from;
  update public.team_finances t set team_id = p_into
    where team_id = p_from and not exists (select 1 from public.team_finances x where x.season_id = t.season_id and x.team_id = p_into);
  delete from public.team_finances where team_id = p_from;
  update public.teams set active = false, merged_into = p_into where id = p_from;
end $$;

-- ───────────── Prode: se puede jugar desde ya, aunque la carrera todavía no tenga fecha
create or replace function private.prode_deadline(p_race smallint)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select coalesce(r.starts_at - make_interval(hours => st.parc_ferme_hours), 'infinity'::timestamptz)
    from public.races r, public.settings st where r.id = p_race
$$;

-- ───────────── Jefes de equipo: pueden cargar fotos a la galería de su equipo
create policy "jefe sube fotos" on public.team_photos for insert to authenticated
  with check (team_id = (select private.my_team()) and (select private.my_role()) = 'jefe');
create policy "jefe borra fotos" on public.team_photos for delete to authenticated
  using (team_id = (select private.my_team()) and (select private.my_role()) = 'jefe');
create policy "jefe sube fotos de equipo" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = 'teams' and (select private.my_role()) = 'jefe');

-- ───────────── Permisos de las funciones nuevas
revoke execute on function public.assign_engine, public.remove_engine, public.apply_sanction, public.revoke_sanction,
  public.propose_charge, public.review_charge, public.merge_teams from public, anon;
grant execute on function public.assign_engine, public.remove_engine, public.apply_sanction, public.revoke_sanction,
  public.propose_charge, public.review_charge, public.merge_teams to authenticated;

-- Los admins pueden cargar totales históricos de cualquier temporada (no sólo las importadas de FGC)
drop policy if exists "admin inserta hist" on public.historic_standings;
drop policy if exists "admin inserta hist" on public.historic_constructor_standings;
create policy "admin inserta hist" on public.historic_standings for insert to authenticated with check ((select private.is_admin()));
create policy "admin inserta hist" on public.historic_constructor_standings for insert to authenticated with check ((select private.is_admin()));
