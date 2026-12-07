-- Las órdenes de boxes y de salir a pista se aceptan cuando la sesión ya arrancó (antes no hay autos para chequear
-- qué juegos de neumáticos le quedan a cada piloto).
do $$
declare d text;
begin
  select pg_get_functiondef('public.live_decide(bigint,smallint,text,jsonb)'::regprocedure) into d;
  d := replace(d, 'bag := car -> ''bag'';',
    'if car is null and s.input ? ''tyre_sets'' then raise exception ''Esperá a que arranque la sesión para dar órdenes de boxes o de salida.''; end if;
    bag := car -> ''bag'';');
  execute d;
end $$;
