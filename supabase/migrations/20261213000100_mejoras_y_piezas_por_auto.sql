-- Mejoras y piezas por auto: el jefe elige a qué auto (piloto) le pone cada mejora y cada pieza.
-- · rd_projects.driver_id: null = en los dos autos (como hasta ahora); un piloto = sólo en su auto.
-- · part_units.driver_id: el auto en el que está montada la pieza (null = piezas montadas antes de esto: valen para los dos).
-- · car_attributes_driver: el auto de cada piloto (lo usa la simulación si existe; si no, el del equipo).
-- car_attributes (por equipo) no cambia: sigue sumando todo lo instalado/montado.

alter table public.rd_projects add column if not exists driver_id smallint references public.drivers (id) on delete set null;
alter table public.part_units add column if not exists driver_id smallint references public.drivers (id) on delete set null;
create index if not exists rd_projects_driver_idx on public.rd_projects (driver_id);
create index if not exists part_units_driver_idx on public.part_units (driver_id);

create table if not exists public.car_attributes_driver (
  season_id   smallint not null references public.seasons (id) on delete cascade,
  team_id     smallint not null references public.teams (id) on delete cascade,
  driver_id   smallint not null references public.drivers (id) on delete cascade,
  power smallint not null default 50, drag smallint not null default 50, downforce smallint not null default 50,
  grip smallint not null default 50, efficiency smallint not null default 50, tyre_wear smallint not null default 50,
  reliability smallint not null default 50, pit_crew smallint not null default 50,
  updated_at  timestamptz not null default now(),
  primary key (season_id, driver_id)
);
create index if not exists car_attributes_driver_team_idx on public.car_attributes_driver (team_id);
alter table public.car_attributes_driver enable row level security;
create policy "propio equipo o temporada cerrada" on public.car_attributes_driver for select to anon, authenticated
  using ((select private.sees_team(season_id, team_id)));

-- Recalcula el auto del equipo (igual que antes) y, además, el de cada piloto del equipo
create or replace function private.recompute_car(p_season smallint, p_team smallint)
returns void language plpgsql security definer set search_path = '' as $$
declare a jsonb := '{}'; d record;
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
  -- (sin cambios respecto de antes: infraestructura del equipo)
  update public.team_finances set infra = jsonb_build_object(
    'tunnel', round(coalesce((a ->> 'tunnel')::numeric, 0), 2),
    'simulator', round(coalesce((a ->> 'simulator')::numeric, 0), 2),
    'factory', round(coalesce((a ->> 'factory')::numeric, 0), 2)), updated_at = now()
  where season_id = p_season and team_id = p_team;

  -- El auto de cada piloto: mejoras de los dos autos o de él, y piezas montadas en su auto (o sin auto asignado)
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
    insert into public.car_attributes_driver as t (season_id, team_id, driver_id, power, drag, downforce, grip, efficiency, tyre_wear, reliability, pit_crew, updated_at)
    values (p_season, p_team, d.driver_id,
      least(100, greatest(0, round(50 + coalesce((a ->> 'power')::numeric, 0)))),
      least(100, greatest(0, round(50 + coalesce((a ->> 'drag')::numeric, 0)))),
      least(100, greatest(0, round(50 + coalesce((a ->> 'downforce')::numeric, 0)))),
      least(100, greatest(0, round(50 + coalesce((a ->> 'grip')::numeric, 0)))),
      least(100, greatest(0, round(50 + coalesce((a ->> 'efficiency')::numeric, 0)))),
      least(100, greatest(0, round(50 + coalesce((a ->> 'tyre_wear')::numeric, 0)))),
      least(100, greatest(0, round(50 + coalesce((a ->> 'reliability')::numeric, 0)))),
      least(100, greatest(0, round(50 + coalesce((a ->> 'pit_crew')::numeric, 0)))), now())
    on conflict (season_id, driver_id) do update set team_id = excluded.team_id, power = excluded.power, drag = excluded.drag,
      downforce = excluded.downforce, grip = excluded.grip, efficiency = excluded.efficiency, tyre_wear = excluded.tyre_wear,
      reliability = excluded.reliability, pit_crew = excluded.pit_crew, updated_at = now();
  end loop;
