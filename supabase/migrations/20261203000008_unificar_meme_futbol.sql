-- En la Temporada 1, "Fútbol Pasión Arg" y "Meme Fútbol" son el mismo piloto: queda Meme Fútbol.
do $$
declare
  keep smallint := (select id from public.drivers where slug = 'meme-futbol');
  dup  smallint := (select id from public.drivers where slug = 'futbol-pasion-arg');
begin
  if keep is null or dup is null then return; end if;

  -- Inscripción y total oficial de la T1 estaban a nombre del duplicado.
  update public.season_entries set driver_id = keep
    where driver_id = dup and not exists (select 1 from public.season_entries e
      where e.driver_id = keep and e.season_id = season_entries.season_id);
  update public.historic_standings set driver_id = keep
    where driver_id = dup and not exists (select 1 from public.historic_standings h
      where h.driver_id = keep and h.season_id = historic_standings.season_id);
  update public.race_results set driver_id = keep where driver_id = dup;
  update public.races set pole_driver_id = keep where pole_driver_id = dup;
  update public.races set driver_of_day_id = keep where driver_of_day_id = dup;

  -- Los resultados de la T1 de Meme Fútbol quedaron sin equipo: se completa con su inscripción.
  update public.race_results rr set team_id = e.team_id
  from public.races r, public.season_entries e
  where rr.race_id = r.id and rr.driver_id = keep and rr.team_id is null
    and e.season_id = r.season_id and e.driver_id = keep;

  delete from public.drivers where id = dup;
end $$;
