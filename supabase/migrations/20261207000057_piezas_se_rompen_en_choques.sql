-- Piezas: además del desgaste normal por carrera, un choque rompe parte de las piezas montadas del equipo.
-- Cada accidente de un piloto del equipo en la carrera/sprint le saca 40 puntos de estado a las piezas montadas.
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
  if s.id is null or s.hidden or s.source <> 'cmsf1' or s.session not in ('carrera', 'sprint') then return; end if;

  if private.flag('parts') then
    update public.part_units set condition = greatest(0, condition - case when s.session = 'carrera' then 20 else 8 end)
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
