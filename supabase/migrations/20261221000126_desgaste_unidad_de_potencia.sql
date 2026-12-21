-- Desgaste de la unidad de potencia, cambios de componentes e historial (pedido de TyC Cheto, 20/12).
-- Cada auto tiene 4 componentes (motor de combustión, turbo, ERS (MGU-K), batería). Cada uno es una fila de pu_units
-- con su % de desgaste. El desgaste sube en cada sesión en la que el auto sale a pista:
--   carrera 12 · sprint 4 · clasificación 1,5 · práctica 1   (puntos de % para un motor de durabilidad 50)
--   × componente (motor y turbo 1 · ERS 0,9 · batería 0,75) × proveedor (1,25 − durabilidad/200: Honda dura más).
-- Un componente dura unas 6 fechas (24 fechas / límite de 4 por temporada).
-- Cuándo se cambia uno (queda en el historial con fecha y carrera):
--   original (al empezar la temporada) · rotura (informe de reparación aprobado) · mejora (I+D de motor instalada) ·
--   cambio (lo pide el jefe en Mi equipo: pu_replace, cuesta settings.pu_unit_price y cuenta para el límite).
-- Con el interruptor pu_wear (APAGADO al crearse) la simulación hace que un componente gastado rompa más seguido
-- (live.js pu_wear_v1: desde 60 % sube el riesgo; al 100 % es el doble). Sin el interruptor el desgaste es informativo.
-- Se reconstruye la temporada en juego con lo que ya pasó.

alter table public.settings add column if not exists pu_unit_price bigint not null default 1500000;

insert into public.feature_flags (key, label, description, enabled)
values ('pu_wear', 'Desgaste del motor en la simulación',
  'Con esto prendido, un componente de la unidad de potencia gastado (más de 60 %) tiene más chance de romperse en la carrera: al 100 % el doble. Los jefes ven el desgaste y pueden cambiar componentes en Mi equipo → Motor.',
  false)
on conflict (key) do nothing;

create table if not exists public.pu_units (
  id               bigint generated always as identity primary key,
  season_id        smallint not null references public.seasons (id) on delete cascade,
  team_id          smallint not null references public.teams (id) on delete cascade,
  driver_id        smallint not null references public.drivers (id) on delete cascade,
  part             text not null check (part in ('motor de combustión', 'turbo', 'ERS (MGU-K)', 'batería')),
  origin           text not null check (origin in ('original', 'rotura', 'mejora', 'cambio')),
  wear             numeric(6,2) not null default 0,
  status           text not null default 'en_uso' check (status in ('en_uso', 'retirada')),
  fitted_at        timestamptz not null default now(),
  fitted_race_id   smallint references public.races (id) on delete set null,
  retired_at       timestamptz,
  note             text,
  created_by_name  text
);
create index if not exists pu_units_car_idx on public.pu_units (season_id, team_id, driver_id, part, fitted_at);
alter table public.pu_units enable row level security;
drop policy if exists "pu: propio equipo o temporada cerrada" on public.pu_units;
create policy "pu: propio equipo o temporada cerrada" on public.pu_units for select to authenticated
  using ((select private.sees_team(season_id, team_id)));
grant select on public.pu_units to authenticated;

create table if not exists private.pu_wear_log (sim_id bigint primary key, applied_at timestamptz not null default now());

create or replace function private.pu_part_factor(p_part text) returns numeric language sql immutable set search_path = '' as $$
  select case p_part when 'ERS (MGU-K)' then 0.9 when 'batería' then 0.75 else 1.0 end
$$;
create or replace function private.pu_session_wear(p_session text) returns numeric language sql immutable set search_path = '' as $$
  select case when p_session = 'carrera' then 12 when p_session = 'sprint' then 4
              when p_session like 'clasificacion%' then 1.5 when p_session like 'practica%' then 1 else 0 end
$$;
create or replace function private.pu_engine_factor(p_season smallint, p_team smallint) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select 1.25 - e.durability / 200.0 from public.team_engines te join public.engines e on e.id = te.engine_id
                   where te.season_id = p_season and te.team_id = p_team), 1.0)
$$;
-- Próxima carrera de la temporada (la primera sin terminar a partir de ahora)
create or replace function private.pu_next_race(p_season smallint, p_at timestamptz default now()) returns smallint language sql stable security definer set search_path = '' as $$
  select r.id from public.races r
  where r.season_id = p_season and not exists (
    select 1 from public.race_sims s where s.race_id = r.id and s.session = 'carrera' and s.status = 'terminada' and s.starts_at <= p_at)
  order by r.round limit 1
$$;

