-- Las funciones que listan las sesiones aceptan también Práctica 4 y 5.
do $$
declare f text; d text;
begin
  foreach f in array array['public.save_session_plan(smallint,text,smallint,text,jsonb,smallint,smallint)', 'public.admin_repeat_session(smallint,text,timestamp with time zone,text)'] loop
    select pg_get_functiondef(f::regprocedure) into d;
    d := replace(d, '''practica3'',', '''practica3'', ''practica4'', ''practica5'',');
    execute d;
  end loop;
end $$;
