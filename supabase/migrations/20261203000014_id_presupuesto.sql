-- Etapa 3: I+D, presupuesto, estrategias y parc fermé.
--
-- Reglas:
--  * Todos arrancan con el mismo auto (atributos 50). El rendimiento sale SÓLO de las piezas instaladas:
--    car_attributes = 50 + suma(efecto × resultado) de los proyectos instalados. Nadie escribe esa tabla.
--  * Plata: fondo inicial igual para todos + premios por resultados. Tope de gasto por temporada.
--  * Proyectos: diseño → fabricación → lista → instalada. El resultado del diseño (riesgo) se sortea en el
--    servidor al empezar, queda oculto hasta que termina el diseño y se registra en la auditoría.
--  * Parc fermé: X horas antes de cada largada y hasta que termina la carrera, no se puede empezar,
--    cancelar ni instalar nada, ni cambiar estrategias.
--  * Todo pasa por funciones RPC validadas. El cliente nunca escribe directo.
--  * Secreto competitivo: cada equipo ve lo suyo. El resto ve rangos y tendencias. Al terminar la
--    temporada (temporada "historica") se ve todo.

-- ───────────── Ajustes
alter table public.settings
  add column start_funds bigint not null default 60000000,
  add column prize_race integer[] not null default '{9000000,7500000,6500000,5600000,4800000,4100000,3500000,3000000,2600000,2200000,1900000,1600000,1400000,1200000,1000000,900000,800000,700000,600000,500000}',
  add column prize_sprint integer[] not null default '{2500000,2100000,1800000,1500000,1200000,900000,600000,300000}',
  add column prize_season integer[] not null default '{20000000,17000000,14500000,12500000,11000000,9500000,8000000,7000000,6000000,5000000}',
  add column repair_cost integer not null default 1500000,
  add column tunnel_hours_base smallint not null default 400,
  add column pu_limit smallint not null default 4,
  add column pu_grid_penalty smallint not null default 5;

-- ───────────── Catálogo de I+D (público: es el "reglamento técnico")
create table public.rd_catalog (
  id           smallint generated always as identity primary key,
  area         text not null check (area in ('aero', 'chasis', 'motor', 'fiabilidad', 'boxes', 'infra')),
  part         text not null,          -- ej. 'alerón delantero'
  level        smallint not null check (level between 1 and 6),
  name         text not null,
  effects      jsonb not null default '{}',   -- {"downforce": 3, "drag": 1}
  cost         integer not null check (cost >= 0),
  design_days  numeric(4,1) not null check (design_days >= 0),
  build_days   numeric(4,1) not null check (build_days >= 0),
  risk         numeric(3,2) not null check (risk between 0 and 0.9),
  tunnel_hours smallint not null default 0,
  is_pu        boolean not null default false, -- componente de la unidad de potencia (cuenta para el límite)
  unique (area, part, level)
);
alter table public.rd_catalog enable row level security;
create policy "lectura publica" on public.rd_catalog for select to anon, authenticated using (true);
create policy "admin edita" on public.rd_catalog for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create trigger audit_rd_catalog after insert or update or delete on public.rd_catalog for each row execute function private.audit();

-- Catálogo inicial: 4 niveles por pieza, cada nivel más caro, más lento y más riesgoso
insert into public.rd_catalog (area, part, level, name, effects, cost, design_days, build_days, risk, tunnel_hours, is_pu)
select p.area, p.part, l.level, initcap(p.part) || ' ' || (array['I','II','III','IV'])[l.level],
       (select jsonb_object_agg(e.key, round((e.value::numeric) * l.mult)) from jsonb_each_text(p.effects) e),
       round(p.base_cost * l.cost_mult), p.days * l.time_mult, round(p.days * l.time_mult * 0.6, 1),
       least(0.6, p.base_risk + (l.level - 1) * 0.05), round(p.hours * l.cost_mult), p.is_pu
