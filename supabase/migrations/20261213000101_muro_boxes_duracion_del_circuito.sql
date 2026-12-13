-- Muro de boxes en vivo (live_my_cars): el desgaste y las "vueltas que le quedan" usan la duración de cada
-- compuesto de ESE circuito (race_sims.input.circuit.tyre_life, la que cargan los admins en Panel → Circuitos)
-- en vez de los valores fijos de siempre (que quedan sólo como respaldo).
-- Se modifica la definición actual en dos expresiones; si ya está aplicada, no hace nada.
do $$
declare d text; old_case text := $q$(case c.v ->> 'tyre' when 'S' then 0.3 when 'M' then 0.5 when 'H' then 0.72 when 'I' then 0.6 else 0.8 end)$q$;
  new_case text := $q$coalesce(nullif(v_tl ->> (c.v ->> 'tyre'), '')::numeric, case c.v ->> 'tyre' when 'S' then 0.3 when 'M' then 0.5 when 'H' then 0.72 when 'I' then 0.6 else 0.8 end)$q$;
  n int;
begin
  d := pg_get_functiondef('public.live_my_cars(bigint)'::regprocedure);
  if position('v_tl' in d) > 0 then return; end if;
  n := (length(d) - length(replace(d, old_case, ''))) / length(old_case);
  if n <> 2 then raise exception 'esperaba 2 reemplazos y hay %', n; end if;
  d := replace(d, old_case, new_case);
  d := replace(d, 'declare st jsonb; v_live boolean;', 'declare st jsonb; v_live boolean; v_tl jsonb;');
  d := replace(d, 'select s.live into v_live from public.race_sims s where s.id = p_sim;',
               'select s.live, s.input -> ''circuit'' -> ''tyre_life'' into v_live, v_tl from public.race_sims s where s.id = p_sim;');
  execute d;
end $$;
