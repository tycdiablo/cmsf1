-- Desgaste de las piezas del chasis y la aerodinámica (pedido del usuario, 21/12).
-- Cada auto tiene 6 piezas (chassis_units): alerón delantero, alerón trasero, piso, difusor, suspensión delantera y
-- suspensión trasera. Se gastan en cada sesión (carrera 10 · sprint 3,5 · clasificación 1,5 · práctica 1, × pieza:
-- piso 1,1 · difusor 0,9 · suspensiones 0,8) y cada toque en carrera le suma 15 al alerón delantero.
-- No se rompen: desde el 40 % el auto de ESE piloto pierde rendimiento (car_attributes_driver, en recompute_car), que
-- crece hasta el 100 % (y un poco más pasado de 100). La simulación ya usa el auto de cada piloto: no se tocó el motor.
-- Se cambian: el jefe compra una nueva (chassis_replace, settings.chassis_part_price = 0,6 M, sin límite), una
-- reparación aprobada que la incluye la deja nueva y una mejora de I+D de esa pieza también.
-- Interruptor chassis_wear (PRENDIDO): apagado, el desgaste no le quita rendimiento a nadie.
-- Arrancan todas nuevas (0 %) desde la próxima carrera: no se reconstruye hacia atrás.

alter table public.settings add column if not exists chassis_part_price bigint not null default 600000;

insert into public.feature_flags (key, label, description, enabled)
values ('chassis_wear', 'Desgaste del chasis y la aerodinámica',
  'Los alerones, el piso, el difusor y las suspensiones se gastan con el uso y con los toques. Desde el 40 % de desgaste el auto de ese piloto pierde carga, agarre y cuidado de gomas. Los jefes las cambian en Mi equipo → Desgaste.',
  true)
on conflict (key) do nothing;

create table if not exists public.chassis_units (
  id               bigint generated always as identity primary key,
  season_id        smallint not null references public.seasons (id) on delete cascade,
  team_id          smallint not null references public.teams (id) on delete cascade,
  driver_id        smallint not null references public.drivers (id) on delete cascade,
  part             text not null check (part in ('alerón delantero', 'alerón trasero', 'piso', 'difusor', 'suspensión delantera', 'suspensión trasera')),
  origin           text not null check (origin in ('original', 'reparacion', 'mejora', 'cambio')),
  wear             numeric(6,2) not null default 0,
  status           text not null default 'en_uso' check (status in ('en_uso', 'retirada')),
  fitted_at        timestamptz not null default now(),
  fitted_race_id   smallint references public.races (id) on delete set null,
  retired_at       timestamptz,
  note             text,
  created_by_name  text
);
create index if not exists chassis_units_car_idx on public.chassis_units (season_id, team_id, driver_id, part, fitted_at);
alter table public.chassis_units enable row level security;
drop policy if exists "chasis: propio equipo o temporada cerrada" on public.chassis_units;
create policy "chasis: propio equipo o temporada cerrada" on public.chassis_units for select to authenticated
  using ((select private.sees_team(season_id, team_id)));
grant select on public.chassis_units to authenticated;

create table if not exists private.chassis_wear_log (sim_id bigint primary key, applied_at timestamptz not null default now());

create or replace function private.chassis_part_factor(p_part text) returns numeric language sql immutable set search_path = '' as $$
  select case p_part when 'piso' then 1.1 when 'difusor' then 0.9 when 'suspensión delantera' then 0.8 when 'suspensión trasera' then 0.8 else 1.0 end
$$;
create or replace function private.chassis_session_wear(p_session text) returns numeric language sql immutable set search_path = '' as $$
  select case when p_session = 'carrera' then 10 when p_session = 'sprint' then 3.5
              when p_session like 'clasificacion%' then 1.5 when p_session like 'practica%' then 1 else 0 end
$$;
-- Rendimiento perdido por el desgaste de las piezas del auto de un piloto: {"downforce": x, "grip": y, "tyre_wear": z}
create or replace function private.chassis_loss(p_season smallint, p_driver smallint) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(k, round(v, 2)), '{}'::jsonb) from (
    select e.key as k, sum((e.value)::numeric * least(1.5, greatest(0, (u.wear - 40) / 60.0))) as v
    from public.chassis_units u
    cross join jsonb_each_text(case u.part
      when 'alerón delantero' then '{"downforce": 3, "grip": 1}'::jsonb
      when 'alerón trasero' then '{"downforce": 3}'::jsonb
      when 'piso' then '{"downforce": 4, "grip": 1}'::jsonb
      when 'difusor' then '{"downforce": 2, "grip": 1}'::jsonb
      else '{"grip": 2, "tyre_wear": 2}'::jsonb end) e
    where u.season_id = p_season and u.driver_id = p_driver and u.status = 'en_uso' and u.wear > 40
    group by e.key
  ) x where v > 0
