-- Posiciones en vivo más precisas: además del sector y cuándo empezó, cuándo termina ese sector ('te'),
-- cuándo empezó la vuelta ('ls') y los parciales que el motor tiene para ese auto ('sm': los sectores ya hechos
-- de esta vuelta y, para los que faltan, los de la vuelta anterior, que se usan sólo como estimación).
-- Con eso el mapa mueve cada auto a su ritmo real, sin frenarse al final del sector ni saltar cuando llega el dato.
-- Lo único "adelantado" es el final del sector en curso (unos segundos), que es lo mismo que ya muestra el mapa.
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
        'te', (e.value ->> 'tEnd')::numeric,
        'ls', (e.value ->> 'lapStart')::numeric,
        'sm', e.value -> 'secMs',
        'lap', coalesce((e.value ->> 'laps')::int, 0),
        'tyre', e.value ->> 'tyre') order by (e.key)::int)
      from jsonb_each(l.state -> 'cars') e), '[]'))
  from public.race_sims s join private.live_state l on l.sim_id = s.id
  where s.id = p_sim and s.live and s.output_hash = 'pendiente' and private.sim_visible(p_sim) and l.state is not null
$$;
revoke all on function public.live_positions(bigint) from public;
grant execute on function public.live_positions(bigint) to anon, authenticated;
