-- Romper el parc fermé (pedido del usuario, 21/12). Interruptor parc_break (arranca APAGADO hasta desplegar el motor).
-- Con el parc fermé cerrado el jefe puede cambiar setup, motor, chasis, piezas y mejoras, pero ese auto larga desde la
-- calle de boxes (pit_starts) en la sesión que protege el parc fermé: la sprint si todavía no se corrió, si no la carrera.
-- Pasarse del límite de componentes DURANTE un fin de semana (desde la primera sesión) también es largar desde boxes;
-- entre fechas o por una rotura sigue siendo la sanción de lugares. Cuando la sesión ya está armada no se toca nada.
insert into public.feature_flags (key, label, description, enabled)
values ('parc_break', 'Romper el parc fermé (largar desde boxes)',
  'Con el parc fermé cerrado los jefes pueden cambiar setup, motor, chasis, piezas y mejoras, pero ese auto larga desde la calle de boxes. También si se pasa del límite de componentes del motor durante el fin de semana.', false)
on conflict (key) do nothing;

create table if not exists public.pit_starts (
  id bigint generated always as identity primary key,
  race_id smallint not null references public.races (id) on delete cascade,
  session text not null check (session in ('carrera', 'sprint')),
  driver_id smallint not null references public.drivers (id) on delete cascade,
  team_id smallint not null references public.teams (id) on delete cascade,
  reasons text[] not null default '{}',
  created_at timestamptz not null default now(),
  created_by_name text,
  unique (race_id, session, driver_id)
);
alter table public.pit_starts enable row level security;
drop policy if exists "lectura publica" on public.pit_starts;
create policy "lectura publica" on public.pit_starts for select using (true);
revoke all on public.pit_starts from anon, authenticated;
grant select on public.pit_starts to anon, authenticated;

create or replace function private.race_sealed(p_race smallint, p_session text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.race_sims s where s.race_id = p_race and s.session::text = p_session and s.status <> 'anulada')
$$;
-- Sesión que protege el parc fermé de esa carrera ahora
create or replace function private.parc_session(p_race smallint) returns text
language sql stable security definer set search_path = '' as $$
  select case when exists (select 1 from public.race_sessions s where s.race_id = p_race and s.session::text = 'clasificacion_sprint')
    and not exists (select 1 from public.race_sims m where m.race_id = p_race and m.session::text = 'sprint' and m.status = 'terminada')
    then 'sprint' else 'carrera' end
$$;
create or replace function private.pit_start_add(p_race smallint, p_session text, p_team smallint, p_driver smallint, p_reason text) returns void
language sql security definer set search_path = '' as $$
  insert into public.pit_starts as t (race_id, session, driver_id, team_id, reasons, created_by_name)
  values (p_race, p_session, p_driver, p_team, array[p_reason], private.actor_name())
  on conflict (race_id, session, driver_id) do update
    set reasons = case when excluded.reasons[1] = any(t.reasons) then t.reasons else t.reasons || excluded.reasons end
