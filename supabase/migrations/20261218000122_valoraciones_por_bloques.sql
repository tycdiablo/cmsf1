-- Valoraciones por bloques de 3 carreras (pedido de los admins, 18/12).
-- 1) Cada atributo se mueve +1 / 0 / −1 por bloque sólo si hay evidencia en pista (datos públicos de la transmisión).
-- 2) La general se mueve con la media ponderada de esos cambios (Ritmo 20 %, Clasificación/Consistencia/Neumáticos
--    15 %, Adelantamientos/Defensa 10 %, Salidas/Lluvia/Agresividad 5 %), con decimales (drivers.rating_exact) y topes
--    según el nivel: 90 o más ±1; 75–89 +2/−1; menos de 75 ±2. Hay que correr 2 de las 3 carreras del bloque.
-- 3) Nada se aplica solo: se crea una propuesta en Panel → Valoraciones y un admin la aprueba o la rechaza.
-- 4) Después de cada carrera que cierra un bloque (fecha 3, 6, 9…) la propuesta se arma sola (interruptor block_ratings).
-- También se deja una propuesta de "recálculo de la temporada" (bloques 1 y 2 desde la valoración de antes de la
-- primera fecha) para que la revisen los admins.

alter table public.drivers add column if not exists rating_exact numeric(6,2);
update public.drivers set rating_exact = rating where rating_exact is null;

alter table public.rating_proposals add column if not exists kind text not null default 'ia';
alter table public.rating_proposals add column if not exists summary text;

insert into public.feature_flags (key, label, description, enabled)
values ('block_ratings', 'Valoraciones por bloques de 3 carreras',
  'Al terminar la carrera que cierra cada bloque de 3 fechas se calcula una propuesta de valoraciones y atributos (comparación con el compañero, clasificación separada de la carrera, pasadas en pista, largadas, lluvia, errores). Queda pendiente en Panel → Valoraciones hasta que un admin la aprueba. Reemplaza a la fórmula por carrera y a la propuesta de la IA.',
  true)
on conflict (key) do update set enabled = true, label = excluded.label, description = excluded.description;

-- Pesos de cada atributo en la general
create or replace function private.attr_weight(k text) returns numeric language sql immutable set search_path = '' as $$
  select case k when 'pace' then 0.20 when 'qualy' then 0.15 when 'consistency' then 0.15 when 'tyres' then 0.15
    when 'overtaking' then 0.10 when 'defense' then 0.10 when 'starts' then 0.05 when 'wet' then 0.05
    when 'aggression' then 0.05 else 0 end
$$;

create or replace function private.attr_label(k text) returns text language sql immutable set search_path = '' as $$
  select case k when 'pace' then 'Ritmo' when 'qualy' then 'Clasificación' when 'consistency' then 'Consistencia'
    when 'tyres' then 'Neumáticos' when 'overtaking' then 'Adelantamientos' when 'defense' then 'Defensa'
    when 'starts' then 'Salidas' when 'wet' then 'Lluvia' when 'aggression' then 'Agresividad' else k end
$$;

/*
  Evalúa un bloque de carreras. p_base: {"<driver_id>": {"r": valoración con decimales, "a": {atributos}}};
  los que no estén salen de drivers (rating_exact / attrs). Devuelve un arreglo, un elemento por piloto:
  {driver_id, ran, r0, delta, r1, a0, a1, moves:[{k,d,why}], dropped:[…], races, note}
*/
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
      case when w2.lw is null then null when w2.lw <= 1 then rr.grid
        else (select l.pos from private.race_laps l where l.sim_id = w2.sim and l.driver_id = rr.driver_id and l.lap = w2.lw - 1 and not coalesce(l.deleted, false) order by l.segment desc nulls last limit 1) end as pw0,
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
      if x.opos >= 2 and x.opos > x.oneg then
        mv := mv || jsonb_build_object('k', 'overtaking', 'd', 1, 'why', format('saldo de pasadas positivo en %s carreras (%s en total)', x.opos, x.onet));
      elsif x.oneg >= 2 and x.oneg > x.opos then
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