-- Saca de uso el componente actual de ese auto y monta uno nuevo. Devuelve cuántos lleva ese auto en la temporada.
create or replace function private.pu_fit(p_season smallint, p_team smallint, p_driver smallint, p_part text, p_origin text,
  p_at timestamptz default now(), p_note text default null, p_by text default null) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.pu_units set status = 'retirada', retired_at = p_at
  where season_id = p_season and driver_id = p_driver and part = p_part and status = 'en_uso';
  insert into public.pu_units (season_id, team_id, driver_id, part, origin, fitted_at, fitted_race_id, note, created_by_name)
  values (p_season, p_team, p_driver, p_part, p_origin, p_at, private.pu_next_race(p_season, p_at), p_note, p_by);
  select count(*) into n from public.pu_units where season_id = p_season and driver_id = p_driver and part = p_part;
  return n;
end $$;

-- Suma el desgaste de una sesión terminada (una sola vez por sesión) a los componentes en uso de los autos que salieron.
create or replace function private.pu_add_wear(p_sim bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare s record; w numeric;
begin
  select rs.id, rs.session::text as session, rs.starts_at, ra.season_id into s
  from public.race_sims rs join public.races ra on ra.id = rs.race_id where rs.id = p_sim;
  if s.id is null then return; end if;
  w := private.pu_session_wear(s.session);
  if w = 0 then return; end if;
  insert into private.pu_wear_log (sim_id) values (p_sim) on conflict do nothing;
  if not found then return; end if;
  update public.pu_units u
  set wear = round(u.wear + w * private.pu_part_factor(u.part) * private.pu_engine_factor(u.season_id, u.team_id), 2)
  where u.season_id = s.season_id and u.fitted_at <= s.starts_at and (u.retired_at is null or u.retired_at > s.starts_at)
    and u.driver_id in (select distinct l.driver_id from private.race_laps l where l.sim_id = p_sim);
end $$;

-- El jefe cambia un componente de un auto (compra uno nuevo)
create or replace function public.pu_replace(p_driver smallint, p_part text)
returns json language plpgsql security definer set search_path = '' as $$
declare me record; st public.settings; f public.team_finances; n int; pen boolean := false;
begin
  select * into me from private.my_team_season();
  if private.in_parc_ferme(me.season_id) then raise exception 'Parc fermé: no se puede cambiar nada hasta que termine la carrera.'; end if;
  if p_part not in ('motor de combustión', 'turbo', 'ERS (MGU-K)', 'batería') then raise exception 'Componente inválido.'; end if;
  if not exists (select 1 from public.season_entries e where e.season_id = me.season_id and e.team_id = me.team_id and e.driver_id = p_driver) then
    raise exception 'Ese piloto no corre para tu equipo.';
  end if;
  select * into st from public.settings limit 1;
  perform private.open_finances(me.season_id);
  select * into f from public.team_finances where season_id = me.season_id and team_id = me.team_id for update;
  if st.pu_unit_price > f.balance then raise exception 'No te alcanza la plata.'; end if;
  if f.spent + st.pu_unit_price > st.budget_cap then raise exception 'Superarías el tope de gasto de la temporada.'; end if;
  n := private.pu_fit(me.season_id, me.team_id, p_driver, p_part, 'cambio', now(), null, private.actor_name());
  update public.team_finances set balance = balance - st.pu_unit_price, spent = spent + st.pu_unit_price, updated_at = now()
  where season_id = me.season_id and team_id = me.team_id;
  insert into public.finance_ledger (season_id, team_id, amount, kind, description)
  values (me.season_id, me.team_id, -st.pu_unit_price, 'motor',
          format('%s nuevo para el auto de %s', p_part, (select name from public.drivers where id = p_driver)));
  if n > st.pu_limit and st.pu_grid_penalty > 0 then
    insert into public.grid_penalties (season_id, team_id, driver_id, places, reason)
    values (me.season_id, me.team_id, p_driver, st.pu_grid_penalty, format('Cambio de %s: n.º %s del auto (límite %s)', p_part, n, st.pu_limit));
    pen := true;
  end if;
  return json_build_object('units', n, 'limit', st.pu_limit, 'penalty', pen, 'places', case when pen then st.pu_grid_penalty else 0 end);
end $$;
revoke all on function public.pu_replace(smallint, text) from public, anon;
grant execute on function public.pu_replace(smallint, text) to authenticated;

-- Rotura: al aprobar un informe de reparación con pu_part se monta un componente nuevo en ese auto
create or replace function private.pu_on_repair() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'aprobado' and old.status is distinct from 'aprobado' and new.pu_part is not null and new.driver_id is not null then
    perform private.pu_fit(new.season_id, new.team_id, new.driver_id, new.pu_part, 'rotura', now(),
      format('Informe de reparación #%s', new.id), new.reviewed_by_name);
  end if;
  return null;
end $$;
drop trigger if exists pu_on_repair on public.repair_reports;
create trigger pu_on_repair after update of status on public.repair_reports for each row execute function private.pu_on_repair();

-- Mejora de I+D de la unidad de potencia instalada: componente nuevo en ese auto (o en los dos)
create or replace function private.pu_on_rd_install() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c public.rd_catalog; d record;
begin
  if new.status <> 'instalada' or old.status = 'instalada' then return null; end if;
  select * into c from public.rd_catalog where id = new.catalog_id;
  if not c.is_pu or c.part not in ('motor de combustión', 'turbo', 'ERS (MGU-K)', 'batería') then return null; end if;
  for d in select e.driver_id from public.season_entries e where e.season_id = new.season_id and e.team_id = new.team_id
           and (new.driver_id is null or e.driver_id = new.driver_id) loop
    perform private.pu_fit(new.season_id, new.team_id, d.driver_id, c.part, 'mejora', coalesce(new.installed_at, now()), c.name, null);
  end loop;
  return null;
end $$;
drop trigger if exists pu_on_rd_install on public.rd_projects;
create trigger pu_on_rd_install after update of status on public.rd_projects for each row execute function private.pu_on_rd_install();

-- Después de cada sesión: desgaste
create or replace function private.after_race_hooks(p_sim bigint)
returns void language plpgsql security definer set search_path = '' as $function$
declare s record; n int; r record; delta numeric; recent numeric; t record; why text; old_r int; new_r int;
begin
  select rs.id, rs.race_id, rs.session::text as session, ra.season_id, ra.round, se.hidden, se.source into s
  from public.race_sims rs join public.races ra on ra.id = rs.race_id join public.seasons se on se.id = ra.season_id
  where rs.id = p_sim;
  if s.id is null or s.hidden or s.source <> 'cmsf1' then return; end if;

  perform private.make_repair_reports(p_sim);

  begin
    perform private.pu_add_wear(p_sim);
  exception when others then
    raise warning 'No se pudo sumar el desgaste del motor: %', sqlerrm;
  end;

  if private.flag('parts') then
    update public.part_units set condition = greatest(0, condition - case when s.session = 'carrera' then 35 when s.session = 'sprint' then 12 else 5 end)
    where season_id = s.season_id and status = 'montada';
    for t in
      select e.team_id, count(*) as crashes
      from (select unnest(ev.drivers) as driver_id from private.race_events ev where ev.sim_id = p_sim and ev.kind = 'crash') c
      join public.season_entries e on e.season_id = s.season_id and e.driver_id = c.driver_id
      group by e.team_id
    loop
      update public.part_units set condition = greatest(0, condition - 40 * t.crashes)
      where season_id = s.season_id and team_id = t.team_id and status = 'montada';
    end loop;
    update public.part_units set status = 'gastada' where season_id = s.season_id and status = 'montada' and condition <= 0;
    for t in select distinct pu.team_id from public.part_units pu where pu.season_id = s.season_id loop
      perform private.recompute_car(s.season_id, t.team_id);
    end loop;
  end if;

  if private.flag('block_ratings') then
    if s.session = 'carrera' and s.round is not null and s.round % 3 = 0 then
      begin
        perform private.create_block_proposal(s.race_id::smallint);
      exception when others then
        raise warning 'No se pudo armar la propuesta del bloque: %', sqlerrm;
      end;
    end if;
  elsif private.flag('dynamic_rating') and s.session in ('carrera', 'sprint') then
    if private.flag('ai_ratings') then
      perform private.request_rating_proposal(p_sim);
    else
      select count(*) into n from public.race_results where race_id = s.race_id and session::text = s.session;
      for r in
        select rr.driver_id, rr.position as pos, rr.status::text as st, rr.fastest_lap, d.rating, rr.grid, rr.time_text, rr.team_id
        from public.race_results rr join public.drivers d on d.id = rr.driver_id
        where rr.race_id = s.race_id and rr.session::text = s.session
      loop
        if exists (select 1 from public.driver_rating_log l where l.driver_id = r.driver_id and l.race_id = s.race_id and l.session = s.session) then continue; end if;
        if r.st = 'dns' then continue; end if;
        if r.st <> 'fin' then
          if coalesce(r.time_text, '') ilike '%accidente%' then delta := -2; why := 'Abandono por accidente';
          else delta := 0; why := 'Abandono por falla del auto (no resta)'; end if;
        else
          delta := round((coalesce(r.grid, r.pos) - r.pos)::numeric * 0.30
                       + (case when r.pos <= 3 then 0.5 else 0 end)
                       + (case when r.pos = 1 then 0.5 else 0 end)
                       + (case when r.fastest_lap then 0.5 else 0 end));
          why := format('P%s (largó P%s)', r.pos, coalesce(r.grid, r.pos));
        end if;
        if s.session = 'sprint' then delta := delta / 2; end if;
        delta := round(least(2, greatest(-2, delta)));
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
  end if;
end $function$;

-- ===== Reconstrucción de la temporada en juego =====
do $$
declare s smallint; t0 timestamptz; e record; d record; x record; sim record; k text;
begin
  select id into s from public.seasons where source = 'cmsf1' and not hidden order by id desc limit 1;
  if exists (select 1 from public.pu_units where season_id = s) then return; end if;
  select min(rs.starts_at) - interval '1 day' into t0 from public.race_sims rs join public.races r on r.id = rs.race_id where r.season_id = s;
  t0 := coalesce(t0, now());
  -- Unidad original de cada componente de cada auto
  for e in select se.team_id, se.driver_id from public.season_entries se where se.season_id = s loop
    foreach k in array array['motor de combustión', 'turbo', 'ERS (MGU-K)', 'batería'] loop
      insert into public.pu_units (season_id, team_id, driver_id, part, origin, fitted_at, fitted_race_id)
      values (s, e.team_id, e.driver_id, k, 'original', t0, private.pu_next_race(s, t0));
    end loop;
  end loop;
  -- Roturas aprobadas y mejoras de motor instaladas, en orden
  for x in
    select * from (
      select r.reviewed_at as at, r.team_id, r.driver_id, r.pu_part as part, 'rotura' as origin, format('Informe de reparación #%s', r.id) as note
      from public.repair_reports r where r.season_id = s and r.status = 'aprobado' and r.pu_part is not null and r.driver_id is not null
      union all
      select p.installed_at, p.team_id, se.driver_id, c.part, 'mejora', c.name
      from public.rd_projects p join public.rd_catalog c on c.id = p.catalog_id
      join public.season_entries se on se.season_id = p.season_id and se.team_id = p.team_id and (p.driver_id is null or se.driver_id = p.driver_id)
      where p.season_id = s and p.installed_at is not null and p.status = 'instalada' and c.is_pu
        and c.part in ('motor de combustión', 'turbo', 'ERS (MGU-K)', 'batería')
    ) z where z.at is not null order by z.at
  loop
    perform private.pu_fit(s, x.team_id, x.driver_id, x.part, x.origin, x.at, x.note, null);
  end loop;
  -- Desgaste de todas las sesiones ya corridas
  for sim in select rs.id from public.race_sims rs join public.races r on r.id = rs.race_id
             where r.season_id = s and rs.status = 'terminada' order by rs.starts_at loop
    perform private.pu_add_wear(sim.id);
  end loop;
end $$;

-- La sanción por pasarse del límite cuenta las unidades reales del auto (pu_units: originales, roturas, mejoras y
-- cambios del jefe). Si todavía no hay filas (otra temporada), cuenta como antes.
create or replace function private.pu_penalty_on_repair() returns trigger
language plpgsql security definer set search_path = '' as $function$
declare st public.settings; units int;
begin
  if new.status <> 'aprobado' or old.status = 'aprobado' or new.pu_part is null or new.season_id is null or new.team_id is null then
    return null;
  end if;
  select * into st from public.settings limit 1;
  select count(*) into units from public.pu_units
  where season_id = new.season_id and driver_id = new.driver_id and part = new.pu_part;
  if units = 0 then
    units := 1
      + (select count(*) from public.repair_reports r where r.season_id = new.season_id and r.team_id = new.team_id
           and r.pu_part = new.pu_part and r.status = 'aprobado' and r.driver_id is not distinct from new.driver_id)
      + (select count(*) from public.rd_projects p join public.rd_catalog c on c.id = p.catalog_id
           where p.season_id = new.season_id and p.team_id = new.team_id and p.installed_at is not null and c.is_pu
             and c.part = new.pu_part and (p.driver_id is null or p.driver_id = new.driver_id));
  end if;
  if units > st.pu_limit and st.pu_grid_penalty > 0
     and not exists (select 1 from public.grid_penalties where reason like 'Informe #' || new.id || ':%') then
    insert into public.grid_penalties (season_id, team_id, driver_id, places, reason)
    values (new.season_id, new.team_id, new.driver_id, st.pu_grid_penalty,
            format('Informe #%s: %s n.º %s del auto (límite %s)', new.id, new.pu_part, units, st.pu_limit));
  end if;
  return null;
end $function$;
