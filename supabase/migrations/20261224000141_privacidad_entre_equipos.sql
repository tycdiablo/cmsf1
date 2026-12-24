-- Privacidad entre equipos (24/12). Todo lo que se saca de la parte pública queda guardado en private.race_sim_secrets.

-- 1) Lo que se publica de cada sesión. Hasta hoy, al terminar, reveal_sim() publicaba para todos los atributos de los autos,
-- estrategias, planes, desgaste de motor y órdenes de TODOS los equipos (era para la página Verificar, que se eliminó).
update private.race_sim_secrets x
set hidden = coalesce((select jsonb_object_agg(e.key, e.value) from jsonb_each(s.input) e
      where e.key in ('cars', 'strategies', 'custom_strategies', 'auto_new', 'plans', 'prep', 'practice', 'pu_wear', 'decisions', 'drivers')), '{}') || x.hidden,
    seed = coalesce(x.seed, s.seed)
from public.race_sims s where s.id = x.sim_id;

update public.race_sims s
set seed = null,
    input = (s.input - array['cars', 'strategies', 'custom_strategies', 'auto_new', 'plans', 'prep', 'practice', 'pu_wear', 'decisions'])
      || jsonb_build_object('drivers', (select coalesce(jsonb_agg(d.v - 'rating' order by d.o), '[]') from jsonb_array_elements(s.input -> 'drivers') with ordinality d(v, o)))
where exists (select 1 from private.race_sim_secrets x where x.sim_id = s.id and x.hidden ? 'drivers' and x.hidden ? 'cars');

-- La llaman race_clock, cancel_race_sim y admin_repeat_session: ya no publica nada.
create or replace function private.reveal_sim(p_sim bigint) returns void language sql security definer set search_path = '' as $$ select $$;

-- La lista pública de pilotos ahora también está completa en lo privado: al reanudar una carrera no hay que sacarla de lo público.
create or replace function public.live_resume_pending() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'from_sim', r.from_sim, 'cut_ms', r.cut_ms, 'lap', r.lap, 'seed', x.seed,
    'input', s.input - 'decisions', 'hidden', x.hidden - 'decisions',
    'decisions', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 't', d.t_ms, 'driver_id', d.driver_id, 'kind', d.kind, 'value', d.value) order by d.t_ms, d.id)
                           from private.live_decisions d where d.sim_id = s.id and d.t_ms <= r.cut_ms), '[]'))), '[]')
  from private.race_resumes r join public.race_sims s on s.id = r.from_sim join private.race_sim_secrets x on x.sim_id = s.id
  where r.new_sim is null and r.resume_at <= now() and s.status = 'anulada'
$$;

-- 2) Setup ideal: el código es público y se podía calcular. Ahora entra una clave al azar que sólo existe en la base.
create table if not exists private.app_secrets (key text primary key, value text not null, created_at timestamptz not null default now());
alter table private.app_secrets enable row level security;
revoke all on private.app_secrets from public, anon, authenticated;
insert into private.app_secrets (key, value) values ('setup', encode(extensions.gen_random_bytes(24), 'hex')) on conflict (key) do nothing;

create or replace function private.setup_ideal(p_race smallint, p_driver smallint, p_key text) returns numeric
language sql stable security definer set search_path = '' as $$
  select case when b is null then 25 + (abs(hashtext(p_race::text || ':' || p_driver::text || ':' || p_key)::bigint) % 51)
    else least(95, greatest(5, b
      + (abs(hashtext(k || ':gusto:' || p_driver::text || ':' || p_key)::bigint) % 21) - 10
      + (abs(hashtext(k || ':' || p_race::text || ':' || p_driver::text || ':' || p_key)::bigint) % 21) - 10)) end
  from (select (private.setup_circuit_base(p_race) ->> p_key)::numeric b, (select value from private.app_secrets where key = 'setup') k) x
$$;
revoke all on function private.setup_ideal(smallint, smallint, text) from public, anon, authenticated;

