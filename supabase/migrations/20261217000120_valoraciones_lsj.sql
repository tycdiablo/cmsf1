-- Valoraciones y atributos después de Little Saint James (carrera 66: sprint + carrera).
-- La propuesta automática de la IA (ai_ratings) no se generó para este GP, así que se carga con la fórmula
-- vigente (after_race_hooks, rama sin IA): remontada/caída desde la grilla (0,30 por puesto) + podio/victoria/
-- vuelta rápida (0,5 c/u), accidente propio −2, falla mecánica 0; la sprint vale la mitad; topes ±2 por sesión
-- y ±5 en tres. Resultado oficial = orden de la transmisión.
--
-- Atributos: todos se mueven lo mismo que la valoración del GP (siguen centrados en ella) y además, según lo
-- que pasó en pista (eventos públicos de la transmisión):
--   salidas +1 con "gran largada"; adelantamientos ±1 con saldo de pasadas ≥ +5 / ≤ −5;
--   defensa −1 si lo pasaron 20 veces o más, +1 si lo pasaron 6 o menos y terminó;
--   consistencia −1 con 2–3 errores/trompos/toques provocados, −2 con 4 o más;
--   agresividad +1 si provocó un toque; neumáticos −1 con 2 o más bloqueos;
--   lluvia (la carrera tuvo pista mojada de la vuelta 4 a la 33) ±1 si ganó/perdió 5 puestos o más en la carrera.
-- Idempotente: si ya hay movimiento cargado para la carrera 66, no hace nada.
do $$
declare
  r record; s text; delta numeric; recent numeric; old_r int; new_r int; why text; tot int;
  a jsonb; k text; adj jsonb; notes text[]; v int;
  ev record;
