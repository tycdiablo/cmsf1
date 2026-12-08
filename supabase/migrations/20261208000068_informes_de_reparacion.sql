-- Informes de reparación: después de cada carrera (no en la temporada de pruebas), por cada rotura, accidente, toque o
-- pinchazo se arma un informe con lo que hay que cambiar y cuánto sale. Los admins lo editan, lo aprueban o lo
-- descartan y le mandan el texto por WhatsApp al jefe. Al aprobarlo:
--   · si se cambió un componente de la unidad de potencia, se suma 1 a team_finances.pu_used de esa pieza
--     (sólo ese contador; el saldo no se toca acá);
--   · el cobro se propone con el sistema de cobros de siempre (propose_charge desde la pantalla), que aprueba el otro admin.
create table if not exists public.repair_reports (
  id bigint generated always as identity primary key,
  season_id smallint references public.seasons(id) on delete cascade,
  race_id smallint references public.races(id) on delete cascade,
  sim_id bigint,
  team_id smallint references public.teams(id) on delete cascade,
  driver_id smallint references public.drivers(id) on delete set null,
  lap smallint,
  kind text not null,
  cause text not null,
  items jsonb not null default '[]',
  total bigint not null default 0,
  pu_part text,
  advice text,
  status text not null default 'pendiente' check (status in ('pendiente', 'aprobado', 'descartado')),
  admin_note text,
  charge_id bigint,
  reviewed_by_name text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (sim_id, driver_id, kind, lap)
);
alter table public.repair_reports enable row level security;
-- Los admins ven todo; cada jefe, los de su equipo (para que también los vea en Mi equipo)
create policy "reparaciones ver" on public.repair_reports for select to authenticated
  using ((select private.is_admin()) or team_id = (select private.my_team()));

-- Precios de referencia: 30 % del costo del nivel 1 de cada pieza en I+D (los admins los pueden cambiar en cada informe)
create or replace function private.repair_price(p_part text) returns bigint language sql stable security definer set search_path to '' as $$
  select coalesce(round(min(cost) * 0.3), 500000)::bigint from public.rd_catalog where part = p_part
$$;

create or replace function private.make_repair_reports(p_sim bigint) returns int
language plpgsql security definer set search_path to '' as $$
declare s record; e record; d smallint; t smallint; why text; k text; items jsonb; pu text; adv text; n int := 0;
begin
  select rs.id, rs.race_id, rs.session::text as session, ra.season_id, se.hidden into s
  from public.race_sims rs join public.races ra on ra.id = rs.race_id join public.seasons se on se.id = ra.season_id where rs.id = p_sim;
  if s.id is null or s.hidden or s.session not in ('carrera', 'sprint') then return 0; end if;
  for e in select * from private.race_events ev where ev.sim_id = p_sim and ev.kind in ('dnf', 'crash', 'collision', 'incident') order by ev.seq loop
    if e.kind = 'incident' and e.text not ilike '%pinchazo%' then continue; end if;
    foreach d in array coalesce(e.drivers, '{}') loop
      -- En un toque sólo se repara el auto del que lo provocó (el primero) y el otro si queda dañado (segundo, mitad)
      select team_id into t from public.season_entries where season_id = s.season_id and driver_id = d;
      if t is null then continue; end if;
      items := '[]'; pu := null; adv := null;
      if e.kind = 'crash' then
        k := 'accidente'; why := 'Accidente: el auto quedó destruido contra las barreras.';
        items := jsonb_build_array(
          jsonb_build_object('label', 'Alerón delantero', 'cost', private.repair_price('alerón delantero')),
          jsonb_build_object('label', 'Piso', 'cost', private.repair_price('piso')),
          jsonb_build_object('label', 'Suspensión delantera', 'cost', private.repair_price('suspensión delantera')),
          jsonb_build_object('label', 'Chasis (revisión y reparación)', 'cost', 600000));
        adv := 'Revisar la consistencia del piloto en la simulación y el setup.';
      elsif e.kind = 'collision' then
        if d <> e.drivers[1] and e.text not ilike '%toque%' then continue; end if;
        k := 'toque'; why := e.text;
        items := jsonb_build_array(jsonb_build_object('label', 'Alerón delantero', 'cost', case when d = e.drivers[1] then private.repair_price('alerón delantero') else private.repair_price('alerón delantero') / 2 end));
      elsif e.kind = 'incident' then
        if d <> e.drivers[1] then continue; end if;
        k := 'pinchazo'; why := e.text;
        items := jsonb_build_array(jsonb_build_object('label', 'Piso y suspensión (golpe al pinchar)', 'cost', 300000));
        adv := 'Parar antes: con la goma pasada de vida aumenta el riesgo de pinchazo.';
      else -- dnf: falla mecánica
        if e.text ilike '%motor%' and e.text not ilike '%MGU%' then
          k := 'motor'; pu := 'motor de combustión';
          items := jsonb_build_array(jsonb_build_object('label', 'Motor de combustión nuevo (unidad de potencia)', 'cost', private.repair_price('motor de combustión'), 'pu', pu));
          adv := 'Mejorar "motor y caja" (fiabilidad) en I+D.';
        elsif e.text ilike '%MGU-K%' then
          k := 'mgu-k'; pu := 'ERS (MGU-K)';
          items := jsonb_build_array(jsonb_build_object('label', 'MGU-K nuevo (unidad de potencia)', 'cost', private.repair_price('ERS (MGU-K)'), 'pu', pu));
          adv := 'Mejorar la fiabilidad del ERS.';
        elsif e.text ilike '%caja de cambios%' then
          k := 'caja'; items := jsonb_build_array(jsonb_build_object('label', 'Caja de cambios', 'cost', private.repair_price('motor y caja')));
          adv := 'Mejorar "motor y caja" (fiabilidad) en I+D.';
        elsif e.text ilike '%frenos%' then
          k := 'frenos'; items := jsonb_build_array(jsonb_build_object('label', 'Frenos (discos, pastillas y hidráulica)', 'cost', private.repair_price('hidráulica y frenos')));
          adv := 'Mejorar "hidráulica y frenos" en I+D y cuidar los frenos (no ir todo el tiempo en Atacar).';
        elsif e.text ilike '%hidráulica%' then
          k := 'hidraulica'; items := jsonb_build_array(jsonb_build_object('label', 'Sistema hidráulico', 'cost', private.repair_price('hidráulica y frenos')));
          adv := 'Mejorar "hidráulica y frenos" en I+D.';
        elsif e.text ilike '%suspensión%' then
          k := 'suspension'; items := jsonb_build_array(jsonb_build_object('label', 'Suspensión', 'cost', private.repair_price('suspensión delantera')));
          adv := 'Mejorar las suspensiones (chasis) en I+D.';
        elsif e.text ilike '%pincha%' then
          k := 'pinchazo'; items := jsonb_build_array(jsonb_build_object('label', 'Piso y suspensión (golpe al pinchar)', 'cost', 400000));
          adv := 'Parar antes: con la goma pasada de vida aumenta el riesgo de pinchazo.';
        else
          k := 'otra'; items := jsonb_build_array(jsonb_build_object('label', 'Revisión general', 'cost', 300000));
        end if;
        why := e.text;
      end if;
      insert into public.repair_reports (season_id, race_id, sim_id, team_id, driver_id, lap, kind, cause, items, total, pu_part, advice)
      values (s.season_id, s.race_id, p_sim, t, d, e.lap, k, why, items,
              (select coalesce(sum((x ->> 'cost')::bigint), 0) from jsonb_array_elements(items) x), pu, adv)
      on conflict (sim_id, driver_id, kind, lap) do nothing;
      if found then n := n + 1; end if;
    end loop;
  end loop;
  return n;