from (values
  ('aero', 'alerón delantero', '{"downforce": 2, "drag": 0.5}'::jsonb, 2000000, 2.0, 0.15, 40, false),
  ('aero', 'alerón trasero',   '{"downforce": 2, "drag": 1}',          2000000, 2.0, 0.15, 40, false),
  ('aero', 'piso',             '{"downforce": 3, "grip": 1}',          3500000, 3.0, 0.20, 70, false),
  ('aero', 'pontones',         '{"drag": -2, "efficiency": 1}',        2500000, 2.5, 0.18, 50, false),
  ('aero', 'difusor',          '{"downforce": 2, "grip": 1}',          2500000, 2.5, 0.18, 50, false),
  ('aero', 'cubierta del motor', '{"drag": -1.5, "reliability": 0.5}', 1500000, 2.0, 0.12, 30, false),
  ('chasis', 'suspensión delantera', '{"grip": 2, "tyre_wear": 1}',   2000000, 2.0, 0.12, 0, false),
  ('chasis', 'suspensión trasera',   '{"grip": 2, "tyre_wear": 1.5}', 2000000, 2.0, 0.12, 0, false),
  ('chasis', 'peso',                 '{"grip": 1, "efficiency": 1, "power": 0.5}', 3000000, 3.0, 0.15, 0, false),
  ('chasis', 'rigidez',              '{"grip": 1.5, "downforce": 1}', 2000000, 2.0, 0.12, 0, false),
  ('motor', 'motor de combustión',   '{"power": 3, "reliability": -1}', 4500000, 3.5, 0.22, 0, true),
  ('motor', 'turbo',                 '{"power": 2}',                    3000000, 3.0, 0.18, 0, true),
  ('motor', 'ERS (MGU-K)',           '{"power": 1.5, "efficiency": 1}', 3000000, 3.0, 0.18, 0, true),
  ('motor', 'batería',               '{"efficiency": 1.5, "power": 0.5}', 2500000, 2.5, 0.15, 0, true),
  ('motor', 'eficiencia de combustible', '{"efficiency": 2.5}',         2000000, 2.0, 0.12, 0, false),
  ('fiabilidad', 'motor y caja',     '{"reliability": 3}',              1500000, 1.5, 0.08, 0, false),
  ('fiabilidad', 'hidráulica y frenos', '{"reliability": 2.5}',         1200000, 1.5, 0.08, 0, false),
  ('boxes', 'entrenamiento del pit crew', '{"pit_crew": 4}',            800000, 1.0, 0.05, 0, false),
  ('infra', 'túnel de viento',       '{"tunnel": 1}',                   5000000, 4.0, 0.10, 0, false),
  ('infra', 'simulador',             '{"simulator": 1}',                4000000, 3.5, 0.10, 0, false),
  ('infra', 'fábrica',               '{"factory": 1}',                  5000000, 4.0, 0.10, 0, false)
) as p(area, part, effects, base_cost, days, base_risk, hours, is_pu)
cross join (values (1, 1.0, 1.0, 1.0), (2, 1.0, 1.8, 1.3), (3, 0.9, 3.0, 1.6), (4, 0.8, 4.6, 2.0)) as l(level, mult, cost_mult, time_mult);

-- ───────────── Finanzas por equipo y temporada (privado: sólo el propio equipo)
create table public.team_finances (
  season_id     smallint not null references public.seasons (id) on delete cascade,
  team_id       smallint not null references public.teams (id) on delete cascade,
  balance       bigint not null default 0,
  spent         bigint not null default 0,     -- cuenta para el tope
  tunnel_hours  integer not null default 0,    -- horas disponibles en el período actual
  infra         jsonb not null default '{"tunnel": 0, "simulator": 0, "factory": 0}',
  pu_used       jsonb not null default '{}',   -- componentes de la unidad de potencia instalados
  updated_at    timestamptz not null default now(),
  primary key (season_id, team_id)
);
create table public.finance_ledger (
  id          bigint generated always as identity primary key,
  season_id   smallint not null references public.seasons (id) on delete cascade,
  team_id     smallint not null references public.teams (id) on delete cascade,
  at          timestamptz not null default now(),
  amount      bigint not null,                 -- + ingreso / − gasto
  kind        text not null check (kind in ('fondo', 'premio', 'diseño', 'fabricación', 'reparación', 'reintegro', 'ajuste')),
  description text not null,
  project_id  bigint,
  race_id     smallint references public.races (id) on delete set null
);
create index finance_ledger_team_idx on public.finance_ledger (season_id, team_id, at desc);
create index finance_ledger_team_id_idx on public.finance_ledger (team_id);
create index finance_ledger_race_idx on public.finance_ledger (race_id);

create table public.rd_projects (
  id             bigint generated always as identity primary key,
  season_id      smallint not null references public.seasons (id) on delete cascade,
  team_id        smallint not null references public.teams (id) on delete cascade,
  catalog_id     smallint not null references public.rd_catalog (id),
  status         text not null default 'diseño' check (status in ('diseño', 'fabricación', 'lista', 'instalada', 'fallida', 'cancelada')),
  cost           integer not null,
  tunnel_hours   integer not null default 0,
  started_at     timestamptz not null default now(),
  design_done_at timestamptz not null,
  build_done_at  timestamptz not null,
  installed_at   timestamptz,
  outcome        numeric(4,2),                 -- se conoce al terminar el diseño
  outcome_label  text,
  started_by     uuid references auth.users (id) on delete set null,
  started_by_name text
);
create index rd_projects_team_idx on public.rd_projects (season_id, team_id);
create index rd_projects_team_id_idx on public.rd_projects (team_id);
create index rd_projects_catalog_idx on public.rd_projects (catalog_id);
create index rd_projects_started_by_idx on public.rd_projects (started_by);
-- Resultado sorteado al empezar; oculto hasta que termina el diseño
create table private.rd_outcomes (
  project_id bigint primary key references public.rd_projects (id) on delete cascade,
  outcome    numeric(4,2) not null,
  label      text not null
);
revoke all on private.rd_outcomes from public, anon, authenticated;

