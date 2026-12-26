-- Simulador: once pistas más con permiso (Pyyer, Fenryr, EuroRacers y Facundo Galella); las nuestras de esos circuitos quedan aparte con sus récords.
insert into private.sim_tracks (id, name, min_ms) values
  ('sakhir_fenryr', 'Sakhir', 66853),
  ('jeddah_pyyer', 'Jeddah', 76448),
  ('sepang_pyyer', 'Sepang', 68867),
  ('montreal_pyyer', 'Gilles Villeneuve', 53879),
  ('baku_pyyer', 'Bakú', 73934),
  ('istanbul_euroracers', 'Istanbul Park', 66006),
  ('marina_bay_pyyer', 'Marina Bay', 60918),
  ('austin_fenryr', 'Austin', 67927),
  ('mexico_pyyer', 'Hermanos Rodríguez', 55905),
  ('las_vegas_pyyer', 'Las Vegas', 76443),
  ('mar_del_plata_galella', 'Mar del Plata 2013', 64159)
on conflict (id) do update set name = excluded.name, min_ms = excluded.min_ms;
update private.sim_tracks set name = name || ' (liga)' where id in ('sakhir', 'jeddah_corniche', 'sepang', 'gilles_villeneuve', 'baku', 'istanbul', 'marina_bay', 'austin', 'hermanos_rodriguez', 'las_vegas_strip') and name not like '%(liga)';
