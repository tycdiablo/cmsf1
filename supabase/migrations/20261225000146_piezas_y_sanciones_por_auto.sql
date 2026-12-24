-- Fase 2: cada cosa al auto que corresponde. No mueve plata.

-- Reparación con repuesto: se gasta la pieza dañada de ESE auto (antes también la del compañero) y la nueva queda en ese auto.
create or replace function public.review_repair(p_id bigint, p_status text, p_items jsonb DEFAULT NULL::jsonb, p_note text DEFAULT NULL::text, p_charge bigint DEFAULT NULL::bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.repair_reports; v_items jsonb; v_pu text;
        v_new jsonb; it jsonb; v_unit bigint; v_any boolean := false; v_both boolean; v_mate smallint;
begin
  if not private.is_admin() then raise exception 'Sólo admins'; end if;
  if p_status not in ('pendiente', 'aprobado', 'descartado') then raise exception 'Estado inválido.'; end if;
  select * into r from public.repair_reports where id = p_id for update;
  if r.id is null then raise exception 'No existe ese informe.'; end if;
  if r.status = 'aprobado' then
    if p_status <> 'aprobado' then raise exception 'Ya está aprobado: si hay que corregirlo, hacé un ajuste aparte.'; end if;
    -- Lo único que se puede hacer con uno aprobado es anotarle su cobro, y una sola vez
    if p_charge is null or r.charge_id is not null then
      raise exception 'Este informe ya lo aprobó %: no se cobra de nuevo.', coalesce(r.reviewed_by_name, 'otro admin');
    end if;
    update public.repair_reports set charge_id = p_charge where id = p_id;
    return;
  end if;
  v_items := coalesce(p_items, r.items);
  if jsonb_typeof(v_items) <> 'array' then raise exception 'Piezas inválidas.'; end if;
  if exists (select 1 from jsonb_array_elements(v_items) x where coalesce(trim(x ->> 'label'), '') = '' or (x ->> 'cost') is null or (x ->> 'cost')::numeric < 0) then
    raise exception 'Cada pieza necesita nombre y un monto (0 o más).';
  end if;
  -- Repuestos del depósito: al aprobar, el ítem marcado 'spare' consume una unidad en stock de esa pieza
  -- (la montada dañada pasa a 'gastada') y queda en $0; si no hay stock, cobra su costo original.
  if p_status = 'aprobado' then
    v_new := '[]';
    for it in select * from jsonb_array_elements(v_items) loop
      if coalesce(it ->> 'spare', 'false') = 'true' and coalesce(it ->> 'part', '') <> '' then
        v_unit := null; v_both := false;
        select u.id into v_unit from public.part_units u join public.rd_catalog c on c.id = u.catalog_id
        where u.season_id = r.season_id and u.team_id = r.team_id and u.status = 'stock' and lower(c.part) = lower(it ->> 'part')
        order by u.id limit 1 for update of u;
        if v_unit is not null then
          -- Una pieza vieja, sin auto asignado, está en los dos: la del compañero sigue montada en el suyo
          v_mate := (select t from private.team_drivers(r.season_id, r.team_id) t where t is distinct from r.driver_id limit 1);
          if r.driver_id is not null and v_mate is not null then
            update public.part_units set driver_id = v_mate
            where season_id = r.season_id and team_id = r.team_id and status = 'montada' and driver_id is null
              and catalog_id in (select id from public.rd_catalog where lower(part) = lower(it ->> 'part'));
            v_both := found;
          end if;
          update public.part_units set status = 'gastada'
          where season_id = r.season_id and team_id = r.team_id and status = 'montada' and not v_both
            and (r.driver_id is null or driver_id is null or driver_id = r.driver_id)
            and catalog_id in (select id from public.rd_catalog where lower(part) = lower(it ->> 'part'));
          update public.part_units set status = 'montada', driver_id = r.driver_id where id = v_unit;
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
  if p_status = 'aprobado' and v_pu is not null then
    insert into public.team_finances (season_id, team_id) values (r.season_id, r.team_id) on conflict do nothing;
    update public.team_finances
       set pu_used = coalesce(pu_used, '{}'::jsonb) || jsonb_build_object(v_pu, coalesce((pu_used ->> v_pu)::int, 0) + 1), updated_at = now()
     where season_id = r.season_id and team_id = r.team_id;
  end if;
end $function$;

-- Choques: se golpean las piezas del auto que chocó, no las de los dos.
create or replace function private.after_race_hooks(p_sim bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s record; n int; r record; delta numeric; recent numeric; t record; why text; old_r int; new_r int;
begin
  select rs.id, rs.race_id, rs.session::text as session, ra.season_id, ra.round, se.hidden, se.source into s
  from public.race_sims rs join public.races ra on ra.id = rs.race_id join public.seasons se on se.id = ra.season_id
  where rs.id = p_sim;
  if s.id is null or s.hidden or s.source <> 'cmsf1' then return; end if;

  perform private.make_repair_reports(p_sim);

  begin
    perform private.chassis_add_wear(p_sim);
  exception when others then
    raise warning 'No se pudo sumar el desgaste del chasis: %', sqlerrm;
  end;

  begin
    perform private.pu_add_wear(p_sim);
  exception when others then
    raise warning 'No se pudo sumar el desgaste del motor: %', sqlerrm;
  end;

  if private.flag('parts') then
    update public.part_units set condition = greatest(0, condition - case when private.resume_cut(p_sim) is not null then 0 when s.session = 'carrera' then 35 when s.session = 'sprint' then 12 else 5 end)
    where season_id = s.season_id and status = 'montada';
    for t in
      select e.team_id, c.driver_id, count(*) as crashes
      from (select unnest(ev.drivers) as driver_id from private.race_events ev where ev.sim_id = p_sim and ev.kind = 'crash' and ev.t_ms > coalesce(private.resume_cut(p_sim), -1)) c
      join public.season_entries e on e.season_id = s.season_id and e.driver_id = c.driver_id
      group by e.team_id, c.driver_id
    loop
      update public.part_units set condition = greatest(0, condition - 40 * t.crashes)
      where season_id = s.season_id and team_id = t.team_id and status = 'montada' and (driver_id is null or driver_id = t.driver_id);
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

-- Sanciones: queda anotado a qué equipo se le aplicó (si el piloto cambia de equipo, al revocarla se le devuelve al correcto) y los lugares de grilla de un piloto son sólo para él.
alter table public.sanctions add column if not exists effective_team_id smallint references public.teams (id) on delete set null;
create index if not exists sanctions_effective_team_idx on public.sanctions (effective_team_id);
-- Las multas ya cobradas: el equipo sale del movimiento que se registró en su momento (sólo se lee)
update public.sanctions s set effective_team_id = l.team_id
from public.finance_ledger l
where s.effective_team_id is null and s.kind = 'multa' and l.season_id = s.season_id and l.kind = 'sanción' and l.description = 'Multa (sanción #' || s.id || ')';

create or replace function public.apply_sanction(p_kind text, p_reason text, p_season smallint, p_driver smallint DEFAULT NULL::smallint, p_team smallint DEFAULT NULL::smallint, p_amount numeric DEFAULT 0, p_race smallint DEFAULT NULL::smallint, p_target_race smallint DEFAULT NULL::smallint, p_incident text DEFAULT NULL::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id bigint; v_team smallint; v_money bigint;
begin
  if not private.is_admin() then raise exception 'Sólo admins'; end if;
  if p_driver is null and p_team is null then raise exception 'Elegí un piloto o un equipo.'; end if;
  if length(trim(coalesce(p_reason, ''))) < 10 then raise exception 'Explicá el motivo (mínimo 10 caracteres).'; end if;
  v_team := coalesce(p_team, (select team_id from public.drivers where id = p_driver));
  insert into public.sanctions (season_id, race_id, target_race_id, driver_id, team_id, effective_team_id, kind, incident, amount, reason, created_by, created_by_name)
  values (p_season, p_race, p_target_race, p_driver, p_team, v_team, p_kind, nullif(trim(p_incident), ''), coalesce(p_amount, 0), trim(p_reason), auth.uid(), private.actor_name())
  returning id into v_id;

  if p_kind = 'puntos' and p_amount > 0 then
    insert into public.points_adjustments (season_id, race_id, driver_id, team_id, delta, reason, status, proposed_by, proposed_by_name, reviewed_by, reviewed_by_name, reviewed_at, review_note)
    values (p_season, p_race, p_driver, case when p_driver is null then p_team end, -p_amount,
            'Sanción #' || v_id || ': ' || trim(p_reason), 'aprobado', auth.uid(), private.actor_name(), auth.uid(), private.actor_name(), now(), 'Sanción');
  elsif p_kind = 'grilla' and p_amount > 0 and v_team is not null then
    insert into public.grid_penalties (season_id, team_id, driver_id, places, reason)
    values (p_season, v_team, p_driver, p_amount::smallint, 'Sanción #' || v_id || ': ' || trim(p_reason));
  elsif p_kind = 'superlicencia' and p_amount > 0 and p_driver is not null then
    update public.drivers set superlicense_points = least(99, superlicense_points + p_amount::smallint) where id = p_driver;
  elsif p_kind = 'multa' and p_amount > 0 and v_team is not null then
    v_money := round(p_amount * 1000000);
    insert into public.team_finances (season_id, team_id) values (p_season, v_team) on conflict do nothing;
    update public.team_finances set balance = balance - v_money, updated_at = now() where season_id = p_season and team_id = v_team;
    insert into public.finance_ledger (season_id, team_id, amount, kind, description)
    values (p_season, v_team, -v_money, 'sanción', 'Multa (sanción #' || v_id || ')');
  end if;
  return v_id;
end $function$;

create or replace function public.revoke_sanction(p_id bigint, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.sanctions; v_team smallint; v_money bigint;
begin
  if not private.is_admin() then raise exception 'Sólo admins'; end if;
  select * into s from public.sanctions where id = p_id for update;
  if s.id is null then raise exception 'No existe'; end if;
  if s.status = 'revocada' then raise exception 'Ya estaba revocada'; end if;
  v_team := coalesce(s.effective_team_id, s.team_id, (select team_id from public.drivers where id = s.driver_id));
  if s.kind = 'puntos' and s.amount > 0 then
    insert into public.points_adjustments (season_id, race_id, driver_id, team_id, delta, reason, status, proposed_by, proposed_by_name, reviewed_by, reviewed_by_name, reviewed_at, review_note)
    values (s.season_id, s.race_id, s.driver_id, case when s.driver_id is null then s.team_id end, s.amount,
            'Se revocó la sanción #' || s.id, 'aprobado', auth.uid(), private.actor_name(), auth.uid(), private.actor_name(), now(), 'Revocación');
  elsif s.kind = 'superlicencia' and s.driver_id is not null then
    update public.drivers set superlicense_points = greatest(0, superlicense_points - s.amount::smallint) where id = s.driver_id;
  elsif s.kind = 'grilla' and v_team is not null then
    delete from public.grid_penalties where season_id = s.season_id and team_id = v_team and applied_race_id is null and reason like 'Sanción #' || s.id || ':%';
  elsif s.kind = 'multa' and v_team is not null and s.amount > 0 then
    v_money := round(s.amount * 1000000);
    update public.team_finances set balance = balance + v_money, updated_at = now() where season_id = s.season_id and team_id = v_team;
    insert into public.finance_ledger (season_id, team_id, amount, kind, description)
    values (s.season_id, v_team, v_money, 'reintegro', 'Se revocó la multa #' || s.id);
  end if;
  update public.sanctions set status = 'revocada', revoked_by_name = private.actor_name(), revoked_at = now(), revoke_note = nullif(trim(p_note), '') where id = p_id;
end $function$;
