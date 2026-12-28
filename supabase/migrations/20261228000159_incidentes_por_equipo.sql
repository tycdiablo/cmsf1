-- Página «Incidentes»: choques, toques, trompos, roturas y pinchazos de las sesiones terminadas de una temporada, con el equipo que
-- tenía cada piloto ESE día. Sólo eventos que ya salieron en la transmisión (datos públicos). Las sesiones anuladas no cuentan.
create or replace function public.season_incidents(p_season smallint) returns jsonb
language sql stable security definer set search_path = '' as $$
  with s as materialized (
    select rs.id, rs.session::text as ses, ra.name as gp, ra.round, ra.id as race_id, rs.starts_at,
           (select jsonb_object_agg(d ->> 'id', d -> 'team_id') from jsonb_array_elements(rs.input -> 'drivers') d) as tm
    from public.race_sims rs join public.races ra on ra.id = rs.race_id join public.seasons se on se.id = ra.season_id
    where ra.season_id = p_season and not se.hidden and rs.status = 'terminada')
  select jsonb_build_object(
    'sessions', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'race', s.race_id, 'gp', s.gp, 'round', s.round, 'ses', s.ses) order by s.starts_at) from s), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('s', s.id, 'k', e.kind, 'lap', e.lap, 'x', e.text,
        'w', (select jsonb_agg(jsonb_build_array(x, s.tm -> (x::text))) from unnest(e.drivers) x)) order by s.starts_at, e.seq)
      from s join private.race_events e on e.sim_id = s.id
      where e.reveal_at <= now() and coalesce(cardinality(e.drivers), 0) > 0
        and (e.kind in ('crash', 'spin', 'error', 'lockup', 'collision', 'dnf') or (e.kind = 'incident' and e.text like '%inchazo%'))), '[]'::jsonb));
$$;
revoke all on function public.season_incidents(smallint) from public;
grant execute on function public.season_incidents(smallint) to anon, authenticated;
