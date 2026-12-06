-- Neumáticos como en la F1:
--  · cupo de juegos NUEVOS que se pueden estrenar en cada sesión (settings.tyre_new_limits, se edita en Reglas)
--  · el jefe elige en el muro si sale con juego nuevo, usado o el que tiene puesto (y en carrera, nuevo o usado)
--  · las tandas largas de las prácticas dan datos de desgaste: en carrera el piloto gasta menos ese compuesto
alter table public.settings add column if not exists tyre_new_limits jsonb not null default
  '{"practica1":{"S":2,"M":1,"H":1},"practica2":{"S":2,"M":1,"H":1},"practica3":{"S":1,"M":1,"H":0},"clasificacion_sprint":{"S":3,"M":1,"H":0},"sprint":{"S":1,"M":1,"H":1},"clasificacion":{"S":5,"M":1,"H":0},"carrera":{"S":2,"M":2,"H":2}}'::jsonb;

-- Vueltas de tanda larga de un fin de semana: en las prácticas, vueltas con el juego de 5 o más vueltas
-- y dentro del 6% de la mejor vuelta del piloto en esa sesión (fuera vueltas de entrada, salida y enfriamiento).
create or replace view private.long_run_laps as
  select s.race_id, l.sim_id, l.driver_id, l.tyre, l.tyre_age, l.lap_ms, l.reveal_at
  from private.race_laps l join public.race_sims s on s.id = l.sim_id
  where s.session::text like 'practica%' and s.status <> 'anulada' and not l.deleted and l.lap_ms is not null and l.tyre in ('S', 'M', 'H')
    and l.tyre_age >= 5
    and l.lap_ms <= 1.06 * (select min(b.lap_ms) from private.race_laps b where b.sim_id = l.sim_id and b.driver_id = l.driver_id and not b.deleted and b.lap_ms > 0);

-- Para armar la carrera (lo llama simulate-race con la clave de servicio): vueltas de tanda larga por piloto y compuesto
create or replace function public.long_run_data(p_race integer)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(driver_id, per), '{}'::jsonb) from (
    select driver_id, jsonb_object_agg(tyre, n) per from (
      select driver_id, tyre, count(*)::int n from private.long_run_laps where race_id = p_race group by driver_id, tyre
    ) x group by driver_id
  ) y
$$;
revoke all on function public.long_run_data(integer) from public, anon, authenticated;
grant execute on function public.long_run_data(integer) to service_role;

-- Para el jefe: lo que aprendieron sus pilotos en las tandas largas (sólo vueltas ya publicadas)
create or replace function public.my_long_runs(p_race integer)
returns table (driver_id smallint, tyre text, laps integer, deg_ms integer, avg_ms integer)
language sql stable security definer set search_path = '' as $$
  select l.driver_id::smallint, l.tyre, count(*)::int,
         round(coalesce(regr_slope(l.lap_ms, l.tyre_age), 0))::int, round(avg(l.lap_ms))::int
  from private.long_run_laps l
  join public.profiles p on p.id = auth.uid()
  join public.drivers d on d.id = l.driver_id
  where l.race_id = p_race and l.reveal_at <= now() and p.role in ('jefe', 'admin') and p.team_id is not null
    and d.team_id = p.team_id
  group by l.driver_id, l.tyre order by l.driver_id, l.tyre
$$;
revoke all on function public.my_long_runs(integer) from public, anon;
grant execute on function public.my_long_runs(integer) to authenticated;

