-- Menos trabajo para la base durante las sesiones en vivo (el 21/12 se saturó en plena carrera).

-- El reloj de la transmisión pregunta cada 3 s si hay algo en vivo: que no recorra toda la tabla.
create index if not exists race_sims_live_idx on public.race_sims (starts_at) where live and output_hash = 'pendiente';

-- Si la función de la transmisión está tardando, no se le encima otra llamada (cada una recalcula y vuelve a cargar la base).
create table if not exists private.live_kick_guard (id boolean primary key default true check (id), kicked_at timestamptz);
insert into private.live_kick_guard (id) values (true) on conflict do nothing;

-- Muro de boxes: antes buscaba al jefe y releía toda la entrada de la carrera una vez por cada auto (20 veces por pedido).
create or replace function private.my_sim_drivers(p_sim bigint) returns smallint[]
language sql stable security definer set search_path to '' as $$
  select coalesce(array_agg((d ->> 'id')::smallint), '{}')
  from public.profiles pr join public.race_sims s on s.id = p_sim
  cross join lateral jsonb_array_elements(s.input -> 'drivers') d
  where pr.id = auth.uid() and pr.role in ('jefe', 'admin') and pr.team_id is not null and (d ->> 'team_id')::smallint = pr.team_id
$$;
revoke all on function private.my_sim_drivers(bigint) from public, anon, authenticated;

do $$
declare d text;
begin
  d := pg_get_functiondef('public.live_my_cars(bigint)'::regprocedure);
  d := replace(d, 'declare st jsonb;', 'declare v_mine smallint[]; st jsonb;');
  d := replace(d, 'if auth.uid() is null then return; end if;', 'if auth.uid() is null then return; end if;
  v_mine := private.my_sim_drivers(p_sim);
  if v_mine = ''{}'' then return; end if;');
  d := replace(d, 'where private.can_command(p_sim, (e.key)::smallint)', 'where (e.key)::smallint = any (v_mine)');
  d := replace(d, 'select l.state into st from', 'select l.state || ''{}''::jsonb into st from');
  if d !~ 'any \(v_mine\)' or d !~ 'my_sim_drivers' then raise exception 'live_my_cars cambió: revisar'; end if;
  execute d;
  d := pg_get_functiondef('public.weather_outlook(bigint)'::regprocedure);
  d := replace(d, 'select plan, base_ms into w', 'select plan || ''[]''::jsonb as plan, base_ms into w');
  if d !~ 'as plan, base_ms' then raise exception 'weather_outlook cambió: revisar'; end if;
  execute d;
end $$;