-- Estrategias elegidas por los jefes (se congelan con el parc fermé y entran a la simulación)
create table public.race_strategies (
  race_id    smallint not null references public.races (id) on delete cascade,
  driver_id  smallint not null references public.drivers (id) on delete cascade,
  team_id    smallint not null references public.teams (id) on delete cascade,
  plan       text not null check (plan in ('auto', 'MH', 'SH', 'HM', 'SMS', 'MHS')),
  updated_at timestamptz not null default now(),
  updated_by_name text,
  primary key (race_id, driver_id)
);
create index race_strategies_team_idx on public.race_strategies (team_id);
create index race_strategies_driver_idx on public.race_strategies (driver_id);

-- Penalizaciones de grilla pendientes (por pasarse del límite de unidad de potencia)
create table public.grid_penalties (
  id         bigint generated always as identity primary key,
  season_id  smallint not null references public.seasons (id) on delete cascade,
  team_id    smallint not null references public.teams (id) on delete cascade,
  places     smallint not null,
  reason     text not null,
  created_at timestamptz not null default now(),
  applied_race_id smallint references public.races (id) on delete set null
);
create index grid_penalties_team_idx on public.grid_penalties (team_id);
create index grid_penalties_season_idx on public.grid_penalties (season_id);
create index grid_penalties_race_idx on public.grid_penalties (applied_race_id);

-- Historia de rendimiento: puesto de cada auto (por puntaje general) en cada carrera
create table private.car_history (
  season_id smallint not null,
  race_id   smallint not null,
  team_id   smallint not null,
  attrs     jsonb not null,
  primary key (race_id, team_id)
);
revoke all on private.car_history from public, anon, authenticated;

-- ───────────── Visibilidad
alter table public.team_finances enable row level security;
alter table public.finance_ledger enable row level security;
alter table public.rd_projects enable row level security;
alter table public.race_strategies enable row level security;
alter table public.grid_penalties enable row level security;

create or replace function private.sees_team(p_season smallint, p_team smallint)
returns boolean language sql stable security definer set search_path = '' as $$
  select (select private.my_team()) = p_team and (select private.my_role()) in ('jefe', 'admin')
      or exists (select 1 from public.seasons s where s.id = p_season and s.status = 'historica')
$$;
grant execute on function private.sees_team(smallint, smallint) to anon, authenticated;

create policy "propio equipo o temporada cerrada" on public.team_finances for select to anon, authenticated using ((select private.sees_team(season_id, team_id)));
create policy "propio equipo o temporada cerrada" on public.finance_ledger for select to anon, authenticated using ((select private.sees_team(season_id, team_id)));
create policy "propio equipo o temporada cerrada" on public.rd_projects for select to anon, authenticated using ((select private.sees_team(season_id, team_id)));
create policy "propio equipo" on public.race_strategies for select to authenticated
  using ((select private.my_team()) = team_id and (select private.my_role()) in ('jefe', 'admin'));
create policy "lectura publica" on public.grid_penalties for select to anon, authenticated using (true);

-- Los atributos exactos de los autos dejan de ser públicos: cada equipo ve el suyo.
drop policy "lectura publica" on public.car_attributes;
create policy "propio equipo o temporada cerrada" on public.car_attributes for select to anon, authenticated
  using ((select private.sees_team(season_id, team_id)));

do $$ declare t text; begin
  foreach t in array array['team_finances', 'finance_ledger', 'rd_projects', 'race_strategies', 'grid_penalties'] loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$s for each row execute function private.audit()', t);
  end loop;
end $$;

-- ───────────── Funciones internas
create or replace function private.in_parc_ferme(p_season smallint)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.races r, public.settings st
    where r.season_id = p_season and r.status <> 'terminada' and r.starts_at is not null
      and now() >= r.starts_at - make_interval(hours => st.parc_ferme_hours)
  )
$$;

-- Atributos = 50 + suma de efectos de lo instalado (con el resultado del diseño)
create or replace function private.recompute_car(p_season smallint, p_team smallint)
returns void language plpgsql security definer set search_path = '' as $$
declare a jsonb := '{}'; k text;
begin
  select coalesce(jsonb_object_agg(key, total), '{}') into a from (
    select e.key, sum((e.value)::numeric * p.outcome) as total
    from public.rd_projects p join public.rd_catalog c on c.id = p.catalog_id
    cross join jsonb_each_text(c.effects) e
    where p.season_id = p_season and p.team_id = p_team and p.status = 'instalada'
    group by e.key
  ) x;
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
  -- Infraestructura
  update public.team_finances set infra = jsonb_build_object(
    'tunnel', round(coalesce((a ->> 'tunnel')::numeric, 0), 2),
    'simulator', round(coalesce((a ->> 'simulator')::numeric, 0), 2),
    'factory', round(coalesce((a ->> 'factory')::numeric, 0), 2)), updated_at = now()
  where season_id = p_season and team_id = p_team;
