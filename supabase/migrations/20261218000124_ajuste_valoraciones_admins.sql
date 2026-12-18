-- Ajuste de valoraciones y atributos definido por los admins (18/12), sobre lo aprobado en el recálculo (mig 122):
-- Diablo 93, Real 91, Pancho 91, Meme Fútbol 90, Medinazo 89, Boca Locura Mundial 85, Pou Soviético 84; el resto igual.
-- Atributos: los que cambian de valoración mueven todos sus atributos lo mismo (siguen centrados); además se corrigen
-- los casos mal medidos del recálculo (mig 123) y se ajustan algunos según las carreras (rendimiento contra lo esperado
-- de su auto). Queda como propuesta 'ajuste' en Panel → Valoraciones: se aplica cuando un admin la aprueba.

-- 'ajuste' se aplica igual que 'recalculo' (valores finales). En el registro va como 'ajuste_admins' para no pisar el del recálculo.
create or replace function public.review_rating_proposal(p_id bigint, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare p record; it jsonb; v_delta int; v_recent numeric; old_r int; new_r int; cur record; ne numeric; na jsonb; m jsonb; k text; why text;
begin
  if not (select private.is_admin()) then raise exception 'Sólo un admin puede aprobar valoraciones.'; end if;
  if p_status not in ('aprobada', 'rechazada') then raise exception 'Estado inválido: aprobada o rechazada.'; end if;
  select * into p from public.rating_proposals where id = p_id for update;
  if p.id is null then raise exception 'No existe esa propuesta.'; end if;
  if p.status <> 'pendiente' then raise exception 'Esta propuesta ya fue revisada.'; end if;
  if p_status = 'aprobada' and p.kind in ('bloque', 'recalculo', 'ajuste') then
    for it in select * from jsonb_array_elements(p.proposals) loop
      select id, rating, coalesce(rating_exact, rating) as ex, coalesce(attrs, '{}'::jsonb) as attrs into cur
      from public.drivers where id = (it ->> 'driver_id')::smallint for update;
      if cur.id is null then continue; end if;
      if p.kind in ('recalculo', 'ajuste') then
        ne := (it ->> 'final')::numeric; na := coalesce(it -> 'a_final', cur.attrs);
        why := case when p.kind = 'ajuste' then 'Ajuste de los admins: ' else 'Recálculo de la temporada por bloques: ' end || coalesce(it ->> 'summary', '');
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
      if p.kind = 'ajuste' then
        insert into public.driver_rating_log (driver_id, race_id, session, delta, old_value, new_value, reason)
        values (cur.id, p.race_id, 'ajuste_admins', round(ne)::int - cur.rating, cur.rating, round(ne)::int,
                left(format('%s → %s. %s', round(cur.ex, 2), round(ne, 2), why), 2000))
        on conflict (driver_id, race_id, session) do update
          set delta = excluded.delta, old_value = excluded.old_value, new_value = excluded.new_value, reason = excluded.reason, at = now();
      else
        insert into public.driver_rating_log (driver_id, race_id, session, delta, old_value, new_value, reason)
        values (cur.id, p.race_id, p.kind, round(ne)::int - cur.rating, cur.rating, round(ne)::int,
                left(format('%s → %s. %s', round(cur.ex, 2), round(ne, 2), why), 2000))
        on conflict (driver_id, race_id, session) do update
          set delta = excluded.delta, old_value = excluded.old_value, new_value = excluded.new_value, reason = excluded.reason, at = now();
      end if;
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

-- La propuesta (se calcula sobre los atributos de hoy)
do $$
declare
  spec jsonb := '[
    {"id":28,"r":93,"s":0,"adj":{"qualy":-1},"why":"Valoración 93, sin cambio. Clasificación −1: contra lo esperado de su auto largó en promedio 3,8 puestos atrás (P16 en Japón)."},
    {"id":32,"r":91,"s":-1,"adj":{"overtaking":-1,"pace":-1},"why":"Valoración 92 → 91: todos los atributos −1. Adelantamientos −1: el +1 del bloque 1 se había dado con saldo total de pasadas negativo (−5). Ritmo −1: terminó en promedio 3,3 puestos atrás de lo esperado para su auto."},
    {"id":31,"r":91,"s":-1,"adj":{},"why":"Valoración 92 → 91: todos los atributos −1."},
    {"id":19,"r":90,"s":1,"adj":{},"why":"Valoración 89 → 90: todos los atributos +1."},
    {"id":18,"r":89,"s":-1,"adj":{},"why":"Valoración 90 → 89: todos los atributos −1."},
    {"id":3,"r":85,"s":-4,"adj":{},"why":"Valoración 89 → 85: todos los atributos −4."},
    {"id":22,"r":84,"s":2,"adj":{"pace":1},"why":"Valoración 82 → 84: todos los atributos +2. Ritmo +1: terminó en promedio 2,2 puestos arriba de lo esperado para su auto (3 podios)."},
    {"id":30,"r":null,"s":0,"adj":{"wet":-1},"why":"Lluvia −1: el +1 del recálculo se midió en la vuelta del cambio de gomas de Little Saint James (dato mal tomado)."},
    {"id":29,"r":null,"s":0,"adj":{"overtaking":-1},"why":"Adelantamientos −1: el +1 del bloque 2 se había dado con saldo total de pasadas negativo (−1)."},
    {"id":39,"r":null,"s":0,"adj":{"overtaking":1},"why":"Adelantamientos +1: el −1 del bloque 2 se había dado con saldo total de pasadas en 0."},
    {"id":65,"r":null,"s":0,"adj":{"overtaking":1},"why":"Adelantamientos +1: el −1 del bloque 2 se había dado con saldo total de pasadas positivo (+1)."},
    {"id":52,"r":null,"s":-10,"adj":{},"why":"Atributos −10: estaban unos 13 puntos por encima de su valoración (70) y en la simulación lo hacían rendir como un 75. Esta temporada va 16º, con promedio P13 y un accidente en Japón; quedan cerca de su valoración."}
  ]';
  it jsonb; d record; a jsonb; k text; items jsonb := '[]';
