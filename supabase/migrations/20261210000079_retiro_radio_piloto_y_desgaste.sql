-- Órdenes nuevas en vivo: 'retire' (el jefe retira el auto: entra a boxes y abandona, DNF)
-- y 'pilot_radio' (el piloto manda una radio a su muro; la inserta pilot_radio, no live_decide).
-- Además, las piezas montadas se gastan más rápido por carrera (35 en vez de 20; sprint 12 en vez de 8):
-- duran unas 3 carreras y hay que fabricar repuestos para seguir sumando su efecto.
alter table private.live_decisions drop constraint if exists live_decisions_kind_check;
alter table private.live_decisions add constraint live_decisions_kind_check
  check (kind in ('box', 'cancel_box', 'pace', 'plan', 'auto', 'manual', 'go', 'ers', 'red', 'tow', 'let_pass', 'defend', 'radio', 'retire', 'pilot_radio'));

do $$
declare d text;
begin
  select pg_get_functiondef('public.live_decide(bigint,smallint,text,jsonb)'::regprocedure) into d;
  -- Tolerante a re-corridas: si 'retire' ya está en la lista de órdenes, no tocar nada
  if position($x$'tow', 'let_pass', 'defend', 'radio')$x$ in d) > 0 then
    d := replace(d, $x$'tow', 'let_pass', 'defend', 'radio')$x$, $x$'tow', 'let_pass', 'defend', 'radio', 'retire')$x$);
    if position($x$raise exception 'Modo de ERS inválido.'$x$ in d) = 0 then raise exception 'live_decide: no encontré el ancla ERS'; end if;
    d := replace(d, $x$raise exception 'Modo de ERS inválido.'; end if;$x$,
      $x$raise exception 'Modo de ERS inválido.'; end if;
    if p_kind = 'retire' and s.session not in ('carrera', 'sprint') then raise exception 'Retirar el auto es sólo en carrera o sprint.'; end if;$x$);
    execute d;
  end if;
end $$;

-- Radio del piloto: sólo su propia cuenta de piloto, sólo si corre en esta sesión
create or replace function public.pilot_radio(p_sim bigint, p_text text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare s public.race_sims; v_driver smallint; v_id bigint; v_text text;
begin
  if auth.uid() is null then raise exception 'Iniciá sesión.'; end if;
  if not private.flag('live_engine') then raise exception 'El motor en tiempo real está apagado.'; end if;
  if (select private.my_role()) <> 'piloto' then raise exception 'Sólo una cuenta de piloto puede mandar una radio.'; end if;
  select driver_id into v_driver from public.profiles where id = auth.uid();
  if v_driver is null then raise exception 'Tu cuenta de piloto no está vinculada.'; end if;
  select * into s from public.race_sims where id = p_sim;
  if s.id is null or not s.live then raise exception 'Esa sesión no se corre en tiempo real.'; end if;
  if s.status not in ('programada', 'en_vivo') or s.output_hash <> 'pendiente' then raise exception 'La sesión ya terminó.'; end if;
  if not exists (select 1 from jsonb_array_elements(s.input -> 'drivers') d where (d ->> 'id')::int = v_driver) then
    raise exception 'Tu piloto no corre esta sesión.';
  end if;
  v_text := trim(coalesce(p_text, ''));
  if length(v_text) = 0 or length(v_text) > 180 then raise exception 'La radio necesita un mensaje de hasta 180 caracteres.'; end if;
  insert into private.live_decisions (sim_id, t_ms, driver_id, kind, value, by_user, by_name)
  values (p_sim, greatest(0, floor(extract(epoch from (clock_timestamp() - s.starts_at)) * 1000)::integer), v_driver, 'pilot_radio',
          jsonb_build_object('text', v_text), auth.uid(), private.actor_name())
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.pilot_radio(bigint, text) from public, anon;
grant execute on function public.pilot_radio(bigint, text) to authenticated;

-- Desgaste de piezas por carrera: más rápido, para que se gasten y haya que fabricar repuestos
do $$
declare d text; d2 text;
begin
  select pg_get_functiondef('private.after_race_hooks(bigint)'::regprocedure) into d;
  -- Desgaste 20/8 -> 35/12, tolerante a formato y a corridas repetidas
  d2 := regexp_replace(d, 'then\s+20\s+else\s+8\s+end', 'then 35 else 12 end');
  if d2 <> d then
    execute d2;
  elsif position($x$then 35$x$ in d) = 0 then
    raise exception 'after_race_hooks: no encontré el desgaste por carrera (esperaba 20/8 o 35/12)';
  end if;
end $$;
