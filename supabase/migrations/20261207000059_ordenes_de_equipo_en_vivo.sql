-- Órdenes de equipo en vivo (sólo en sesiones creadas con input.features.team_orders):
--  · 'tow' (prácticas y clasificación): {"for": id_del_compañero} le da rebufo; {"for": null} deja de dárselo.
--  · 'let_pass' (carrera y sprint): {"for": id_del_compañero} el de adelante lo deja pasar. Sólo si van uno
--    detrás del otro (sin autos en el medio) y a menos de 2 segundos en la última vuelta cerrada.
alter table private.live_decisions drop constraint if exists live_decisions_kind_check;
alter table private.live_decisions add constraint live_decisions_kind_check
  check (kind in ('box', 'cancel_box', 'pace', 'plan', 'auto', 'manual', 'go', 'ers', 'red', 'tow', 'let_pass'));

CREATE OR REPLACE FUNCTION public.live_decide(p_sim bigint, p_driver smallint, p_kind text, p_value jsonb DEFAULT NULL::jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.race_sims; v_id bigint; car jsonb; bag jsonb; t text; v_set text; n int; u int; fit_t text; fit_age int;
        mate smallint; cars jsonb; lm int; gpos int; mpos int; gt bigint; mt bigint;
begin
  if auth.uid() is null then raise exception 'Iniciá sesión.'; end if;
  if not private.flag('live_engine') then raise exception 'El motor en tiempo real está apagado.'; end if;
  select * into s from public.race_sims where id = p_sim;
  if s.id is null or not s.live then raise exception 'Esa sesión no se corre en tiempo real.'; end if;
  if s.status not in ('programada', 'en_vivo') or s.output_hash <> 'pendiente' then raise exception 'La sesión ya terminó.'; end if;
  if p_kind not in ('box', 'cancel_box', 'pace', 'plan', 'auto', 'manual', 'go', 'ers', 'tow', 'let_pass') then raise exception 'Orden desconocida.'; end if;
  if p_kind in ('box', 'go') and p_value is not null and coalesce(p_value ->> 'tyre', '') not in ('', 'S', 'M', 'H', 'I', 'W') then raise exception 'Compuesto inválido.'; end if;
  if p_kind = 'go' and coalesce(p_value ->> 'kind', 'push') not in ('push', 'long') then raise exception 'Tipo de tanda inválido.'; end if;
  if p_kind in ('box', 'go') and p_value is not null and coalesce(p_value ->> 'set', '') not in ('', 'new', 'used', 'keep') then raise exception 'Juego de neumáticos inválido.'; end if;
  if p_kind = 'box' and p_value ->> 'set' = 'keep' then raise exception 'En boxes hay que cambiar el juego.'; end if;
  if p_kind = 'pace' and coalesce(p_value #>> '{}', '') not in ('push', 'normal', 'conserve') then raise exception 'Ritmo inválido.'; end if;
  if p_kind = 'ers' and coalesce(p_value #>> '{}', '') not in ('recharge', 'balanced', 'attack') then raise exception 'Modo de ERS inválido.'; end if;
  if not private.can_command(p_sim, p_driver) then raise exception 'Sólo el jefe de ese equipo puede darle órdenes a ese piloto.'; end if;

  -- Órdenes de equipo
  if p_kind in ('tow', 'let_pass') then
    if not coalesce((s.input -> 'features' ->> 'team_orders')::boolean, false) then raise exception 'Esta sesión no admite órdenes de equipo.'; end if;
    if p_kind = 'tow' and s.session in ('carrera', 'sprint') then raise exception 'El rebufo se pide en prácticas y clasificación. En carrera usá «Dejá pasar a tu compañero».'; end if;
    if p_kind = 'let_pass' and s.session not in ('carrera', 'sprint') then raise exception 'Dejar pasar al compañero es sólo en carrera.'; end if;
    mate := nullif(p_value ->> 'for', '')::smallint;
    if mate is null and p_kind = 'let_pass' then raise exception 'Elegí a qué compañero dejar pasar.'; end if;
    if mate is not null then
      if mate = p_driver then raise exception 'Tiene que ser el compañero de equipo.'; end if;
      if not exists (select 1 from jsonb_array_elements(s.input -> 'drivers') a, jsonb_array_elements(s.input -> 'drivers') b
                     where (a ->> 'id')::int = p_driver and (b ->> 'id')::int = mate and a ->> 'team_id' = b ->> 'team_id') then
        raise exception 'Sólo se puede con el compañero de equipo.';
      end if;
    end if;
    select l.state -> 'cars' into cars from private.live_state l where l.sim_id = p_sim;
    if cars is null then raise exception 'Esperá a que arranque la sesión.'; end if;
    if p_kind = 'let_pass' then
      if coalesce((cars -> p_driver::text ->> 'out')::boolean, false) or coalesce((cars -> mate::text ->> 'out')::boolean, false)
         or coalesce((cars -> p_driver::text ->> 'done')::boolean, false) or coalesce((cars -> mate::text ->> 'done')::boolean, false) then
        raise exception 'Los dos tienen que seguir en carrera.';
      end if;
      select max(lap) into lm from private.race_laps where sim_id = p_sim and driver_id = mate and pos is not null;
      select pos, total_ms into gpos, gt from private.race_laps where sim_id = p_sim and driver_id = p_driver and lap = lm;
      select pos, total_ms into mpos, mt from private.race_laps where sim_id = p_sim and driver_id = mate and lap = lm;
      if gpos is null or mpos is null then raise exception 'Todavía no hay referencia: esperá a que crucen la meta.'; end if;
      if mpos < gpos then raise exception 'Tu compañero ya va adelante.'; end if;
      if mpos <> gpos + 1 then raise exception 'Tienen que ir uno detrás del otro, sin autos en el medio (ahora van P% y P%).', gpos, mpos; end if;
      if mt - gt > 2000 then raise exception 'Tu compañero está a % s: tiene que estar a menos de 2 segundos.', to_char((mt - gt) / 1000.0, 'FM990.0'); end if;
    end if;
  end if;

  t := p_value ->> 'tyre'; v_set := coalesce(p_value ->> 'set', '');
  if p_kind in ('box', 'go') and t is not null and v_set <> 'keep' then
    select l.state -> 'cars' -> p_driver::text into car from private.live_state l where l.sim_id = p_sim;
    if car is null and s.input ? 'tyre_sets' then raise exception 'Esperá a que arranque la sesión para dar órdenes de boxes o de salida.'; end if;
    bag := car -> 'bag';
    if bag is not null then
      n := coalesce((bag -> 'n' ->> t)::int, 0);
      u := coalesce(jsonb_array_length(bag -> 'u' -> t), 0);
      fit_t := car ->> 'tyre'; fit_age := coalesce((car ->> 'age')::int, 0);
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
end $function$;
