-- Etapa 5: funciones nuevas (cada una se prende/apaga desde Panel → Funciones).
--
--  1. Arreglo: las horas de túnel de viento se descontaban pero se volvían a llenar al empezar el
--     siguiente proyecto (open_finances reasignaba las horas SIEMPRE). Ahora sólo se asignan al abrir
--     las finanzas de un equipo y después de cada carrera.
--  2. Mejoras instaladas con interruptor (usar / no usar).
--  3. Piezas fabricadas (estilo F1 Manager): se fabrican unidades, se montan o no, y se desgastan.
--  4. Presupuesto editable con aprobación de DOS admins (el que propone y otro que revisa).
--  5. Setup de cada piloto por fin de semana (respeta el parc fermé: se congela al arrancar la clasificación).
--  6. Planes de sesión: cuándo sale a pista cada piloto, o automático; rebufo en la clasificación.
--  7. Estrategia de carrera a medida (neumáticos y paradas) o automática.
--  8. Valoración dinámica de pilotos: sube y baja poco después de cada gran premio.

-- ───────────── Interruptores de funciones
create table public.feature_flags (
  key         text primary key,
  label       text not null,
  description text,
  enabled     boolean not null default true,
  updated_at  timestamptz not null default now()
);
alter table public.feature_flags enable row level security;
create policy "lectura publica" on public.feature_flags for select to anon, authenticated using (true);
create policy "admin edita" on public.feature_flags for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create trigger audit_feature_flags after insert or update or delete on public.feature_flags
  for each row execute function private.audit();

insert into public.feature_flags (key, label, description) values
  ('sector_times', 'Tiempos de sector', 'En tests, prácticas y clasificaciones: al tocar un piloto se ven sus sectores vuelta por vuelta (violeta / verde / amarillo).'),
  ('race_dashboard', 'Dashboard de carrera', 'Pantalla de tiempos en vivo con mapa de pista, microsectores, nombres, radios, incidentes, boxes y límites de pista.'),
  ('dashboard_telemetry', 'Telemetría del piloto', 'Al elegir un piloto en el dashboard: velocidad, marcha, acelerador, freno y RPM.'),
  ('dashboard_pov', 'Cámara delantera (POV)', 'Vista 3D desde el auto del piloto elegido. Los otros autos tienen colisión.'),
  ('map_zoom', 'Zoom y seguimiento en el mapa 2D', 'Zoom, arrastre y cámara que sigue a un piloto en los mapas de las sesiones.'),
  ('upgrade_toggle', 'Mejoras con interruptor', 'Los jefes de equipo pueden elegir si usan o no cada mejora instalada.'),
  ('parts', 'Piezas y fabricación', 'Estilo F1 Manager: fabricar unidades de piezas, montarlas o no, y desgaste por carrera.'),
  ('budget_edit', 'Presupuesto editable', 'Los admins pueden ajustar el presupuesto de un equipo, con aprobación de otro admin.'),
  ('past_identity', 'Identidad en temporadas anteriores', 'Editar nombre, logo y colores de un equipo en cada temporada anterior.'),
  ('driver_table_toggle', 'Elegir pilotos de la tabla', 'En Panel → Pilotos: casilla para decidir qué pilotos aparecen en la tabla pública.'),
  ('setups', 'Setup del auto', 'Los jefes de equipo ajustan el setup de cada piloto (práctica y clasificación) y mejora el rendimiento.'),
  ('session_control', 'Salidas a pista y boxes', 'Los jefes eligen cuándo sale a pista cada piloto en prácticas y clasificación, o lo dejan en automático.'),
  ('tow', 'Rebufo en clasificación', 'Un piloto le da rebufo al compañero en una tanda de la clasificación.'),
  ('race_strategy', 'Estrategia de carrera a medida', 'El jefe arma neumáticos y paradas de cada piloto antes de largar, o lo deja en automático.'),
  ('dynamic_rating', 'Valoración dinámica', 'La valoración de cada piloto sube o baja un poco después de cada gran premio.');

create or replace function private.flag(p_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select enabled from public.feature_flags where key = p_key), false)
$$;
grant execute on function private.flag(text) to anon, authenticated;

