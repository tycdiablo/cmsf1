-- Simulador: pistas de Jotracks, Kunos y Pyyer (con permiso) como oficiales; las nuestras quedan aparte con sus propios récords.
insert into private.sim_tracks (id, name, min_ms) values
  ('galvez_jotracks', 'Autódromo Gálvez', 62167),
  ('spa_kunos', 'Spa-Francorchamps', 86520),
  ('monza_pyyer', 'Monza', 71828),
  ('silverstone_pyyer', 'Silverstone', 73132)
on conflict (id) do update set name = excluded.name, min_ms = excluded.min_ms;
update private.sim_tracks set name = name || ' (liga)' where id in ('galvez', 'spa_francorchamps', 'monza', 'silverstone') and name not like '%(liga)';
