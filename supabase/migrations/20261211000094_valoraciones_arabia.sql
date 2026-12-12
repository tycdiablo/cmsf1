-- Valoraciones dinámicas de Arabia Saudita (carrera 63) cargadas por fórmula vigente (mig 90:
-- sólo desempeño propio, sin duelo con el compañero). Misma cuenta que after_race_hooks en su
-- rama automática: remontada/caída desde la grilla (0,30 por puesto) + podio/victoria/vuelta
-- rápida (0,5 c/u), accidente propio −2, falla mecánica 0; topes ±2 por carrera y ±5 en tres.
-- Idempotente: si un piloto ya tiene su movimiento cargado para esta carrera, se lo saltea.
-- Además se cierra cualquier propuesta IA pendiente de esta sesión para que no se aplique dos veces.
do $$
declare r record; delta numeric; recent numeric; old_r int; new_r int; why text;
begin
  for r in
    select rr.driver_id, rr.position as pos, rr.status::text as st, rr.fastest_lap, d.rating, rr.grid, rr.time_text
    from public.race_results rr join public.drivers d on d.id = rr.driver_id
    where rr.race_id = 63 and rr.session = 'carrera'
  loop
    if exists (select 1 from public.driver_rating_log l where l.driver_id = r.driver_id and l.race_id = 63 and l.session = 'carrera') then continue; end if;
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
    delta := round(least(2, greatest(-2, delta)));
    select coalesce(sum(x.delta), 0) into recent
    from (select l.delta from public.driver_rating_log l where l.driver_id = r.driver_id order by l.at desc, l.id desc limit 2) x;
    if delta < 0 then delta := least(0, greatest(delta, -5 - recent));
    elsif delta > 0 then delta := greatest(0, least(delta, 5 - recent)); end if;
    old_r := r.rating;
    new_r := greatest(1, least(100, old_r + delta::int));
    insert into public.driver_rating_log (driver_id, race_id, session, delta, old_value, new_value, reason)
    values (r.driver_id, 63, 'carrera', new_r - old_r, old_r, new_r, why);
    if new_r <> old_r then update public.drivers set rating = new_r where id = r.driver_id; end if;
  end loop;
end $$;

update public.rating_proposals
set status = 'rechazada', reviewed_by_name = 'Sistema (migración 94: ya cargadas por fórmula)', reviewed_at = now()
where sim_id = 59 and status = 'pendiente';
