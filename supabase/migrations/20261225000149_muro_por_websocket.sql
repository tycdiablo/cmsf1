-- Muro de boxes por WebSocket. Cada jefe (o piloto con permisos) escucha un canal PRIVADO con sus autos y nada más:
--   muro:<sesión>:<autos>:<versión>     ej.: muro:120:28-32:1a2b3c4d5e6f
-- · Quién puede escuchar lo decide la base, con los mismos permisos que live_wall (private.my_sim_drivers).
-- · La versión depende de quién maneja ese equipo y de los permisos prestados: si el jefe le saca un permiso a un piloto, cambia
--   y el motor deja de mandar al canal viejo en el acto (Realtime sólo revisa los permisos al conectarse).
-- · Sólo se manda a los canales que alguien está mirando (private.wall_watch): cuida el cupo de mensajes.
-- · Nadie puede mandar mensajes: no hay política de insert.

-- 1) Las filas del muro, para los autos que se le pidan. live_my_cars queda igual que antes, pero usando esto.
do $$
declare d text;
begin
  d := pg_get_functiondef('public.live_my_cars(bigint)'::regprocedure);
  d := replace(d, 'FUNCTION public.live_my_cars(p_sim bigint)', 'FUNCTION private.wall_rows(p_sim bigint, p_ids smallint[])');
  d := replace(d, 'if auth.uid() is null then return; end if;', '');
  d := replace(d, 'v_mine := private.my_sim_drivers(p_sim);', 'v_mine := p_ids;');
  d := replace(d, 'if v_mine = ''{}'' then return; end if;', 'if coalesce(cardinality(v_mine), 0) = 0 then return; end if;');
  if d !~ 'private\.wall_rows' or d ~ 'auth\.uid' or d ~ 'my_sim_drivers' or d !~ 'v_mine := p_ids' or d !~ 'any \(v_mine\)' or d !~ 'cardinality' then
    raise exception 'live_my_cars cambió: revisar';
  end if;
  execute d;
end $$;
revoke all on function private.wall_rows(bigint, smallint[]) from public, anon, authenticated;

create or replace function public.live_my_cars(p_sim bigint)
 returns table(driver_id smallint, tyre text, age integer, wear_pct integer, laps_left integer, on_track boolean, lap_kind text, pits integer, manual boolean, box_pending boolean, pace text, is_out boolean, sets jsonb, ers text, battery integer, brakes integer, drs boolean, pending_go jsonb, sector_started_at bigint, laps_done integer, plan jsonb)
 language plpgsql stable security definer set search_path to '' as $$
begin
  if auth.uid() is null then return; end if;
  return query select * from private.wall_rows(p_sim, private.my_sim_drivers(p_sim));
end $$;

create or replace function private.wall_json(p_sim bigint, p_ids smallint[]) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare st jsonb; res jsonb;
begin
  select jsonb_agg(to_jsonb(m) order by m.driver_id) into res from private.wall_rows(p_sim, p_ids) m;
  if res is null then return '[]'; end if;
  select l.state -> 'cars' into st from private.live_state l where l.sim_id = p_sim;
  select jsonb_agg(c || jsonb_build_object('tyre_c', round((st -> (c ->> 'driver_id') ->> 'tt')::numeric),
      'at_ms', case when st -> (c ->> 'driver_id') ? 'tt' then round((st -> (c ->> 'driver_id') ->> 'a')::numeric) end) order by (c ->> 'driver_id')::int)
    into res from jsonb_array_elements(res) c;
  return res;
end $$;
revoke all on function private.wall_json(bigint, smallint[]) from public, anon, authenticated;

create or replace function public.live_wall(p_sim bigint) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
begin
  if auth.uid() is null then return '[]'; end if;
  return private.wall_json(p_sim, private.my_sim_drivers(p_sim));
end $$;

-- 2) Canales que alguien está mirando ahora (dato temporal: se limpia solo)
create table if not exists private.wall_watch (
  sim_id bigint not null references public.race_sims (id) on delete cascade,
  ids smallint[] not null, seen_at timestamptz not null default now(),
  primary key (sim_id, ids)
);
alter table private.wall_watch enable row level security;
revoke all on private.wall_watch from public, anon, authenticated;

create or replace function private.wall_topic(p_sim bigint, p_ids smallint[]) returns text
language plpgsql stable security definer set search_path to '' as $$
declare v_teams smallint[]; v text;
begin
  select array_agg(distinct (d ->> 'team_id')::smallint) into v_teams
    from public.race_sims s cross join lateral jsonb_array_elements(s.input -> 'drivers') d
    where s.id = p_sim and (d ->> 'id')::smallint = any (p_ids);
  select md5(coalesce((select string_agg(p.id::text || p.role::text || p.team_id, ',' order by p.id) from public.profiles p
        where p.team_id = any (v_teams) and p.role in ('jefe', 'admin')), '')
      || '|' || coalesce((select string_agg(g.id::text || g.redeemed_by::text || g.perms::text, ',' order by g.id) from public.team_delegations g
        where g.team_id = any (v_teams) and g.redeemed_by is not null and g.revoked_at is null and (g.expires_at is null or g.expires_at > now())), '')) into v;
  return 'muro:' || p_sim || ':' || array_to_string(p_ids, '-') || ':' || left(v, 12);
