-- El jefe le puede prestar permisos a un piloto suyo con un código de un solo uso. Los permisos se controlan ACÁ (en cada función
-- y en las políticas de lectura), no sólo en los botones. Nunca incluyen mercado, contratos, cobros, merchandising ni crear códigos.
--   perms = {"d": {"<piloto>": ["pista","boxes","ritmo","equipo","retirar","estrategia","setup"]}, "team": ["mejoras","motor","finanzas"]}
create table if not exists public.team_delegations (
  id bigint generated always as identity primary key,
  team_id smallint not null references public.teams(id),
  created_by uuid not null references auth.users(id) on delete cascade,
  created_by_name text,
  created_at timestamptz not null default now(),
  token_hash text not null unique,
  token_expires_at timestamptz not null default now() + interval '7 days',
  days smallint check (days between 1 and 60),          -- null = hasta que el jefe lo saque
  perms jsonb not null,
  redeemed_by uuid references auth.users(id) on delete cascade,
  redeemed_name text,
  redeemed_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  revoked_by_name text
);
create index if not exists team_delegations_redeemed on public.team_delegations (redeemed_by) where revoked_at is null;
create index if not exists team_delegations_team on public.team_delegations (team_id);
alter table public.team_delegations enable row level security;   -- sin políticas: sólo se llega por las funciones de abajo
revoke all on public.team_delegations from public, anon, authenticated;
comment on table public.team_delegations is 'Permisos de jefe prestados a un piloto del mismo equipo (se guarda el hash del código, no el código).';

-- Permiso vigente de quien pregunta. Se corta solo si vence, si lo sacan, si el piloto cambia de equipo o si quien lo dio ya no es jefe.
create or replace function private.my_deleg() returns public.team_delegations
language sql stable security definer set search_path to '' as $$
  select g from public.team_delegations g
  join public.profiles p on p.id = g.redeemed_by and p.role = 'piloto'
  join public.drivers d on d.id = p.driver_id and coalesce(d.team_id, g.team_id) = g.team_id
  join public.seasons s on s.status = 'activa'
  join public.season_entries e on e.season_id = s.id and e.driver_id = p.driver_id and e.team_id = g.team_id
  join public.profiles b on b.id = g.created_by and b.role in ('jefe', 'admin') and b.team_id = g.team_id
  where g.redeemed_by = auth.uid() and g.revoked_at is null and (g.expires_at is null or g.expires_at > now())
  order by g.redeemed_at desc limit 1
$$;

create or replace function private.deleg_team() returns smallint
language sql stable security definer set search_path to '' as $$ select (private.my_deleg()).team_id $$;

-- Pilotos sobre los que tiene ese permiso (sólo los que hoy corren para el equipo)
create or replace function private.deleg_drivers(p_perms text[]) returns setof smallint
language sql stable security definer set search_path to '' as $$
  select e.driver_id from (select private.my_deleg() g) x
  join public.seasons s on s.status = 'activa'
  join public.season_entries e on e.season_id = s.id and e.team_id = (x.g).team_id
  where ((x.g).perms -> 'd' -> e.driver_id::text) ?| p_perms
$$;

-- Permisos de equipo: p_driver no importa. De piloto: null = alcanza con uno cualquiera; 0 = lo necesita sobre todos los del equipo.
create or replace function private.deleg_can(p_perm text, p_driver smallint default null) returns boolean
language plpgsql stable security definer set search_path to '' as $$
declare g public.team_delegations;
begin
  g := private.my_deleg();
  if g.id is null then return false; end if;
  if p_perm in ('mejoras', 'motor', 'finanzas') then return coalesce(g.perms -> 'team' ? p_perm, false); end if;
  if p_driver is null then return exists (select 1 from private.deleg_drivers(array[p_perm])); end if;
  if p_driver = 0 then
    return not exists (select 1 from public.season_entries e join public.seasons s on s.id = e.season_id and s.status = 'activa'
      where e.team_id = g.team_id and e.driver_id not in (select private.deleg_drivers(array[p_perm])));
  end if;
  return p_driver in (select private.deleg_drivers(array[p_perm]));
end $$;

