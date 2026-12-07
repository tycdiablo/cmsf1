-- Posiciones en vivo: 'pin' = el auto está en la vuelta de entrada a boxes (el mapa lo pasa por la calle de boxes).
do $$
declare d text;
begin
  select pg_get_functiondef('public.live_positions(bigint)'::regprocedure) into d;
  d := replace(d, '''tyre'', e.value ->> ''tyre'')', '''tyre'', e.value ->> ''tyre'', ''pin'', coalesce(jsonb_typeof(e.value -> ''pitThisLap''), ''null'') = ''object'')');
  execute d;
end $$;
