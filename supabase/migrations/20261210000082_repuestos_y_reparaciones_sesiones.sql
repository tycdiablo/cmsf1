-- Reparaciones: también en prácticas y clasificación, y con repuesto del depósito no se paga el daño.
--  · make_repair_reports: ahora corre en cualquier sesión de la temporada (no sólo carrera/sprint) y cada
--    ítem que corresponde a una pieza fabricable lleva 'part' (pieza del catálogo) y 'part_cost' (su costo).
--  · review_repair: al aprobar, un ítem marcado 'spare' consume una unidad en stock de esa pieza
--    (la montada dañada pasa a 'gastada' y la de stock a 'montada') y queda en $0; si no hay stock, se cobra.
--  · after_race_hooks: el desgaste de piezas también corre tras prácticas/qualy (menos por sesión),
--    y la valoración dinámica sigue siendo sólo de carrera/sprint.

create or replace function private.make_repair_reports(p_sim bigint) returns int
language plpgsql security definer set search_path to '' as $$
declare s record; e record; d smallint; t smallint; why text; k text; items jsonb; pu text; adv text; n int := 0;
begin
  select rs.id, rs.race_id, rs.session::text as session, ra.season_id, se.hidden into s
  from public.race_sims rs join public.races ra on ra.id = rs.race_id join public.seasons se on se.id = ra.season_id where rs.id = p_sim;
  if s.id is null or s.hidden or s.session not in ('carrera', 'sprint', 'practica1', 'practica2', 'practica3', 'practica4', 'practica5', 'clasificacion', 'clasificacion_sprint') then return 0; end if;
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
          jsonb_build_object('label', 'Alerón delantero', 'cost', private.repair_price('alerón delantero'), 'part', 'alerón delantero', 'part_cost', private.repair_price('alerón delantero')),
          jsonb_build_object('label', 'Piso', 'cost', private.repair_price('piso'), 'part', 'piso', 'part_cost', private.repair_price('piso')),
          jsonb_build_object('label', 'Suspensión delantera', 'cost', private.repair_price('suspensión delantera'), 'part', 'suspensión delantera', 'part_cost', private.repair_price('suspensión delantera')),
          jsonb_build_object('label', 'Chasis (revisión y reparación)', 'cost', 600000));
        adv := 'Revisar la consistencia del piloto en la simulación y el setup.';
      elsif e.kind = 'collision' then
        if d <> e.drivers[1] and e.text not ilike '%toque%' then continue; end if;
        k := 'toque'; why := e.text;
        items := jsonb_build_array(jsonb_build_object('label', 'Alerón delantero', 'cost', case when d = e.drivers[1] then private.repair_price('alerón delantero') else private.repair_price('alerón delantero') / 2 end, 'part', 'alerón delantero', 'part_cost', private.repair_price('alerón delantero')));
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
          k := 'caja'; items := jsonb_build_array(jsonb_build_object('label', 'Caja de cambios', 'cost', private.repair_price('motor y caja'), 'part', 'motor y caja', 'part_cost', private.repair_price('motor y caja')));
          adv := 'Mejorar "motor y caja" (fiabilidad) en I+D.';
        elsif e.text ilike '%frenos%' then
          k := 'frenos'; items := jsonb_build_array(jsonb_build_object('label', 'Frenos (discos, pastillas y hidráulica)', 'cost', private.repair_price('hidráulica y frenos'), 'part', 'hidráulica y frenos', 'part_cost', private.repair_price('hidráulica y frenos')));
          adv := 'Mejorar "hidráulica y frenos" en I+D y cuidar los frenos (no ir todo el tiempo en Atacar).';
        elsif e.text ilike '%hidráulica%' then
          k := 'hidraulica'; items := jsonb_build_array(jsonb_build_object('label', 'Sistema hidráulico', 'cost', private.repair_price('hidráulica y frenos'), 'part', 'hidráulica y frenos', 'part_cost', private.repair_price('hidráulica y frenos')));
          adv := 'Mejorar "hidráulica y frenos" en I+D.';
        elsif e.text ilike '%suspensión%' then
          k := 'suspension'; items := jsonb_build_array(jsonb_build_object('label', 'Suspensión', 'cost', private.repair_price('suspensión delantera'), 'part', 'suspensión delantera', 'part_cost', private.repair_price('suspensión delantera')));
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