-- Igual que my_team_season(), pero también deja pasar al piloto con ese permiso prestado
create or replace function private.my_team_season(p_perm text, p_driver smallint) returns table(team_id smallint, season_id smallint)
language plpgsql stable security definer set search_path to '' as $$
begin
  if private.deleg_team() is null then return query select m.team_id, m.season_id from private.my_team_season() m; return; end if;
  if not private.deleg_can(p_perm, p_driver) then
    raise exception '%', case when p_driver = 0 then 'Esto cambia a los dos pilotos: necesitás el permiso de estrategia sobre los dos.'
      else 'Tu jefe no te dio permiso para hacer esto.' end;
  end if;
  return query select private.deleg_team(), (select s.id from public.seasons s where s.status = 'activa');
end $$;

-- Órdenes del muro: el jefe siempre; el piloto según el permiso que tenga sobre ESE auto
create or replace function private.can_order(p_sim bigint, p_driver smallint, p_kind text) returns boolean
language plpgsql stable security definer set search_path to '' as $$
declare race boolean; need text[];
begin
  if private.can_command(p_sim, p_driver) then return true; end if;
  if private.deleg_team() is null then return false; end if;
  select s.session::text in ('carrera', 'sprint') into race from public.race_sims s where s.id = p_sim
    and (s.input -> 'drivers') @> jsonb_build_array(jsonb_build_object('id', p_driver, 'team_id', private.deleg_team()));
  if race is null then return false; end if;
  need := case
    when p_kind = 'ver' then array['pista', 'boxes', 'ritmo', 'equipo', 'retirar']
    when p_kind = 'plan' then array['boxes', 'estrategia']
    when p_kind in ('pace', 'ers') then array['ritmo']
    when p_kind in ('tow', 'let_pass', 'defend', 'radio') then array['equipo']
    when p_kind = 'retire' then array['retirar']
    when p_kind = 'auto' and race then array['boxes', 'estrategia']
    when p_kind in ('box', 'cancel_box', 'auto', 'manual') then array[case when race then 'boxes' else 'pista' end]
    when p_kind = 'go' then array['pista']
    else '{}'::text[] end;
  return p_driver in (select private.deleg_drivers(need));
end $$;

create or replace function private.my_sim_drivers(p_sim bigint) returns smallint[]
language sql stable security definer set search_path to '' as $$
  select coalesce(array_agg((d ->> 'id')::smallint), '{}')
  from public.race_sims s cross join lateral jsonb_array_elements(s.input -> 'drivers') d
  where s.id = p_sim and (
    (d ->> 'team_id')::smallint = (select pr.team_id from public.profiles pr where pr.id = auth.uid() and pr.role in ('jefe', 'admin'))
    or ((d ->> 'team_id')::smallint = (select private.deleg_team())
        and (d ->> 'id')::smallint in (select private.deleg_drivers(array['pista', 'boxes', 'ritmo', 'equipo', 'retirar']))))
$$;

