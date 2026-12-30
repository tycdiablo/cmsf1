-- Carreras de resistencia (24 h reales): campeonato aparte. No toca puntos, plata, valoraciones ni desgaste de la F1.
create table public.endurance_races (
  id bigint generated always as identity primary key,
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,60}$'),
  circuit text not null check (circuit in ('daytona', 'le-mans', 'nurburgring')),
  name text not null check (length(name) between 3 and 80),
  starts_at timestamptz,
  hours numeric not null default 24 check (hours > 0 and hours <= 24),
  status text not null default 'programada' check (status in ('programada', 'en_vivo', 'terminada', 'cancelada')),
  over jsonb not null default '{}',      -- tiempos de vuelta y vueltas por tanque de cada categoría, si el admin los cambia
  rain int check (rain between 0 and 100), -- null: la del circuito
  notes text check (length(notes) <= 2000),
  hidden boolean not null default false,
  grid jsonb, results jsonb, finished_at timestamptz,
  created_at timestamptz not null default now()
);
create table public.endurance_entries (
  id bigint generated always as identity primary key,
  race_id bigint not null references public.endurance_races(id) on delete cascade,
  num int not null check (num between 0 and 999),
  team text not null check (length(team) between 2 and 40),
  cls text not null check (cls in ('HYP', 'LMP2', 'GT3', 'CUP', 'GT4')),
  car text check (length(car) <= 60),
  color text not null default '#e10600' check (color ~ '^#[0-9a-fA-F]{6}$'),
  team_id smallint references public.teams(id),
  drivers jsonb not null default '[]',
  unique (race_id, num)
);
create index on public.endurance_entries (team_id);
create table public.endurance_snap (race_id bigint primary key references public.endurance_races(id) on delete cascade, h int not null, data jsonb not null, updated_at timestamptz not null default now());
create table public.endurance_events (race_id bigint not null references public.endurance_races(id) on delete cascade, seq int not null, t int not null, kind text not null, text text not null, cars bigint[] not null default '{}', lvl smallint not null default 2, primary key (race_id, seq));
create table public.endurance_laps (race_id bigint not null references public.endurance_races(id) on delete cascade, car bigint not null, lap smallint not null, ms int not null, t real not null, d smallint not null, ty text not null, primary key (race_id, car, lap));

-- Privado: ritmo de cada auto, códigos, órdenes y el estado del motor
create table private.endurance_secret (entry_id bigint primary key references public.endurance_entries(id) on delete cascade, code text not null unique, pace numeric not null default 0 check (pace between -5 and 5), rel numeric not null default 1 check (rel between 0.3 and 3));
create table private.endurance_claims (entry_id bigint not null references public.endurance_entries(id) on delete cascade, user_id uuid not null references public.profiles(id) on delete cascade, at timestamptz not null default now(), primary key (entry_id, user_id));
create table private.endurance_orders (id bigint generated always as identity primary key, race_id bigint not null references public.endurance_races(id) on delete cascade, entry_id bigint not null references public.endurance_entries(id) on delete cascade, t int not null, kind text not null, value jsonb not null default '{}', by_user uuid, at timestamptz not null default now());
create index on private.endurance_orders (race_id, id);
create index on private.endurance_orders (entry_id, at);
create table private.endurance_state (race_id bigint primary key references public.endurance_races(id) on delete cascade, seed text not null, h int not null default 0, state jsonb, walls jsonb, worker uuid, busy_until timestamptz, err text, updated_at timestamptz not null default now());

alter table public.endurance_races enable row level security;
alter table public.endurance_entries enable row level security;
alter table public.endurance_snap enable row level security;
alter table public.endurance_events enable row level security;
alter table public.endurance_laps enable row level security;
create policy "ver" on public.endurance_races for select using (not hidden or (select private.is_admin()));
create policy "ver" on public.endurance_entries for select using (race_id in (select id from public.endurance_races));
create policy "ver" on public.endurance_snap for select using (race_id in (select id from public.endurance_races));
create policy "ver" on public.endurance_events for select using (race_id in (select id from public.endurance_races));
create policy "ver" on public.endurance_laps for select using (race_id in (select id from public.endurance_races));
revoke insert, update, delete, truncate on public.endurance_races, public.endurance_entries, public.endurance_snap, public.endurance_events, public.endurance_laps from anon, authenticated;
grant select on public.endurance_races, public.endurance_entries, public.endurance_snap, public.endurance_events, public.endurance_laps to anon, authenticated;
create policy "escuchar la resistencia" on realtime.messages for select to anon, authenticated using (extension = 'broadcast' and (select realtime.topic()) ~ '^enduro:[0-9]+$');

