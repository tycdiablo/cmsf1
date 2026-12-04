-- Mapa en vivo de los tests de pretemporada.
--
-- En las prácticas, cada vuelta se revela recién cuando el auto la completa, así que el mapa no podría saber
-- dónde está un auto que todavía no terminó su vuelta. Para los TESTS (y sólo para los tests) esta función
-- adelanta unos minutos las vueltas: la web las guarda pero no las muestra en la tabla hasta que se completan
-- (la tabla de tiempos filtra por el tiempo de sesión, igual que con la carrera, donde cada vuelta se revela al empezar).
--
-- También corrige el seguimiento: en una práctica las vueltas se numeran por piloto (no por vuelta de carrera),
-- así que el cursor "lap > N" de live_feed se podía saltear vueltas de pilotos que iban más atrasados.
-- Acá el cursor es la hora de revelado (reveal_at), que nunca se saltea nada.
--
-- Las prácticas y clasificaciones de un fin de semana normal quedan exactamente como estaban (adelanto = 0).
create or replace function public.live_feed_session(p_sim bigint, p_since timestamptz default null, p_after_seq integer default -1)
returns jsonb language sql stable security definer set search_path = '' as $$
  with s as (
    select now() as t0,
           case when exists (select 1 from public.pretests pt where pt.race_id = rs.race_id)
                then make_interval(secs => (coalesce((rs.input -> 'circuit' ->> 'base_lap_ms')::numeric, 90000) * 2.4 / 1000 + 15)::double precision)
                else interval '0' end as look
      from public.race_sims rs
     where rs.id = p_sim and rs.status <> 'anulada'
  )
  select jsonb_build_object(
    'now', coalesce((select t0 from s), now()),
    'until', coalesce((select t0 + look from s), now()),
    'laps', coalesce((
      select jsonb_agg(jsonb_build_object('lap', l.lap, 'driver_id', l.driver_id, 'pos', l.pos, 'lap_ms', l.lap_ms,
               'total_ms', l.total_ms, 'gap_ms', l.gap_ms, 'int_ms', l.int_ms, 'tyre', l.tyre, 'tyre_age', l.tyre_age,
               'pits', l.pits, 'status', l.status, 'pen_ms', l.pen_ms, 'segment', l.segment, 'deleted', l.deleted)
             order by l.total_ms, l.driver_id)
        from private.race_laps l cross join s
       where l.sim_id = p_sim and l.reveal_at <= s.t0 + s.look and (p_since is null or l.reveal_at > p_since)), '[]'),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('seq', e.seq, 't', e.t_ms, 'lap', e.lap, 'kind', e.kind, 'text', e.text,
               'radio', e.radio, 'drivers', e.drivers) order by e.seq)
        from private.race_events e cross join s
       where e.sim_id = p_sim and e.seq > p_after_seq and e.reveal_at <= s.t0), '[]'),
    'weather', '[]'::jsonb
  )
$$;
revoke execute on function public.live_feed_session(bigint, timestamptz, integer) from public;
grant execute on function public.live_feed_session(bigint, timestamptz, integer) to anon, authenticated;
