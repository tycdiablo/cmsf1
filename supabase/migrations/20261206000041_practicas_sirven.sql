-- Las prácticas sirven para el resto del fin de semana:
--  · conocimiento de pista: cada vuelta cronometrada en las prácticas suma (hasta 15 vueltas) y en la
--    clasificación y la carrera el piloto va un poco más rápido (lo aplica el motor con input.practice)
--  · los datos de las prácticas (tandas largas por piloto y compuesto) son públicos en la página de la carrera

-- Vueltas cronometradas (no borradas) de cada piloto en las prácticas de una carrera
create or replace function public.practice_laps_data(p_race integer)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(driver_id, n), '{}'::jsonb) from (
    select l.driver_id, count(*)::int n
    from private.race_laps l join public.race_sims s on s.id = l.sim_id
    where s.race_id = p_race and s.session::text like 'practica%' and s.status <> 'anulada' and not l.deleted and l.lap_ms > 0
    group by l.driver_id
  ) x
$$;
revoke all on function public.practice_laps_data(integer) from public, anon, authenticated;
grant execute on function public.practice_laps_data(integer) to service_role;

-- Resumen público de las prácticas de una carrera (sólo lo ya publicado): por piloto, vueltas en prácticas
-- y tandas largas por compuesto (vueltas, ritmo medio y caída por vuelta).
create or replace function public.weekend_practice(p_race integer)
returns table (driver_id smallint, practice_laps integer, tyre text, long_laps integer, long_avg_ms integer, deg_ms integer)
language sql stable security definer set search_path = '' as $$
  with laps as (
    select l.driver_id, count(*)::int n
    from private.race_laps l join public.race_sims s on s.id = l.sim_id
    where s.race_id = p_race and s.session::text like 'practica%' and s.status <> 'anulada' and not l.deleted and l.lap_ms > 0
      and l.reveal_at <= now() and private.sim_visible(s.id)
    group by l.driver_id
  ), lr as (
    select l.driver_id, l.tyre, count(*)::int n, round(avg(l.lap_ms))::int a, round(coalesce(regr_slope(l.lap_ms, l.tyre_age), 0))::int d
    from private.long_run_laps l
    where l.race_id = p_race and l.reveal_at <= now() and private.sim_visible(l.sim_id)
    group by l.driver_id, l.tyre
  )
  select laps.driver_id::smallint, laps.n, lr.tyre, lr.n, lr.a, lr.d
  from laps left join lr on lr.driver_id = laps.driver_id
  order by laps.driver_id, lr.tyre
$$;
revoke all on function public.weekend_practice(integer) from public;
grant execute on function public.weekend_practice(integer) to anon, authenticated;
