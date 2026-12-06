-- I+D: por defecto decide el jefe ("Lo decido yo"). La IA sólo desarrolla en los equipos que eligieron "Automático".
-- Los equipos que ya eligieron algo conservan su elección.
alter table public.team_rd_mode alter column manual set default true;
do $$
declare d text;
begin
  select pg_get_functiondef('private.rd_auto_tick()'::regprocedure) into d;
  if position('coalesce(m.manual, false)' in d) > 0 then
    execute replace(d, 'coalesce(m.manual, false)', 'coalesce(m.manual, true)');
  end if;
end $$;