-- Cada función que era sólo del jefe pide ahora el permiso que le toca. Si alguna no se encuentra igual, la migración falla entera.
do $mig$
declare x record; src text; nw text;
begin
  for x in select * from (values
    ('rd_start', 'my_team_season()', 'my_team_season(''mejoras'', null)'),
    ('rd_start_paced', 'my_team_season()', 'my_team_season(''mejoras'', null)'),
    ('rd_cancel', 'my_team_season()', 'my_team_season(''mejoras'', null)'),
    ('rd_install', 'my_team_season()', 'my_team_season(''mejoras'', null)'),
    ('rd_assign', 'my_team_season()', 'my_team_season(''mejoras'', null)'),
    ('rd_toggle', 'my_team_season()', 'my_team_season(''mejoras'', null)'),
    ('rd_set_mode', 'my_team_season()', 'my_team_season(''mejoras'', null)'),
    ('part_make', 'my_team_season()', 'my_team_season(''mejoras'', null)'),
    ('part_use', 'my_team_season()', 'my_team_season(''mejoras'', null)'),
    ('pu_replace', 'my_team_season()', 'my_team_season(''motor'', null)'),
    ('pu_reuse', 'my_team_season()', 'my_team_season(''motor'', null)'),
    ('chassis_replace', 'my_team_season()', 'my_team_season(''motor'', null)'),
    ('chassis_reuse', 'my_team_season()', 'my_team_season(''motor'', null)'),
    ('save_setup', 'my_team_season()', 'my_team_season(''setup'', p_driver)'),
    ('setup_feedback', 'my_team_season()', 'my_team_season(''setup'', p_driver)'),
    ('set_strategy', 'my_team_season()', 'my_team_season(''estrategia'', p_driver)'),
    ('set_custom_strategy', 'my_team_season()', 'my_team_season(''estrategia'', p_driver)'),
    ('save_session_plan', 'my_team_season()', 'my_team_season(''estrategia'', p_driver)'),
    ('approve_auto_tyres', 'my_team_season()', 'my_team_season(''estrategia'', p_driver)'),
    ('set_tyre_choice', 'my_team_season()', 'my_team_season(''estrategia'', p_driver)'),
    ('my_tyre_choices', 'my_team_season()', 'my_team_season(''estrategia'', null)'),
    ('set_session_default_mode', 'my_team_season()', 'my_team_season(''estrategia'', 0::smallint)'),
    ('review_driver_suggestion', 'my_team_season()', 'my_team_season(''estrategia'', coalesce((select z.driver_id from public.driver_suggestions z where z.id = p_id), (-1)::smallint))'),
    ('live_decide', 'can_command(p_sim, p_driver)', 'can_order(p_sim, p_driver, p_kind)'),
    ('live_decide', 'Sólo el jefe de ese equipo puede darle órdenes a ese piloto.', 'Sólo el jefe de ese equipo (o un piloto suyo con ese permiso) puede darle esa orden.'),
    ('update_race_plan', 'can_command(p_sim, p_driver)', 'can_order(p_sim, p_driver, ''plan'')'),
    ('my_race_plan', 'can_command(p_sim, (d ->> ''id'')::smallint)', 'can_order(p_sim, (d ->> ''id'')::smallint, ''plan'')'),
    ('my_live_decisions', 'can_command(p_sim, d.driver_id)', 'can_order(p_sim, d.driver_id, ''ver'')'),
    ('my_long_runs', E'p.role in (''jefe'', ''admin'') and p.team_id is not null\n    and d.team_id = p.team_id',
      E'((p.role in (''jefe'', ''admin'') and p.team_id is not null\n    and d.team_id = p.team_id) or d.id in (select private.deleg_drivers(array[''estrategia''])))'),
    ('weekend_practice', 'or (me.driver_id is not null and d.id = me.driver_id)',
      'or (me.driver_id is not null and d.id = me.driver_id) or d.id in (select private.deleg_drivers(array[''estrategia'']))')
  ) v(fn, a, b) loop
    select replace(pg_get_functiondef(p.oid), E'\r', '') into strict src from pg_proc p
      where p.proname = x.fn and p.pronamespace = 'public'::regnamespace;
    nw := replace(src, x.a, x.b);
    if nw = src then raise exception 'No se encontró el control de % para cambiar.', x.fn; end if;
    execute nw;
  end loop;
end $mig$;

-- Lectura: sólo lo que hace falta para cada permiso (se suma a lo que ya ve el jefe)
create policy "piloto con permiso" on public.team_finances for select to authenticated
  using (team_id = (select private.deleg_team()) and (select private.deleg_can('finanzas')));
create policy "piloto con permiso" on public.finance_ledger for select to authenticated
  using (team_id = (select private.deleg_team()) and (select private.deleg_can('finanzas')));
create policy "piloto con permiso" on public.rd_projects for select to authenticated
  using (team_id = (select private.deleg_team()) and (select private.deleg_can('mejoras')));
create policy "piloto con permiso" on public.team_rd_mode for select to authenticated
  using (team_id = (select private.deleg_team()) and (select private.deleg_can('mejoras')));
create policy "piloto con permiso" on public.part_units for select to authenticated
  using (team_id = (select private.deleg_team()) and (select private.deleg_can('mejoras')));
create policy "piloto con permiso" on public.car_attributes for select to authenticated
  using (team_id = (select private.deleg_team()) and (select private.deleg_can('mejoras') or private.deleg_can('motor')));
create policy "piloto con permiso" on public.car_attributes_driver for select to authenticated
  using (team_id = (select private.deleg_team()) and (select private.deleg_can('mejoras') or private.deleg_can('motor')));
