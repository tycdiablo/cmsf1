-- Temporada 2, según la exportación de Formula Game Companion (aprobado por el usuario el 30/12): Duki Galaxy corrió la fecha 1
-- para Cheto Legacy (figuraba en Speed Pasión) y sus 4 puntos son suyos (estaban sumados a TyC Pancho).
-- Antes: Pancho 171, Duki 0, Cheto Legacy 278, Speed Pasión 148. Después: 167, 4, 282, 144.
update public.historic_standings set points = 167 where season_id = 2 and driver_id = 31 and points = 171;
update public.historic_standings set points = 4 where season_id = 2 and driver_id = 8 and points = 0;
update public.race_results rr set team_id = 1 from public.races r
  where r.id = rr.race_id and r.season_id = 2 and r.round = 1 and rr.session = 'carrera' and rr.driver_id = 8 and rr.team_id = 4;
update public.season_entries set team_id = 1 where season_id = 2 and driver_id = 8 and team_id = 4;
do $$ begin
  if (select array_agg(points order by driver_id) from public.driver_standings where season_id = 2 and driver_id in (8, 31)) is distinct from array[4, 167]::numeric[]
    or (select array_agg(points order by team_id) from public.constructor_standings where season_id = 2 and team_id in (1, 4)) is distinct from array[282, 144]::numeric[]
  then raise exception 'La tabla de la temporada 2 no quedó como se esperaba'; end if;
end $$;