end $$;

-- Horas de túnel por período según el puesto en constructores (escala deslizante, como la F1)
create or replace function private.allocate_tunnel(p_season smallint)
returns void language plpgsql security definer set search_path = '' as $$
declare n int; base int;
begin
  select tunnel_hours_base into base from public.settings;
  select count(*) into n from public.team_finances where season_id = p_season;
  update public.team_finances f set tunnel_hours = round(base * (0.70 + 0.45 * (coalesce(r.pos, n) - 1)::numeric / greatest(1, n - 1))), updated_at = now()
  from (select f2.team_id, rank() over (order by coalesce(cs.points, 0) desc) as pos
        from public.team_finances f2 left join public.constructor_standings cs on cs.season_id = f2.season_id and cs.team_id = f2.team_id
        where f2.season_id = p_season) r
  where f.season_id = p_season and f.team_id = r.team_id;
end $$;

-- Arranque de las finanzas de una temporada (idempotente)
create or replace function private.open_finances(p_season smallint)
returns void language plpgsql security definer set search_path = '' as $$
declare funds bigint; t record;
begin
  select start_funds into funds from public.settings;
  for t in select distinct e.team_id from public.season_entries e where e.season_id = p_season
           union select c.team_id from public.car_attributes c where c.season_id = p_season loop
    insert into public.team_finances (season_id, team_id, balance) values (p_season, t.team_id, funds)
    on conflict do nothing;
    if found then
      insert into public.finance_ledger (season_id, team_id, amount, kind, description)
      values (p_season, t.team_id, funds, 'fondo', 'Fondo inicial de la temporada');
    end if;
  end loop;
  perform private.allocate_tunnel(p_season);
end $$;

-- Avance de proyectos (cada 5 minutos)
create or replace function private.rd_tick()
returns void language plpgsql security definer set search_path = '' as $$
declare p record; o record;
begin
  for p in select * from public.rd_projects where status = 'diseño' and design_done_at <= now() for update loop
    select * into o from private.rd_outcomes where project_id = p.id;
    if o.outcome <= 0 then
      update public.rd_projects set status = 'fallida', outcome = 0, outcome_label = o.label where id = p.id;
    else
      update public.rd_projects set status = 'fabricación', outcome = o.outcome, outcome_label = o.label where id = p.id;
    end if;
  end loop;
  update public.rd_projects set status = 'lista' where status = 'fabricación' and build_done_at <= now();
end $$;

