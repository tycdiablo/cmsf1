-- Temporada 2, fecha 2 (Arabia Saudí): Nachoklz corrió para Inferno Diablo (confirmado por el usuario). Abandonó: no mueve puntos.
update public.race_results rr set team_id = 2 from public.races r
  where r.id = rr.race_id and r.season_id = 2 and r.round = 2 and rr.session = 'carrera' and rr.driver_id = 21 and rr.team_id = 1;
insert into public.season_entries (season_id, driver_id, team_id) values (2, 21, 2) on conflict do nothing;