-- Arma la propuesta del bloque que termina con esta carrera (fecha 3, 6, 9…). Devuelve el id o null.
create or replace function private.create_block_proposal(p_race smallint, p_by text default 'Sistema (bloque de 3 carreras)')
returns bigint language plpgsql security definer set search_path = '' as $$
declare ra record; b int; ids smallint[]; names text; res jsonb; pid bigint;
begin
  select id, season_id, round into ra from public.races where id = p_race;
  if ra.id is null or ra.round is null then return null; end if;
  b := ((ra.round - 1) / 3) + 1;
  select array_agg(r.id order by r.round), string_agg(r.name, ', ' order by r.round) into ids, names
  from public.races r where r.season_id = ra.season_id and r.round between (b - 1) * 3 + 1 and b * 3
    and exists (select 1 from public.race_results rr where rr.race_id = r.id and rr.session = 'carrera');
  if coalesce(array_length(ids, 1), 0) < 3 then return null; end if;
  if exists (select 1 from public.rating_proposals where kind = 'bloque' and race_id = ids[3] and status <> 'rechazada') then
    return (select id from public.rating_proposals where kind = 'bloque' and race_id = ids[3] and status <> 'rechazada' order by id desc limit 1);
  end if;
  res := private.rating_block_eval(ids);
  insert into public.rating_proposals (season_id, race_id, session, proposals, ai_model, created_by_name, kind, summary)
  values (ra.season_id, ids[3], 'carrera', res, null, p_by, 'bloque', format('Bloque %s: %s', b, names))
  returning id into pid;
  return pid;
end $$;

-- Para el botón del Panel: arma la propuesta del último bloque completo
create or replace function public.request_block_proposal()
returns bigint language plpgsql security definer set search_path = '' as $$
declare r smallint; pid bigint;
begin
  if not (select private.is_admin()) then raise exception 'Sólo un admin puede pedir valoraciones.'; end if;
  select ra.id into r from public.races ra join public.seasons se on se.id = ra.season_id
  where ra.round % 3 = 0 and not se.hidden and se.source = 'cmsf1'
    and exists (select 1 from public.race_results rr where rr.race_id = ra.id and rr.session = 'carrera')
  order by ra.season_id desc, ra.round desc limit 1;
  if r is null then raise exception 'Todavía no hay un bloque de 3 carreras completo.'; end if;
  pid := private.create_block_proposal(r, coalesce(private.actor_name(), 'Admin'));
  if pid is null then raise exception 'No se pudo armar el bloque (faltan resultados).'; end if;
  return pid;
end $$;
revoke all on function public.request_block_proposal() from public, anon;
grant execute on function public.request_block_proposal() to authenticated;