create or replace function public.live_decide(p_sim bigint, p_driver smallint, p_kind text, p_value jsonb default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare s public.race_sims; v_id bigint;
begin
  if auth.uid() is null then raise exception 'Iniciá sesión.'; end if;
  if not private.flag('live_engine') then raise exception 'El motor en tiempo real está apagado.'; end if;
  select * into s from public.race_sims where id = p_sim;
  if s.id is null or not s.live then raise exception 'Esa sesión no se corre en tiempo real.'; end if;
  if s.status not in ('programada', 'en_vivo') or s.output_hash <> 'pendiente' then raise exception 'La sesión ya terminó.'; end if;
  if p_kind not in ('box', 'cancel_box', 'pace', 'plan', 'auto', 'manual', 'go', 'ers') then raise exception 'Orden desconocida.'; end if;
  if p_kind in ('box', 'go') and p_value is not null and coalesce(p_value ->> 'tyre', '') not in ('', 'S', 'M', 'H', 'I', 'W') then raise exception 'Compuesto inválido.'; end if;
  if p_kind = 'go' and coalesce(p_value ->> 'kind', 'push') not in ('push', 'long') then raise exception 'Tipo de tanda inválido.'; end if;
  if p_kind in ('box', 'go') and p_value is not null and coalesce(p_value ->> 'set', '') not in ('', 'new', 'used', 'keep') then raise exception 'Juego de neumáticos inválido.'; end if;
  if p_kind = 'box' and p_value ->> 'set' = 'keep' then raise exception 'En boxes hay que cambiar el juego.'; end if;
  if p_kind = 'pace' and coalesce(p_value #>> '{}', '') not in ('push', 'normal', 'conserve') then raise exception 'Ritmo inválido.'; end if;
  if p_kind = 'ers' and coalesce(p_value #>> '{}', '') not in ('recharge', 'balanced', 'attack') then raise exception 'Modo de ERS inválido.'; end if;
  if not private.can_command(p_sim, p_driver) then raise exception 'Sólo el jefe de ese equipo puede darle órdenes a ese piloto.'; end if;
  insert into private.live_decisions (sim_id, t_ms, driver_id, kind, value, by_user, by_name)
  values (p_sim, greatest(0, floor(extract(epoch from (clock_timestamp() - s.starts_at)) * 1000)::integer), p_driver, p_kind, p_value,
          auth.uid(), private.actor_name())
  returning id into v_id;
  return v_id;
end $$;

drop function if exists public.live_my_cars(bigint);
create or replace function public.live_my_cars(p_sim bigint)
returns table (driver_id smallint, tyre text, age integer, wear_pct integer, laps_left integer, on_track boolean, lap_kind text,
               pits integer, manual boolean, box_pending boolean, pace text, is_out boolean, sets jsonb, ers text, battery integer, brakes integer, drs boolean)
language plpgsql stable security definer set search_path = '' as $$
declare st jsonb; v_live boolean;
begin
  if auth.uid() is null then return; end if;
  select s.live into v_live from public.race_sims s where s.id = p_sim;
  if not coalesce(v_live, false) then return; end if;
  select l.state into st from private.live_state l where l.sim_id = p_sim;
  if st is null then return; end if;
  return query
  with c as (
    select (e.key)::smallint as id, e.value as v from jsonb_each(st -> 'cars') e
    where private.can_command(p_sim, (e.key)::smallint)
  ), d as (
    select x.driver_id, x.kind, x.t_ms, x.id from private.live_decisions x where x.sim_id = p_sim
  )
  select c.id, c.v ->> 'tyre', coalesce((c.v ->> 'age')::int, 0),
    -- Vida: en carrera según el compuesto y la distancia; en prácticas y qualy, vueltas típicas de cada goma
    case when c.v ->> 'tyre' is null then null else least(100, round(100.0 * coalesce((c.v ->> 'age')::int, 0) /
      greatest(1, case when st ->> 'kind' = 'session'
        then case c.v ->> 'tyre' when 'S' then 8 when 'M' then 13 when 'H' then 18 when 'I' then 12 else 15 end
        else (case c.v ->> 'tyre' when 'S' then 0.3 when 'M' then 0.5 when 'H' then 0.72 when 'I' then 0.6 else 0.8 end) * coalesce((st ->> 'L')::int, 20) end)))::int end,
    case when c.v ->> 'tyre' is null then null else greatest(0, floor(case when st ->> 'kind' = 'session'
        then case c.v ->> 'tyre' when 'S' then 8 when 'M' then 13 when 'H' then 18 when 'I' then 12 else 15 end
        else (case c.v ->> 'tyre' when 'S' then 0.3 when 'M' then 0.5 when 'H' then 0.72 when 'I' then 0.6 else 0.8 end) * coalesce((st ->> 'L')::int, 20) end
      - coalesce((c.v ->> 'age')::int, 0)))::int end,
    case when st ->> 'kind' = 'session' then c.v ->> 'where' = 'track' else not coalesce((c.v ->> 'out')::boolean, false) and not coalesce((c.v ->> 'done')::boolean, false) end,
    c.v ->> 'lapKind', coalesce((c.v ->> 'pits')::int, 0),
    coalesce((select x.kind = 'manual' from d x where x.driver_id = c.id and x.kind in ('manual', 'auto') order by x.id desc limit 1), false),
    coalesce((select x.kind = 'box' and x.t_ms > coalesce((c.v ->> 'usedBoxT')::int, (c.v ->> 'lastBoxT')::int, -1)
              from d x where x.driver_id = c.id and x.kind in ('box', 'cancel_box', 'auto') order by x.id desc limit 1), false),
    coalesce(c.v ->> 'pace', 'normal'), coalesce((c.v ->> 'out')::boolean, false),
    c.v -> 'bag', -- juegos: n = nuevos que quedan, u = vueltas de cada usado, cap/took = cupo de nuevos de esta sesión
    c.v ->> 'ers', round((c.v ->> 'bat')::numeric)::int, round((c.v ->> 'brk')::numeric)::int, coalesce((c.v ->> 'drs')::boolean, false)
  from c order by c.id;
end $$;
revoke all on function public.live_my_cars(bigint) from public, anon;
grant execute on function public.live_my_cars(bigint) to authenticated;
