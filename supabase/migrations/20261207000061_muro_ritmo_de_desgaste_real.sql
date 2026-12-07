-- Muro de boxes: "~N vueltas antes del bajón" usa el desgaste por vuelta real que guarda el motor
-- (state.cars[id].wearRate, con input.features.wear_v2). Sin ese dato usa las tasas fijas de antes.
-- Aplicado en la base con un reemplazo de texto sobre la función vigente:
do $$
declare d text;
begin
  d := pg_get_functiondef('public.live_my_cars'::regproc);
  d := replace(d, $x$greatest(0, floor((70 - (c.v ->> 'wear')::numeric) /
        case c.v ->> 'tyre' when 'S' then 2.7 when 'M' then 1.95 when 'H' then 1.4 when 'I' then 2.1 else 1.6 end))::int$x$,
        $x$greatest(0, floor((70 - (c.v ->> 'wear')::numeric) /
        greatest(0.2, coalesce((c.v ->> 'wearRate')::numeric, case c.v ->> 'tyre' when 'S' then 2.7 when 'M' then 1.95 when 'H' then 1.4 when 'I' then 2.1 else 1.6 end))))::int$x$);
  if position('wearRate' in d) = 0 then raise exception 'no encontré el texto'; end if;
  execute d;
end $$;
