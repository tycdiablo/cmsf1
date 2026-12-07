-- Vida de los juegos usados para una carrera puntual: [mín, máx] % de vida (ej. {78,86}).
-- simulate-race lo pasa al motor como input.used_life; sin valor, el desgaste de los usados es el normal.
alter table public.races add column if not exists used_tyre_life smallint[];
comment on column public.races.used_tyre_life is 'Vida (%) de los neumáticos usados en esta carrera: {mín, máx}. Vacío = normal.';
-- Mar del Plata (temporada 4): los usados llegan con 78-86 % de vida
update public.races set used_tyre_life = '{78,86}' where id = 61;
