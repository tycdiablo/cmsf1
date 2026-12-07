-- Neumáticos: sólo el límite del fin de semana (sin cupo por sesión). Si el jefe pide un compuesto del que no le
-- quedan juegos, la orden se rechaza con un mensaje claro (no se cambia sola por otro compuesto).
-- El muro de boxes muestra la última orden pendiente de cada piloto (así todos los paneles ven lo mismo).
update public.settings set tyre_new_limits = '{}'::jsonb;
alter table public.settings alter column tyre_new_limits set default '{}'::jsonb;

create or replace function private.tyre_name(p text) returns text language sql immutable set search_path = '' as $$
  select case p when 'S' then 'blandos' when 'M' then 'medios' when 'H' then 'duros' when 'I' then 'intermedios' when 'W' then 'de lluvia' else p end
$$;

create or replace function public.live_decide(p_sim bigint, p_driver smallint, p_kind text, p_value jsonb default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare s public.race_sims; v_id bigint; car jsonb; bag jsonb; t text; v_set text; n int; u int; fit_t text; fit_age int;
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

  -- ¿Le quedan juegos de ese compuesto? (sólo si el fin de semana tiene juegos limitados)
  t := p_value ->> 'tyre'; v_set := coalesce(p_value ->> 'set', '');
  if p_kind in ('box', 'go') and t is not null and v_set <> 'keep' then
    select l.state -> 'cars' -> p_driver::text into car from private.live_state l where l.sim_id = p_sim;
    bag := car -> 'bag';
    if bag is not null then
      n := coalesce((bag -> 'n' ->> t)::int, 0);
      u := coalesce(jsonb_array_length(bag -> 'u' -> t), 0);
      fit_t := car ->> 'tyre'; fit_age := coalesce((car ->> 'age')::int, 0);
      -- En prácticas/qualy el juego puesto vuelve a la bolsa al salir de nuevo: cuenta como disponible
      if s.session not in ('carrera', 'sprint') and fit_t = t then
        if fit_age <= 0 then n := n + 1; else u := u + 1; end if;
      end if;
      if n + u = 0 then raise exception 'No te quedan juegos de % para usar este fin de semana.', private.tyre_name(t); end if;
      if v_set = 'new' and n = 0 then raise exception 'No te quedan juegos NUEVOS de %: elegí uno usado (te quedan %).', private.tyre_name(t), u; end if;
      if v_set = 'used' and u = 0 then raise exception 'No tenés juegos USADOS de %: elegí uno nuevo (te quedan %).', private.tyre_name(t), n; end if;
    end if;
  end if;

  insert into private.live_decisions (sim_id, t_ms, driver_id, kind, value, by_user, by_name)
  values (p_sim, greatest(0, floor(extract(epoch from (clock_timestamp() - s.starts_at)) * 1000)::integer), p_driver, p_kind, p_value,
          auth.uid(), private.actor_name())
  returning id into v_id;
  return v_id;
end $$;

drop function if exists public.live_my_cars(bigint);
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
    c.v ->> 'ers', round((c.v ->> 'bat')::numeric)::int, round((c.v ->> 'brk')::numeric)::int, coalesce((c.v ->> 'drs')::boolean, false),
    -- Orden de salir a pista que todavía no se cumplió (sale apenas pueda)
    (select x.value || jsonb_build_object('t', x.t_ms) from private.live_decisions x
      where x.sim_id = p_sim and x.driver_id = c.id and x.kind = 'go' and x.t_ms > coalesce((c.v ->> 'lastGoT')::int, -1)
      order by x.t_ms, x.id limit 1)
  from c order by c.id;
end $$;
revoke all on function public.live_my_cars(bigint) from public, anon;
grant execute on function public.live_my_cars(bigint) to authenticated;
