-- Boxes: "Cancelar parada" avisa si ya es tarde y una segunda parada seguida pide confirmación (motor: box_v2).
-- live_decide queda igual salvo el bloque nuevo; sólo vale para las sesiones armadas con box_v2.
create or replace function private.box_guard(s public.race_sims, p_driver smallint, p_kind text, p_value jsonb) returns void
language plpgsql stable security definer set search_path to '' as $$
declare car jsonb; pit jsonb; now_ms numeric; last_kind text; last_t bigint;
begin
  if p_kind not in ('box', 'cancel_box') or s.session::text not in ('carrera', 'sprint')
     or not coalesce((s.input -> 'features' ->> 'box_v2')::boolean, false) then return; end if;
  select l.state -> 'cars' -> p_driver::text into car from private.live_state l where l.sim_id = s.id;
  if car is null then return; end if;
  pit := case when jsonb_typeof(car -> 'pitThisLap') = 'object' then car -> 'pitThisLap' end;
  now_ms := extract(epoch from (clock_timestamp() - s.starts_at)) * 1000;
  if p_kind = 'cancel_box' then
    select d.kind, d.t_ms into last_kind, last_t from private.live_decisions d
      where d.sim_id = s.id and d.driver_id = p_driver and d.kind in ('box', 'cancel_box', 'auto') order by d.id desc limit 1;
    if last_kind is distinct from 'box' then raise exception 'No hay ninguna parada pedida para cancelar.'; end if;
    if last_t <= coalesce((car ->> 'usedBoxT')::bigint, -1) then raise exception 'Ya hizo esa parada: no se puede cancelar.'; end if;
    if pit is not null and now_ms >= (car ->> 'tEnd')::numeric - coalesce((pit ->> 'extra')::numeric, 0) then
      raise exception 'Ya entró a boxes: no se puede cancelar (la transmisión va 13 segundos atrasada).';
    end if;
  elsif pit is null and not coalesce((p_value ->> 'again')::boolean, false) and not coalesce((car ->> 'limp')::boolean, false)
        and car ->> 'lastPitLap' is not null and (car ->> 'laps')::int - (car ->> 'lastPitLap')::int <= 1 then
    raise exception 'Acaba de parar en la vuelta %: para otra parada hay que confirmarla.', car ->> 'lastPitLap';
  end if;
end $$;
revoke all on function private.box_guard(public.race_sims, smallint, text, jsonb) from public, anon, authenticated;

do $$
declare d text; a text := '  insert into private.live_decisions (sim_id, t_ms, driver_id, kind, value, by_user, by_name)';
begin
  d := pg_get_functiondef('public.live_decide(bigint, smallint, text, jsonb)'::regprocedure);
  if position('private.box_guard' in d) = 0 then
    if position(a in d) = 0 then raise exception 'live_decide cambió: revisar a mano'; end if;
    execute replace(d, a, '  perform private.box_guard(s, p_driver, p_kind, p_value);' || chr(10) || a);
  end if;
end $$;