create policy "piloto con permiso" on public.pu_units for select to authenticated
  using (team_id = (select private.deleg_team()) and (select private.deleg_can('motor')));
create policy "piloto con permiso" on public.chassis_units for select to authenticated
  using (team_id = (select private.deleg_team()) and (select private.deleg_can('motor')));
create policy "piloto con permiso" on public.race_strategies for select to authenticated
  using (team_id = (select private.deleg_team()) and driver_id in (select private.deleg_drivers(array['estrategia'])));
create policy "piloto con permiso" on public.session_plans for select to authenticated
  using (team_id = (select private.deleg_team()) and driver_id in (select private.deleg_drivers(array['estrategia'])));
create policy "piloto con permiso" on public.driver_suggestions for select to authenticated
  using (team_id = (select private.deleg_team()) and driver_id in (select private.deleg_drivers(array['estrategia'])));
create policy "piloto con permiso" on public.car_setups for select to authenticated
  using (team_id = (select private.deleg_team()) and driver_id in (select private.deleg_drivers(array['setup'])));

-- ───── Crear, usar, cambiar y sacar permisos
create or replace function private.deleg_clean(p_team smallint, p_perms jsonb) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare d smallint; k jsonb; res jsonb := '{}'; t jsonb;
begin
  for d in select e.driver_id from public.season_entries e join public.seasons s on s.id = e.season_id and s.status = 'activa' where e.team_id = p_team loop
    select jsonb_agg(v) into k from unnest(array['pista', 'boxes', 'ritmo', 'equipo', 'retirar', 'estrategia', 'setup']) v
      where coalesce(p_perms -> 'd' -> d::text ? v, false);
    if k is not null then res := res || jsonb_build_object(d::text, k); end if;
  end loop;
  select coalesce(jsonb_agg(v), '[]') into t from unnest(array['mejoras', 'motor', 'finanzas']) v where coalesce(p_perms -> 'team' ? v, false);
  if res = '{}' and t = '[]' then raise exception 'Elegí al menos un permiso.'; end if;
  return jsonb_build_object('d', res, 'team', t);
end $$;

create or replace function public.deleg_create(p_perms jsonb, p_days smallint default null) returns text
language plpgsql security definer set search_path to '' as $$
declare me record; b bytea; tok text := ''; i int; abc constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  select * into me from private.my_team_season();   -- sólo el jefe
  if p_days is not null and p_days not between 1 and 60 then raise exception 'La duración va de 1 a 60 días.'; end if;
  if (select count(*) from public.team_delegations where team_id = me.team_id and revoked_at is null and redeemed_at is null and token_expires_at > now()) >= 5 then
    raise exception 'Tenés 5 códigos sin usar: sacá alguno antes de crear otro.';
  end if;
  b := extensions.gen_random_bytes(10);
  for i in 0 .. 9 loop tok := tok || substr(abc, 1 + get_byte(b, i) % 32, 1); if i = 4 then tok := tok || '-'; end if; end loop;
  insert into public.team_delegations (team_id, created_by, created_by_name, token_hash, days, perms)
  values (me.team_id, auth.uid(), private.actor_name(), encode(extensions.digest(tok, 'sha256'), 'hex'), p_days, private.deleg_clean(me.team_id, p_perms));
  return tok;
end $$;

create or replace function public.deleg_redeem(p_token text) returns void
language plpgsql security definer set search_path to '' as $$
declare g public.team_delegations; p public.profiles; tok text;
begin
  select * into p from public.profiles where id = auth.uid();
  if p.id is null or p.role <> 'piloto' or p.driver_id is null then raise exception 'El código lo tiene que usar una cuenta de piloto.'; end if;
  tok := regexp_replace(upper(coalesce(p_token, '')), '[^A-Z0-9]', '', 'g');
  tok := left(tok, 5) || '-' || substr(tok, 6);
  select * into g from public.team_delegations where token_hash = encode(extensions.digest(tok, 'sha256'), 'hex')
    and redeemed_at is null and revoked_at is null and token_expires_at > now() for update;
  if g.id is null or not exists (select 1 from public.season_entries e join public.seasons s on s.id = e.season_id and s.status = 'activa'
      where e.driver_id = p.driver_id and e.team_id = g.team_id) then
    raise exception 'El código no existe, ya se usó, venció o es de otro equipo. Pedile uno nuevo a tu jefe.';
  end if;
  update public.team_delegations set revoked_at = now(), revoked_by_name = 'Reemplazado por un código nuevo'
    where redeemed_by = auth.uid() and revoked_at is null;
  update public.team_delegations set redeemed_by = auth.uid(), redeemed_name = p.display_name, redeemed_at = now(),
    expires_at = case when days is null then null else now() + make_interval(days => days) end where id = g.id;
  if (private.my_deleg()).id is distinct from g.id then raise exception 'No se pudo activar: tu cuenta no figura como piloto actual de ese equipo.'; end if;
