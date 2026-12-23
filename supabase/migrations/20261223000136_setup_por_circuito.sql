-- El setup ideal depende del circuito, desde Portugal (fecha 10, race 70). Mónaco y todo lo anterior quedan exactamente igual.
-- ideal = punto de partida del circuito (público) + gusto del piloto (±10, el mismo en todas las pistas) + ajuste de esa fecha (±10, secreto).
create or replace function private.setup_circuit_base(p_race smallint) returns jsonb
language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('front_wing', v[1], 'rear_wing', v[2], 'ride_height', v[3], 'suspension', v[4],
    'differential', v[5], 'brake_bias', v[6], 'tyre_pressure', v[7], 'gearing', v[8])
  from (select case c.slug
      when 'portimao' then array[56,54,56,46,50,54,48,48]
      when 'silverstone' then array[52,50,38,64,52,50,56,60]
      when 'spa-francorchamps' then array[40,34,42,58,54,52,54,68]
      when 'hockenheim' then array[44,40,46,52,54,56,50,64]
      when 'paul-ricard' then array[48,44,34,62,52,52,56,58]
      when 'monza' then array[24,18,46,56,58,60,58,80]
      when 'baku' then array[36,28,54,46,56,58,48,74]
      when 'istanbul-park' then array[58,56,48,54,48,50,56,50]
      when 'marina-bay' then array[76,78,62,36,40,50,40,28]
      when 'austin' then array[60,58,54,50,48,52,52,50]
      when 'circuito-callejero-de-buenos-aires' then array[70,72,64,34,42,50,42,32]
      when 'hermanos-rodriguez' then array[72,74,50,46,46,56,44,66]
      when 'interlagos' then array[56,54,52,48,50,52,48,54]
      when 'las-vegas' then array[30,24,48,50,58,58,38,76]
      when 'autodromo-oscar-y-juan-galvez' then array[54,52,54,48,50,52,48,50]
      when 'montecarlo' then array[82,84,66,28,36,46,38,20]
      when 'suzuka' then array[60,56,38,66,48,48,58,54]
      else case c.kind::text when 'velocidad' then array[34,28,42,58,55,55,55,72]
                             when 'lento' then array[74,76,54,42,44,50,44,30]
                             else array[52,52,50,50,50,52,50,50] end end as v
    from public.races r join public.circuits c on c.id = r.circuit_id where r.id = p_race and r.id >= 70) x
$$;

create or replace function private.setup_ideal(p_race smallint, p_driver smallint, p_key text) returns numeric
language sql stable set search_path to '' as $$
  select case when b is null then 25 + (abs(hashtext(p_race::text || ':' || p_driver::text || ':' || p_key)::bigint) % 51)
    else least(95, greatest(5, b
      + (abs(hashtext('gusto:' || p_driver::text || ':' || p_key)::bigint) % 21) - 10
      + (abs(hashtext(p_race::text || ':' || p_driver::text || ':' || p_key)::bigint) % 21) - 10)) end
  from (select (private.setup_circuit_base(p_race) ->> p_key)::numeric b) x
$$;

-- Punto de partida del circuito, para el editor de setup (null antes de Portugal)
create or replace function public.setup_circuit(p_race smallint) returns jsonb
language sql stable security definer set search_path to '' as $$ select private.setup_circuit_base(p_race) $$;
revoke all on function public.setup_circuit(smallint) from public, anon;
grant execute on function public.setup_circuit(smallint) to authenticated;
revoke all on function private.setup_circuit_base(smallint), private.setup_ideal(smallint, smallint, text) from public, anon, authenticated;

-- La ayuda de la IA lee setup_feedback: se le suma el punto de partida del circuito
do $mig$
declare src text; nw text;
begin
  select replace(pg_get_functiondef('public.setup_feedback(smallint,smallint)'::regprocedure), E'\r', '') into src;
  nw := replace(src, '''available'', false)', '''available'', false, ''punto_de_partida_del_circuito'', private.setup_circuit_base(p_race))');
  nw := replace(nw, '''available'', true, ', '''available'', true, ''punto_de_partida_del_circuito'', private.setup_circuit_base(p_race), ');
  if nw = src then raise exception 'setup_feedback cambió'; end if;
  execute nw;
end $mig$;

-- Los equipos que maneja la IA arrancan del mismo punto de partida que ven los jefes
do $mig$
declare src text; nw text;
begin
  select replace(pg_get_functiondef('private.ai_boss_tick()'::regprocedure), E'\r', '') into src;
  nw := replace(src, 'for d in select id from public.drivers where team_id = b.team_id loop',
    E'preset := coalesce(private.setup_circuit_base(r.id), preset);\n    for d in select id from public.drivers where team_id = b.team_id loop');
  if nw = src then raise exception 'ai_boss_tick cambió'; end if;
  execute nw;
end $mig$;