end $$;
revoke all on function private.make_repair_reports(bigint) from public, anon, authenticated;

-- Los admins editan (piezas y montos), aprueban o descartan
create or replace function public.review_repair(p_id bigint, p_status text, p_items jsonb default null, p_note text default null, p_charge bigint default null)
returns void language plpgsql security definer set search_path to '' as $$
declare r public.repair_reports; v_items jsonb; v_pu text;
begin
  if not private.is_admin() then raise exception 'Sólo admins'; end if;
  if p_status not in ('pendiente', 'aprobado', 'descartado') then raise exception 'Estado inválido.'; end if;
  select * into r from public.repair_reports where id = p_id for update;
  if r.id is null then raise exception 'No existe ese informe.'; end if;
  if r.status = 'aprobado' and p_status <> 'aprobado' then raise exception 'Ya está aprobado: si hay que corregirlo, hacé un ajuste aparte.'; end if;
  v_items := coalesce(p_items, r.items);
  if jsonb_typeof(v_items) <> 'array' then raise exception 'Piezas inválidas.'; end if;
  if exists (select 1 from jsonb_array_elements(v_items) x where coalesce(trim(x ->> 'label'), '') = '' or (x ->> 'cost') is null or (x ->> 'cost')::numeric < 0) then
    raise exception 'Cada pieza necesita nombre y un monto (0 o más).';
  end if;
  v_pu := (select x ->> 'pu' from jsonb_array_elements(v_items) x where x ? 'pu' and coalesce(x ->> 'pu', '') <> '' limit 1);
  update public.repair_reports set items = v_items,
         total = (select coalesce(sum(round((x ->> 'cost')::numeric)), 0) from jsonb_array_elements(v_items) x)::bigint,
         pu_part = v_pu, status = p_status, admin_note = nullif(trim(coalesce(p_note, '')), ''),
         charge_id = coalesce(p_charge, charge_id),
         reviewed_by_name = case when p_status = 'pendiente' then reviewed_by_name else private.actor_name() end,
         reviewed_at = case when p_status = 'pendiente' then reviewed_at else now() end
  where id = p_id;
  -- Unidad de potencia gastada (sólo al aprobar, una vez)
  if p_status = 'aprobado' and r.status <> 'aprobado' and v_pu is not null then
    insert into public.team_finances (season_id, team_id) values (r.season_id, r.team_id) on conflict do nothing;
    update public.team_finances
       set pu_used = coalesce(pu_used, '{}'::jsonb) || jsonb_build_object(v_pu, coalesce((pu_used ->> v_pu)::int, 0) + 1), updated_at = now()
     where season_id = r.season_id and team_id = r.team_id;
  end if;
end $$;
revoke all on function public.review_repair(bigint, text, jsonb, text, bigint) from public, anon;
grant execute on function public.review_repair(bigint, text, jsonb, text, bigint) to authenticated;

-- Se arman solos al cerrar cada carrera (after_race_hooks, que llama race_money)
do $$
declare d text;
begin
  d := pg_get_functiondef('private.after_race_hooks'::regproc);
  if position('make_repair_reports' in d) > 0 then return; end if;
  if position($x$  if private.flag('parts') then$x$ in d) = 0 then raise exception 'after_race_hooks: no encontré el texto'; end if;
  execute replace(d, $x$  if private.flag('parts') then$x$, $x$  perform private.make_repair_reports(p_sim);

  if private.flag('parts') then$x$);
end $$;
