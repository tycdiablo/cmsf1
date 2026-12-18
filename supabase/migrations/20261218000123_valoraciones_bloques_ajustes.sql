-- Ajustes al cálculo por bloques (mig 122):
-- * Lluvia: la posición "antes" se toma 4 vueltas después de que empieza a llover (cuando ya cambiaron todos las gomas;
--   en la vuelta del cambio las posiciones quedan mezcladas por las paradas).
-- * Adelantamientos: además de la cantidad de carreras con saldo a favor/en contra, el saldo total tiene que acompañar.
-- * La propuesta de recálculo pendiente se vuelve a calcular con estas reglas. (Al aplicarse ya estaba aprobada por un
--   admin con las reglas de la 122: no cambió. Con estas reglas sólo TyC Fuego cambiaría: 61,45 → 61,65, o sea 61 → 62.)
create or replace function private.rating_block_eval(p_races smallint[], p_base jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d record; x record; out jsonb := '[]'::jsonb; mv jsonb; kept jsonb; dropped jsonb;
  r0 numeric; a0 jsonb; a1 jsonb; delta numeric; lo numeric; hi numeric; m jsonb; k text; note text;
begin
  drop table if exists pg_temp.rb_rows;
  create temp table rb_rows on commit drop as
  with rs as (
    select ra.id as race_id, ra.round, ra.name,
      (select max(s.id) from public.race_sims s where s.race_id = ra.id and s.session = 'carrera' and s.status = 'terminada') as sim
    from public.races ra where ra.id = any(p_races)
  ), w as (
    select rs.*,
      (select min(e.lap) from private.race_events e where e.sim_id = rs.sim and e.kind = 'weather' and e.text ilike '%llover%') as lw
    from rs
  ), w2 as (
    select w.*,
      (select min(e.lap) from private.race_events e where e.sim_id = w.sim and e.kind = 'weather'
        and e.text ilike '%sec%' and e.lap > coalesce(w.lw, 0)) as ld
    from w
  ), base as (
    select w2.race_id, w2.round, w2.name, w2.sim, w2.lw, w2.ld, rr.driver_id, rr.team_id,
      rr.grid as g, rr.position as p, rr.status::text as st, coalesce(rr.time_text, '') as tt, coalesce(rr.fastest_lap, false) as fl,
      exists (select 1 from private.race_events e where e.sim_id = w2.sim and e.kind = 'incident' and e.text ilike '%pinchazo%' and rr.driver_id = any(e.drivers)) as punct,
      (select e.lap from private.race_events e where e.sim_id = w2.sim and e.kind = 'crash' and rr.driver_id = any(e.drivers) order by e.seq limit 1) as crash_lap,
      (select l.pos from private.race_laps l where l.sim_id = w2.sim and l.driver_id = rr.driver_id and l.lap = 1 and not coalesce(l.deleted, false) order by l.segment desc nulls last limit 1) as l1,
      (select max(l.pits) from private.race_laps l where l.sim_id = w2.sim and l.driver_id = rr.driver_id) as pits,
      (select count(*) from private.race_events e where e.sim_id = w2.sim and e.kind = 'overtake' and e.drivers[1] = rr.driver_id) as ovm,
      (select count(*) from private.race_events e where e.sim_id = w2.sim and e.kind = 'overtake' and e.drivers[2] = rr.driver_id) as ovl,
      (select count(*) from private.race_events e where e.sim_id = w2.sim and e.kind = 'penalty' and e.text ilike '%provocar%' and e.drivers[1] = rr.driver_id) as caus,
      (select count(*) from private.race_events e where e.sim_id = w2.sim and e.kind in ('spin', 'error') and rr.driver_id = any(e.drivers)) as mist,
      (select count(*) from private.race_events e where e.sim_id = w2.sim and e.kind = 'lockup' and rr.driver_id = any(e.drivers)) as lk,
      case when w2.lw is null then null
        else (select l.pos from private.race_laps l where l.sim_id = w2.sim and l.driver_id = rr.driver_id
              and l.lap = greatest(1, least(w2.lw + 4, coalesce(w2.ld, 999) - 1)) and not coalesce(l.deleted, false) order by l.segment desc nulls last limit 1) end as pw0,
      case when w2.lw is null then null when w2.ld is null then rr.position
        else (select l.pos from private.race_laps l where l.sim_id = w2.sim and l.driver_id = rr.driver_id and l.lap = w2.ld and not coalesce(l.deleted, false) order by l.segment desc nulls last limit 1) end as pw1
    from w2 join public.race_results rr on rr.race_id = w2.race_id and rr.session = 'carrera'
    where rr.status::text <> 'dns'
  ), flags as (
    select b.*,
      (b.st <> 'fin' and (b.tt ilike '%accidente%' or b.crash_lap is not null)) as acc,
      (b.st = 'fin' and not b.punct) as ok
    from base b
  )
  select f.*, mt.p as mp, mt.g as mg, mt.ok as mok, mt.pits as mpits
  from flags f
  left join lateral (
    select f2.p, f2.g, f2.ok, f2.pits from flags f2
    where f2.race_id = f.race_id and f2.team_id = f.team_id and f2.driver_id <> f.driver_id
    order by f2.driver_id limit 1
  ) mt on true;

  for d in select driver_id from pg_temp.rb_rows group by driver_id order by driver_id loop
    select
      count(*) as ran,
      count(*) filter (where ok and p <= 3) as podios,
      count(*) filter (where ok and mok and p < mp) as beat,
      count(*) filter (where ok and mok and p > mp) as lost,
      avg(g) filter (where ok) as avg_g, avg(p) filter (where ok) as avg_p,
      count(*) filter (where ok) as nok,
      bool_or(g = 1) as pole, count(*) filter (where g <= 2) as front,
      count(*) filter (where mg is not null and g < mg) as qw, count(*) filter (where mg is not null and g > mg) as ql,
      count(*) filter (where g >= 16) as back,
      count(*) filter (where sim is not null and ovm - ovl > 0) as opos, count(*) filter (where sim is not null and ovm - ovl < 0) as oneg,
      coalesce(sum(ovm - ovl) filter (where sim is not null), 0) as onet,
      count(*) filter (where ok and g <= 8 and p - g <= 1) as dkeep, count(*) filter (where ok and g <= 8 and p - g >= 4) as ddrop,
      bool_or(acc) as anyacc, coalesce(sum(mist + caus), 0) as inc,
      max(p) filter (where ok) - min(p) filter (where ok) as rng,
      bool_or(fl) as anyfl, count(*) filter (where ok and mok and pits < mpits and p < mp) as fewer, coalesce(sum(lk), 0) as lks,
      count(*) filter (where l1 is not null and g - l1 >= 2) as sg, count(*) filter (where l1 is not null and g - l1 <= -2) as sl,
      coalesce(sum(case when lw is null then 0
        when acc and crash_lap >= lw and (ld is null or crash_lap <= ld) then -1
        when ok and pw0 - pw1 >= 3 then 1 when ok and pw0 - pw1 <= -4 then -1 else 0 end), 0) as wet,
      string_agg(case when lw is not null and ok and pw0 is not null and pw1 is not null then format('%s: P%s → P%s con lluvia', name, pw0, pw1)
        when lw is not null and acc then format('%s: accidente con lluvia', name) end, '; ' order by round) as wet_txt,
      coalesce(sum(caus), 0) as causs,
      string_agg(format('%s: %s', name,
        case when st = 'fin' then format('P%s desde P%s', p, g) || case when punct then ' (pinchazo)' else '' end || case when fl then ' + vuelta rápida' else '' end
             when acc then format('abandono por accidente (largó P%s)', g)
             else format('abandono por falla: %s (largó P%s)', nullif(tt, ''), g) end), ' · ' order by round) as races
    into x
    from pg_temp.rb_rows where driver_id = d.driver_id;

    r0 := coalesce((p_base -> d.driver_id::text ->> 'r')::numeric, (select coalesce(dr.rating_exact, dr.rating) from public.drivers dr where dr.id = d.driver_id));
    a0 := coalesce(p_base -> d.driver_id::text -> 'a', (select coalesce(dr.attrs, '{}'::jsonb) from public.drivers dr where dr.id = d.driver_id));
    mv := '[]'::jsonb; note := null;

    if x.ran < 2 then
      note := format('Corrió %s carrera del bloque: hace falta correr 2 de 3 para mover la valoración.', x.ran);
    else
      -- Ritmo
      if x.podios >= 2 or (x.beat >= 2 and x.avg_p < x.avg_g) then
        mv := mv || jsonb_build_object('k', 'pace', 'd', 1, 'why', case when x.podios >= 2 then format('%s podios', x.podios)
          else format('le ganó %s-%s al compañero y terminó en promedio P%s largando P%s', x.beat, x.lost, round(x.avg_p, 1), round(x.avg_g, 1)) end);
      elsif x.lost >= 2 and x.avg_p > x.avg_g then
        mv := mv || jsonb_build_object('k', 'pace', 'd', -1, 'why', format('perdió %s-%s con el compañero y terminó en promedio P%s largando P%s', x.beat, x.lost, round(x.avg_p, 1), round(x.avg_g, 1)));
      end if;
      -- Clasificación
      if (x.pole or x.front >= 2 or (x.qw >= 2 and x.qw > x.ql)) and not ((x.ql >= 2 and x.qw = 0) or x.back >= 2) then
        mv := mv || jsonb_build_object('k', 'qualy', 'd', 1, 'why', case when x.pole then 'hizo la pole' when x.front >= 2 then format('%s veces en primera fila', x.front)
          else format('le ganó la clasificación al compañero %s-%s', x.qw, x.ql) end);
      elsif ((x.ql >= 2 and x.qw = 0) or x.back >= 2) and not (x.pole or x.front >= 2) then
        mv := mv || jsonb_build_object('k', 'qualy', 'd', -1, 'why', case when x.ql >= 2 and x.qw = 0 then format('perdió la clasificación con el compañero %s-%s', x.qw, x.ql)
          else format('largó P16 o más atrás %s veces', x.back) end);
      end if;
      -- Adelantamientos (pasadas en pista de la transmisión)
      if x.opos >= 2 and x.opos > x.oneg and x.onet > 0 then
        mv := mv || jsonb_build_object('k', 'overtaking', 'd', 1, 'why', format('saldo de pasadas positivo en %s carreras (%s en total)', x.opos, x.onet));
      elsif x.oneg >= 2 and x.oneg > x.opos and x.onet < 0 then
        mv := mv || jsonb_build_object('k', 'overtaking', 'd', -1, 'why', format('saldo de pasadas negativo en %s carreras (%s en total)', x.oneg, x.onet));
      end if;
      -- Defensa (largando entre los 8 primeros)
      if x.dkeep >= 2 and x.ddrop = 0 then
        mv := mv || jsonb_build_object('k', 'defense', 'd', 1, 'why', format('largando adelante no perdió más de un puesto en %s carreras', x.dkeep));
      elsif x.ddrop >= 2 then
        mv := mv || jsonb_build_object('k', 'defense', 'd', -1, 'why', format('largando adelante perdió 4 puestos o más en %s carreras', x.ddrop));
      end if;
      -- Consistencia
      if x.anyacc or x.inc >= 3 or coalesce(x.rng, 0) >= 10 then
        mv := mv || jsonb_build_object('k', 'consistency', 'd', -1, 'why', case when x.anyacc then 'abandono por accidente propio'
          when x.inc >= 3 then format('%s errores, trompos o toques provocados', x.inc) else format('llegadas con %s puestos de diferencia', x.rng) end);
      elsif x.nok >= 2 and x.inc = 0 and coalesce(x.rng, 99) <= 4 then
        mv := mv || jsonb_build_object('k', 'consistency', 'd', 1, 'why', format('llegadas parejas (%s puestos de diferencia) y sin errores', x.rng));
      end if;
      -- Neumáticos
      if (x.anyfl or x.fewer >= 2) and x.lks < 2 then
        mv := mv || jsonb_build_object('k', 'tyres', 'd', 1, 'why', case when x.anyfl then 'vuelta rápida' else format('una parada menos que el compañero terminando adelante en %s carreras', x.fewer) end);
      elsif x.lks >= 2 and not (x.anyfl or x.fewer >= 2) then
        mv := mv || jsonb_build_object('k', 'tyres', 'd', -1, 'why', format('%s bloqueos', x.lks));
      end if;
      -- Salidas (vuelta 1)
      if x.sg >= 2 and x.sg > x.sl then
        mv := mv || jsonb_build_object('k', 'starts', 'd', 1, 'why', format('ganó 2 o más puestos en la largada en %s carreras', x.sg));
      elsif x.sl >= 2 and x.sl > x.sg then
        mv := mv || jsonb_build_object('k', 'starts', 'd', -1, 'why', format('perdió 2 o más puestos en la largada en %s carreras', x.sl));
      end if;
      -- Lluvia (sólo carreras con pista mojada)
      if x.wet > 0 then mv := mv || jsonb_build_object('k', 'wet', 'd', 1, 'why', x.wet_txt);
      elsif x.wet < 0 then mv := mv || jsonb_build_object('k', 'wet', 'd', -1, 'why', x.wet_txt); end if;
      -- Agresividad (sólo baja: toques provocados)
      if x.causs >= 2 then mv := mv || jsonb_build_object('k', 'aggression', 'd', -1, 'why', format('%s toques provocados', x.causs)); end if;
    end if;

    -- Como mucho 4 atributos por bloque: quedan los de más peso (en empate, primero los que bajan)
    select coalesce(jsonb_agg(e order by ord), '[]'::jsonb) into kept from (
      select e, row_number() over (order by private.attr_weight(e ->> 'k') desc, (e ->> 'd')::int asc) as ord
      from jsonb_array_elements(mv) e) z where ord <= 4;
    select coalesce(jsonb_agg(e order by ord), '[]'::jsonb) into dropped from (
      select e, row_number() over (order by private.attr_weight(e ->> 'k') desc, (e ->> 'd')::int asc) as ord
      from jsonb_array_elements(mv) e) z where ord > 4;

    select coalesce(sum(private.attr_weight(e ->> 'k') * (e ->> 'd')::int), 0) into delta from jsonb_array_elements(kept) e;
    if r0 >= 90 then lo := -1; hi := 1; elsif r0 >= 75 then lo := -1; hi := 2; else lo := -2; hi := 2; end if;
    delta := greatest(lo, least(hi, delta));

    a1 := a0;
    for m in select * from jsonb_array_elements(kept) loop
      k := m ->> 'k';
      if a1 ? k and jsonb_typeof(a1 -> k) = 'number' then
        a1 := jsonb_set(a1, array[k], to_jsonb(greatest(1, least(99, (a1 ->> k)::numeric::int + (m ->> 'd')::int))));
      end if;
    end loop;

    out := out || jsonb_build_object('driver_id', d.driver_id, 'ran', x.ran, 'r0', round(r0, 2), 'delta', round(delta, 2),
      'r1', round(greatest(1, least(99, r0 + delta)), 2), 'a0', a0, 'a1', a1, 'moves', kept, 'dropped', dropped,
      'races', x.races, 'note', note);
  end loop;
  return out;
end $$;

create or replace function private.season3_recalc_items()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  base jsonb := '{}'::jsonb; b1 jsonb; b2 jsonb; mid jsonb; items jsonb := '[]'::jsonb;
  d record; r0 numeric; a jsonb; tot int; note text; part text; w text; n int; k text; e1 jsonb; e2 jsonb;
  races1 smallint[]; races2 smallint[];
begin
  select array_agg(id order by round) into races1 from public.races where season_id = 3 and round between 1 and 3;
  select array_agg(id order by round) into races2 from public.races where season_id = 3 and round between 4 and 6;

  for d in
    select dr.id, dr.rating, coalesce(dr.attrs, '{}'::jsonb) as attrs from public.drivers dr
    where dr.id in (select rr.driver_id from public.race_results rr where rr.race_id = any(races1 || races2) and rr.session = 'carrera')
  loop
    -- valoración al 7/12 antes de la primera fecha
    r0 := coalesce(
      (select h.new_rating from public.driver_rating_history h where h.driver_id = d.id and h.changed_at < '2026-12-07 21:30+00' order by h.changed_at desc limit 1),
      (select h.old_rating from public.driver_rating_history h where h.driver_id = d.id and h.changed_at >= '2026-12-07 21:30+00' and h.old_rating is not null order by h.changed_at limit 1),
      d.rating);
    if r0 = 70 and exists (select 1 from public.driver_rating_history h where h.driver_id = d.id and h.changed_at between '2026-12-08 18:00+00' and '2026-12-08 19:00+00') then
      r0 := (select h.new_rating from public.driver_rating_history h where h.driver_id = d.id and h.changed_at < '2026-12-09 01:00+00' order by h.changed_at desc limit 1);
    end if;
    -- atributos antes de LSJ
    a := d.attrs;
    select coalesce(sum(l.delta), 0) into tot from public.driver_rating_log l where l.driver_id = d.id and l.race_id = 66 and l.session in ('sprint', 'carrera', 'ajuste');
    select l.reason into note from public.driver_rating_log l where l.driver_id = d.id and l.race_id = 66 and l.session = 'carrera';
    if a <> '{}'::jsonb then
      for k in select jsonb_object_keys(a) loop
        if jsonb_typeof(a -> k) = 'number' then a := jsonb_set(a, array[k], to_jsonb((a ->> k)::numeric::int - tot)); end if;
      end loop;
      if note like '%Atributos:%;%' then
        foreach part in array string_to_array(split_part(split_part(note, 'Atributos:', 2), ';', 2), ',') loop
          part := trim(part);
          w := split_part(part, ' ', 1);
          n := replace(replace(split_part(part, ' ', 2), '−', '-'), '+', '')::int;
          k := case w when 'salidas' then 'starts' when 'adelantamientos' then 'overtaking' when 'defensa' then 'defense'
                 when 'consistencia' then 'consistency' when 'agresividad' then 'aggression' when 'neumáticos' then 'tyres'
                 when 'lluvia' then 'wet' end;
          if k is not null and a ? k then a := jsonb_set(a, array[k], to_jsonb((a ->> k)::int - n)); end if;
        end loop;
      end if;
    end if;
    base := base || jsonb_build_object(d.id::text, jsonb_build_object('r', r0, 'a', a));
  end loop;

  b1 := private.rating_block_eval(races1, base);
  mid := base;
  for e1 in select * from jsonb_array_elements(b1) loop
    mid := mid || jsonb_build_object(e1 ->> 'driver_id', jsonb_build_object('r', (e1 ->> 'r1')::numeric, 'a', e1 -> 'a1'));
  end loop;
  b2 := private.rating_block_eval(races2, mid);

  for d in select dr.id, dr.rating, coalesce(dr.rating_exact, dr.rating) as ex, coalesce(dr.attrs, '{}'::jsonb) as attrs from public.drivers dr
           where base ? dr.id::text order by dr.id loop
    select e into e1 from jsonb_array_elements(b1) e where (e ->> 'driver_id')::int = d.id;
    select e into e2 from jsonb_array_elements(b2) e where (e ->> 'driver_id')::int = d.id;
    items := items || jsonb_build_object(
      'driver_id', d.id, 'now', d.rating, 'now_exact', d.ex, 'a_now', d.attrs,
      'start', (base -> d.id::text ->> 'r')::numeric, 'a_start', base -> d.id::text -> 'a',
      'after1', coalesce((e1 ->> 'r1')::numeric, (base -> d.id::text ->> 'r')::numeric),
      'final', coalesce((e2 ->> 'r1')::numeric, (e1 ->> 'r1')::numeric, (base -> d.id::text ->> 'r')::numeric),
      'a_final', coalesce(e2 -> 'a1', e1 -> 'a1', base -> d.id::text -> 'a'),
      'b1', e1, 'b2', e2,
      'summary', format('arranque %s, bloque 1 %s, bloque 2 %s',
        (base -> d.id::text ->> 'r'), coalesce(e1 ->> 'delta', '0'), coalesce(e2 ->> 'delta', '0')));
  end loop;

  return items;
end $$;

update public.rating_proposals set proposals = private.season3_recalc_items()
where kind = 'recalculo' and status = 'pendiente';