end $$;

create or replace function public.deleg_update(p_id bigint, p_perms jsonb) returns void
language plpgsql security definer set search_path to '' as $$
declare me record;
begin
  select * into me from private.my_team_season();
  update public.team_delegations set perms = private.deleg_clean(me.team_id, p_perms) where id = p_id and team_id = me.team_id and revoked_at is null;
  if not found then raise exception 'Ese permiso no existe o ya lo sacaste.'; end if;
end $$;

-- Lo saca el jefe, o el mismo piloto si no lo quiere más
create or replace function public.deleg_revoke(p_id bigint) returns void
language plpgsql security definer set search_path to '' as $$
declare t smallint;
begin
  if exists (select 1 from public.team_delegations where id = p_id and redeemed_by = auth.uid()) then
    select team_id into t from public.team_delegations where id = p_id;
  else select m.team_id into t from private.my_team_season() m; end if;
  update public.team_delegations set revoked_at = now(), revoked_by_name = private.actor_name() where id = p_id and team_id = t and revoked_at is null;
  if not found then raise exception 'Ese permiso no existe o ya estaba sacado.'; end if;
end $$;

-- Lista para el jefe: permisos vigentes y códigos sin usar, con las últimas órdenes que dio cada piloto desde el muro
create or replace function public.deleg_list() returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare me record;
begin
  select * into me from private.my_team_season();
  return coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'perms', g.perms, 'days', g.days, 'created_at', g.created_at, 'created_by_name', g.created_by_name,
      'token_expires_at', g.token_expires_at, 'redeemed_name', g.redeemed_name, 'redeemed_at', g.redeemed_at, 'expires_at', g.expires_at,
      'orders', coalesce((select jsonb_agg(to_jsonb(o)) from (select l.t_ms, l.driver_id, l.kind, r.name as race, s.session::text as session
          from private.live_decisions l join public.race_sims s on s.id = l.sim_id join public.races r on r.id = s.race_id
          where l.by_user = g.redeemed_by and s.starts_at + make_interval(secs => l.t_ms / 1000.0) >= g.redeemed_at - interval '1 minute'
            and l.kind <> 'pilot_radio' order by l.id desc limit 15) o), '[]'::jsonb)) order by g.id desc)
    from public.team_delegations g where g.team_id = me.team_id and g.revoked_at is null
      and case when g.redeemed_at is null then g.token_expires_at > now() else g.expires_at is null or g.expires_at > now() end), '[]'::jsonb);
end $$;

create or replace function public.my_delegation() returns jsonb
language sql stable security definer set search_path to '' as $$
  select case when (x.g).id is null then null else jsonb_build_object('id', (x.g).id, 'team_id', (x.g).team_id, 'perms', (x.g).perms,
    'from', (x.g).created_by_name, 'expires_at', (x.g).expires_at) end from (select private.my_deleg() g) x
$$;

revoke all on function public.deleg_create(jsonb, smallint), public.deleg_redeem(text), public.deleg_update(bigint, jsonb), public.deleg_revoke(bigint),
  public.deleg_list(), public.my_delegation() from public, anon;
grant execute on function public.deleg_create(jsonb, smallint), public.deleg_redeem(text), public.deleg_update(bigint, jsonb), public.deleg_revoke(bigint),
  public.deleg_list(), public.my_delegation() to authenticated;
revoke all on function private.my_deleg(), private.deleg_clean(smallint, jsonb) from public, anon;
grant execute on function private.deleg_team(), private.deleg_can(text, smallint), private.deleg_drivers(text[]) to authenticated;
