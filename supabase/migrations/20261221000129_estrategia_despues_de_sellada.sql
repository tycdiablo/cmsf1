-- Cambiar las paradas con la carrera (o la sprint) ya armada: el neumático de largada queda fijo, pero el jefe puede decir
-- en qué vueltas para el automático y con qué goma, desde que se arma y durante la carrera. Usa la orden 'plan' del motor.

-- Plan con el que quedó armado cada auto (lo guarda live-tick antes de largar; privado: cada jefe ve sólo los suyos)
create table if not exists private.sim_plans (
  sim_id bigint not null references public.race_sims(id) on delete cascade,
  driver_id smallint not null references public.drivers(id) on delete cascade,
  tyre text not null,
  stints jsonb not null,
  primary key (sim_id, driver_id)
);
alter table private.sim_plans enable row level security;

create or replace function public.live_plans_pending() returns table(sim_id bigint)
language sql stable security definer set search_path = '' as $$
  select s.id from public.race_sims s
  where s.live and s.status = 'programada' and s.session::text in ('carrera', 'sprint') and s.output_hash = 'pendiente'
    and not exists (select 1 from private.sim_plans p where p.sim_id = s.id)
$$;

create or replace function public.live_save_plans(p_sim bigint, p_plans jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into private.sim_plans (sim_id, driver_id, tyre, stints)
  select p_sim, (x ->> 'driver_id')::smallint, x ->> 'tyre', x -> 'stints' from jsonb_array_elements(p_plans) x
  on conflict (sim_id, driver_id) do nothing
$$;
revoke all on function public.live_plans_pending() from public, anon, authenticated;
revoke all on function public.live_save_plans(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.live_plans_pending() to service_role;
grant execute on function public.live_save_plans(bigint, jsonb) to service_role;

-- Plan vigente de los autos del equipo de quien mira. source: orden (lo cambió ya armada) | jefe | ia
create or replace function public.my_race_plan(p_sim bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.race_sims; st jsonb; hid jsonb; r record; car jsonb; ord jsonb; aut bigint; man boolean; cus jsonb; sp record;
        v_stints jsonb; v_src text; v_tyre text; res jsonb := '[]'; k int; prev int; t text; tset text; upto int; x jsonb;
begin
  if auth.uid() is null then return res; end if;
  select * into s from public.race_sims where id = p_sim;
  if s.id is null or not s.live or s.session::text not in ('carrera', 'sprint') or s.status not in ('programada', 'en_vivo') or s.output_hash <> 'pendiente' then return res; end if;
  select l.state into st from private.live_state l where l.sim_id = p_sim;
  select h.hidden into hid from private.race_sim_secrets h where h.sim_id = p_sim;
  for r in select (d ->> 'id')::smallint as id, d ->> 'name' as name from jsonb_array_elements(s.input -> 'drivers') d
           where private.can_command(p_sim, (d ->> 'id')::smallint) order by 1 loop
    car := st -> 'cars' -> r.id::text;
    select coalesce(max(d.id), 0) into aut from private.live_decisions d where d.sim_id = p_sim and d.driver_id = r.id and d.kind = 'auto';
    ord := null;
    select d.value -> 'stints' into ord from private.live_decisions d
      where d.sim_id = p_sim and d.driver_id = r.id and d.kind = 'plan' and d.id > aut order by d.id desc limit 1;
    man := coalesce((select d.kind = 'manual' from private.live_decisions d
      where d.sim_id = p_sim and d.driver_id = r.id and d.kind in ('manual', 'auto') order by d.id desc limit 1), false);
    select c into cus from jsonb_array_elements(coalesce(hid -> 'custom_strategies', '[]')) c where (c ->> 'driver_id')::int = r.id limit 1;
    select p.tyre, p.stints into sp from private.sim_plans p where p.sim_id = p_sim and p.driver_id = r.id;
    v_tyre := coalesce(car ->> 'tyre', sp.tyre, cus ->> 'start');
    v_src := case when ord is not null then 'orden' when cus is not null then 'jefe' else 'ia' end;
    v_stints := coalesce(ord, car -> 'plan', sp.stints);
    if v_stints is null and cus is not null then
      v_stints := '[]'; prev := 0; t := cus ->> 'start'; tset := cus ->> 'start_set';
      for x in select * from jsonb_array_elements(coalesce(cus -> 'stops', '[]')) loop
        upto := least(s.laps_total - 1, greatest(prev + 1, round(s.laps_total * (x ->> 'pct')::numeric)::int));
        v_stints := v_stints || jsonb_build_array(jsonb_build_object('tyre', t, 'until', upto, 'set', coalesce(tset, 'new')));
        t := x ->> 'tyre'; tset := x ->> 'set'; prev := upto;
      end loop;
      v_stints := v_stints || jsonb_build_array(jsonb_build_object('tyre', t, 'until', s.laps_total, 'set', coalesce(tset, 'new')));
    end if;
    res := res || jsonb_build_array(jsonb_build_object('driver_id', r.id, 'name', r.name, 'laps', s.laps_total, 'started', car is not null,
      'laps_done', coalesce((car ->> 'laps')::int, 0), 'stint', coalesce((car ->> 'stint')::int, 0),
      'over', coalesce((car ->> 'out')::boolean, false) or coalesce((car ->> 'done')::boolean, false),
      'tyre', v_tyre, 'manual', man, 'source', v_src, 'stints', v_stints, 'bag', car -> 'bag'));
  end loop;
  return res;
end $$;
revoke all on function public.my_race_plan(bigint) from public, anon;
grant execute on function public.my_race_plan(bigint) to authenticated;

-- Cambia las paradas que faltan. p_stops: [{lap, tyre, set}]. Lo ya corrido (y el neumático puesto) no se toca.
-- p_auto: si el piloto está en «Lo decido yo», lo pasa a automático (si no, no para solo).
create or replace function public.update_race_plan(p_sim bigint, p_driver smallint, p_stops jsonb, p_auto boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare cur jsonb; x jsonb; stints jsonb := '[]'; i int; k int; n int := 0; last int; t text; tset text; v_lap int; v_total int;
begin
  if not private.can_command(p_sim, p_driver) then raise exception 'Sólo el jefe de ese equipo puede cambiar la estrategia de ese piloto.'; end if;
  select e into cur from jsonb_array_elements(public.my_race_plan(p_sim)) e where (e ->> 'driver_id')::int = p_driver;
  if cur is null then raise exception 'La carrera no está armada o ya terminó.'; end if;
  if (cur ->> 'over')::boolean then raise exception 'Ese piloto ya terminó su carrera.'; end if;
  if jsonb_typeof(coalesce(p_stops, '[]')) <> 'array' then raise exception 'Paradas inválidas.'; end if;
  v_total := (cur ->> 'laps')::int; k := (cur ->> 'stint')::int; last := (cur ->> 'laps_done')::int;
  -- Tramos ya corridos, tal cual
  for i in 0 .. k - 1 loop stints := stints || jsonb_build_array(coalesce(cur -> 'stints' -> i, jsonb_build_object('tyre', cur ->> 'tyre', 'until', last))); end loop;
  t := coalesce(cur ->> 'tyre', 'M'); tset := 'new';
  for x in select * from jsonb_array_elements(coalesce(p_stops, '[]')) loop
    n := n + 1;
    if n > 3 then raise exception 'Máximo 3 paradas.'; end if;
    if coalesce(x ->> 'tyre', '') not in ('S', 'M', 'H') then raise exception 'Neumático inválido en la parada %.', n; end if;
    if coalesce(x ->> 'set', 'new') not in ('new', 'used') then raise exception 'Juego inválido en la parada %.', n; end if;
    v_lap := (x ->> 'lap')::int;
    if v_lap is null or v_lap <= last or v_lap >= v_total then
      raise exception 'La parada % tiene que ser entre la vuelta % y la %.', n, last + 1, v_total - 1;
    end if;
    stints := stints || jsonb_build_array(jsonb_build_object('tyre', t, 'until', v_lap, 'set', tset));
    t := x ->> 'tyre'; tset := coalesce(x ->> 'set', 'new'); last := v_lap;
  end loop;
  stints := stints || jsonb_build_array(jsonb_build_object('tyre', t, 'until', v_total, 'set', tset));
  if p_auto and (cur ->> 'manual')::boolean then perform public.live_decide(p_sim, p_driver, 'auto', null); end if;
  perform public.live_decide(p_sim, p_driver, 'plan', jsonb_build_object('stints', stints));
end $$;
revoke all on function public.update_race_plan(bigint, smallint, jsonb, boolean) from public, anon;
grant execute on function public.update_race_plan(bigint, smallint, jsonb, boolean) to authenticated;