-- La opinión del piloto en un test sólo existe cuando el test ya empezó (antes alcanzaba con que estuviera cargado)
create or replace function public.setup_feedback(p_race smallint, p_driver smallint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me record; v jsonb; k text; ideal numeric; cur numeric; hints jsonb := '{}'; sc numeric;
begin
  if not private.flag('setups') then raise exception 'Esta función está desactivada.'; end if;
  select * into me from private.my_team_season('setup', p_driver);
  if not private.my_driver_check(p_driver, me.team_id) then raise exception 'Ese piloto no es de tu equipo.'; end if;
  if not (exists (select 1 from public.race_sessions s where s.race_id = p_race and s.session::text like 'practica%' and s.starts_at <= now())
          or exists (select 1 from public.pretests t where t.race_id = p_race and t.starts_at <= now() and not coalesce(t.cancelled, false))) then
    return jsonb_build_object('available', false, 'punto_de_partida_del_circuito', private.setup_circuit_base(p_race));
  end if;
  select cs.setup into v from public.car_setups cs where cs.race_id = p_race and cs.driver_id = p_driver;
  v := coalesce(v, '{}');
  foreach k in array array['front_wing', 'rear_wing', 'ride_height', 'suspension', 'differential', 'brake_bias', 'tyre_pressure', 'gearing'] loop
    ideal := private.setup_ideal(p_race, p_driver, k);
    cur := coalesce((v ->> k)::numeric, 50);
    hints := hints || jsonb_build_object(k, jsonb_build_object(
      'dir', case when abs(cur - ideal) <= 6 then 'ok' when cur < ideal then 'subir' else 'bajar' end,
      'mag', case when abs(cur - ideal) <= 6 then 'nada' when abs(cur - ideal) <= 16 then 'poco' else 'mucho' end));
  end loop;
  sc := private.setup_score(p_race, p_driver, v);
  return jsonb_build_object('available', true, 'punto_de_partida_del_circuito', private.setup_circuit_base(p_race), 'hints', hints,
    'band', case when sc >= 90 then 'excelente' when sc >= 75 then 'buena' when sc >= 60 then 'regular' else 'mala' end);
end $$;

-- 3) Chat del equipo: el jefe por su perfil; el piloto por el equipo donde corre HOY (el perfil puede quedar con el equipo viejo).
create or replace function private.chat_team_member(p_team smallint) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and (
      (p.role in ('jefe', 'admin') and p.team_id = p_team)
      or (p.driver_id is not null and exists (select 1 from public.season_entries e join public.seasons s on s.id = e.season_id and s.status = 'activa'
                 where e.driver_id = p.driver_id and e.team_id = p_team))))
$$;
-- "Acá sólo los ven ustedes": tampoco lo leen los admins de otros equipos
drop policy "chat lectura por canal" on public.session_chat;
create policy "chat lectura por canal" on public.session_chat for select to anon, authenticated
  using (team_id is null or (select private.chat_team_member(session_chat.team_id)));
drop policy "chat escribe por canal" on public.session_chat;
create policy "chat escribe por canal" on public.session_chat for insert to authenticated
  with check (user_id = (select auth.uid()) and (team_id is null or (select private.chat_team_member(session_chat.team_id))));
create or replace function private.chat_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.user_id := auth.uid();
  new.user_name := private.actor_name();
  if new.team_id is not null and not (select private.chat_team_member(new.team_id)) then
    raise exception 'Ese canal es sólo para tu equipo.';
  end if;
  if not (select chat_enabled from public.settings limit 1) then raise exception 'El chat está desactivado.'; end if;
  if (select count(*) from public.session_chat where user_id = new.user_id and created_at > now() - interval '6 seconds') >= 4 then
    raise exception 'Despacio: esperá unos segundos antes de mandar otro mensaje.';
  end if;
  return new;
end $$;

-- Fotos y audios del canal del equipo: bucket privado, carpeta <equipo>/<usuario>/…, se abren con dirección firmada
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
select 'chat-equipo', 'chat-equipo', false, file_size_limit, allowed_mime_types from storage.buckets where id = 'chat'
on conflict (id) do nothing;
create or replace function private.chat_folder_ok(p_name text) returns boolean language sql stable security definer set search_path = '' as $$
  select case when split_part(p_name, '/', 1) ~ '^[0-9]{1,4}$' then private.chat_team_member(split_part(p_name, '/', 1)::smallint) else false end
$$;
create policy "chat equipo ve" on storage.objects for select to authenticated using (bucket_id = 'chat-equipo' and private.chat_folder_ok(name));
create policy "chat equipo sube" on storage.objects for insert to authenticated
  with check (bucket_id = 'chat-equipo' and (storage.foldername(name))[2] = (select auth.uid())::text and private.chat_folder_ok(name));
create policy "chat equipo borra" on storage.objects for delete to authenticated
  using (bucket_id = 'chat-equipo' and (storage.foldername(name))[2] = (select auth.uid())::text and private.chat_folder_ok(name));