end $$;
revoke all on function private.wall_topic(bigint, smallint[]) from public, anon, authenticated;

-- 3) Lo que pide la página: sus autos ahora + el canal por donde siguen llegando. Repetirlo cada minuto avisa que sigue mirando.
create or replace function public.live_wall_open(p_sim bigint) returns jsonb
language plpgsql volatile security definer set search_path to '' as $$
declare v_ids smallint[]; v_at bigint := floor(extract(epoch from clock_timestamp()) * 1000); v_cars jsonb; v_topic text;
begin
  if auth.uid() is null then return jsonb_build_object('cars', '[]'::jsonb, 'topic', null, 'at', v_at); end if;
  select coalesce(array_agg(x order by x), '{}') into v_ids from unnest(private.my_sim_drivers(p_sim)) x;
  v_cars := private.wall_json(p_sim, v_ids);
  if cardinality(v_ids) > 0 and exists (select 1 from public.race_sims s where s.id = p_sim and s.live and s.output_hash = 'pendiente')
     and exists (select 1 from public.feature_flags f where f.key = 'realtime' and f.enabled) then
    insert into private.wall_watch as w (sim_id, ids) values (p_sim, v_ids)
      on conflict (sim_id, ids) do update set seen_at = now() where w.seen_at < now() - interval '20 seconds';
    v_topic := private.wall_topic(p_sim, v_ids);
  end if;
  return jsonb_build_object('cars', v_cars, 'topic', v_topic, 'at', v_at);
end $$;
revoke all on function public.live_wall_open(bigint) from public, anon;
grant execute on function public.live_wall_open(bigint) to authenticated;

-- 4) Lo que pide el motor después de cada guardado: qué mandar y a qué canal
create or replace function public.live_wall_cast(p_sim bigint) returns jsonb
language plpgsql volatile security definer set search_path to '' as $$
declare v_all smallint[]; v_cars jsonb; v_at bigint := floor(extract(epoch from clock_timestamp()) * 1000); res jsonb;
begin
  delete from private.wall_watch where seen_at < now() - interval '10 minutes';
  select array_agg(distinct x) into v_all from private.wall_watch w cross join lateral unnest(w.ids) x
    where w.sim_id = p_sim and w.seen_at > now() - interval '150 seconds';
  if v_all is null then return '[]'; end if;
  v_cars := private.wall_json(p_sim, v_all);
  select jsonb_agg(jsonb_build_object('topic', private.wall_topic(p_sim, w.ids), 'payload', jsonb_build_object('at', v_at, 'cars',
      (select coalesce(jsonb_agg(c order by (c ->> 'driver_id')::int), '[]') from jsonb_array_elements(v_cars) c where (c ->> 'driver_id')::smallint = any (w.ids)))))
    into res from private.wall_watch w where w.sim_id = p_sim and w.seen_at > now() - interval '150 seconds';
  return coalesce(res, '[]');
end $$;
revoke all on function public.live_wall_cast(bigint) from public, anon, authenticated;
grant execute on function public.live_wall_cast(bigint) to service_role;

-- 5) Permiso para escuchar: TODOS los autos del canal tienen que ser de quien escucha, y la versión tiene que ser la vigente
create or replace function private.can_hear_wall(p_topic text) returns boolean
language plpgsql stable security definer set search_path to '' as $$
declare v_sim bigint; v_ids smallint[];
begin
  if auth.uid() is null or p_topic is null or p_topic !~ '^muro:[0-9]{1,15}:[0-9]{1,4}(-[0-9]{1,4}){0,7}:[0-9a-f]{12}$' then return false; end if;
  v_sim := split_part(p_topic, ':', 2)::bigint;
  v_ids := string_to_array(split_part(p_topic, ':', 3), '-')::smallint[];
  return coalesce(v_ids <@ private.my_sim_drivers(v_sim), false) and p_topic = private.wall_topic(v_sim, v_ids);
end $$;
revoke all on function private.can_hear_wall(text) from public, anon;
grant execute on function private.can_hear_wall(text) to authenticated;

drop policy if exists "escuchar mi muro" on realtime.messages;
create policy "escuchar mi muro" on realtime.messages for select to authenticated
  using (realtime.messages.extension = 'broadcast' and private.can_hear_wall((select realtime.topic())));