-- Aprobar / rechazar. Las de la IA siguen como antes; 'bloque' aplica los cambios sobre la valoración actual
-- y 'recalculo' deja los valores finales calculados.
create or replace function public.review_rating_proposal(p_id bigint, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare p record; it jsonb; v_delta int; v_recent numeric; old_r int; new_r int; cur record; ne numeric; na jsonb; m jsonb; k text; why text;
begin
  if not (select private.is_admin()) then raise exception 'Sólo un admin puede aprobar valoraciones.'; end if;
  if p_status not in ('aprobada', 'rechazada') then raise exception 'Estado inválido: aprobada o rechazada.'; end if;
  select * into p from public.rating_proposals where id = p_id for update;
  if p.id is null then raise exception 'No existe esa propuesta.'; end if;
  if p.status <> 'pendiente' then raise exception 'Esta propuesta ya fue revisada.'; end if;
  if p_status = 'aprobada' and p.kind in ('bloque', 'recalculo') then
    for it in select * from jsonb_array_elements(p.proposals) loop
      select id, rating, coalesce(rating_exact, rating) as ex, coalesce(attrs, '{}'::jsonb) as attrs into cur
      from public.drivers where id = (it ->> 'driver_id')::smallint for update;
      if cur.id is null then continue; end if;
      if p.kind = 'recalculo' then
        ne := (it ->> 'final')::numeric; na := coalesce(it -> 'a_final', cur.attrs);
        why := 'Recálculo de la temporada por bloques: ' || coalesce(it ->> 'summary', '');
      else
        ne := greatest(1, least(99, cur.ex + coalesce((it ->> 'delta')::numeric, 0)));
        na := cur.attrs;
        for m in select * from jsonb_array_elements(coalesce(it -> 'moves', '[]'::jsonb)) loop
          k := m ->> 'k';
          if na ? k and jsonb_typeof(na -> k) = 'number' then
            na := jsonb_set(na, array[k], to_jsonb(greatest(1, least(99, (na ->> k)::numeric::int + (m ->> 'd')::int))));
          end if;
        end loop;
        why := coalesce(p.summary, 'Bloque') || ': ' || coalesce((select string_agg(private.attr_label(m2 ->> 'k') || ' ' ||
          case when (m2 ->> 'd')::int > 0 then '+1' else '−1' end || ' (' || (m2 ->> 'why') || ')', '; ')
          from jsonb_array_elements(coalesce(it -> 'moves', '[]'::jsonb)) m2), coalesce(it ->> 'note', 'sin cambios'));
      end if;
      if ne is null then continue; end if;
      update public.drivers set rating_exact = round(ne, 2), rating = round(ne)::smallint, attrs = na where id = cur.id;
      insert into public.driver_rating_log (driver_id, race_id, session, delta, old_value, new_value, reason)
      values (cur.id, p.race_id, p.kind, round(ne)::int - cur.rating, cur.rating, round(ne)::int,
              left(format('%s → %s. %s', round(cur.ex, 2), round(ne, 2), why), 2000))
      on conflict (driver_id, race_id, session) do update
        set delta = excluded.delta, old_value = excluded.old_value, new_value = excluded.new_value, reason = excluded.reason, at = now();
    end loop;
  elsif p_status = 'aprobada' then
    for it in select * from jsonb_array_elements(p.proposals) loop
      if coalesce(it ->> 'driver_id', '') !~ '^[0-9]+$' then continue; end if;
      select rating into old_r from public.drivers where id = (it ->> 'driver_id')::smallint for update;
      if old_r is null then continue; end if;
      v_delta := least(2, greatest(-2, round(coalesce((it ->> 'delta')::numeric, 0))::int));
      select coalesce(sum(x.delta), 0) into v_recent
      from (select l.delta from public.driver_rating_log l where l.driver_id = (it ->> 'driver_id')::smallint order by l.at desc, l.id desc limit 2) x;
      if v_delta < 0 then v_delta := least(0, greatest(v_delta, -5 - v_recent::int));
      elsif v_delta > 0 then v_delta := least(v_delta, 5 - v_recent::int); end if;
      new_r := greatest(1, least(100, old_r + v_delta));
      insert into public.driver_rating_log (driver_id, race_id, session, delta, old_value, new_value, reason)
      values ((it ->> 'driver_id')::smallint, p.race_id, p.session, new_r - old_r, old_r, new_r, 'IA: ' || coalesce(nullif(trim(it ->> 'reason'), ''), 'Propuesta de valoración'));
      if new_r <> old_r then update public.drivers set rating = new_r, rating_exact = new_r where id = (it ->> 'driver_id')::smallint; end if;
    end loop;
  end if;
  update public.rating_proposals set status = p_status, reviewed_by_name = private.actor_name(), reviewed_at = now() where id = p_id;
end $$;

-- Si alguien cambia la valoración a mano, el número con decimales la sigue
create or replace function private.sync_rating_exact() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.rating is distinct from old.rating and (new.rating_exact is null or round(new.rating_exact) <> new.rating) then
    new.rating_exact := new.rating;
  end if;
  return new;
end $$;
drop trigger if exists drivers_sync_rating_exact on public.drivers;
create trigger drivers_sync_rating_exact before update of rating on public.drivers
  for each row execute function private.sync_rating_exact();

-- Después de cada carrera: con block_ratings prendido, al cerrar un bloque se arma la propuesta (y no corre la fórmula
-- por carrera ni la IA). Si está apagado, todo sigue como antes.
create or replace function private.after_race_hooks(p_sim bigint)
returns void language plpgsql security definer set search_path = '' as $function$
declare s record; n int; r record; delta numeric; recent numeric; t record; why text; old_r int; new_r int;
begin
  select rs.id, rs.race_id, rs.session::text as session, ra.season_id, ra.round, se.hidden, se.source into s
  from public.race_sims rs join public.races ra on ra.id = rs.race_id join public.seasons se on se.id = ra.season_id
  where rs.id = p_sim;
  if s.id is null or s.hidden or s.source <> 'cmsf1' then return; end if;

  perform private.make_repair_reports(p_sim);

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

-- ===== Recálculo de la temporada 3 (bloques 1 y 2) como propuesta para los admins =====
-- Punto de partida: la valoración de cada piloto antes de la primera fecha (7/12); los que estaban en 70 y se
-- valoraron el 8/12 (pilotos nuevos) arrancan con esa valoración. Atributos: los de antes de Little Saint James
-- (se descuenta lo que movieron las migraciones 120 y 121, que se leen del registro de valoraciones).
do $$
declare
  base jsonb := '{}'::jsonb; b1 jsonb; b2 jsonb; mid jsonb; items jsonb := '[]'::jsonb;
  d record; r0 numeric; a jsonb; tot int; note text; part text; w text; n int; k text; e1 jsonb; e2 jsonb;
  races1 smallint[]; races2 smallint[];
begin
  if exists (select 1 from public.rating_proposals where kind = 'recalculo' and status <> 'rechazada') then return; end if;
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

  insert into public.rating_proposals (season_id, race_id, session, proposals, created_by_name, kind, summary)
  values (3, races2[3], 'carrera', items, 'Sistema (recálculo pedido por los admins)', 'recalculo',
    'Recálculo de la temporada con el sistema por bloques: bloque 1 (Mar del Plata, Bahréin, Arabia Saudita) y bloque 2 (Japón, Malasia, Little Saint James), desde la valoración de antes de la primera fecha. Reemplaza todos los cambios por carrera y los ajustes a mano de la temporada.');
end $$;
