-- Dónde está cada auto AHORA en una sesión del motor en vivo (para el mapa y el dashboard).
-- Sólo el estado actual: en boxes o en pista, qué vuelta, qué sector y desde cuándo. Nada del futuro
-- (no se publica cuándo termina el sector: el cliente lo estima con los parciales ya publicados).
create or replace function public.live_positions(p_sim bigint)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'h', l.horizon_ms,
    'kind', coalesce(l.state ->> 'kind', 'race'),
    'cars', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', (e.key)::int,
        'w', case when coalesce((e.value ->> 'out')::boolean, false) then 'out'
                  when coalesce((e.value ->> 'done')::boolean, false) then 'fin'
                  when coalesce((e.value ->> 'elim')::boolean, false) then 'elim'
                  when l.state ->> 'kind' = 'session' and e.value ->> 'where' <> 'track' then 'garage'
                  else 'track' end,
        'k', e.value ->> 'lapKind',
        's', (e.value ->> 'sec')::int,
        't0', (e.value ->> 'tStart')::numeric,
        'lap', coalesce((e.value ->> 'laps')::int, 0),
        'tyre', e.value ->> 'tyre') order by (e.key)::int)
      from jsonb_each(l.state -> 'cars') e), '[]'))
  from public.race_sims s join private.live_state l on l.sim_id = s.id
  where s.id = p_sim and s.live and s.output_hash = 'pendiente' and private.sim_visible(p_sim) and l.state is not null
$$;
revoke all on function public.live_positions(bigint) from public;
grant execute on function public.live_positions(bigint) to anon, authenticated;