-- ¿Maneja este auto? Jefe del equipo de la liga que lo inscribe, o quien cargó el código del auto. Ser admin no alcanza (confidencialidad).
create function private.enduro_mine(p_race bigint) returns setof bigint language sql stable security definer set search_path to '' as $$
  select e.id from public.endurance_entries e where e.race_id = p_race and auth.uid() is not null and (
    exists (select 1 from private.endurance_claims c where c.entry_id = e.id and c.user_id = auth.uid())
    or (e.team_id is not null and exists (select 1 from public.profiles p where p.id = auth.uid() and p.team_id = e.team_id and p.role::text in ('jefe', 'admin'))))
$$;

create function public.endurance_claim(p_code text) returns jsonb language plpgsql security definer set search_path to '' as $$
declare v public.endurance_entries; v_slug text;
begin
  if auth.uid() is null or not exists (select 1 from public.profiles where id = auth.uid()) then raise exception 'Entrá con tu cuenta.'; end if;
  select e.* into v from private.endurance_secret s join public.endurance_entries e on e.id = s.entry_id where s.code = upper(btrim(p_code));
  if v.id is null then perform pg_sleep(0.5); raise exception 'Ese código no existe.'; end if;
  insert into private.endurance_claims (entry_id, user_id) values (v.id, auth.uid()) on conflict do nothing;
  select slug into v_slug from public.endurance_races where id = v.race_id;
  return jsonb_build_object('team', v.team, 'num', v.num, 'slug', v_slug);
end $$;

-- Muro: sólo los autos propios
create function public.endurance_wall(p_race bigint) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_ids bigint[]; v_w jsonb;
begin
  select array_agg(x) into v_ids from private.enduro_mine(p_race) x;
  if v_ids is null then return '[]'; end if;
  select walls into v_w from private.endurance_state where race_id = p_race;
  return (select jsonb_agg(jsonb_build_object('id', i, 'wall', v_w -> i::text,
      'plan', (select o.value from private.endurance_orders o where o.entry_id = i and o.kind = 'plan' order by o.id desc limit 1),
      'mode', (select o.value ->> 'mode' from private.endurance_orders o where o.entry_id = i and o.kind = 'mode' order by o.id desc limit 1),
      'man', (select (o.value ->> 'on')::boolean from private.endurance_orders o where o.entry_id = i and o.kind = 'manual' order by o.id desc limit 1)) order by i) from unnest(v_ids) i);
end $$;

create function public.endurance_order(p_entry bigint, p_kind text, p_value jsonb default '{}') returns jsonb language plpgsql security definer set search_path to '' as $$
declare r public.endurance_races; v_t int; v_race bigint;
begin
  select race_id into v_race from public.endurance_entries where id = p_entry;
  if v_race is null or p_entry not in (select private.enduro_mine(v_race)) then raise exception 'Ese auto no es tuyo.'; end if;
  select * into r from public.endurance_races where id = v_race;
  if r.status not in ('programada', 'en_vivo') then raise exception 'La carrera ya terminó.'; end if;
  if p_kind not in ('box', 'cancel', 'mode', 'manual', 'plan', 'retire') or length(p_value::text) > 1500 or jsonb_typeof(p_value) <> 'object' then raise exception 'Orden inválida.'; end if;
  v_t := case when r.starts_at is null then -1 else extract(epoch from clock_timestamp() - r.starts_at)::int end;
  if v_t < 0 and p_kind not in ('plan', 'mode', 'manual') then raise exception 'Eso se puede pedir cuando larga la carrera.'; end if;
  perform pg_advisory_xact_lock(7364, v_race::int);
  if (select count(*) from private.endurance_orders o where o.entry_id = p_entry and o.at > now() - interval '1 minute') >= 25 then raise exception 'Demasiadas órdenes seguidas. Esperá un momento.'; end if;
  if v_t < 0 then delete from private.endurance_orders o where o.entry_id = p_entry and o.kind = p_kind; end if; -- antes de largar vale la última
  -- vale unos segundos después: el motor nunca pasó todavía por ese momento
  insert into private.endurance_orders (race_id, entry_id, t, kind, value, by_user) values (v_race, p_entry, case when v_t < 0 then 0 else v_t + 3 end, p_kind, p_value, auth.uid());
  return jsonb_build_object('ok', true);
end $$;