$$;
-- Puerta única: si no hay parc fermé no hace nada; si lo hay, exige confirmación y anota la largada desde boxes
create or replace function private.parc_break(p_season smallint, p_team smallint, p_drivers smallint[], p_what text, p_ok boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare r smallint; s text; d smallint;
begin
  if not private.in_parc_ferme(p_season) then return false; end if;
  if not private.flag('parc_break') then raise exception 'Parc fermé: no se puede cambiar nada hasta que termine la carrera.'; end if;
  select x.id into r from public.races x where x.season_id = p_season and x.status <> 'terminada'
    and now() >= coalesce(private.parc_ferme_start(x.id), 'infinity'::timestamptz) order by x.round limit 1;
  s := private.parc_session(r);
  if private.race_sealed(r, s) then raise exception 'La % ya está armada: no se puede tocar el auto hasta que termine.', s; end if;
  if not coalesce(p_ok, false) then raise exception 'Parc fermé: si cambiás esto, el auto larga la % desde la calle de boxes. Confirmalo desde Mi equipo.', s; end if;
  foreach d in array coalesce(p_drivers, '{}'::smallint[]) loop
    perform private.pit_start_add(r, s, p_team, d, p_what || ' en parc fermé');
  end loop;
  return true;
end $$;
-- Carrera del fin de semana en curso (ya empezó la primera sesión y la carrera no está armada), o null entre fechas
create or replace function private.weekend_race(p_season smallint) returns smallint
language sql stable security definer set search_path = '' as $$
  select r.id from public.races r where r.season_id = p_season and r.status <> 'terminada'
    and now() >= (select min(s.starts_at) from public.race_sessions s where s.race_id = r.id)
    and not private.race_sealed(r.id, 'carrera') order by r.round limit 1
$$;
create or replace function private.team_drivers(p_season smallint, p_team smallint) returns setof smallint
language sql stable security definer set search_path = '' as $$
  select e.driver_id from public.season_entries e where e.season_id = p_season and e.team_id = p_team
$$;
revoke all on function private.race_sealed(smallint, text), private.parc_session(smallint), private.weekend_race(smallint), private.team_drivers(smallint, smallint),
  private.pit_start_add(smallint, text, smallint, smallint, text), private.parc_break(smallint, smallint, smallint[], text, boolean) from public, anon, authenticated;

create or replace function public.parc_ferme_info(p_race smallint) returns jsonb
language sql stable security definer set search_path = '' as $$
  with x as (select private.parc_ferme_start(p_race) as t, private.parc_session(p_race) as s,
    (select r.status <> 'terminada' from public.races r where r.id = p_race) as alive)
  select jsonb_build_object(
    'from', x.t,
    'active', x.alive and now() >= coalesce(x.t, 'infinity'::timestamptz),
    'sprint_open', exists (select 1 from public.race_sims m where m.race_id = p_race and m.session::text = 'sprint' and m.status = 'terminada')
                   and now() < coalesce(x.t, 'infinity'::timestamptz),
    'session', x.s,
    'can_break', x.alive and now() >= coalesce(x.t, 'infinity'::timestamptz) and private.flag('parc_break') and not private.race_sealed(p_race, x.s),
    'weekend', private.flag('parc_break') and exists (select 1 from public.races r where r.id = p_race and private.weekend_race(r.season_id) = r.id)
  ) from x
$$;

-- Las funciones de siempre, con un parámetro más (p_break = el jefe confirma que larga desde boxes)
do $do$
declare d text; n text;
  procedure_missing constant text := 'No se encontró el texto esperado en ';
begin
  -- setup
  d := pg_get_functiondef('public.save_setup(smallint, smallint, jsonb)'::regprocedure);
  n := replace(d, 'p_values jsonb)', 'p_values jsonb, p_break boolean DEFAULT false)');
  n := replace(n, 'if private.setup_locked(p_race) then raise exception ''Parc fermé: el setup quedó congelado.''; end if;',
    'if exists (select 1 from public.races r where r.id = p_race and r.status = ''terminada'') then raise exception ''Esa carrera ya terminó.''; end if;
  if private.setup_locked(p_race) then perform private.parc_break(me.season_id, me.team_id, array[p_driver], ''Cambio de setup'', p_break); end if;');
  if position('parc_break' in n) = 0 or position('p_break boolean' in n) = 0 then raise exception '% save_setup', procedure_missing; end if;
  drop function public.save_setup(smallint, smallint, jsonb); execute n;

  -- motor
  d := pg_get_functiondef('public.pu_replace(smallint, text)'::regprocedure);
  n := replace(d, 'p_part text)', 'p_part text, p_break boolean DEFAULT false)');
  n := replace(n, 'pen boolean := false;', 'pen boolean := false; pit boolean := false; wk smallint;');
  n := replace(n, 'if private.in_parc_ferme(me.season_id) then raise exception ''Parc fermé: no se puede cambiar nada hasta que termine la carrera.''; end if;', '');
  n := replace(n, 'select * into st from public.settings limit 1;',
    'pit := private.parc_break(me.season_id, me.team_id, array[p_driver], ''Cambio de '' || p_part, p_break);
  select * into st from public.settings limit 1;');
  n := replace(n, 'if n > st.pu_limit and st.pu_grid_penalty > 0 then',
    'wk := case when private.flag(''parc_break'') then private.weekend_race(me.season_id) end;
  if n > st.pu_limit and wk is not null then
    perform private.pit_start_add(wk, ''carrera'', me.team_id, p_driver, format(''%s n.º %s del auto (límite %s)'', p_part, n, st.pu_limit));
    pit := true;
  elsif n > st.pu_limit and st.pu_grid_penalty > 0 then');
  n := replace(n, '''penalty'', pen,', '''penalty'', pen, ''pit_start'', pit,');
  if position('parc_break(' in n) = 0 or position('weekend_race' in n) = 0 or position('p_break boolean' in n) = 0 or position('''pit_start''' in n) = 0
     or position('Parc fermé: no se puede' in n) > 0 then raise exception '% pu_replace', procedure_missing; end if;
  drop function public.pu_replace(smallint, text); execute n;

  -- chasis
  d := pg_get_functiondef('public.chassis_replace(smallint, text)'::regprocedure);
  n := replace(d, 'p_part text)', 'p_part text, p_break boolean DEFAULT false)');
  n := replace(n, 'if private.in_parc_ferme(me.season_id) then raise exception ''Parc fermé: no se puede cambiar nada hasta que termine la carrera.''; end if;', '');
  n := replace(n, 'select * into st from public.settings limit 1;',
    'perform private.parc_break(me.season_id, me.team_id, array[p_driver], ''Cambio de '' || p_part, p_break);
  select * into st from public.settings limit 1;');
  if position('parc_break(' in n) = 0 or position('p_break boolean' in n) = 0 or position('Parc fermé: no se puede' in n) > 0 then raise exception '% chassis_replace', procedure_missing; end if;
  drop function public.chassis_replace(smallint, text); execute n;

  -- piezas del depósito
  d := pg_get_functiondef('public.part_use(bigint, boolean, smallint)'::regprocedure);
  n := replace(d, 'p_driver smallint DEFAULT NULL::smallint)', 'p_driver smallint DEFAULT NULL::smallint, p_break boolean DEFAULT false)');
  n := replace(n, 'if private.in_parc_ferme(me.season_id) then raise exception ''Parc fermé: no se pueden cambiar piezas ahora.''; end if;', '');
  n := replace(n, 'if p_use then',
    'perform private.parc_break(me.season_id, me.team_id, array(select t from private.team_drivers(u.season_id, u.team_id) t
    where case when p_use then p_driver is null or t = p_driver or exists (select 1 from public.part_units x join public.rd_catalog y on y.id = x.catalog_id
        where x.season_id = u.season_id and x.team_id = u.team_id and x.status = ''montada'' and x.driver_id is null and y.area = c.area and y.part = c.part)
      else u.driver_id is null or t = u.driver_id end), case when p_use then ''Montaje de '' else ''Desmontaje de '' end || c.name, p_break);
  if p_use then');
  if position('parc_break(' in n) = 0 or position('p_break boolean' in n) = 0 or position('no se pueden cambiar' in n) > 0 then raise exception '% part_use', procedure_missing; end if;
  drop function public.part_use(bigint, boolean, smallint); execute n;

  -- mejoras: prender/apagar y pasar de auto
  d := pg_get_functiondef('public.rd_toggle(bigint, boolean)'::regprocedure);
  n := replace(d, 'p_active boolean)', 'p_active boolean, p_break boolean DEFAULT false)');
  n := replace(n, 'if private.in_parc_ferme(me.season_id) then raise exception ''Parc fermé: no se puede cambiar lo que usa el auto ahora.''; end if;', '');
  n := replace(n, 'update public.rd_projects set active',
    'if p.active is distinct from p_active then
    perform private.parc_break(me.season_id, me.team_id, array(select t from private.team_drivers(p.season_id, p.team_id) t where p.driver_id is null or t = p.driver_id), ''Cambio de mejoras'', p_break);
  end if;
  update public.rd_projects set active');
  if position('parc_break(' in n) = 0 or position('p_break boolean' in n) = 0 or position('no se puede cambiar' in n) > 0 then raise exception '% rd_toggle', procedure_missing; end if;
  drop function public.rd_toggle(bigint, boolean); execute n;

  d := pg_get_functiondef('public.rd_assign(bigint, smallint)'::regprocedure);
  n := replace(d, 'p_driver smallint)', 'p_driver smallint, p_break boolean DEFAULT false)');
  n := replace(n, 'if private.in_parc_ferme(me.season_id) then raise exception ''Parc fermé: no se puede cambiar lo que usa el auto ahora.''; end if;', '');
  n := replace(n, 'update public.rd_projects set driver_id',
    'if p.status = ''instalada'' then
    perform private.parc_break(me.season_id, me.team_id, array(select t from private.team_drivers(p.season_id, p.team_id) t
      where (p.driver_id is null or t = p.driver_id) is distinct from (p_driver is null or t = p_driver)), ''Cambio de mejoras'', p_break);
  end if;
  update public.rd_projects set driver_id');
  if position('parc_break(' in n) = 0 or position('p_break boolean' in n) = 0 or position('no se puede cambiar' in n) > 0 then raise exception '% rd_assign', procedure_missing; end if;
  drop function public.rd_assign(bigint, smallint); execute n;

  -- instalar una mejora: el automático de la IA sigue frenado por el parc fermé (rd_install_core sin permiso)
  d := pg_get_functiondef('private.rd_install_core(bigint)'::regprocedure);
  n := replace(d, 'p_project bigint)', 'p_project bigint, p_allowed boolean DEFAULT false)');
  n := replace(n, 'if private.in_parc_ferme(p.season_id) then', 'if not p_allowed and private.in_parc_ferme(p.season_id) then');
  if position('not p_allowed' in n) = 0 or position('p_allowed boolean' in n) = 0 then raise exception '% rd_install_core', procedure_missing; end if;
  drop function private.rd_install_core(bigint); execute n;
end $do$;
revoke all on function private.rd_install_core(bigint, boolean) from public, anon, authenticated;

drop function public.rd_install(bigint);
create function public.rd_install(p_project bigint, p_break boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare me record; p public.rd_projects; broke boolean;
begin
  select * into me from private.my_team_season();
  select * into p from public.rd_projects where id = p_project and team_id = me.team_id;
  if p.id is null then raise exception 'No es un proyecto de tu equipo.'; end if;
  broke := private.parc_break(me.season_id, me.team_id, array(select t from private.team_drivers(p.season_id, p.team_id) t where p.driver_id is null or t = p.driver_id), 'Mejora instalada', p_break);
  perform private.rd_install_core(p_project, broke);
end $$;

revoke all on function public.rd_install(bigint, boolean), public.rd_assign(bigint, smallint, boolean), public.rd_toggle(bigint, boolean, boolean),
  public.part_use(bigint, boolean, smallint, boolean), public.chassis_replace(smallint, text, boolean), public.pu_replace(smallint, text, boolean),
  public.save_setup(smallint, smallint, jsonb, boolean) from public, anon;
grant execute on function public.rd_install(bigint, boolean), public.rd_assign(bigint, smallint, boolean), public.rd_toggle(bigint, boolean, boolean),
  public.part_use(bigint, boolean, smallint, boolean), public.chassis_replace(smallint, text, boolean), public.pu_replace(smallint, text, boolean),
  public.save_setup(smallint, smallint, jsonb, boolean) to authenticated;

-- Volver a montar un componente usado (del motor o del chasis): gratis, no cuenta como uno nuevo. Los que se rompieron no sirven.
alter table public.pu_units add column if not exists broken boolean not null default false, add column if not exists mounted_at timestamptz;
alter table public.chassis_units add column if not exists broken boolean not null default false, add column if not exists mounted_at timestamptz;
update public.pu_units u set broken = true where u.status = 'retirada' and (
  select n.origin from public.pu_units n where n.season_id = u.season_id and n.driver_id = u.driver_id and n.part = u.part
    and (n.fitted_at, n.id) > (u.fitted_at, u.id) order by n.fitted_at, n.id limit 1) = 'rotura';
update public.chassis_units u set broken = true where u.status = 'retirada' and (
  select n.origin from public.chassis_units n where n.season_id = u.season_id and n.driver_id = u.driver_id and n.part = u.part
    and (n.fitted_at, n.id) > (u.fitted_at, u.id) order by n.fitted_at, n.id limit 1) = 'reparacion';
do $do$
declare d text; n text;
begin
  d := pg_get_functiondef('private.pu_fit(smallint, smallint, smallint, text, text, timestamptz, text, text)'::regprocedure);
  n := replace(d, 'set status = ''retirada'', retired_at = p_at', 'set status = ''retirada'', retired_at = p_at, broken = (p_origin = ''rotura'')');
  if n = d then raise exception 'pu_fit'; end if; execute n;
  d := pg_get_functiondef('private.chassis_fit(smallint, smallint, smallint, text, text, timestamptz, text, text)'::regprocedure);
  n := replace(d, 'set status = ''retirada'', retired_at = p_at', 'set status = ''retirada'', retired_at = p_at, broken = (p_origin = ''reparacion'')');
  if n = d then raise exception 'chassis_fit'; end if; execute n;
  -- el que se volvió a montar con la sesión empezada no suma el desgaste de esa sesión
  d := pg_get_functiondef('private.pu_add_wear(bigint)'::regprocedure);
  n := replace(d, 'u.fitted_at <= s.starts_at', 'coalesce(u.mounted_at, u.fitted_at) <= s.starts_at');
  if n = d then raise exception 'pu_add_wear'; end if; execute n;
  d := pg_get_functiondef('private.chassis_add_wear(bigint)'::regprocedure);
  n := replace(d, 'u.status = ''en_uso'' and u.fitted_at <= s.starts_at', '(u.retired_at is null or u.retired_at > s.starts_at) and coalesce(u.mounted_at, u.fitted_at) <= s.starts_at');
  if n = d then raise exception 'chassis_add_wear'; end if; execute n;
end $do$;

create or replace function public.pu_reuse(p_unit bigint, p_break boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare me record; u public.pu_units;
begin
  select * into me from private.my_team_season();
  select * into u from public.pu_units where id = p_unit and season_id = me.season_id and team_id = me.team_id for update;
  if u.id is null then raise exception 'No es un componente de tu equipo.'; end if;
  if u.status <> 'retirada' then raise exception 'Ese componente ya está puesto en el auto.'; end if;
  if u.broken then raise exception 'Ese componente se rompió: no se puede volver a usar.'; end if;
  if not exists (select 1 from private.team_drivers(me.season_id, me.team_id) t where t = u.driver_id) then raise exception 'Ese piloto no corre para tu equipo.'; end if;
  perform private.parc_break(me.season_id, me.team_id, array[u.driver_id], 'Cambio de ' || u.part || ' (usado)', p_break);
  update public.pu_units set status = 'retirada', retired_at = now()
  where season_id = u.season_id and driver_id = u.driver_id and part = u.part and status = 'en_uso';
  update public.pu_units set status = 'en_uso', retired_at = null, mounted_at = now(),
    note = concat_ws(' · ', note, 'Vuelto a montar el ' || to_char(now() at time zone 'America/Argentina/Buenos_Aires', 'DD/MM')) where id = u.id;
end $$;
create or replace function public.chassis_reuse(p_unit bigint, p_break boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare me record; u public.chassis_units;
begin
  select * into me from private.my_team_season();
  select * into u from public.chassis_units where id = p_unit and season_id = me.season_id and team_id = me.team_id for update;
  if u.id is null then raise exception 'No es una pieza de tu equipo.'; end if;
  if u.status <> 'retirada' then raise exception 'Esa pieza ya está puesta en el auto.'; end if;
  if u.broken then raise exception 'Esa pieza se rompió: no se puede volver a usar.'; end if;
  if not exists (select 1 from private.team_drivers(me.season_id, me.team_id) t where t = u.driver_id) then raise exception 'Ese piloto no corre para tu equipo.'; end if;
  perform private.parc_break(me.season_id, me.team_id, array[u.driver_id], 'Cambio de ' || u.part || ' (usado)', p_break);
  update public.chassis_units set status = 'retirada', retired_at = now()
  where season_id = u.season_id and driver_id = u.driver_id and part = u.part and status = 'en_uso';
  update public.chassis_units set status = 'en_uso', retired_at = null, mounted_at = now(),
    note = concat_ws(' · ', note, 'Vuelta a montar el ' || to_char(now() at time zone 'America/Argentina/Buenos_Aires', 'DD/MM')) where id = u.id;
  perform private.recompute_car(u.season_id, u.team_id);
end $$;
revoke all on function public.pu_reuse(bigint, boolean), public.chassis_reuse(bigint, boolean) from public, anon;
grant execute on function public.pu_reuse(bigint, boolean), public.chassis_reuse(bigint, boolean) to authenticated;
notify pgrst, 'reload schema';