begin
  if exists (select 1 from public.rating_proposals where kind = 'ajuste' and status = 'pendiente') then return; end if;
  for it in select * from jsonb_array_elements(spec) loop
    select id, rating, coalesce(rating_exact, rating) ex, coalesce(attrs, '{}'::jsonb) attrs into d from public.drivers where id = (it->>'id')::int;
    a := d.attrs;
    for k in select jsonb_object_keys(a) loop
      if jsonb_typeof(a -> k) = 'number' then
        a := jsonb_set(a, array[k], to_jsonb(greatest(1, least(99, (a ->> k)::numeric::int + (it->>'s')::int + coalesce((it->'adj'->>k)::int, 0)))));
      end if;
    end loop;
    items := items || jsonb_build_object('driver_id', d.id, 'now', d.rating, 'now_exact', d.ex, 'a_now', d.attrs,
      'final', coalesce((it->>'r')::numeric, d.ex), 'a_final', a, 'summary', it->>'why');
  end loop;
  insert into public.rating_proposals (season_id, race_id, session, proposals, created_by_name, kind, summary)
  values (3, 66, 'carrera', items, 'TyC Diablo (cargado por Claude)', 'ajuste',
    'Ajuste de los admins sobre el recálculo: Diablo 93, Real 91, Pancho 91, Meme Fútbol 90, Medinazo 89, Boca Locura Mundial 85, Pou Soviético 84; el resto igual. Atributos ajustados según las carreras.');
end $$;

-- Después, a pedido del usuario, la propuesta pendiente se actualizó en la base para sumar al resto de los pilotos con la
-- tabla de "valoración por temporada" (arranque + esta temporada, promedio de resultados y rendimiento contra el auto):
-- Nachoklz 86, Mufasa 86, Cartero 79, Armenioneta 70, Micho 69, Merentielismo 68, Shitposting 68, Careta 68,
-- Chat GPT 65, Gemini 65, Futbolero 64, Fuego 63, Mundo Cuervo 62, Hinchada 62, Porro 61. Los atributos se mueven lo
-- mismo que la valoración, más las correcciones de arriba (Careta: −10 extra).