-- ── Panel ──
create function public.endurance_save_race(p jsonb) returns bigint language plpgsql security definer set search_path to '' as $$
declare v_id bigint := nullif(p ->> 'id', '')::bigint; r public.endurance_races;
begin
  if not private.is_admin() then raise exception 'Sólo para admins.'; end if;
  if v_id is null then
    insert into public.endurance_races (slug, circuit, name, starts_at, hours, over, rain, notes, hidden)
      values (p ->> 'slug', p ->> 'circuit', p ->> 'name', nullif(p ->> 'starts_at', '')::timestamptz, coalesce(nullif(p ->> 'hours', '')::numeric, 24), coalesce(p -> 'over', '{}'), nullif(p ->> 'rain', '')::int, nullif(p ->> 'notes', ''), coalesce((p ->> 'hidden')::boolean, false)) returning id into v_id;
    return v_id;
  end if;
  select * into r from public.endurance_races where id = v_id for update;
  if r.id is null then raise exception 'No existe esa carrera.'; end if;
  if p ->> 'status' = 'cancelada' then update public.endurance_races set status = 'cancelada' where id = v_id and status in ('programada', 'en_vivo'); return v_id; end if;
  if r.status in ('en_vivo', 'terminada') then
    update public.endurance_races set name = coalesce(p ->> 'name', name), notes = nullif(p ->> 'notes', ''), hidden = coalesce((p ->> 'hidden')::boolean, hidden) where id = v_id;
    return v_id;
  end if;
  update public.endurance_races set name = p ->> 'name', starts_at = nullif(p ->> 'starts_at', '')::timestamptz, hours = coalesce(nullif(p ->> 'hours', '')::numeric, 24), over = coalesce(p -> 'over', '{}'),
    rain = nullif(p ->> 'rain', '')::int, notes = nullif(p ->> 'notes', ''), hidden = coalesce((p ->> 'hidden')::boolean, false), status = 'programada', grid = null where id = v_id;
  delete from private.endurance_state where race_id = v_id; -- se vuelve a armar la grilla
  return v_id;
end $$;

create function private.enduro_code() returns text language sql volatile set search_path to '' as $$
  select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + (get_byte(b, i) % 31), 1), '') from (select extensions.gen_random_bytes(8) b) x, generate_series(0, 7) i
$$;

create function public.endurance_save_entry(p jsonb) returns bigint language plpgsql security definer set search_path to '' as $$
declare v_id bigint := nullif(p ->> 'id', '')::bigint; v_race bigint := (p ->> 'race_id')::bigint; v_d jsonb;
begin
  if not private.is_admin() then raise exception 'Sólo para admins.'; end if;
  if v_id is not null then select race_id into v_race from public.endurance_entries where id = v_id; end if;
  if not exists (select 1 from public.endurance_races where id = v_race and status = 'programada') then raise exception 'La carrera ya largó: no se pueden cambiar los autos.'; end if;
  if v_id is null and (select count(*) from public.endurance_entries where race_id = v_race) >= 62 then raise exception 'No entran más autos.'; end if;
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('n', left(btrim(d ->> 'n'), 40), 'r', least(99, greatest(40, coalesce((d ->> 'r')::numeric, 80))), 'id', d -> 'id'))), '[]') into v_d
    from (select d from jsonb_array_elements(coalesce(p -> 'drivers', '[]')) d where btrim(coalesce(d ->> 'n', '')) <> '' limit 6) x;
  if v_id is null then
    insert into public.endurance_entries (race_id, num, team, cls, car, color, team_id, drivers) values (v_race, (p ->> 'num')::int, btrim(p ->> 'team'), p ->> 'cls', nullif(p ->> 'car', ''), coalesce(p ->> 'color', '#e10600'), nullif(p ->> 'team_id', '')::smallint, v_d) returning id into v_id;
    insert into private.endurance_secret (entry_id, code) values (v_id, private.enduro_code());
  else
    update public.endurance_entries set num = (p ->> 'num')::int, team = btrim(p ->> 'team'), cls = p ->> 'cls', car = nullif(p ->> 'car', ''), color = coalesce(p ->> 'color', color), team_id = nullif(p ->> 'team_id', '')::smallint, drivers = v_d where id = v_id;
  end if;
  update private.endurance_secret set pace = coalesce((p ->> 'pace')::numeric, pace), rel = coalesce((p ->> 'rel')::numeric, rel) where entry_id = v_id;
  update public.endurance_races set grid = null where id = v_race;
  delete from private.endurance_state where race_id = v_race;
  return v_id;
end $$;

