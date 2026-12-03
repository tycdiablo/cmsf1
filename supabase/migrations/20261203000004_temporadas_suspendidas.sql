-- Temporadas suspendidas / campeones decretados, piloto del día, totales
-- oficiales de constructores, y la temporada nueva pasa a ser la 4.
alter table public.seasons
  add column suspended boolean not null default false,
  add column champion_driver_id smallint references public.drivers (id) on delete set null,
  add column champion_team_id smallint references public.teams (id) on delete set null;
create index seasons_champion_driver_idx on public.seasons (champion_driver_id);
create index seasons_champion_team_idx on public.seasons (champion_team_id);

alter table public.races add column driver_of_day_id smallint references public.drivers (id) on delete set null;
create index races_dotd_idx on public.races (driver_of_day_id);

create table public.historic_constructor_standings (
  season_id smallint not null references public.seasons (id) on delete cascade,
  team_id   smallint not null references public.teams (id) on delete cascade,
  points    numeric(6,1) not null,
  primary key (season_id, team_id)
);
create index historic_constructor_standings_team_idx on public.historic_constructor_standings (team_id);
alter table public.historic_constructor_standings enable row level security;
create policy "lectura publica" on public.historic_constructor_standings for select to anon, authenticated using (true);
create policy "admin carga historicos" on public.historic_constructor_standings for insert to authenticated
  with check ((select private.is_admin()) and exists (select 1 from public.seasons s where s.id = season_id and s.source = 'fgc'));
create trigger audit_historic_constructor_standings after insert or update or delete on public.historic_constructor_standings
  for each row execute function private.audit();

create or replace view public.constructor_standings with (security_invoker = true) as
with res as (
  select r.season_id, rr.team_id,
         sum(rr.points) as race_points,
         count(*) filter (where rr.session = 'carrera' and rr.position = 1) as wins,
         count(*) filter (where rr.session = 'carrera' and rr.position <= 3) as podiums
  from public.race_results rr join public.races r on r.id = rr.race_id
  where rr.team_id is not null
  group by r.season_id, rr.team_id
), adj as (
  select season_id, team_id, sum(delta) as adj
  from public.points_adjustments where status = 'aprobado' and team_id is not null group by 1, 2
), keys as (
  select season_id, team_id from res
  union select season_id, team_id from adj
  union select season_id, team_id from public.historic_constructor_standings
)
select k.season_id, k.team_id,
       coalesce(h.points, coalesce(res.race_points, 0)) + coalesce(adj.adj, 0) as points,
       coalesce(res.race_points, 0) as computed_points,
       coalesce(adj.adj, 0) as adjustments,
       coalesce(res.wins, 0) as wins, coalesce(res.podiums, 0) as podiums,
       (h.points is not null) as official_total
from keys k
left join res on res.season_id = k.season_id and res.team_id = k.team_id
left join adj on adj.season_id = k.season_id and adj.team_id = k.team_id
left join public.historic_constructor_standings h on h.season_id = k.season_id and h.team_id = k.team_id;

-- La temporada nueva (sin carreras todavía) pasa a ser la 4.
update public.seasons set number = 4, name = 'Temporada 4' where number = 3 and source = 'cmsf1';

update public.seasons set suspended = true,
  notes = 'Importada de Formula Game Companion. Se suspendió antes de terminar (se corrieron 11 fechas).'
where number = 2;
