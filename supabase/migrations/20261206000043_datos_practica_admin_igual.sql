-- Datos de las prácticas (vueltas, conocimiento y tandas largas): cada jefe ve sólo a sus pilotos y
-- cada piloto sólo lo suyo. Un admin, igual: sólo los de su equipo (si es jefe) o lo suyo (si es piloto). Sin sesión o como fan, nada. (La tabla de resultados de
-- cada sesión sigue siendo pública: es lo mismo que se vio en la transmisión.)
create or replace function public.weekend_practice(p_race integer)
returns table (driver_id smallint, practice_laps integer, tyre text, long_laps integer, long_avg_ms integer, deg_ms integer)
language sql stable security definer set search_path = '' as $$
  with me as (
    select p.role, p.team_id, p.driver_id from public.profiles p where p.id = auth.uid()
  ), mine as (
    select d.id from public.drivers d, me
    where (me.role in ('jefe', 'admin') and me.team_id is not null and d.team_id = me.team_id)
       or (me.driver_id is not null and d.id = me.driver_id)
  ), laps as (
    select l.driver_id, count(*)::int n
    from private.race_laps l join public.race_sims s on s.id = l.sim_id
    where s.race_id = p_race and s.session::text like 'practica%' and s.status <> 'anulada' and not l.deleted and l.lap_ms > 0
      and l.reveal_at <= now() and private.sim_visible(s.id) and l.driver_id in (select id from mine)
    group by l.driver_id
  ), lr as (
    select l.driver_id, l.tyre, count(*)::int n, round(avg(l.lap_ms))::int a, round(coalesce(regr_slope(l.lap_ms, l.tyre_age), 0))::int d
    from private.long_run_laps l
    where l.race_id = p_race and l.reveal_at <= now() and private.sim_visible(l.sim_id) and l.driver_id in (select id from mine)
    group by l.driver_id, l.tyre
  )
  select laps.driver_id::smallint, laps.n, lr.tyre, lr.n, lr.a, lr.d
  from laps left join lr on lr.driver_id = laps.driver_id
  order by laps.driver_id, lr.tyre
$$;
revoke all on function public.weekend_practice(integer) from public, anon;
grant execute on function public.weekend_practice(integer) to authenticated;