-- 4) Contratos y reparaciones: sólo el jefe (o un admin), no cualquier cuenta con ese equipo en el perfil
drop policy "contratos borrar" on public.driver_contracts;
create policy "contratos borrar" on public.driver_contracts for delete to authenticated
  using ((select private.is_admin()) or (team_id = (select private.my_team()) and (select private.my_role()) = 'jefe' and status = 'pendiente'));
drop policy "contratos ve su equipo o admin" on storage.objects;
create policy "contratos ve su equipo o admin" on storage.objects for select to authenticated
  using (bucket_id = 'contracts' and ((select private.is_admin()) or ((storage.foldername(name))[1] = (select private.my_team())::text and (select private.my_role()) = 'jefe')));
drop policy "contratos borra su equipo o admin" on storage.objects;
create policy "contratos borra su equipo o admin" on storage.objects for delete to authenticated
  using (bucket_id = 'contracts' and ((select private.is_admin()) or ((storage.foldername(name))[1] = (select private.my_team())::text and (select private.my_role()) = 'jefe')));
drop policy "reparaciones ver" on public.repair_reports;
create policy "reparaciones ver" on public.repair_reports for select to authenticated
  using ((select private.is_admin()) or (team_id = (select private.my_team()) and (select private.my_role()) = 'jefe')
      or (team_id = (select private.deleg_team()) and ((select private.deleg_can('motor')) or (select private.deleg_can('finanzas')))));

-- 5) Fotos: cada jefe sube sólo a la carpeta de su equipo (teams/<slug>)
drop policy "jefe sube fotos de equipo" on storage.objects;
create policy "jefe sube fotos de equipo" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = 'teams' and (select private.my_role()) = 'jefe'
    and (storage.foldername(name))[2] = (select t.slug from public.teams t where t.id = (select private.my_team())));

-- 6) Datos de práctica: de los autos que corrieron PARA ese equipo en cada sesión (no por el equipo actual del piloto)
create or replace function public.weekend_practice(p_race integer)
returns table(driver_id smallint, practice_laps integer, tyre text, long_laps integer, long_avg_ms integer, deg_ms integer)
language sql stable security definer set search_path = '' as $$
  with me as (
    select p.role, p.team_id, p.driver_id from public.profiles p where p.id = auth.uid()
  ), dl as materialized (select x id from private.deleg_drivers(array['estrategia']) x
  ), mine as materialized (
    select s.id sim_id, (d ->> 'id')::smallint id
    from public.race_sims s cross join lateral jsonb_array_elements(s.input -> 'drivers') d, me
    where s.race_id = p_race and s.session::text like 'practica%' and s.status <> 'anulada' and private.sim_visible(s.id)
      and ((me.role in ('jefe', 'admin') and me.team_id is not null and (d ->> 'team_id')::smallint = me.team_id)
        or (d ->> 'id')::smallint = me.driver_id
        or ((d ->> 'id')::smallint in (select id from dl) and (d ->> 'team_id')::smallint = (select private.deleg_team())))
  ), laps as (
    select l.driver_id, count(*)::int n from private.race_laps l join mine m on m.sim_id = l.sim_id and m.id = l.driver_id
    where not l.deleted and l.lap_ms > 0 and l.reveal_at <= now() group by l.driver_id
  ), lr as (
    select l.driver_id, l.tyre, count(*)::int n, round(avg(l.lap_ms))::int a, round(coalesce(regr_slope(l.lap_ms, l.tyre_age), 0))::int d
    from private.long_run_laps l join mine m on m.sim_id = l.sim_id and m.id = l.driver_id
    where l.race_id = p_race and l.reveal_at <= now() group by l.driver_id, l.tyre
  )
  select laps.driver_id::smallint, laps.n, lr.tyre, lr.n, lr.a, lr.d
  from laps left join lr on lr.driver_id = laps.driver_id order by laps.driver_id, lr.tyre
$$;

-- 7) Resultados históricos: tampoco se pueden mover a una carrera que no sea histórica
drop policy "admin corrige historicos" on public.race_results;
create policy "admin corrige historicos" on public.race_results for update to authenticated
  using ((select private.is_admin()) and exists (select 1 from public.races r join public.seasons s on s.id = r.season_id where r.id = race_results.race_id and s.source = 'fgc'))
  with check ((select private.is_admin()) and exists (select 1 from public.races r join public.seasons s on s.id = r.season_id where r.id = race_results.race_id and s.source = 'fgc'));