-- ───────────── 1. Arreglo de las horas de túnel de viento
create or replace function private.open_finances(p_season smallint)
returns void language plpgsql security definer set search_path = '' as $$
declare funds bigint; t record; prev smallint; prize record; created boolean := false;
begin
  select start_funds into funds from public.settings;
  select s.id into prev from public.seasons s, public.seasons cur
  where cur.id = p_season and not s.hidden and not cur.hidden and s.number < cur.number
  order by s.number desc limit 1;
  for t in select distinct e.team_id from public.season_entries e where e.season_id = p_season
           union select c.team_id from public.car_attributes c where c.season_id = p_season loop
    insert into public.team_finances (season_id, team_id, balance) values (p_season, t.team_id, funds)
    on conflict do nothing;
    if found then
      created := true;
      insert into public.finance_ledger (season_id, team_id, amount, kind, description)
      values (p_season, t.team_id, funds, 'fondo', 'Fondo inicial de la temporada');
      select * into prize from public.season_prizes sp
      where sp.season_id = prev and sp.team_id = t.team_id and sp.credited_season_id is null and sp.amount > 0;
      if found then
        insert into public.finance_ledger (season_id, team_id, amount, kind, description)
        values (p_season, t.team_id, prize.amount, 'premio', format('Premio de la temporada anterior: P%s en constructores', prize.position));
        update public.team_finances set balance = balance + prize.amount, updated_at = now() where season_id = p_season and team_id = t.team_id;
        update public.season_prizes set credited_season_id = p_season where season_id = prev and team_id = t.team_id;
      end if;
    end if;
  end loop;
  -- Las horas sólo se (re)asignan cuando se abrió un equipo nuevo. Antes se reasignaban en cada llamada
  -- (por ejemplo al empezar un proyecto) y por eso parecía que nunca se descontaban.
  if created then perform private.allocate_tunnel(p_season); end if;
end $$;

-- ───────────── 2. Mejoras con interruptor
alter table public.rd_projects add column active boolean not null default true;

-- ───────────── 3. Piezas fabricadas
create table public.part_units (
  id           bigint generated always as identity primary key,
  season_id    smallint not null references public.seasons (id) on delete cascade,
  team_id      smallint not null references public.teams (id) on delete cascade,
  catalog_id   smallint not null references public.rd_catalog (id),
  status       text not null default 'fabricando' check (status in ('fabricando', 'stock', 'montada', 'gastada')),
  condition    smallint not null default 100 check (condition between 0 and 100),
  cost         integer not null,
  started_at   timestamptz not null default now(),
  done_at      timestamptz not null,
  made_by_name text
);
create index part_units_team_idx on public.part_units (season_id, team_id);
create index part_units_team_id_idx on public.part_units (team_id);
create index part_units_catalog_idx on public.part_units (catalog_id);
alter table public.part_units enable row level security;
create policy "propio equipo o temporada cerrada" on public.part_units for select to anon, authenticated
  using ((select private.sees_team(season_id, team_id)));

-- Atributos = 50 + mejoras instaladas y activas + piezas montadas (la mitad del efecto, según su estado)
create or replace function private.recompute_car(p_season smallint, p_team smallint)
returns void language plpgsql security definer set search_path = '' as $$
declare a jsonb := '{}';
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
end $$;

