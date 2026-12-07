-- Muro de boxes: el desgaste que se muestra es el real del motor (cerca de 2 % por vuelta según compuesto, ritmo y
-- temperatura) y las vueltas que quedan antes del bajón (~70 %).
create or replace function public.live_my_cars(p_sim bigint)
returns table (driver_id smallint, tyre text, age integer, wear_pct integer, laps_left integer, on_track boolean, lap_kind text,
               pits integer, manual boolean, box_pending boolean, pace text, is_out boolean, sets jsonb, ers text, battery integer, brakes integer, drs boolean, pending_go jsonb)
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
    -- Desgaste: el real del motor (features.tyre_wear); si no, la estimación de siempre por vueltas
    case when c.v ->> 'tyre' is null then null when c.v ? 'wear' then least(100, round((c.v ->> 'wear')::numeric))::int
      else least(100, round(100.0 * coalesce((c.v ->> 'age')::int, 0) /
      greatest(1, case when st ->> 'kind' = 'session'
        then case c.v ->> 'tyre' when 'S' then 8 when 'M' then 13 when 'H' then 18 when 'I' then 12 else 15 end
        else (case c.v ->> 'tyre' when 'S' then 0.3 when 'M' then 0.5 when 'H' then 0.72 when 'I' then 0.6 else 0.8 end) * coalesce((st ->> 'L')::int, 20) end)))::int end,
    case when c.v ->> 'tyre' is null then null when c.v ? 'wear' then greatest(0, floor((70 - (c.v ->> 'wear')::numeric) /
        case c.v ->> 'tyre' when 'S' then 2.7 when 'M' then 1.95 when 'H' then 1.4 when 'I' then 2.1 else 1.6 end))::int
      else greatest(0, floor(case when st ->> 'kind' = 'session'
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
    c.v ->> 'ers', round((c.v ->> 'bat')::numeric)::int, round((c.v ->> 'brk')::numeric)::int, coalesce((c.v ->> 'drs')::boolean, false),
    -- Orden de salir a pista que todavía no se cumplió (sale apenas pueda)
    (select x.value || jsonb_build_object('t', x.t_ms) from private.live_decisions x
      where x.sim_id = p_sim and x.driver_id = c.id and x.kind = 'go' and x.t_ms > coalesce((c.v ->> 'lastGoT')::int, -1)
      order by x.t_ms, x.id limit 1)
  from c order by c.id;
end $$;
revoke all on function public.live_my_cars(bigint) from public, anon;
grant execute on function public.live_my_cars(bigint) to authenticated;