create function public.endurance_delete_entry(p_id bigint) returns void language plpgsql security definer set search_path to '' as $$
declare v_race bigint;
begin
  if not private.is_admin() then raise exception 'Sólo para admins.'; end if;
  select e.race_id into v_race from public.endurance_entries e join public.endurance_races r on r.id = e.race_id where e.id = p_id and r.status = 'programada';
  if v_race is null then raise exception 'La carrera ya largó: no se pueden sacar autos.'; end if;
  delete from public.endurance_entries where id = p_id;
  update public.endurance_races set grid = null where id = v_race;
  delete from private.endurance_state where race_id = v_race;
end $$;

create function public.endurance_admin(p_race bigint) returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if not private.is_admin() then raise exception 'Sólo para admins.'; end if;
  return jsonb_build_object('err', (select err from private.endurance_state where race_id = p_race), 'entries', coalesce((select jsonb_object_agg(e.id, jsonb_build_object('code', s.code, 'pace', s.pace, 'rel', s.rel,
      'claims', (select coalesce(jsonb_agg(p.display_name), '[]') from private.endurance_claims c join public.profiles p on p.id = c.user_id where c.entry_id = e.id)))
    from public.endurance_entries e join private.endurance_secret s on s.entry_id = e.id where e.race_id = p_race), '{}'));
end $$;

-- ── Motor (sólo la Edge Function, con la clave de servicio) ──
create function public.endurance_claim_run(p_worker uuid) returns jsonb language plpgsql security definer set search_path to '' as $$
declare r record; v jsonb;
begin
  insert into private.endurance_state (race_id, seed)
    select x.id, encode(extensions.gen_random_bytes(16), 'hex') from public.endurance_races x where x.status = 'programada' and x.starts_at <= now() + interval '10 minutes' and x.starts_at > now() - interval '30 hours'
      and exists (select 1 from public.endurance_entries e where e.race_id = x.id) on conflict do nothing;
  for r in select s.race_id, x.starts_at from private.endurance_state s join public.endurance_races x on x.id = s.race_id
    where x.status in ('programada', 'en_vivo') and x.starts_at <= now() + interval '10 minutes' and (s.busy_until is null or s.busy_until < clock_timestamp() or s.worker = p_worker)
      and (s.state is null or x.starts_at <= now() + interval '80 seconds') order by x.starts_at limit 1 loop
    update private.endurance_state set worker = p_worker, busy_until = clock_timestamp() + interval '40 seconds' where race_id = r.race_id and (busy_until is null or busy_until < clock_timestamp() or worker = p_worker);
    if not found then return null; end if;
    select jsonb_build_object('id', x.id, 'circuit', x.circuit, 'name', x.name, 'hours', x.hours, 'over', x.over, 'rain', x.rain, 'seed', s.seed, 'state', s.state, 'h', s.h, 'now_s', extract(epoch from clock_timestamp() - x.starts_at),
      'entries', (select jsonb_agg(jsonb_build_object('id', e.id, 'num', e.num, 'team', e.team, 'cls', e.cls, 'drivers', e.drivers, 'pace', k.pace, 'rel', k.rel) order by e.id) from public.endurance_entries e join private.endurance_secret k on k.entry_id = e.id where e.race_id = x.id),
      'orders', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 't', o.t, 'car', o.entry_id, 'kind', o.kind, 'value', o.value) order by o.id) from private.endurance_orders o where o.race_id = x.id and o.id > coalesce((s.state ->> 'lastOrder')::bigint, 0)), '[]'))
      into v from public.endurance_races x join private.endurance_state s on s.race_id = x.id where x.id = r.race_id;
    return v;
  end loop;
  return null;
end $$;

create function public.endurance_sync(p_race bigint, p_worker uuid, p_after bigint) returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_start timestamptz;
begin
  update private.endurance_state set busy_until = clock_timestamp() + interval '40 seconds' where race_id = p_race and worker = p_worker;
  if not found then return jsonb_build_object('ok', false); end if;
  select starts_at into v_start from public.endurance_races where id = p_race and status in ('programada', 'en_vivo');
  if v_start is null then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true, 'now_s', extract(epoch from clock_timestamp() - v_start), 'orders', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 't', o.t, 'car', o.entry_id, 'kind', o.kind, 'value', o.value) order by o.id)
    from private.endurance_orders o where o.race_id = p_race and o.id > p_after), '[]'));
end $$;

