-- Muro de boxes: además, los juegos nuevos que le quedan a cada piloto (sólo su jefe o un admin).
drop function if exists public.live_my_cars(bigint);
create or replace function public.live_my_cars(p_sim bigint)
returns table (driver_id smallint, tyre text, age integer, wear_pct integer, laps_left integer, on_track boolean, lap_kind text,
               pits integer, manual boolean, box_pending boolean, pace text, is_out boolean, sets jsonb)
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
    c.v -> 'bag' -> 'n' -- juegos nuevos que le quedan (sólo si el finde tiene juegos limitados)
  from c order by c.id;
end $$;
revoke all on function public.live_my_cars(bigint) from public, anon;
grant execute on function public.live_my_cars(bigint) to authenticated;
