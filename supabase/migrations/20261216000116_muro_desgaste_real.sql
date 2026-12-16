-- Muro de boxes: desgaste y "vueltas antes del bajón" con el desgaste REAL de la goma (el que lleva el motor),
-- no con una cuenta por vueltas. Antes, en prácticas y qualy, usaba vida fija (blando 8, medio 13, duro 18): a las 19 vueltas
-- el duro figuraba 100 % gastado aunque llevara 16 %. Sin datos de desgaste (motores viejos) queda la cuenta por vueltas,
-- ahora con la duración del circuito (Panel → Circuitos) también en prácticas y qualy.
create or replace function public.live_my_cars(p_sim bigint)
 returns table(driver_id smallint, tyre text, age integer, wear_pct integer, laps_left integer, on_track boolean, lap_kind text, pits integer, manual boolean, box_pending boolean, pace text, is_out boolean, sets jsonb, ers text, battery integer, brakes integer, drs boolean, pending_go jsonb, sector_started_at bigint, laps_done integer, plan jsonb)
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare st jsonb; v_live boolean; v_tl jsonb; v_laps int;
begin
  if auth.uid() is null then return; end if;
  select s.live, s.input -> 'circuit' -> 'tyre_life', nullif(s.input -> 'circuit' ->> 'laps', '')::int into v_live, v_tl, v_laps from public.race_sims s where s.id = p_sim;
  if not coalesce(v_live, false) then return; end if;
  select l.state into st from private.live_state l where l.sim_id = p_sim;
  if st is null then return; end if;
  return query
  with c0 as (
    select (e.key)::smallint as id, e.value as v from jsonb_each(st -> 'cars') e
    where private.can_command(p_sim, (e.key)::smallint)
  ), c as (
    select c0.*,
      nullif(c0.v ->> 'wear', '')::numeric as wear,
      nullif(c0.v ->> 'wearRate', '')::numeric as rate,
      coalesce((c0.v ->> 'age')::int, 0) as tage,
      -- vueltas hasta el bajón a ritmo normal: duración del circuito × vueltas de la carrera
      greatest(1, coalesce(nullif(v_tl ->> (c0.v ->> 'tyre'), '')::numeric,
        case c0.v ->> 'tyre' when 'S' then 0.3 when 'M' then 0.5 when 'H' then 0.72 when 'I' then 0.6 else 0.8 end)
        * case when st ->> 'kind' = 'session' then coalesce(v_laps, 50) else coalesce((st ->> 'L')::int, v_laps, 20) end) as life
    from c0
  ), d as (
    select x.driver_id, x.kind, x.t_ms, x.id from private.live_decisions x where x.sim_id = p_sim
  )
  select c.id, c.v ->> 'tyre', c.tage,
    -- % gastado hasta el bajón (70 % de desgaste = 100)
    case when c.v ->> 'tyre' is null then null
         when c.wear is not null then least(100, round(c.wear * 100 / 70))::int
         else least(100, round(100.0 * c.tage / c.life))::int end,
    -- vueltas que le quedan antes del bajón, al ritmo que viene (o a ritmo normal si todavía no hay ritmo medido)
    case when c.v ->> 'tyre' is null then null
         when c.wear is not null then greatest(0, floor((70 - c.wear) / greatest(0.05, coalesce(c.rate, 70 / c.life))))::int
         else greatest(0, floor(c.life - c.tage))::int end,
    case when st ->> 'kind' = 'session' then c.v ->> 'where' = 'track' else not coalesce((c.v ->> 'out')::boolean, false) and not coalesce((c.v ->> 'done')::boolean, false) end,
    c.v ->> 'lapKind', coalesce((c.v ->> 'pits')::int, 0),
    coalesce((select x.kind = 'manual' from d x where x.driver_id = c.id and x.kind in ('manual', 'auto') order by x.id desc limit 1), false),
    (coalesce((c.v ->> 'boxAfterLap')::boolean, false)
     or coalesce((select x.kind = 'box' and x.t_ms > coalesce((c.v ->> 'usedBoxT')::int, (c.v ->> 'lastBoxT')::int, -1)
               from d x where x.driver_id = c.id and x.kind in ('box', 'cancel_box', 'auto') order by x.id desc limit 1), false)),
    coalesce(c.v ->> 'pace', 'normal'), coalesce((c.v ->> 'out')::boolean, false),
    c.v -> 'bag', -- juegos: n = nuevos que quedan, u = vueltas de cada usado, cap/took = cupo de nuevos de esta sesión
    c.v ->> 'ers', round((c.v ->> 'bat')::numeric)::int, round((c.v ->> 'brk')::numeric)::int, coalesce((c.v ->> 'drs')::boolean, false),
    -- Orden de salir a pista que todavía no se cumplió (sale apenas pueda)
    (select x.value || jsonb_build_object('t', x.t_ms) from private.live_decisions x
      where x.sim_id = p_sim and x.driver_id = c.id and x.kind = 'go' and x.t_ms > coalesce((c.v ->> 'lastGoT')::int, -1)
      order by x.t_ms, x.id limit 1),
    (nullif(c.v ->> 'tStart', '')::numeric)::bigint,
    coalesce((c.v ->> 'laps')::int, 0),
    (select x.value from private.live_decisions x where x.sim_id = p_sim and x.driver_id = c.id and x.kind = 'plan' order by x.id desc limit 1)
  from c order by c.id;
end $function$;