create function public.endurance_commit(p jsonb) returns text language plpgsql security definer set search_path to '' as $$
declare v_race bigint := (p ->> 'race')::bigint; v_h int := (p ->> 'h')::int;
begin
  update private.endurance_state set state = p -> 'state', walls = p -> 'walls', h = v_h, err = null, updated_at = now() where race_id = v_race and worker = (p ->> 'worker')::uuid and h <= v_h;
  if not found then return 'conflicto'; end if;
  insert into public.endurance_snap (race_id, h, data) values (v_race, v_h, p -> 'snap') on conflict (race_id) do update set h = excluded.h, data = excluded.data, updated_at = now();
  insert into public.endurance_events (race_id, seq, t, kind, text, cars, lvl)
    select v_race, (e ->> 'seq')::int, (e ->> 't')::int, e ->> 'kind', e ->> 'text', coalesce((select array_agg(c::bigint) from jsonb_array_elements_text(e -> 'cars') c), '{}'), (e ->> 'lvl')::smallint from jsonb_array_elements(p -> 'events') e on conflict do nothing;
  insert into public.endurance_laps (race_id, car, lap, ms, t, d, ty)
    select v_race, (l ->> 0)::bigint, (l ->> 1)::smallint, (l ->> 2)::int, (l ->> 3)::real, (l ->> 4)::smallint, l ->> 5 from jsonb_array_elements(p -> 'laps') l on conflict do nothing;
  if p ? 'grid' then update public.endurance_races set grid = p -> 'grid' where id = v_race; end if;
  if (p ->> 'done')::boolean then update public.endurance_races set status = 'terminada', results = p -> 'results', finished_at = now() where id = v_race and status <> 'cancelada';
  elsif v_h > 0 then update public.endurance_races set status = 'en_vivo' where id = v_race and status = 'programada'; end if;
  return 'ok';
end $$;

create function public.endurance_release(p_race bigint, p_worker uuid, p_err text default null) returns void language sql security definer set search_path to '' as $$
  update private.endurance_state set worker = null, busy_until = case when p_err is null then null else clock_timestamp() + interval '20 seconds' end, err = coalesce(p_err, err) where race_id = p_race and worker = p_worker
$$;

-- El reloj: una vez por minuto mira si hay una carrera de resistencia por largar o corriendo sin motor. Lo normal es que cada motor llame al siguiente.
create function private.endurance_kick() returns void language plpgsql security definer set search_path to '' as $$
declare v_secret text;
begin
  if not exists (select 1 from public.endurance_races x left join private.endurance_state s on s.race_id = x.id where x.status in ('programada', 'en_vivo') and x.starts_at <= now() + interval '10 minutes' and x.starts_at > now() - interval '30 hours'
    and (s.busy_until is null or s.busy_until < clock_timestamp()) and (s.state is null or x.starts_at <= now() + interval '75 seconds')
    and exists (select 1 from public.endurance_entries e where e.race_id = x.id)) then return; end if;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cmsf1_cron_secret';
  perform net.http_post(url := 'https://ksbhhczhjxorextqynjc.supabase.co/functions/v1/endurance-tick', headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret), body := '{}'::jsonb, timeout_milliseconds := 8000);
end $$;
select cron.schedule('cmsf1-endurance', '* * * * *', 'select private.endurance_kick()');

revoke execute on function private.enduro_mine(bigint), private.enduro_code(), private.endurance_kick() from public;
revoke execute on function public.endurance_claim(text), public.endurance_wall(bigint), public.endurance_order(bigint, text, jsonb), public.endurance_save_race(jsonb), public.endurance_save_entry(jsonb), public.endurance_delete_entry(bigint), public.endurance_admin(bigint) from public, anon;
grant execute on function public.endurance_claim(text), public.endurance_wall(bigint), public.endurance_order(bigint, text, jsonb), public.endurance_save_race(jsonb), public.endurance_save_entry(jsonb), public.endurance_delete_entry(bigint), public.endurance_admin(bigint) to authenticated;
revoke execute on function public.endurance_claim_run(uuid), public.endurance_sync(bigint, uuid, bigint), public.endurance_commit(jsonb), public.endurance_release(bigint, uuid, text) from public, anon, authenticated;
grant execute on function public.endurance_claim_run(uuid), public.endurance_sync(bigint, uuid, bigint), public.endurance_commit(jsonb), public.endurance_release(bigint, uuid, text) to service_role;

-- Las tres carreras: 15:00 de Argentina, 24 horas
insert into public.endurance_races (slug, circuit, name, starts_at) values
  ('24-horas-de-daytona', 'daytona', '24 Horas de Daytona', '2027-01-02T18:00:00Z'),
  ('24-horas-de-le-mans', 'le-mans', '24 Horas de Le Mans', '2027-01-04T18:00:00Z'),
  ('24-horas-de-nurburgring', 'nurburgring', '24 Horas de Nürburgring', '2027-01-06T18:00:00Z');