end $$;

-- Montar o sacar una pieza, eligiendo el auto. Al montar, la pieza de esa misma parte que tenía ese auto vuelve al depósito.
drop function if exists public.part_use(bigint, boolean);
create or replace function public.part_use(p_unit bigint, p_use boolean, p_driver smallint default null)
returns void language plpgsql security definer set search_path = '' as $$
declare me record; u public.part_units; c public.rd_catalog;
begin
  if not private.flag('parts') then raise exception 'Esta función está desactivada.'; end if;
  select * into me from private.my_team_season();
  if private.in_parc_ferme(me.season_id) then raise exception 'Parc fermé: no se pueden cambiar piezas ahora.'; end if;
  perform private.parts_tick();
  select * into u from public.part_units where id = p_unit and team_id = me.team_id for update;
  if u.id is null then raise exception 'No es una pieza de tu equipo.'; end if;
  select * into c from public.rd_catalog where id = u.catalog_id;
  if p_driver is not null and not exists (select 1 from public.season_entries e where e.season_id = u.season_id and e.team_id = u.team_id and e.driver_id = p_driver) then
    raise exception 'Ese piloto no corre para tu equipo.';
  end if;
  if p_use then
    if u.status <> 'stock' then raise exception 'Esa pieza no está lista en el depósito.'; end if;
    -- Sale la pieza de la misma parte que tenía ese auto (o las viejas sin auto asignado, que estaban en los dos)
    update public.part_units x set status = 'stock', driver_id = null
    from public.rd_catalog y where y.id = x.catalog_id and x.season_id = u.season_id and x.team_id = u.team_id
      and x.status = 'montada' and y.area = c.area and y.part = c.part
      and (p_driver is null or x.driver_id is null or x.driver_id = p_driver);
    update public.part_units set status = 'montada', driver_id = p_driver where id = u.id;
  else
    if u.status <> 'montada' then raise exception 'Esa pieza no está montada.'; end if;
    update public.part_units set status = 'stock', driver_id = null where id = u.id;
  end if;
  perform private.recompute_car(u.season_id, u.team_id);
end $$;
revoke all on function public.part_use(bigint, boolean, smallint) from public, anon;
grant execute on function public.part_use(bigint, boolean, smallint) to authenticated;

-- Elegir en qué auto va una mejora (null = en los dos)
create or replace function public.rd_assign(p_project bigint, p_driver smallint)
returns void language plpgsql security definer set search_path = '' as $$
declare me record; p public.rd_projects;
begin
  select * into me from private.my_team_season();
  if private.in_parc_ferme(me.season_id) then raise exception 'Parc fermé: no se puede cambiar lo que usa el auto ahora.'; end if;
  select * into p from public.rd_projects where id = p_project and team_id = me.team_id for update;
  if p.id is null then raise exception 'No es un proyecto de tu equipo.'; end if;
  if p_driver is not null and not exists (select 1 from public.season_entries e where e.season_id = p.season_id and e.team_id = p.team_id and e.driver_id = p_driver) then
    raise exception 'Ese piloto no corre para tu equipo.';
  end if;
  update public.rd_projects set driver_id = p_driver where id = p.id;
  perform private.recompute_car(p.season_id, p.team_id);
end $$;
revoke all on function public.rd_assign(bigint, smallint) from public, anon;
grant execute on function public.rd_assign(bigint, smallint) to authenticated;

-- Llenar el auto de cada piloto con lo que hay hoy: todo vale para los dos autos, así que es igual al del equipo
-- (no se llama a recompute_car para no tocar team_finances).
insert into public.car_attributes_driver (season_id, team_id, driver_id, power, drag, downforce, grip, efficiency, tyre_wear, reliability, pit_crew)
select c.season_id, c.team_id, e.driver_id, c.power, c.drag, c.downforce, c.grip, c.efficiency, c.tyre_wear, c.reliability, c.pit_crew
from public.car_attributes c join public.season_entries e on e.season_id = c.season_id and e.team_id = c.team_id
on conflict (season_id, driver_id) do nothing;