CREATE OR REPLACE FUNCTION private.after_race_hooks(p_sim bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s record; n int; r record; delta numeric; recent numeric; t record; why text; old_r int; new_r int;
begin
  select rs.id, rs.race_id, rs.session::text as session, ra.season_id, se.hidden, se.source into s
  from public.race_sims rs join public.races ra on ra.id = rs.race_id join public.seasons se on se.id = ra.season_id
  where rs.id = p_sim;
  if s.id is null or s.hidden or s.source <> 'cmsf1' then return; end if;

  perform private.make_repair_reports(p_sim);

  if private.flag('parts') then
    update public.part_units set condition = greatest(0, condition - case when s.session = 'carrera' then 35 when s.session = 'sprint' then 12 else 5 end)
    where season_id = s.season_id and status = 'montada';
    -- Choques: cada accidente de un piloto del equipo rompe 40 puntos más de las piezas montadas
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

  if private.flag('dynamic_rating') and s.session in ('carrera', 'sprint') then
    select count(*) into n from public.race_results where race_id = s.race_id and session::text = s.session;
    for r in
      select rr.driver_id, rr.position as pos, rr.status::text as st, rr.fastest_lap, d.rating, rr.grid, rr.time_text,
             row_number() over (order by d.rating desc, d.id) as exp_pos
      from public.race_results rr join public.drivers d on d.id = rr.driver_id
      where rr.race_id = s.race_id and rr.session::text = s.session
    loop
      if exists (select 1 from public.driver_rating_log l where l.driver_id = r.driver_id and l.race_id = s.race_id and l.session = s.session) then continue; end if;
      if r.st = 'dns' then continue; end if;
      if r.st <> 'fin' then
        if coalesce(r.time_text, '') ilike '%accidente%' then delta := -2; why := 'Abandono por accidente';
        else delta := 0; why := 'Abandono por falla del auto (no resta)'; end if;
      else
        delta := (r.exp_pos - r.pos)::numeric / greatest(n, 1) * 1.5
               + (coalesce(r.grid, r.pos) - r.pos)::numeric / greatest(n, 1) * 3;
        if r.pos <= 3 then delta := delta + 0.5; end if;
        if r.pos = 1 then delta := delta + 0.5; end if;
        if r.fastest_lap then delta := delta + 0.5; end if;
        why := format('P%s (largó P%s, esperado P%s)', r.pos, coalesce(r.grid, r.pos), r.exp_pos);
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
end $function$;

create or replace function public.review_repair(p_id bigint, p_status text, p_items jsonb default null, p_note text default null, p_charge bigint default null)
returns void language plpgsql security definer set search_path to '' as $$
declare r public.repair_reports; v_items jsonb; v_pu text;
        v_new jsonb; it jsonb; v_unit bigint; v_any boolean := false;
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
  -- Repuestos del depósito: al aprobar, el ítem marcado 'spare' consume una unidad en stock de esa pieza
  -- (la montada dañada pasa a 'gastada') y queda en $0; si no hay stock, cobra su costo original.
  if p_status = 'aprobado' and r.status <> 'aprobado' then
    v_new := '[]';
    for it in select * from jsonb_array_elements(v_items) loop
      if coalesce(it ->> 'spare', 'false') = 'true' and coalesce(it ->> 'part', '') <> '' then
        select u.id into v_unit from public.part_units u join public.rd_catalog c on c.id = u.catalog_id
        where u.season_id = r.season_id and u.team_id = r.team_id and u.status = 'stock' and lower(c.part) = lower(it ->> 'part')
        order by u.id limit 1 for update of u;
        if v_unit is not null then
          update public.part_units set status = 'gastada'
          where season_id = r.season_id and team_id = r.team_id and status = 'montada'
            and catalog_id in (select id from public.rd_catalog where lower(part) = lower(it ->> 'part'));
          update public.part_units set status = 'montada' where id = v_unit;
          it := jsonb_set(it, '{cost}', '0'::jsonb);
          v_any := true;
        else
          it := jsonb_set(it, '{cost}', to_jsonb(coalesce((it ->> 'part_cost')::numeric, (it ->> 'cost')::numeric)));
        end if;
      end if;
      v_new := v_new || jsonb_build_array(it);
    end loop;
    v_items := v_new;
    if v_any then perform private.recompute_car(r.season_id, r.team_id); end if;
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