begin
  if exists (select 1 from public.driver_rating_log where race_id = 66 and session in ('sprint', 'carrera')) then
    raise notice 'Little Saint James ya tiene valoraciones cargadas';
    return;
  end if;

  for r in
    select d.id as driver_id, d.rating, d.attrs from public.drivers d
    where d.id in (select driver_id from public.race_results where race_id = 66 and session in ('sprint', 'carrera'))
  loop
    old_r := r.rating; tot := 0;
    foreach s in array array['sprint', 'carrera'] loop
      select rr.position as pos, rr.status::text as st, rr.fastest_lap, rr.grid, rr.time_text into ev
      from public.race_results rr where rr.race_id = 66 and rr.session::text = s and rr.driver_id = r.driver_id;
      if not found or ev.st = 'dns' then continue; end if;
      if ev.st <> 'fin' then
        if coalesce(ev.time_text, '') ilike '%accidente%' then delta := -2; why := 'Abandono por accidente';
        else delta := 0; why := 'Abandono por falla del auto (no resta)'; end if;
      else
        delta := round((coalesce(ev.grid, ev.pos) - ev.pos)::numeric * 0.30
                     + (case when ev.pos <= 3 then 0.5 else 0 end)
                     + (case when ev.pos = 1 then 0.5 else 0 end)
                     + (case when ev.fastest_lap then 0.5 else 0 end));
        why := format('P%s (largó P%s)', ev.pos, coalesce(ev.grid, ev.pos));
      end if;
      if s = 'sprint' then delta := delta / 2; why := 'Sprint: ' || why; end if;
      delta := round(least(2, greatest(-2, delta)));
      select coalesce(sum(x.delta), 0) into recent
      from (select l.delta from public.driver_rating_log l where l.driver_id = r.driver_id order by l.at desc, l.id desc limit 2) x;
      if delta < 0 then delta := least(0, greatest(delta, -5 - recent));
      elsif delta > 0 then delta := greatest(0, least(delta, 5 - recent)); end if;
      new_r := greatest(1, least(99, old_r + tot + delta::int));
      insert into public.driver_rating_log (driver_id, race_id, session, delta, old_value, new_value, reason, at)
      values (r.driver_id, 66, s, new_r - (old_r + tot), old_r + tot, new_r, why,
              now() + (case when s = 'carrera' then interval '1 millisecond' else interval '0' end));
      tot := new_r - old_r;
    end loop;

    -- Eventos públicos de la sprint (sim 89) y la carrera (sim 91)
    select
      count(*) filter (where kind = 'overtake' and drivers[1] = r.driver_id) as ovm,
      count(*) filter (where kind = 'overtake' and drivers[2] = r.driver_id) as ovl,
      count(*) filter (where kind = 'penalty' and text ilike '%provocar%' and drivers[1] = r.driver_id) as caus,
      count(*) filter (where kind in ('spin', 'error') and r.driver_id = any(drivers)) as mist,
      count(*) filter (where kind = 'lockup' and r.driver_id = any(drivers)) as lock,
      count(*) filter (where kind = 'start' and text ilike '%gran largada%' and r.driver_id = any(drivers)) as gstart
    into ev
    from private.race_events where sim_id in (89, 91);

    adj := '{}'::jsonb; notes := '{}';
    if ev.gstart > 0 then adj := adj || '{"starts": 1}'; notes := array_append(notes, 'salidas +1'::text); end if;
    if ev.ovm - ev.ovl >= 5 then adj := adj || '{"overtaking": 1}'; notes := array_append(notes, 'adelantamientos +1'::text);
    elsif ev.ovm - ev.ovl <= -5 then adj := adj || '{"overtaking": -1}'; notes := array_append(notes, 'adelantamientos −1'::text); end if;
    if ev.ovl >= 20 then adj := adj || '{"defense": -1}'; notes := array_append(notes, 'defensa −1'::text);
    elsif ev.ovl <= 6 and exists (select 1 from public.race_results where race_id = 66 and session = 'carrera' and driver_id = r.driver_id and status::text = 'fin')
      then adj := adj || '{"defense": 1}'; notes := array_append(notes, 'defensa +1'::text); end if;
    if ev.mist + ev.caus >= 4 then adj := adj || '{"consistency": -2}'; notes := array_append(notes, 'consistencia −2'::text);
    elsif ev.mist + ev.caus >= 2 then adj := adj || '{"consistency": -1}'; notes := array_append(notes, 'consistencia −1'::text); end if;
    if ev.caus > 0 then adj := adj || '{"aggression": 1}'; notes := array_append(notes, 'agresividad +1'::text); end if;
    if ev.lock >= 2 then adj := adj || '{"tyres": -1}'; notes := array_append(notes, 'neumáticos −1'::text); end if;
    select rr.grid - rr.position into v from public.race_results rr
    where rr.race_id = 66 and rr.session = 'carrera' and rr.driver_id = r.driver_id and rr.status::text = 'fin';
    if v >= 5 then adj := adj || '{"wet": 1}'; notes := array_append(notes, 'lluvia +1'::text);
    elsif v <= -5 then adj := adj || '{"wet": -1}'; notes := array_append(notes, 'lluvia −1'::text); end if;

    a := coalesce(r.attrs, '{}'::jsonb);
    if a <> '{}'::jsonb then
      for k in select jsonb_object_keys(a) loop
        if jsonb_typeof(a -> k) = 'number' then
          a := jsonb_set(a, array[k], to_jsonb(greatest(1, least(99, (a ->> k)::numeric::int + tot + coalesce((adj ->> k)::int, 0)))));
        end if;
      end loop;
      update public.drivers set attrs = a where id = r.driver_id;
    end if;

    if tot <> 0 then update public.drivers set rating = old_r + tot where id = r.driver_id; end if;

    update public.driver_rating_log
    set reason = reason || ' · Atributos: ' ||
      case when tot = 0 then 'base sin cambio' else format('todos %s%s', case when tot > 0 then '+' else '' end, tot) end ||
      case when array_length(notes, 1) > 0 then '; ' || array_to_string(notes, ', ') else '' end
    where driver_id = r.driver_id and race_id = 66 and session = 'carrera';
  end loop;
end $$;

-- Si la IA llega a proponer algo para este GP, que no se aplique dos veces.
update public.rating_proposals
set status = 'rechazada', reviewed_by_name = 'Sistema (migración 120: ya cargadas por fórmula)', reviewed_at = now()
where race_id = 66 and status = 'pendiente';
