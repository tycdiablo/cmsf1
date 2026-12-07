-- Banderas rojas: dirección de carrera (los admins) puede detener una práctica, qualy o carrera en vivo.
-- La orden queda en el registro público de decisiones (kind 'red', sin piloto) y el motor la aplica en ese instante.
alter table private.live_decisions alter column driver_id drop not null;
alter table private.live_decisions drop constraint if exists live_decisions_kind_check;
alter table private.live_decisions add constraint live_decisions_kind_check
  check (kind in ('box', 'cancel_box', 'pace', 'plan', 'auto', 'manual', 'go', 'ers', 'red'));

create or replace function public.live_red_flag(p_sim bigint, p_minutes integer default 10)
returns bigint language plpgsql security definer set search_path = '' as $$
declare s public.race_sims; v_id bigint;
begin
  if not private.is_admin() then raise exception 'Sólo dirección de carrera (los admins) puede mostrar la bandera roja.'; end if;
  select * into s from public.race_sims where id = p_sim;
  if s.id is null or not s.live then raise exception 'Esa sesión no se corre en tiempo real.'; end if;
  if s.status not in ('programada', 'en_vivo') or s.output_hash <> 'pendiente' then raise exception 'La sesión ya terminó.'; end if;
  if not coalesce((s.input -> 'features' ->> 'red_flags')::boolean, false) then raise exception 'Esta sesión se armó antes de que existieran las banderas rojas.'; end if;
  insert into private.live_decisions (sim_id, t_ms, driver_id, kind, value, by_user, by_name)
  values (p_sim, greatest(0, floor(extract(epoch from (clock_timestamp() - s.starts_at)) * 1000)::integer), null, 'red',
          jsonb_build_object('minutes', least(30, greatest(1, coalesce(p_minutes, 10)))), auth.uid(), private.actor_name())
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.live_red_flag(bigint, integer) from public, anon;
grant execute on function public.live_red_flag(bigint, integer) to authenticated;

create or replace function public.live_positions(p_sim bigint)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'h', l.horizon_ms,
    'kind', coalesce(l.state ->> 'kind', 'race'),
    -- Bandera roja en carrera: entre 'from' y 'until' los autos esperan quietos (el mapa los congela)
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
        'tyre', e.value ->> 'tyre') order by (e.key)::int)
      from jsonb_each(l.state -> 'cars') e), '[]'))
  from public.race_sims s join private.live_state l on l.sim_id = s.id
  where s.id = p_sim and s.live and s.output_hash = 'pendiente' and private.sim_visible(p_sim) and l.state is not null
$$;
revoke all on function public.live_positions(bigint) from public;
grant execute on function public.live_positions(bigint) to anon, authenticated;
