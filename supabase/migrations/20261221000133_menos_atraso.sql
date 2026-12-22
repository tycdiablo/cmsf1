-- La transmisión pasó de 13 a 7 segundos de atraso (web/src/lib/broadcast.js): el radar de lluvia y el aviso del muro acompañan.
do $$
declare f regprocedure; d text; n int := 0;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace s on s.oid = p.pronamespace
           where s.nspname in ('public', 'private') and p.prosrc like '%* 1000 - 13000)%' loop
    d := pg_get_functiondef(f); execute replace(d, '* 1000 - 13000)', '* 1000 - 7000)'); n := n + 1;
  end loop;
  if n <> 1 then raise exception 'Se esperaba una función con el atraso y hay %', n; end if;
  d := pg_get_functiondef('private.box_guard(public.race_sims, smallint, text, jsonb)'::regprocedure);
  execute replace(d, 'va 13 segundos atrasada', 'va unos segundos atrasada');
end $$;
