-- Unión Pouviética pasa a llamarse Redonditos F1 Team desde la Temporada 4.
-- Es el mismo equipo (mismo historial): el nombre viejo queda como alias de las temporadas 1 a 3.
alter table public.teams add column motto text;

update public.teams set
  slug = 'redonditos-f1-team',
  name = 'Redonditos F1 Team',
  color_primary = '#6B1A2B',   -- bordó vino
  color_secondary = '#14090C',
  motto = 'El que abandona no tiene premio',
  active = true,
  aliases = '[{"name": "Unión Pouviética", "seasons": [1, 2, 3]}]'
where slug = 'union-pouvietica';

update public.drivers set active = true, team_id = (select id from public.teams where slug = 'redonditos-f1-team')
where slug in ('pou-sovietico', 'shitposting-bloque');

insert into public.season_entries (season_id, driver_id, team_id)
select s.id, d.id, t.id
from public.seasons s, public.drivers d, public.teams t
where s.number = 4 and d.slug in ('pou-sovietico', 'shitposting-bloque') and t.slug = 'redonditos-f1-team'
on conflict do nothing;

insert into public.sponsors (team_id, name, sort)
select t.id, x.name, x.sort
from public.teams t,
     (values ('Patricio Rey y sus Redonditos de Ricota', 1), ('Puma', 2), ('Johnnie Walker', 3), ('TAG Heuer', 4), ('Revolut', 5)) as x(name, sort)
where t.slug = 'redonditos-f1-team';

insert into public.car_attributes (season_id, team_id)
select s.id, t.id from public.seasons s, public.teams t
where s.number = 4 and t.slug = 'redonditos-f1-team'
on conflict do nothing;
