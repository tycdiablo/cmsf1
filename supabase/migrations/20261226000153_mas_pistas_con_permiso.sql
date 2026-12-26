-- Simulador: Suzuka, Interlagos y Mónaco de Pyyer y Termas de Hannii22, con permiso; las nuestras de esos circuitos quedan aparte.
insert into private.sim_tracks (id, name, min_ms) values
  ('suzuka_pyyer', 'Suzuka', 72159),
  ('interlagos_pyyer', 'Interlagos', 53656),
  ('monaco_pyyer', 'Mónaco', 40820),
  ('termas_hannii22', 'Termas de Río Hondo', 59906)
on conflict (id) do update set name = excluded.name, min_ms = excluded.min_ms;
update private.sim_tracks set name = name || ' (liga)' where id in ('suzuka', 'interlagos', 'montecarlo') and name not like '%(liga)';
