-- Mónaco (23/12): con los permisos prestados (mig 135) cada consulta de los jefes revisaba los permisos auto por auto. Mismas reglas, hechas
-- una sola vez por consulta y en plpgsql (guarda el plan entre pedidos; las funciones SQL «security definer» se planifican cada vez).

create or replace function private.my_deleg() returns public.team_delegations
language plpgsql stable security definer set search_path to '' as $$
declare g public.team_delegations; u uuid := auth.uid();
begin
  if u is null or not exists (select 1 from public.team_delegations t where t.redeemed_by = u and t.revoked_at is null) then return null; end if;
  select t.* into g from public.team_delegations t
  join public.profiles p on p.id = t.redeemed_by and p.role = 'piloto'
  join public.drivers d on d.id = p.driver_id and coalesce(d.team_id, t.team_id) = t.team_id
  join public.seasons s on s.status = 'activa'
  join public.season_entries e on e.season_id = s.id and e.driver_id = p.driver_id and e.team_id = t.team_id
  join public.profiles b on b.id = t.created_by and b.role in ('jefe', 'admin') and b.team_id = t.team_id
  where t.redeemed_by = u and t.revoked_at is null and (t.expires_at is null or t.expires_at > now())
  order by t.redeemed_at desc limit 1;
  if g.id is null then return null; end if;
  return g;
end $$;

create or replace function private.deleg_team() returns smallint
language plpgsql stable security definer set search_path to '' as $$
declare g public.team_delegations;
begin g := private.my_deleg(); return g.team_id; end $$;

create or replace function private.deleg_drivers(p_perms text[]) returns setof smallint
language plpgsql stable security definer set search_path to '' as $$
declare g public.team_delegations;
begin
  g := private.my_deleg();
  if g.id is null then return; end if;
  return query select e.driver_id from public.seasons s
    join public.season_entries e on e.season_id = s.id and e.team_id = g.team_id
    where s.status = 'activa' and (g.perms -> 'd' -> e.driver_id::text) ?| p_perms;
end $$;

create or replace function private.can_command(p_sim bigint, p_driver smallint) returns boolean
language plpgsql stable security definer set search_path to '' as $$
declare v_team smallint;
begin
  select pr.team_id into v_team from public.profiles pr where pr.id = auth.uid() and pr.role in ('jefe', 'admin');
  if v_team is null then return false; end if;
  return exists (select 1 from public.race_sims s where s.id = p_sim
    and (s.input -> 'drivers') @> jsonb_build_array(jsonb_build_object('id', p_driver, 'team_id', v_team)));
end $$;

-- Autos de esa sesión que maneja quien consulta: los de su equipo (jefe) o los que le prestaron con alguno de esos permisos
create or replace function private.sim_drivers_for(p_sim bigint, p_perms text[]) returns smallint[]
language plpgsql stable security definer set search_path to '' as $$
declare v_team smallint; g public.team_delegations; v_ids smallint[] := '{}';
begin
  if auth.uid() is null then return '{}'; end if;
  select pr.team_id into v_team from public.profiles pr where pr.id = auth.uid() and pr.role in ('jefe', 'admin');
  g := private.my_deleg();
  if g.id is not null then v_ids := array(select private.deleg_drivers(p_perms)); end if;
  if v_team is null and v_ids = '{}' then return '{}'; end if;
  return coalesce((select array_agg((d ->> 'id')::smallint)
    from public.race_sims s cross join lateral jsonb_array_elements(s.input -> 'drivers') d
    where s.id = p_sim and ((d ->> 'team_id')::smallint = v_team
      or ((d ->> 'team_id')::smallint = g.team_id and (d ->> 'id')::smallint = any (v_ids)))), '{}');
end $$;
revoke all on function private.sim_drivers_for(bigint, text[]) from public, anon, authenticated;

create or replace function private.my_sim_drivers(p_sim bigint) returns smallint[]
language plpgsql stable security definer set search_path to '' as $$
begin return private.sim_drivers_for(p_sim, array['pista', 'boxes', 'ritmo', 'equipo', 'retirar']); end $$;

do $mig$
declare src text; nw text;
begin
  -- my_race_plan: los autos propios se calculan una vez y, si no hay ninguno, no se lee nada más
  src := replace(pg_get_functiondef('public.my_race_plan(bigint)'::regprocedure), E'\r', '');
  nw := replace(src, 'k int; prev int;', 'v_mine smallint[]; k int; prev int;');
  nw := replace(nw, 'if auth.uid() is null then return res; end if;',
    E'v_mine := private.sim_drivers_for(p_sim, array[''boxes'', ''estrategia'']);\n  if v_mine = ''{}'' then return res; end if;');
  nw := replace(nw, 'where private.can_order(p_sim, (d ->> ''id'')::smallint, ''plan'') order by 1', 'where (d ->> ''id'')::smallint = any (v_mine) order by 1');
  if nw = src or position('can_order' in nw) > 0 or position('sim_drivers_for' in nw) = 0 or position('v_mine smallint[]' in nw) = 0 then raise exception 'my_race_plan cambió'; end if;
  nw := replace(nw, 'select l.state into st', 'select l.state || ''{}''::jsonb into st');
  execute nw;
end $mig$;
