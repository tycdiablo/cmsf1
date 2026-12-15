-- Posiciones en vivo: si el auto tiene el DRS abierto en el sector que está corriendo (se ve en la transmisión: es público)
create or replace function public.live_positions(p_sim bigint)
 returns jsonb language sql stable security definer set search_path to '' as $function$
  select jsonb_build_object(
    'h', l.horizon_ms,
    'kind', coalesce(l.state ->> 'kind', 'race'),
    'freeze', case when l.state ? 'rfUntil' then jsonb_build_object('from', (l.state ->> 'rfFrom')::numeric, 'until', (l.state ->> 'rfUntil')::numeric) end,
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
        'tyre', e.value ->> 'tyre', 'pin', coalesce(jsonb_typeof(e.value -> 'pitThisLap'), 'null') = 'object',
        'drs', coalesce((e.value ->> 'drs')::boolean, false)) order by (e.key)::int)
      from jsonb_each(l.state -> 'cars') e), '[]'))
  from public.race_sims s join private.live_state l on l.sim_id = s.id
  where s.id = p_sim and s.live and s.output_hash = 'pendiente' and private.sim_visible(p_sim) and l.state is not null
$function$;