create or replace function public.rd_toggle(p_project bigint, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare me record; p public.rd_projects;
begin
  if not private.flag('upgrade_toggle') then raise exception 'Esta función está desactivada.'; end if;
  select * into me from private.my_team_season();
  if private.in_parc_ferme(me.season_id) then raise exception 'Parc fermé: no se puede cambiar lo que usa el auto ahora.'; end if;
  select * into p from public.rd_projects where id = p_project and team_id = me.team_id for update;
  if p.id is null then raise exception 'No es un proyecto de tu equipo.'; end if;
  if p.status <> 'instalada' then raise exception 'Sólo se activan o desactivan las mejoras instaladas.'; end if;
  update public.rd_projects set active = p_active where id = p.id;
  perform private.recompute_car(p.season_id, p.team_id);
end $$;

create or replace function private.parts_tick()
returns void language sql security definer set search_path = '' as $$
  update public.part_units set status = 'stock' where status = 'fabricando' and done_at <= now()
$$;
select cron.schedule('cmsf1-parts-tick', '*/5 * * * *', $$select private.parts_tick()$$);

create or replace function public.part_make(p_catalog smallint, p_qty smallint default 1)
returns void language plpgsql security definer set search_path = '' as $$
declare me record; c public.rd_catalog; f public.team_finances; unit_cost bigint; total bigint; have int;
begin
  if not private.flag('parts') then raise exception 'Esta función está desactivada.'; end if;
  select * into me from private.my_team_season();
  if private.in_parc_ferme(me.season_id) then raise exception 'Parc fermé: no se puede fabricar ahora.'; end if;
  if p_qty < 1 or p_qty > 4 then raise exception 'Se fabrican de 1 a 4 unidades por vez.'; end if;
  select * into c from public.rd_catalog where id = p_catalog;
  if c.id is null then raise exception 'No existe esa pieza.'; end if;
  if not exists (
    select 1 from public.rd_projects p join public.rd_catalog x on x.id = p.catalog_id
    where p.season_id = me.season_id and p.team_id = me.team_id and p.status in ('lista', 'instalada')
      and x.area = c.area and x.part = c.part and x.level >= c.level
  ) then raise exception 'Primero tenés que terminar el diseño de esa pieza (I+D).'; end if;
  select count(*) into have from public.part_units u join public.rd_catalog x on x.id = u.catalog_id
  where u.season_id = me.season_id and u.team_id = me.team_id and u.status in ('fabricando', 'stock', 'montada')
    and x.area = c.area and x.part = c.part;
  if have + p_qty > 6 then raise exception 'No hay lugar en el depósito: máximo 6 unidades de la misma pieza.'; end if;
  perform private.open_finances(me.season_id);
  select * into f from public.team_finances where season_id = me.season_id and team_id = me.team_id for update;
  unit_cost := round(c.cost * 0.15);
  total := unit_cost * p_qty;
  if total > f.balance then raise exception 'No te alcanza la plata.'; end if;
  if f.spent + total > (select budget_cap from public.settings) then raise exception 'Superarías el tope de gasto de la temporada.'; end if;
  insert into public.part_units (season_id, team_id, catalog_id, cost, done_at, made_by_name)
  select me.season_id, me.team_id, c.id, unit_cost, now() + make_interval(secs => round(c.build_days * 86400 * 0.4)::double precision), private.actor_name()
  from generate_series(1, p_qty);
  update public.team_finances set balance = balance - total, spent = spent + total, updated_at = now()
  where season_id = me.season_id and team_id = me.team_id;
  insert into public.finance_ledger (season_id, team_id, amount, kind, description)
  values (me.season_id, me.team_id, -total, 'fabricación', format('Fabricación: %s × %s', p_qty, c.name));
end $$;

create or replace function public.part_use(p_unit bigint, p_use boolean)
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
  if p_use then
    if u.status <> 'stock' then raise exception 'Esa pieza no está lista en el depósito.'; end if;
    update public.part_units x set status = 'stock'
    from public.rd_catalog y where y.id = x.catalog_id and x.season_id = u.season_id and x.team_id = u.team_id
      and x.status = 'montada' and y.area = c.area and y.part = c.part;
    update public.part_units set status = 'montada' where id = u.id;
  else
    if u.status <> 'montada' then raise exception 'Esa pieza no está montada.'; end if;
    update public.part_units set status = 'stock' where id = u.id;
  end if;
  perform private.recompute_car(u.season_id, u.team_id);
end $$;

-- ───────────── 4. Presupuesto editable con aprobación de dos admins
create table public.budget_adjustments (
  id               bigint generated always as identity primary key,
  season_id        smallint not null references public.seasons (id) on delete cascade,
  team_id          smallint not null references public.teams (id) on delete cascade,
  delta            bigint not null check (delta <> 0),
  reason           text not null,
  status           text not null default 'pendiente' check (status in ('pendiente', 'aprobado', 'rechazado')),
  proposed_by      uuid references auth.users (id) on delete set null,
  proposed_by_name text,
  proposed_at      timestamptz not null default now(),
  reviewed_by      uuid references auth.users (id) on delete set null,
  reviewed_by_name text,
  reviewed_at      timestamptz,
  note             text
);
create index budget_adjustments_team_idx on public.budget_adjustments (team_id);
create index budget_adjustments_season_idx on public.budget_adjustments (season_id);
create index budget_adjustments_prop_idx on public.budget_adjustments (proposed_by);
create index budget_adjustments_rev_idx on public.budget_adjustments (reviewed_by);
alter table public.budget_adjustments enable row level security;
create policy "admins leen" on public.budget_adjustments for select to authenticated using ((select private.is_admin()));
create trigger audit_budget_adjustments after insert or update or delete on public.budget_adjustments
  for each row execute function private.audit();

create or replace function public.propose_budget(p_season smallint, p_team smallint, p_delta bigint, p_reason text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  if not private.flag('budget_edit') then raise exception 'Esta función está desactivada.'; end if;
  if not private.is_admin() then raise exception 'Sólo los admins.'; end if;
  if p_delta = 0 then raise exception 'El monto no puede ser cero.'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Escribí el motivo.'; end if;
  insert into public.budget_adjustments (season_id, team_id, delta, reason, proposed_by, proposed_by_name)
  values (p_season, p_team, p_delta, trim(p_reason), auth.uid(), private.actor_name()) returning id into v_id;
  return v_id;
end $$;

create or replace function public.review_budget(p_id bigint, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.budget_adjustments;
begin
  if not private.flag('budget_edit') then raise exception 'Esta función está desactivada.'; end if;
  if not private.is_admin() then raise exception 'Sólo los admins.'; end if;
  select * into a from public.budget_adjustments where id = p_id for update;
  if a.id is null then raise exception 'No existe ese ajuste.'; end if;
  if a.status <> 'pendiente' then raise exception 'Ese ajuste ya se resolvió.'; end if;
  if a.proposed_by = auth.uid() then raise exception 'Lo tiene que revisar otro admin: el que lo propuso no puede aprobarlo.'; end if;
  if p_approve then
    perform private.open_finances(a.season_id);
    update public.team_finances set balance = balance + a.delta, updated_at = now()
    where season_id = a.season_id and team_id = a.team_id;
    insert into public.finance_ledger (season_id, team_id, amount, kind, description)
    values (a.season_id, a.team_id, a.delta, 'ajuste',
            format('Ajuste de presupuesto (propuso %s, aprobó %s): %s', a.proposed_by_name, private.actor_name(), a.reason));
  end if;
  update public.budget_adjustments set status = case when p_approve then 'aprobado' else 'rechazado' end,
    reviewed_by = auth.uid(), reviewed_by_name = private.actor_name(), reviewed_at = now(), note = p_note
  where id = p_id;
end $$;

-- ───────────── 5. Setup por piloto y fin de semana
create table public.car_setups (
  race_id         smallint not null references public.races (id) on delete cascade,
  driver_id       smallint not null references public.drivers (id) on delete cascade,
  team_id         smallint not null references public.teams (id) on delete cascade,
  setup           jsonb not null default '{}',
  updated_at      timestamptz not null default now(),
  updated_by_name text,
  primary key (race_id, driver_id)
);
create index car_setups_team_idx on public.car_setups (team_id);
create index car_setups_driver_idx on public.car_setups (driver_id);
alter table public.car_setups enable row level security;
create policy "propio equipo" on public.car_setups for select to authenticated
  using ((select private.my_team()) = team_id and (select private.my_role()) in ('jefe', 'admin'));

-- El punto ideal de cada parámetro es secreto: sale de la carrera y el piloto (nadie lo escribe)
create or replace function private.setup_ideal(p_race smallint, p_driver smallint, p_key text)
returns numeric language sql immutable set search_path = '' as $$
  select 25 + (abs(hashtext(p_race::text || ':' || p_driver::text || ':' || p_key)::bigint) % 51)
$$;
revoke execute on function private.setup_ideal(smallint, smallint, text) from public, anon, authenticated;

create or replace function private.setup_score(p_race smallint, p_driver smallint, p_setup jsonb)
returns numeric language sql stable security definer set search_path = '' as $$
  select greatest(0, 100 - 2.5 * avg(abs(coalesce((p_setup ->> k)::numeric, 50) - private.setup_ideal(p_race, p_driver, k))))
  from unnest(array['front_wing', 'rear_wing', 'ride_height', 'suspension', 'differential', 'brake_bias', 'tyre_pressure', 'gearing']) as k
$$;
revoke execute on function private.setup_score(smallint, smallint, jsonb) from public, anon, authenticated;

-- Puntos de valoración que suma o resta el setup (de −4 a +3)
create or replace function private.setup_bonus(p_race smallint, p_driver smallint, p_setup jsonb)
returns numeric language sql stable security definer set search_path = '' as $$
  select least(3, greatest(-4, round(((private.setup_score(p_race, p_driver, p_setup) - 69) / 31 * 3)::numeric, 2)))
$$;
revoke execute on function private.setup_bonus(smallint, smallint, jsonb) from public, anon, authenticated;

-- Parc fermé del setup: se congela cuando arranca la clasificación (o, sin clasificación, antes de la carrera)
create or replace function private.setup_locked(p_race smallint)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.race_sessions s where s.race_id = p_race and s.session::text like 'clasificacion%' and s.starts_at <= now())
      or exists (select 1 from public.races r, public.settings st where r.id = p_race
                 and (r.status = 'terminada' or (r.starts_at is not null and now() >= r.starts_at - make_interval(hours => st.parc_ferme_hours))))
$$;
revoke execute on function private.setup_locked(smallint) from public, anon, authenticated;

create or replace function private.my_driver_check(p_driver smallint, p_team smallint)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.drivers d where d.id = p_driver and d.team_id = p_team)
      or exists (select 1 from public.season_entries e where e.driver_id = p_driver and e.team_id = p_team
                 and e.season_id = (select id from public.seasons where status = 'activa' limit 1))
$$;
revoke execute on function private.my_driver_check(smallint, smallint) from public, anon, authenticated;

create or replace function public.save_setup(p_race smallint, p_driver smallint, p_values jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare me record; k text; clean jsonb := '{}';
begin
  if not private.flag('setups') then raise exception 'Esta función está desactivada.'; end if;
  select * into me from private.my_team_season();
  if not private.my_driver_check(p_driver, me.team_id) then raise exception 'Ese piloto no es de tu equipo.'; end if;
  if private.setup_locked(p_race) then raise exception 'Parc fermé: el setup quedó congelado.'; end if;
  foreach k in array array['front_wing', 'rear_wing', 'ride_height', 'suspension', 'differential', 'brake_bias', 'tyre_pressure', 'gearing'] loop
    clean := clean || jsonb_build_object(k, least(100, greatest(0, coalesce((p_values ->> k)::numeric, 50))));
  end loop;
  insert into public.car_setups (race_id, driver_id, team_id, setup, updated_by_name)
  values (p_race, p_driver, me.team_id, clean, private.actor_name())
  on conflict (race_id, driver_id) do update set setup = excluded.setup, updated_at = now(), updated_by_name = excluded.updated_by_name;
end $$;

-- Lo que dice el piloto después de probar (como en F1 Manager): hacia dónde mover cada parámetro
create or replace function public.setup_feedback(p_race smallint, p_driver smallint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me record; v jsonb; k text; ideal numeric; cur numeric; hints jsonb := '{}'; sc numeric;
begin
  if not private.flag('setups') then raise exception 'Esta función está desactivada.'; end if;
  select * into me from private.my_team_season();
  if not private.my_driver_check(p_driver, me.team_id) then raise exception 'Ese piloto no es de tu equipo.'; end if;
  if not (exists (select 1 from public.race_sessions s where s.race_id = p_race and s.session::text like 'practica%' and s.starts_at <= now())
          or exists (select 1 from public.pretests t where t.race_id = p_race)) then
    return jsonb_build_object('available', false);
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
  return jsonb_build_object('available', true, 'hints', hints,
    'band', case when sc >= 90 then 'excelente' when sc >= 75 then 'buena' when sc >= 60 then 'regular' else 'mala' end);
end $$;

-- ───────────── 6. Planes de sesión (salidas a pista, boxes y rebufo)
create table public.session_plans (
  race_id    smallint not null references public.races (id) on delete cascade,
  session    text not null,
  driver_id  smallint not null references public.drivers (id) on delete cascade,
  team_id    smallint not null references public.teams (id) on delete cascade,
  mode       text not null default 'auto' check (mode in ('auto', 'manual')),
  runs       jsonb not null default '[]',
  tow_for    smallint references public.drivers (id) on delete set null,   -- a quién le da rebufo
  tow_seg    smallint check (tow_seg between 1 and 3),
  updated_at timestamptz not null default now(),
  updated_by_name text,
  primary key (race_id, session, driver_id)
);
create index session_plans_team_idx on public.session_plans (team_id);
create index session_plans_driver_idx on public.session_plans (driver_id);
create index session_plans_tow_idx on public.session_plans (tow_for);
alter table public.session_plans enable row level security;
create policy "propio equipo" on public.session_plans for select to authenticated
  using ((select private.my_team()) = team_id and (select private.my_role()) in ('jefe', 'admin'));

create or replace function public.save_session_plan(p_race smallint, p_session text, p_driver smallint, p_mode text,
                                                    p_runs jsonb, p_tow_for smallint default null, p_tow_seg smallint default null)
returns void language plpgsql security definer set search_path = '' as $$
declare me record; clean jsonb := '[]'; r jsonb; n int := 0;
begin
  if not private.flag('session_control') and not private.flag('tow') then raise exception 'Esta función está desactivada.'; end if;
  select * into me from private.my_team_season();
  if p_session not in ('practica1', 'practica2', 'practica3', 'clasificacion', 'clasificacion_sprint') then raise exception 'Esa sesión no admite plan.'; end if;
  if not private.my_driver_check(p_driver, me.team_id) then raise exception 'Ese piloto no es de tu equipo.'; end if;
  if exists (select 1 from public.race_sessions s where s.race_id = p_race and s.session::text = p_session and s.starts_at <= now()) then
    raise exception 'La sesión ya empezó: el plan quedó cerrado.';
  end if;
  if p_mode not in ('auto', 'manual') then raise exception 'Modo inválido.'; end if;
  if p_mode = 'manual' and private.flag('session_control') then
    for r in select * from jsonb_array_elements(coalesce(p_runs, '[]')) loop
      n := n + 1;
      exit when n > 6;
      clean := clean || jsonb_build_array(jsonb_build_object(
        'seg', least(3, greatest(1, coalesce((r ->> 'seg')::int, 1))),
        'at', round(least(1, greatest(0, coalesce((r ->> 'at')::numeric, 0.5))), 3),
        'laps', least(8, greatest(1, coalesce((r ->> 'laps')::int, 3))),
        'tyre', case when (r ->> 'tyre') in ('S', 'M', 'H') then r ->> 'tyre' else 'S' end));
    end loop;
  end if;
  if p_tow_for is not null then
    if not private.flag('tow') then raise exception 'El rebufo está desactivado.'; end if;
    if p_session not like 'clasificacion%' then raise exception 'El rebufo es sólo en la clasificación.'; end if;
    if p_tow_for = p_driver or not private.my_driver_check(p_tow_for, me.team_id) then raise exception 'El rebufo se le da al compañero de equipo.'; end if;
  end if;
  insert into public.session_plans (race_id, session, driver_id, team_id, mode, runs, tow_for, tow_seg, updated_by_name)
  values (p_race, p_session, p_driver, me.team_id, p_mode, clean, p_tow_for, case when p_tow_for is null then null else coalesce(p_tow_seg, 3) end, private.actor_name())
  on conflict (race_id, session, driver_id) do update set mode = excluded.mode, runs = excluded.runs,
    tow_for = excluded.tow_for, tow_seg = excluded.tow_seg, updated_at = now(), updated_by_name = excluded.updated_by_name;
end $$;

-- ───────────── 7. Estrategia de carrera a medida
alter table public.race_strategies drop constraint if exists race_strategies_plan_check;
alter table public.race_strategies add constraint race_strategies_plan_check
  check (plan in ('auto', 'MH', 'SH', 'HM', 'SMS', 'MHS', 'custom'));
alter table public.race_strategies add column custom jsonb;

create or replace function public.set_custom_strategy(p_race smallint, p_driver smallint, p_start text, p_stops jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare me record; r public.races; s jsonb; last_pct numeric := 0; n int := 0; stops jsonb := '[]';
begin
  if not private.flag('race_strategy') then raise exception 'Esta función está desactivada.'; end if;
  select * into me from private.my_team_season();
  select * into r from public.races where id = p_race;
  if r.season_id is distinct from me.season_id then raise exception 'Esa carrera no es de la temporada actual.'; end if;
  if private.in_parc_ferme(me.season_id) then raise exception 'Parc fermé: la estrategia ya quedó congelada.'; end if;
  if not exists (select 1 from public.season_entries where season_id = me.season_id and driver_id = p_driver and team_id = me.team_id) then
    raise exception 'Ese piloto no es de tu equipo.';
  end if;
  if p_start not in ('S', 'M', 'H') then raise exception 'Neumático de salida inválido.'; end if;
  for s in select * from jsonb_array_elements(coalesce(p_stops, '[]')) loop
    n := n + 1;
    if n > 3 then raise exception 'Máximo 3 paradas.'; end if;
    if (s ->> 'tyre') not in ('S', 'M', 'H') then raise exception 'Neumático inválido.'; end if;
    if (s ->> 'pct')::numeric <= last_pct + 0.05 or (s ->> 'pct')::numeric > 0.92 then raise exception 'Las paradas tienen que estar en orden y dentro de la carrera.'; end if;
    last_pct := (s ->> 'pct')::numeric;
    stops := stops || jsonb_build_array(jsonb_build_object('pct', round(last_pct, 3), 'tyre', s ->> 'tyre'));
  end loop;
  if n = 0 then raise exception 'Agregá al menos una parada.'; end if;
  insert into public.race_strategies (race_id, driver_id, team_id, plan, custom, updated_at, updated_by_name)
  values (p_race, p_driver, me.team_id, 'custom', jsonb_build_object('start', p_start, 'stops', stops), now(), private.actor_name())
  on conflict (race_id, driver_id) do update set plan = 'custom', custom = excluded.custom, updated_at = now(), updated_by_name = excluded.updated_by_name;
end $$;

-- Para la Edge Function (service role): todo lo que eligieron los jefes y entra a la simulación
create or replace function public.race_inputs_private(p_race smallint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.races; v jsonb;
begin
  select * into r from public.races where id = p_race;
  select jsonb_build_object(
    'strategies', coalesce((select jsonb_agg(jsonb_build_object('driver_id', driver_id, 'plan', plan) order by driver_id)
                           from public.race_strategies where race_id = p_race and plan not in ('auto', 'custom')), '[]'),
    'custom_strategies', case when private.flag('race_strategy') then coalesce((
        select jsonb_agg(jsonb_build_object('driver_id', driver_id, 'start', custom ->> 'start', 'stops', custom -> 'stops') order by driver_id)
        from public.race_strategies where race_id = p_race and plan = 'custom' and custom is not null), '[]') else '[]'::jsonb end,
    'penalties', coalesce((select jsonb_agg(jsonb_build_object('team_id', team_id, 'places', places, 'id', id) order by id)
                          from public.grid_penalties where season_id = r.season_id and applied_race_id is null), '[]'),
    'setups', case when private.flag('setups') then coalesce((
        select jsonb_agg(jsonb_build_object('driver_id', cs.driver_id, 'bonus', private.setup_bonus(cs.race_id, cs.driver_id, cs.setup)) order by cs.driver_id)
        from public.car_setups cs where cs.race_id = p_race), '[]') else '[]'::jsonb end,
    'plans', case when private.flag('session_control') or private.flag('tow') then coalesce((
        select jsonb_agg(jsonb_build_object('session', sp.session, 'driver_id', sp.driver_id,
                 'mode', case when private.flag('session_control') then sp.mode else 'auto' end,
                 'runs', sp.runs, 'tow_for', case when private.flag('tow') then sp.tow_for end, 'tow_seg', sp.tow_seg) order by sp.session, sp.driver_id)
        from public.session_plans sp where sp.race_id = p_race and (sp.mode = 'manual' or sp.tow_for is not null)), '[]') else '[]'::jsonb end
  ) into v;
  return v;
end $$;
revoke execute on function public.race_inputs_private(smallint) from public, anon, authenticated;
grant execute on function public.race_inputs_private(smallint) to service_role;

-- ───────────── 8. Valoración dinámica + desgaste de piezas, al cerrar cada carrera o sprint
create table public.driver_rating_log (
  id        bigint generated always as identity primary key,
  driver_id smallint not null references public.drivers (id) on delete cascade,
  race_id   smallint not null references public.races (id) on delete cascade,
  session   text not null,
  delta     smallint not null,
  old_value smallint not null,
  new_value smallint not null,
  reason    text,
  at        timestamptz not null default now(),
  unique (driver_id, race_id, session)
);
create index driver_rating_log_race_idx on public.driver_rating_log (race_id);
alter table public.driver_rating_log enable row level security;
create policy "lectura publica" on public.driver_rating_log for select to anon, authenticated using (true);

create or replace function private.after_race_hooks(p_sim bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare s record; n int; r record; delta numeric; recent numeric; t record; why text; old_r int; new_r int;
begin
  select rs.id, rs.race_id, rs.session::text as session, ra.season_id, se.hidden, se.source into s
  from public.race_sims rs join public.races ra on ra.id = rs.race_id join public.seasons se on se.id = ra.season_id
  where rs.id = p_sim;
  if s.id is null or s.hidden or s.source <> 'cmsf1' or s.session not in ('carrera', 'sprint') then return; end if;

  if private.flag('parts') then
    update public.part_units set condition = greatest(0, condition - case when s.session = 'carrera' then 20 else 8 end)
    where season_id = s.season_id and status = 'montada';
    update public.part_units set status = 'gastada' where season_id = s.season_id and status = 'montada' and condition <= 0;
    for t in select distinct pu.team_id from public.part_units pu where pu.season_id = s.season_id loop
      perform private.recompute_car(s.season_id, t.team_id);
    end loop;
  end if;

  if private.flag('dynamic_rating') then
    select count(*) into n from public.race_results where race_id = s.race_id and session::text = s.session;
    for r in
      select rr.driver_id, rr.position as pos, rr.status::text as st, rr.fastest_lap, d.rating,
             row_number() over (order by d.rating desc, d.id) as exp_pos
      from public.race_results rr join public.drivers d on d.id = rr.driver_id
      where rr.race_id = s.race_id and rr.session::text = s.session
    loop
      if exists (select 1 from public.driver_rating_log l where l.driver_id = r.driver_id and l.race_id = s.race_id and l.session = s.session) then continue; end if;
      if r.st = 'dns' then continue; end if;
      if r.st <> 'fin' then delta := -2; why := 'No terminó la carrera';
      else
        delta := (r.exp_pos - r.pos)::numeric / greatest(n, 1) * 3;
        if r.pos <= 3 then delta := delta + 0.5; end if;
        if r.fastest_lap then delta := delta + 0.5; end if;
        why := format('P%s (esperado P%s)', r.pos, r.exp_pos);
      end if;
      if s.session = 'sprint' then delta := delta / 2; end if;
      delta := round(least(2, greatest(-2, delta)));
      -- Tope en tres carreras seguidas: como mucho 5 puntos hacia arriba o hacia abajo
      select coalesce(sum(x.delta), 0) into recent
      from (select l.delta from public.driver_rating_log l where l.driver_id = r.driver_id order by l.at desc, l.id desc limit 2) x;
      if delta < 0 then delta := least(0, greatest(delta, -5 - recent));
      elsif delta > 0 then delta := greatest(0, least(delta, 5 - recent)); end if;
      old_r := r.rating;
      new_r := greatest(1, least(100, old_r + delta::int));
      insert into public.driver_rating_log (driver_id, race_id, session, delta, old_value, new_value, reason)
      values (r.driver_id, s.race_id, s.session, (new_r - old_r), old_r, new_r, why);
      if new_r <> old_r then update public.drivers set rating = new_r where id = r.driver_id; end if;
    end loop;
  end if;
end $$;
revoke execute on function private.after_race_hooks(bigint) from public, anon, authenticated;

-- race_money se llama justo después de guardar los resultados: se le agregan los ganchos sin tocar el reloj
alter function private.race_money(bigint) rename to race_money_base;
create or replace function private.race_money(p_sim bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.race_money_base(p_sim);
  begin
    perform private.after_race_hooks(p_sim);
  exception when others then
    raise warning 'after_race_hooks: %', sqlerrm; -- nunca frena el reloj de la carrera
  end;
end $$;

-- Permisos de las funciones nuevas: sólo usuarios con sesión
revoke execute on function public.rd_toggle(bigint, boolean), public.part_make(smallint, smallint), public.part_use(bigint, boolean),
  public.propose_budget(smallint, smallint, bigint, text), public.review_budget(bigint, boolean, text),
  public.save_setup(smallint, smallint, jsonb), public.setup_feedback(smallint, smallint),
  public.save_session_plan(smallint, text, smallint, text, jsonb, smallint, smallint),
  public.set_custom_strategy(smallint, smallint, text, jsonb) from public, anon;
grant execute on function public.rd_toggle(bigint, boolean), public.part_make(smallint, smallint), public.part_use(bigint, boolean),
  public.propose_budget(smallint, smallint, bigint, text), public.review_budget(bigint, boolean, text),
  public.save_setup(smallint, smallint, jsonb), public.setup_feedback(smallint, smallint),
  public.save_session_plan(smallint, text, smallint, text, jsonb, smallint, smallint),
  public.set_custom_strategy(smallint, smallint, text, jsonb) to authenticated;