$$;

create or replace function private.chassis_fit(p_season smallint, p_team smallint, p_driver smallint, p_part text, p_origin text,
  p_at timestamptz default now(), p_note text default null, p_by text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.chassis_units set status = 'retirada', retired_at = p_at
  where season_id = p_season and driver_id = p_driver and part = p_part and status = 'en_uso';
  insert into public.chassis_units (season_id, team_id, driver_id, part, origin, fitted_at, fitted_race_id, note, created_by_name)
  values (p_season, p_team, p_driver, p_part, p_origin, p_at, private.pu_next_race(p_season, p_at), p_note, p_by);
end $$;

-- Recalcula el auto: igual que antes + el desgaste de las piezas en el auto de cada piloto (con chassis_wear)
create or replace function private.recompute_car(p_season smallint, p_team smallint)
returns void language plpgsql security definer set search_path = '' as $function$
declare a jsonb := '{}'; d record; l jsonb;
begin
  select coalesce(jsonb_object_agg(y.k, y.total), '{}') into a from (
    select x.k, sum(x.v) as total from (
      select e.key as k, (e.value)::numeric * p.outcome as v
      from public.rd_projects p join public.rd_catalog c on c.id = p.catalog_id
      cross join jsonb_each_text(c.effects) e
      where p.season_id = p_season and p.team_id = p_team and p.status = 'instalada'
        and (p.active or not private.flag('upgrade_toggle'))
      union all
      select e.key, (e.value)::numeric * 0.5 * u.condition / 100.0
      from public.part_units u join public.rd_catalog c on c.id = u.catalog_id
      cross join jsonb_each_text(c.effects) e
      where u.season_id = p_season and u.team_id = p_team and u.status = 'montada' and private.flag('parts')
    ) x group by x.k
  ) y;
  insert into public.car_attributes (season_id, team_id) values (p_season, p_team) on conflict do nothing;
  update public.car_attributes set
    power       = least(100, greatest(0, round(50 + coalesce((a ->> 'power')::numeric, 0)))),
    drag        = least(100, greatest(0, round(50 + coalesce((a ->> 'drag')::numeric, 0)))),
    downforce   = least(100, greatest(0, round(50 + coalesce((a ->> 'downforce')::numeric, 0)))),
    grip        = least(100, greatest(0, round(50 + coalesce((a ->> 'grip')::numeric, 0)))),
    efficiency  = least(100, greatest(0, round(50 + coalesce((a ->> 'efficiency')::numeric, 0)))),
    tyre_wear   = least(100, greatest(0, round(50 + coalesce((a ->> 'tyre_wear')::numeric, 0)))),
    reliability = least(100, greatest(0, round(50 + coalesce((a ->> 'reliability')::numeric, 0)))),
    pit_crew    = least(100, greatest(0, round(50 + coalesce((a ->> 'pit_crew')::numeric, 0)))),
    updated_at  = now()
  where season_id = p_season and team_id = p_team;
  update public.team_finances set infra = jsonb_build_object(
    'tunnel', round(coalesce((a ->> 'tunnel')::numeric, 0), 2),
    'simulator', round(coalesce((a ->> 'simulator')::numeric, 0), 2),
    'factory', round(coalesce((a ->> 'factory')::numeric, 0), 2)), updated_at = now()
  where season_id = p_season and team_id = p_team;

  for d in select e.driver_id from public.season_entries e where e.season_id = p_season and e.team_id = p_team loop
    select coalesce(jsonb_object_agg(y.k, y.total), '{}') into a from (
      select x.k, sum(x.v) as total from (
        select e.key as k, (e.value)::numeric * p.outcome as v
        from public.rd_projects p join public.rd_catalog c on c.id = p.catalog_id
        cross join jsonb_each_text(c.effects) e
        where p.season_id = p_season and p.team_id = p_team and p.status = 'instalada'
          and (p.active or not private.flag('upgrade_toggle')) and (p.driver_id is null or p.driver_id = d.driver_id)
        union all
        select e.key, (e.value)::numeric * 0.5 * u.condition / 100.0
        from public.part_units u join public.rd_catalog c on c.id = u.catalog_id
        cross join jsonb_each_text(c.effects) e
        where u.season_id = p_season and u.team_id = p_team and u.status = 'montada' and private.flag('parts')
          and (u.driver_id is null or u.driver_id = d.driver_id)
      ) x group by x.k
    ) y;
    l := case when private.flag('chassis_wear') then private.chassis_loss(p_season, d.driver_id) else '{}'::jsonb end;
    insert into public.car_attributes_driver as t (season_id, team_id, driver_id, power, drag, downforce, grip, efficiency, tyre_wear, reliability, pit_crew, updated_at)
    values (p_season, p_team, d.driver_id,
      least(100, greatest(0, round(50 + coalesce((a ->> 'power')::numeric, 0)))),
      least(100, greatest(0, round(50 + coalesce((a ->> 'drag')::numeric, 0)))),
      least(100, greatest(0, round(50 + coalesce((a ->> 'downforce')::numeric, 0) - coalesce((l ->> 'downforce')::numeric, 0)))),
      least(100, greatest(0, round(50 + coalesce((a ->> 'grip')::numeric, 0) - coalesce((l ->> 'grip')::numeric, 0)))),
      least(100, greatest(0, round(50 + coalesce((a ->> 'efficiency')::numeric, 0)))),
      least(100, greatest(0, round(50 + coalesce((a ->> 'tyre_wear')::numeric, 0) - coalesce((l ->> 'tyre_wear')::numeric, 0)))),
      least(100, greatest(0, round(50 + coalesce((a ->> 'reliability')::numeric, 0)))),
      least(100, greatest(0, round(50 + coalesce((a ->> 'pit_crew')::numeric, 0)))), now())
    on conflict (season_id, driver_id) do update set team_id = excluded.team_id, power = excluded.power, drag = excluded.drag,
      downforce = excluded.downforce, grip = excluded.grip, efficiency = excluded.efficiency, tyre_wear = excluded.tyre_wear,
      reliability = excluded.reliability, pit_crew = excluded.pit_crew, updated_at = now();
  end loop;
end $function$;

-- Desgaste de una sesión terminada (una sola vez) + toques en carrera al alerón delantero
create or replace function private.chassis_add_wear(p_sim bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare s record; w numeric; t record;
begin
  select rs.id, rs.session::text as session, rs.starts_at, ra.season_id into s
  from public.race_sims rs join public.races ra on ra.id = rs.race_id where rs.id = p_sim;
  if s.id is null then return; end if;
  w := private.chassis_session_wear(s.session);
  if w = 0 then return; end if;
  insert into private.chassis_wear_log (sim_id) values (p_sim) on conflict do nothing;
  if not found then return; end if;
  update public.chassis_units u
  set wear = round(u.wear + w * private.chassis_part_factor(u.part)
    + case when u.part = 'alerón delantero' then 15 * (select count(*) from private.race_events e
        where e.sim_id = p_sim and e.kind = 'collision' and u.driver_id = any(e.drivers)) else 0 end, 2)
  where u.season_id = s.season_id and u.status = 'en_uso' and u.fitted_at <= s.starts_at
    and u.driver_id in (select distinct l.driver_id from private.race_laps l where l.sim_id = p_sim);
  for t in select distinct team_id from public.chassis_units where season_id = s.season_id loop
    perform private.recompute_car(s.season_id, t.team_id);
  end loop;
end $$;

-- El jefe cambia una pieza de un auto
create or replace function public.chassis_replace(p_driver smallint, p_part text)
returns void language plpgsql security definer set search_path = '' as $$
declare me record; st public.settings; f public.team_finances;
begin
  select * into me from private.my_team_season();
  if private.in_parc_ferme(me.season_id) then raise exception 'Parc fermé: no se puede cambiar nada hasta que termine la carrera.'; end if;
  if p_part not in ('alerón delantero', 'alerón trasero', 'piso', 'difusor', 'suspensión delantera', 'suspensión trasera') then raise exception 'Pieza inválida.'; end if;
  if not exists (select 1 from public.season_entries e where e.season_id = me.season_id and e.team_id = me.team_id and e.driver_id = p_driver) then
    raise exception 'Ese piloto no corre para tu equipo.';
  end if;
  select * into st from public.settings limit 1;
  perform private.open_finances(me.season_id);
  select * into f from public.team_finances where season_id = me.season_id and team_id = me.team_id for update;
  if st.chassis_part_price > f.balance then raise exception 'No te alcanza la plata.'; end if;
  if f.spent + st.chassis_part_price > st.budget_cap then raise exception 'Superarías el tope de gasto de la temporada.'; end if;
  perform private.chassis_fit(me.season_id, me.team_id, p_driver, p_part, 'cambio', now(), null, private.actor_name());
  update public.team_finances set balance = balance - st.chassis_part_price, spent = spent + st.chassis_part_price, updated_at = now()
  where season_id = me.season_id and team_id = me.team_id;
  insert into public.finance_ledger (season_id, team_id, amount, kind, description)
  values (me.season_id, me.team_id, -st.chassis_part_price, 'fabricación',
          format('%s nuevo para el auto de %s', initcap(p_part), (select name from public.drivers where id = p_driver)));
  perform private.recompute_car(me.season_id, me.team_id);
end $$;
revoke all on function public.chassis_replace(smallint, text) from public, anon;
grant execute on function public.chassis_replace(smallint, text) to authenticated;

-- Reparación aprobada: las piezas que arregla quedan nuevas
create or replace function private.chassis_on_repair() returns trigger
language plpgsql security definer set search_path = '' as $$
declare it jsonb; lbl text; parts text[];
begin
  if not (new.status = 'aprobado' and old.status is distinct from 'aprobado' and new.driver_id is not null) then return null; end if;
  for it in select * from jsonb_array_elements(coalesce(new.items, '[]'::jsonb)) loop
    lbl := lower(coalesce(it ->> 'label', ''));
    parts := array[]::text[];
    if lbl like 'alerón delantero%' then parts := parts || 'alerón delantero'::text; end if;
    if lbl like 'alerón trasero%' then parts := parts || 'alerón trasero'::text; end if;
    if lbl like 'piso%' then parts := parts || 'piso'::text; end if;
    if lbl like 'difusor%' then parts := parts || 'difusor'::text; end if;
    if lbl like 'suspensión delantera%' then parts := parts || 'suspensión delantera'::text;
    elsif lbl like 'suspensión trasera%' then parts := parts || 'suspensión trasera'::text;
    elsif lbl like 'suspensión%' or lbl like 'piso y suspensión%' then parts := parts || array['suspensión delantera', 'suspensión trasera']; end if;
    for i in 1 .. coalesce(array_length(parts, 1), 0) loop
      perform private.chassis_fit(new.season_id, new.team_id, new.driver_id, parts[i], 'reparacion', now(),
        format('Informe de reparación #%s', new.id), new.reviewed_by_name);
    end loop;
  end loop;
  perform private.recompute_car(new.season_id, new.team_id);
  return null;
end $$;
drop trigger if exists chassis_on_repair on public.repair_reports;
create trigger chassis_on_repair after update of status on public.repair_reports for each row execute function private.chassis_on_repair();

-- Mejora de I+D de una pieza del chasis instalada: pieza nueva en ese auto (o en los dos)
create or replace function private.chassis_on_rd_install() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c public.rd_catalog; d record;
begin
  if new.status <> 'instalada' or old.status = 'instalada' then return null; end if;
  select * into c from public.rd_catalog where id = new.catalog_id;
  if c.part not in ('alerón delantero', 'alerón trasero', 'piso', 'difusor', 'suspensión delantera', 'suspensión trasera') then return null; end if;
  for d in select e.driver_id from public.season_entries e where e.season_id = new.season_id and e.team_id = new.team_id
           and (new.driver_id is null or e.driver_id = new.driver_id) loop
    perform private.chassis_fit(new.season_id, new.team_id, d.driver_id, c.part, 'mejora', coalesce(new.installed_at, now()), c.name, null);
  end loop;
  return null;
end $$;
drop trigger if exists chassis_on_rd_install on public.rd_projects;
create trigger chassis_on_rd_install after update of status on public.rd_projects for each row execute function private.chassis_on_rd_install();

-- Piezas nuevas para todos los autos de la temporada en juego
do $$
declare s smallint; e record; k text;
begin
  select id into s from public.seasons where source = 'cmsf1' and not hidden order by id desc limit 1;
  if exists (select 1 from public.chassis_units where season_id = s) then return; end if;
  for e in select se.team_id, se.driver_id from public.season_entries se where se.season_id = s loop
    foreach k in array array['alerón delantero', 'alerón trasero', 'piso', 'difusor', 'suspensión delantera', 'suspensión trasera'] loop
      insert into public.chassis_units (season_id, team_id, driver_id, part, origin, fitted_at, fitted_race_id)
      values (s, e.team_id, e.driver_id, k, 'original', now(), private.pu_next_race(s, now()));
    end loop;
  end loop;
end $$;

-- Después de cada sesión: también el desgaste del chasis (en su propio bloque, para que un error no frene lo demás)
do $do$
declare d text;
begin
  d := pg_get_functiondef('private.after_race_hooks(bigint)'::regprocedure);
  if position('chassis_add_wear' in d) = 0 then
    d := replace(d, 'perform private.make_repair_reports(p_sim);',
      'perform private.make_repair_reports(p_sim);' || E'\n\n  begin\n    perform private.chassis_add_wear(p_sim);\n  exception when others then\n    raise warning ''No se pudo sumar el desgaste del chasis: %'', sqlerrm;\n  end;');
    execute d;
  end if;
end $do$;