-- Premios y reparaciones al cerrar una carrera o sprint de una temporada pública
create or replace function private.race_money(p_sim bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare s record; st public.settings; r record; prize bigint;
begin
  select rs.*, ra.season_id, ra.name as race_name, se.hidden, se.source into s
  from public.race_sims rs join public.races ra on ra.id = rs.race_id join public.seasons se on se.id = ra.season_id where rs.id = p_sim;
  if s.hidden or s.source <> 'cmsf1' or s.session not in ('carrera', 'sprint') then return; end if;
  select * into st from public.settings;
  perform private.open_finances(s.season_id);
  for r in select rr.* from public.race_results rr where rr.race_id = s.race_id and rr.session = s.session loop
    if r.status = 'fin' and r.position is not null then
      prize := coalesce((case when s.session = 'carrera' then st.prize_race else st.prize_sprint end)[r.position], 0);
      if prize > 0 then
        insert into public.finance_ledger (season_id, team_id, amount, kind, description, race_id)
        values (s.season_id, r.team_id, prize, 'premio', format('P%s en %s%s', r.position, s.race_name, case when s.session = 'sprint' then ' (sprint)' else '' end), s.race_id);
        update public.team_finances set balance = balance + prize, updated_at = now() where season_id = s.season_id and team_id = r.team_id;
      end if;
    elsif r.status = 'dnf' and (r.time_text ilike '%accidente%' or r.time_text ilike '%daños%') then
      insert into public.finance_ledger (season_id, team_id, amount, kind, description, race_id)
      values (s.season_id, r.team_id, -st.repair_cost, 'reparación', format('Reparación del auto tras el abandono en %s', s.race_name), s.race_id);
      update public.team_finances set balance = balance - st.repair_cost, spent = spent + st.repair_cost, updated_at = now()
      where season_id = s.season_id and team_id = r.team_id;
    end if;
  end loop;
  -- Foto de los autos para la tendencia pública y nuevo período de túnel
  insert into private.car_history (season_id, race_id, team_id, attrs)
  select s.season_id, s.race_id, c.team_id, to_jsonb(c) - 'season_id' - 'team_id' - 'updated_at'
  from public.car_attributes c where c.season_id = s.season_id
  on conflict do nothing;
  if s.session = 'carrera' then perform private.allocate_tunnel(s.season_id); end if;
end $$;

-- ───────────── RPC para los jefes de equipo
create or replace function private.my_team_season()
returns table (team_id smallint, season_id smallint) language plpgsql stable security definer set search_path = '' as $$
begin
  if (select private.my_role()) not in ('jefe', 'admin') or private.my_team() is null then
    raise exception 'Sólo el jefe de un equipo puede hacer esto.';
  end if;
  return query select private.my_team(), (select id from public.seasons where status = 'activa');
end $$;

create or replace function public.rd_start(p_catalog smallint)
returns bigint language plpgsql security definer set search_path = '' as $$
declare me record; c public.rd_catalog; f public.team_finances; st public.settings; v_id bigint;
        hours int; design numeric; build numeric; risk numeric; r numeric; outcome numeric; label text;
begin
  select * into me from private.my_team_season();
  if private.in_parc_ferme(me.season_id) then raise exception 'Parc fermé: no se pueden empezar proyectos hasta que termine la carrera.'; end if;
  perform private.open_finances(me.season_id);
  select * into c from public.rd_catalog where id = p_catalog;
  if c.id is null then raise exception 'No existe esa mejora.'; end if;
  select * into f from public.team_finances where season_id = me.season_id and team_id = me.team_id for update;
  select * into st from public.settings;
  if exists (select 1 from public.rd_projects where season_id = me.season_id and team_id = me.team_id
             and catalog_id in (select id from public.rd_catalog where area = c.area and part = c.part)
             and status in ('diseño', 'fabricación', 'lista')) then
    raise exception 'Ya hay un proyecto de % en curso.', c.part;
  end if;
  if c.level > 1 and not exists (select 1 from public.rd_projects p join public.rd_catalog x on x.id = p.catalog_id
             where p.season_id = me.season_id and p.team_id = me.team_id and p.status = 'instalada'
               and x.area = c.area and x.part = c.part and x.level = c.level - 1) then
    raise exception 'Primero tenés que instalar el nivel % de %.', c.level - 1, c.part;
  end if;
  hours := round(c.tunnel_hours * (1 - 0.1 * coalesce((f.infra ->> 'tunnel')::numeric, 0)));
  if hours > f.tunnel_hours then raise exception 'No te alcanzan las horas de túnel (necesitás %, tenés %).', hours, f.tunnel_hours; end if;
  if c.cost > f.balance then raise exception 'No te alcanza la plata.'; end if;
  if f.spent + c.cost > (select budget_cap from public.settings) then raise exception 'Te pasarías del tope de presupuesto.'; end if;
  design := c.design_days;
  build := c.build_days * (1 - 0.1 * coalesce((f.infra ->> 'factory')::numeric, 0));
  risk := greatest(0.02, c.risk - 0.04 * coalesce((f.infra ->> 'simulator')::numeric, 0));
  -- Sorteo del resultado (oculto hasta que termina el diseño)
  r := random();
  if r < risk * 0.35 then outcome := 0; label := 'Falló: el diseño no funcionó en el túnel.';
  elsif r < risk then outcome := round((0.55 + random() * 0.35)::numeric, 2); label := 'Salió peor de lo esperado.';
  elsif r > 0.9 then outcome := round((1.15 + random() * 0.2)::numeric, 2); label := 'Salió mejor de lo esperado.';
  else outcome := round((0.9 + random() * 0.25)::numeric, 2); label := 'Salió como se esperaba.';
  end if;
  insert into public.rd_projects (season_id, team_id, catalog_id, cost, tunnel_hours, design_done_at, build_done_at, started_by, started_by_name)
  values (me.season_id, me.team_id, c.id, c.cost, hours, now() + make_interval(secs => design * 86400),
          now() + make_interval(secs => (design + build) * 86400), auth.uid(), private.actor_name())
  returning id into v_id;
  insert into private.rd_outcomes values (v_id, outcome, label);
  update public.team_finances set balance = balance - c.cost, spent = spent + c.cost, tunnel_hours = tunnel_hours - hours, updated_at = now()
  where season_id = me.season_id and team_id = me.team_id;
  insert into public.finance_ledger (season_id, team_id, amount, kind, description, project_id)
  values (me.season_id, me.team_id, -c.cost, 'diseño', 'Proyecto: ' || c.name, v_id);
  return v_id;
end $$;

create or replace function public.rd_cancel(p_project bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare me record; p public.rd_projects; refund bigint;
begin
  select * into me from private.my_team_season();
  if private.in_parc_ferme(me.season_id) then raise exception 'Parc fermé: no se pueden cancelar proyectos ahora.'; end if;
  select * into p from public.rd_projects where id = p_project and team_id = me.team_id for update;
  if p.id is null then raise exception 'No es un proyecto de tu equipo.'; end if;
  if p.status <> 'diseño' then raise exception 'Sólo se cancela en la etapa de diseño.'; end if;
  refund := p.cost / 2;
  update public.rd_projects set status = 'cancelada' where id = p.id;
  update public.team_finances set balance = balance + refund, spent = spent - refund, tunnel_hours = tunnel_hours + p.tunnel_hours / 2, updated_at = now()
  where season_id = p.season_id and team_id = p.team_id;
  insert into public.finance_ledger (season_id, team_id, amount, kind, description, project_id)
  values (p.season_id, p.team_id, refund, 'reintegro', 'Cancelación (se recupera la mitad)', p.id);
end $$;

create or replace function public.rd_install(p_project bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare me record; p public.rd_projects; c public.rd_catalog; st public.settings; used int;
begin
  select * into me from private.my_team_season();
  if private.in_parc_ferme(me.season_id) then raise exception 'Parc fermé: no se puede instalar nada hasta que termine la carrera.'; end if;
  select * into p from public.rd_projects where id = p_project and team_id = me.team_id for update;
  if p.id is null then raise exception 'No es un proyecto de tu equipo.'; end if;
  if p.status <> 'lista' then raise exception 'Todavía no está lista para instalar.'; end if;
  select * into c from public.rd_catalog where id = p.catalog_id;
  select * into st from public.settings;
  update public.rd_projects set status = 'instalada', installed_at = now() where id = p.id;
  -- Una pieza nueva reemplaza al nivel anterior de la misma pieza
  update public.rd_projects x set status = 'cancelada'
  from public.rd_catalog y where y.id = x.catalog_id and x.season_id = p.season_id and x.team_id = p.team_id
    and x.status = 'instalada' and x.id <> p.id and y.area = c.area and y.part = c.part;
  if c.is_pu then
    update public.team_finances set pu_used = jsonb_set(pu_used, array[c.part], to_jsonb(coalesce((pu_used ->> c.part)::int, 0) + 1)), updated_at = now()
    where season_id = p.season_id and team_id = p.team_id
    returning (pu_used ->> c.part)::int into used;
    if used > st.pu_limit then
      insert into public.grid_penalties (season_id, team_id, places, reason)
      values (p.season_id, p.team_id, st.pu_grid_penalty, format('Superó el límite de %s componentes de %s (%s usados)', st.pu_limit, c.part, used));
    end if;
  end if;
  perform private.recompute_car(p.season_id, p.team_id);
end $$;

create or replace function public.set_strategy(p_race smallint, p_driver smallint, p_plan text)
returns void language plpgsql security definer set search_path = '' as $$
declare me record; r public.races;
begin
  select * into me from private.my_team_season();
  select * into r from public.races where id = p_race;
  if r.season_id is distinct from me.season_id then raise exception 'Esa carrera no es de la temporada actual.'; end if;
  if private.in_parc_ferme(me.season_id) then raise exception 'Parc fermé: la estrategia ya quedó congelada.'; end if;
  if not exists (select 1 from public.season_entries where season_id = me.season_id and driver_id = p_driver and team_id = me.team_id) then
    raise exception 'Ese piloto no es de tu equipo.';
  end if;
  insert into public.race_strategies (race_id, driver_id, team_id, plan, updated_at, updated_by_name)
  values (p_race, p_driver, me.team_id, p_plan, now(), private.actor_name())
  on conflict (race_id, driver_id) do update set plan = excluded.plan, updated_at = now(), updated_by_name = excluded.updated_by_name;
end $$;

revoke execute on function public.rd_start(smallint), public.rd_cancel(bigint), public.rd_install(bigint), public.set_strategy(smallint, smallint, text) from public, anon;

-- Para la Edge Function (service role): estrategias y penalizaciones de la carrera a sellar
create or replace function public.race_inputs_private(p_race smallint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.races; v jsonb;
begin
  select * into r from public.races where id = p_race;
  select jsonb_build_object(
    'strategies', coalesce((select jsonb_agg(jsonb_build_object('driver_id', driver_id, 'plan', plan) order by driver_id)
                           from public.race_strategies where race_id = p_race and plan <> 'auto'), '[]'),
    'penalties', coalesce((select jsonb_agg(jsonb_build_object('team_id', team_id, 'places', places, 'id', id) order by id)
                          from public.grid_penalties where season_id = r.season_id and applied_race_id is null), '[]')
  ) into v;
  return v;
end $$;
revoke execute on function public.race_inputs_private(smallint) from public, anon, authenticated;
grant execute on function public.race_inputs_private(smallint) to service_role;

create or replace function public.mark_penalties_applied(p_race smallint, p_ids bigint[])
returns void language sql security definer set search_path = '' as $$
  update public.grid_penalties set applied_race_id = p_race where id = any(p_ids)
$$;
revoke execute on function public.mark_penalties_applied(smallint, bigint[]) from public, anon, authenticated;
grant execute on function public.mark_penalties_applied(smallint, bigint[]) to service_role;

-- Tendencia pública: puesto de cada auto (por puntaje general) carrera a carrera y rangos actuales
create or replace function public.car_trend(p_season smallint)
returns table (race_id smallint, team_id smallint, rank bigint) language sql stable security definer set search_path = '' as $$
  select h.race_id, h.team_id, rank() over (partition by h.race_id order by
    ((h.attrs ->> 'power')::int + (100 - (h.attrs ->> 'drag')::int) + (h.attrs ->> 'downforce')::int + (h.attrs ->> 'grip')::int
     + (h.attrs ->> 'efficiency')::int) desc)
  from private.car_history h where h.season_id = p_season
$$;
create or replace function public.car_bands(p_season smallint)
returns table (team_id smallint, attr text, band text) language sql stable security definer set search_path = '' as $$
  with v as (
    select c.team_id, e.key as attr, (e.value)::int as val
    from public.car_attributes c cross join jsonb_each_text(to_jsonb(c) - 'season_id' - 'team_id' - 'updated_at') e
    where c.season_id = p_season
  ), r as (
    select team_id, attr, val, percent_rank() over (partition by attr order by case when attr = 'drag' then -val else val end) pr,
           max(val) over (partition by attr) - min(val) over (partition by attr) spread
    from v
  )
  select team_id, attr, case when spread = 0 then 'parejo' when pr >= 0.67 then 'alto' when pr <= 0.33 then 'bajo' else 'medio' end
  from r
$$;
grant execute on function public.car_trend(smallint), public.car_bands(smallint) to anon, authenticated;

-- Promedio de la grilla (sin revelar a nadie en particular)
create or replace function public.grid_average(p_season smallint)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('power', round(avg(power)), 'drag', round(avg(drag)), 'downforce', round(avg(downforce)), 'grip', round(avg(grip)),
    'efficiency', round(avg(efficiency)), 'tyre_wear', round(avg(tyre_wear)), 'reliability', round(avg(reliability)), 'pit_crew', round(avg(pit_crew)))
  from public.car_attributes where season_id = p_season
$$;
grant execute on function public.grid_average(smallint) to anon, authenticated;

-- Abrir las finanzas de la temporada activa y empezar a contar
select private.open_finances(id) from public.seasons where status = 'activa';
select cron.schedule('cmsf1-rd-tick', '*/5 * * * *', $$select private.rd_tick()$$);

-- ───────────── Lo secreto de cada simulación (autos y estrategias) se publica al terminar
-- El hash publicado antes de largar cubre TODAS las entradas; los autos y estrategias se muestran
-- recién cuando termina la sesión (hace falta para poder verificarla), no antes.
alter table private.race_sim_secrets add column hidden jsonb not null default '{}';

create or replace function private.reveal_sim(p_sim bigint)
returns void language sql security definer set search_path = '' as $$
  update public.race_sims s set input = s.input || x.hidden, seed = x.seed
  from private.race_sim_secrets x where x.sim_id = s.id and s.id = p_sim
$$;

create or replace function public.store_race_sim(p jsonb)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  if exists (select 1 from public.race_sims where race_id = (p ->> 'race_id')::smallint
             and session = (p ->> 'session')::public.session_kind and status <> 'anulada') then
    raise exception 'Esa sesión ya tiene una simulación. Anulala primero (queda registrado).';
  end if;
  insert into public.race_sims (race_id, session, engine_version, input, input_hash, output_hash, laps_total,
                                starts_at, ends_at, live_scale, quali_reveal_at, created_by, created_by_name)
  values ((p ->> 'race_id')::smallint, (p ->> 'session')::public.session_kind, p ->> 'engine_version', p -> 'input',
          p ->> 'input_hash', p ->> 'output_hash', (p ->> 'laps_total')::smallint, (p ->> 'starts_at')::timestamptz,
          (p ->> 'ends_at')::timestamptz, (p ->> 'live_scale')::numeric, (p ->> 'quali_reveal_at')::timestamptz,
          nullif(p ->> 'created_by', '')::uuid, p ->> 'created_by_name')
  returning id into v_id;

  insert into private.race_sim_secrets (sim_id, seed, results, fastest, hidden)
  values (v_id, p ->> 'seed', p -> 'results', p -> 'fastest', coalesce(p -> 'hidden', '{}'));

  insert into public.qualifying_results (sim_id, race_id, driver_id, pos, q1_ms, q2_ms, q3_ms, best_ms, laps, reveal_at)
  select v_id, (p ->> 'race_id')::smallint, (q ->> 'driver_id')::smallint, (q ->> 'pos')::smallint,
         (q ->> 'q1')::integer, (q ->> 'q2')::integer, (q ->> 'q3')::integer, (q ->> 'best')::integer, (q ->> 'laps')::smallint,
         (p ->> 'quali_reveal_at')::timestamptz
  from jsonb_array_elements(p -> 'quali') q;

  insert into private.race_laps (sim_id, lap, driver_id, pos, lap_ms, total_ms, gap_ms, int_ms, tyre, tyre_age, pits, status, pen_ms, segment, deleted, reveal_at)
  select v_id, (l ->> 'lap')::smallint, (l ->> 'driver_id')::smallint, (l ->> 'pos')::smallint, (l ->> 'lap_ms')::integer,
         (l ->> 'total_ms')::integer, (l ->> 'gap_ms')::integer, (l ->> 'int_ms')::integer, l ->> 'tyre',
         (l ->> 'tyre_age')::smallint, (l ->> 'pits')::smallint, l ->> 'status', (l ->> 'pen_ms')::integer,
         l ->> 'segment', coalesce((l ->> 'deleted')::boolean, false), (l ->> 'reveal_at')::timestamptz
  from jsonb_array_elements(p -> 'laps') l;

  insert into private.race_events (sim_id, seq, t_ms, lap, kind, text, radio, drivers, reveal_at)
  select v_id, (e.ord - 1)::integer, (e.v ->> 't')::integer, (e.v ->> 'lap')::smallint, e.v ->> 'kind', e.v ->> 'text',
         e.v ->> 'radio', coalesce((select array_agg(x::smallint) from jsonb_array_elements_text(e.v -> 'drivers') x), '{}'),
         (e.v ->> 'reveal_at')::timestamptz
  from jsonb_array_elements(p -> 'events') with ordinality e(v, ord);

  insert into private.race_weather (sim_id, lap, data, reveal_at)
  select v_id, (w ->> 'lap')::smallint, w - 'reveal_at', (w ->> 'reveal_at')::timestamptz
  from jsonb_array_elements(p -> 'weather') w;

  return v_id;
end $$;
revoke execute on function public.store_race_sim(jsonb) from public, anon, authenticated;
grant execute on function public.store_race_sim(jsonb) to service_role;

create or replace function public.cancel_race_sim(p_sim bigint, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.race_sims;
begin
  if not private.is_admin() then raise exception 'Sólo los admins pueden anular una simulación.'; end if;
  if coalesce(length(trim(p_reason)), 0) < 5 then raise exception 'Escribí el motivo.'; end if;
  select * into s from public.race_sims where id = p_sim for update;
  if s.id is null then raise exception 'No existe.'; end if;
  if s.status <> 'programada' or s.starts_at <= now() + interval '5 minutes' then
    raise exception 'Sólo se puede anular hasta 5 minutos antes de la largada.';
  end if;
  update public.race_sims set status = 'anulada', cancel_reason = trim(p_reason) || ' (' || private.actor_name() || ')' where id = p_sim;
  perform private.reveal_sim(p_sim);
  delete from public.qualifying_results where sim_id = p_sim;
end $$;
revoke execute on function public.cancel_race_sim(bigint, text) from public, anon;

create or replace function private.race_clock()
returns void language plpgsql security definer set search_path = '' as $$
declare s record;
begin
  for s in select * from public.race_sims where status = 'programada' and starts_at <= now() loop
    update public.race_sims set status = 'en_vivo' where id = s.id;
    update public.races set status = 'en_vivo' where id = s.race_id and status = 'programada';
  end loop;
  for s in select * from public.race_sims where status = 'en_vivo' and ends_at <= now() loop
    if s.session in ('carrera', 'sprint') then
      delete from public.race_results where race_id = s.race_id and session = s.session;
      insert into public.race_results (race_id, session, driver_id, team_id, position, status, grid, fastest_lap, time_text)
      select s.race_id, s.session, (r ->> 'driver_id')::smallint, (r ->> 'team_id')::smallint, (r ->> 'position')::smallint,
             (r ->> 'status')::public.result_status, (r ->> 'grid')::smallint, coalesce((r ->> 'fastest_lap')::boolean, false),
             r ->> 'time_text'
      from private.race_sim_secrets x cross join jsonb_array_elements(x.results) r
      where x.sim_id = s.id;
    end if;
    update public.race_sims set status = 'terminada' where id = s.id;
    perform private.reveal_sim(s.id);
    if s.session = 'carrera' then
      update public.races set status = 'terminada',
             pole_driver_id = coalesce(pole_driver_id, (select driver_id from public.qualifying_results where sim_id = s.id and pos = 1))
      where id = s.race_id;
    else
      update public.races set status = 'programada' where id = s.race_id and status = 'en_vivo';
      if s.session = 'clasificacion' then
        update public.races set pole_driver_id = (select driver_id from public.qualifying_results where sim_id = s.id and pos = 1)
        where id = s.race_id;
      end if;
    end if;
    perform private.race_money(s.id);
  end loop;
end $$;
