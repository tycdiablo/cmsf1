-- Archivo generado por scripts/bundle-migrations.mjs — NO EDITAR A MANO.
-- Aplicar en Supabase → SQL Editor (como postgres) en este orden:
--   1) 20261210000078_chat_privado_y_defensa.sql
--   2) 20261210000079_retiro_radio_piloto_y_desgaste.sql
--   3) 20261210000080_cambiar_posiciones_admin.sql
--   4) 20261210000081_carruseles_y_cuenta_oficial.sql
--   5) 20261210000082_repuestos_y_reparaciones_sesiones.sql
--   6) 20261210000083_noticias_de_sesion.sql
--   7) 20261210000084_logo_cmsf1.sql
--   8) 20261210000085_news_kind_sesion.sql
--   9) 20261210000086_fotos_automaticas_noticias.sql
--   10) 20261210000087_muro_en_vivo_y_tick.sql
--   11) 20261210000088_valoraciones_ia.sql
-- Se puede pegar todo junto: son 11 migraciones independientes.
--
-- Generado: 2026-12-11T17:02:53.455Z
-- ─────────────────────────────────────────────────────────────
-- 20261210000078_chat_privado_y_defensa.sql
-- ─────────────────────────────────────────────────────────────
-- Chat privado de equipo dentro del chat de sesiones + órdenes en vivo 'defend' y 'radio'.
-- Chat: session_chat.team_id pasa a ser el CANAL (null = público de la sesión; un equipo = privado).
-- Antes guardaba el equipo del autor y el trigger lo pisaba: se normaliza lo existente a público.
create or replace function private.chat_team_member(p_team smallint)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and (
      p.team_id = p_team
      or exists (select 1 from public.season_entries e
                 join public.seasons s on s.id = e.season_id and s.status = 'activa'
                 where e.driver_id = p.driver_id and e.team_id = p_team)
    )
  )
$$;
revoke all on function private.chat_team_member(smallint) from public;
grant execute on function private.chat_team_member(smallint) to anon, authenticated;

update public.session_chat set team_id = null where team_id is not null;

create or replace function private.chat_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.user_id := auth.uid();
  new.user_name := private.actor_name();
  if new.team_id is not null and not ((select private.is_admin()) or (select private.chat_team_member(new.team_id))) then
    raise exception 'Ese canal es sólo para tu equipo.';
  end if;
  if not (select chat_enabled from public.settings limit 1) then raise exception 'El chat está desactivado.'; end if;
  if (select count(*) from public.session_chat where user_id = new.user_id and created_at > now() - interval '6 seconds') >= 4 then
    raise exception 'Despacio: esperá unos segundos antes de mandar otro mensaje.';
  end if;
  return new;
end $$;

drop policy if exists "lectura publica" on public.session_chat;
drop policy if exists "chat lectura por canal" on public.session_chat;
create policy "chat lectura por canal" on public.session_chat for select to anon, authenticated
  using (team_id is null or (select private.is_admin()) or (select private.chat_team_member(team_id)));
drop policy if exists "escribe con sesion" on public.session_chat;
drop policy if exists "chat escribe por canal" on public.session_chat;
create policy "chat escribe por canal" on public.session_chat for insert to authenticated
  with check (user_id = (select auth.uid())
              and (team_id is null or (select private.is_admin()) or (select private.chat_team_member(team_id))));
create index if not exists session_chat_canal_idx on public.session_chat (race_id, session, team_id, id desc);

-- Órdenes en vivo nuevas: 'defend' (defensa agresiva, sólo sesiones con features.defend_v2)
-- y 'radio' (mensaje rápido de radio de equipo, sólo con features.team_radios).
alter table private.live_decisions drop constraint if exists live_decisions_kind_check;
alter table private.live_decisions add constraint live_decisions_kind_check
  check (kind in ('box', 'cancel_box', 'pace', 'plan', 'auto', 'manual', 'go', 'ers', 'red', 'tow', 'let_pass', 'defend', 'radio', 'retire', 'pilot_radio'));

CREATE OR REPLACE FUNCTION public.live_decide(p_sim bigint, p_driver smallint, p_kind text, p_value jsonb DEFAULT NULL::jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.race_sims; v_id bigint; car jsonb; bag jsonb; t text; v_set text; n int; u int; fit_t text; fit_age int;
        mate smallint; cars jsonb; lm int; gpos int; mpos int; gt bigint; mt bigint; v_text text;
begin
  if auth.uid() is null then raise exception 'Iniciá sesión.'; end if;
  if not private.flag('live_engine') then raise exception 'El motor en tiempo real está apagado.'; end if;
  select * into s from public.race_sims where id = p_sim;
  if s.id is null or not s.live then raise exception 'Esa sesión no se corre en tiempo real.'; end if;
  if s.status not in ('programada', 'en_vivo') or s.output_hash <> 'pendiente' then raise exception 'La sesión ya terminó.'; end if;
  if p_kind not in ('box', 'cancel_box', 'pace', 'plan', 'auto', 'manual', 'go', 'ers', 'tow', 'let_pass', 'defend', 'radio') then raise exception 'Orden desconocida.'; end if;
  if p_kind in ('box', 'go') and p_value is not null and coalesce(p_value ->> 'tyre', '') not in ('', 'S', 'M', 'H', 'I', 'W') then raise exception 'Compuesto inválido.'; end if;
  if p_kind = 'go' and coalesce(p_value ->> 'kind', 'push') not in ('push', 'long') then raise exception 'Tipo de tanda inválido.'; end if;
  if p_kind in ('box', 'go') and p_value is not null and coalesce(p_value ->> 'set', '') not in ('', 'new', 'used', 'keep') then raise exception 'Juego de neumáticos inválido.'; end if;
  if p_kind = 'box' and p_value ->> 'set' = 'keep' then raise exception 'En boxes hay que cambiar el juego.'; end if;
  if p_kind = 'pace' and coalesce(p_value #>> '{}', '') not in ('push', 'normal', 'conserve') then raise exception 'Ritmo inválido.'; end if;
  if p_kind = 'ers' and coalesce(p_value #>> '{}', '') not in ('recharge', 'balanced', 'attack') then raise exception 'Modo de ERS inválido.'; end if;
  if not private.can_command(p_sim, p_driver) then raise exception 'Sólo el jefe de ese equipo puede darle órdenes a ese piloto.'; end if;

  -- Radio de equipo: mensaje breve, sin efecto de ritmo (eso sigue siendo pace/box/defend)
  if p_kind = 'radio' then
    if not coalesce((s.input -> 'features' ->> 'team_radios')::boolean, false) then raise exception 'Esta sesión no admite radios de equipo.'; end if;
    v_text := trim(coalesce(p_value ->> 'text', ''));
    if length(v_text) = 0 or length(v_text) > 180 then raise exception 'La radio necesita un mensaje de hasta 180 caracteres.'; end if;
  end if;

  -- Órdenes de equipo
  if p_kind in ('tow', 'let_pass', 'defend') then
    if p_kind = 'defend' then
      if not coalesce((s.input -> 'features' ->> 'defend_v2')::boolean, false) then raise exception 'Esta sesión no admite la orden de defender.'; end if;
    elsif not coalesce((s.input -> 'features' ->> 'team_orders')::boolean, false) then raise exception 'Esta sesión no admite órdenes de equipo.';
    end if;
    if p_kind = 'tow' and s.session in ('carrera', 'sprint') then raise exception 'El rebufo se pide en prácticas y clasificación. En carrera usá «Dejá pasar a tu compañero».'; end if;
    if p_kind in ('let_pass', 'defend') and s.session not in ('carrera', 'sprint') then raise exception 'Defender y dejar pasar al compañero es sólo en carrera.'; end if;
    mate := nullif(p_value ->> 'for', '')::smallint;
    if mate is null and p_kind in ('let_pass', 'defend') then raise exception 'Elegí a qué compañero apunta la orden.'; end if;
    if mate is not null then
      if mate = p_driver then raise exception 'Tiene que ser el otro piloto de tu equipo.'; end if;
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
;

-- ─────────────────────────────────────────────────────────────
-- 20261210000079_retiro_radio_piloto_y_desgaste.sql
-- ─────────────────────────────────────────────────────────────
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
;

-- ─────────────────────────────────────────────────────────────
-- 20261210000080_cambiar_posiciones_admin.sql
-- ─────────────────────────────────────────────────────────────
-- Admin: cambiar las posiciones finales de una carrera/sprint ya corrida.
-- Reordena sólo a los clasificados (status 'fin') y recalcula sus puntos según la escala de la temporada
-- (incluido el punto de vuelta rápida en carrera si corresponde). No toca abandonos ni el dinero ya pagado:
-- los premios de team_finances quedan como están (la plata de carrera ya se acreditó al terminar).
create or replace function public.admin_set_race_order(p_race smallint, p_session text, p_order jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.seasons; v_season smallint; ids smallint[];
begin
  if not (select private.is_admin()) then raise exception 'Sólo un admin puede cambiar las posiciones de una carrera.'; end if;
  if p_session not in ('carrera', 'sprint') then raise exception 'Las posiciones se cambian en la carrera o el sprint.'; end if;
  select season_id into v_season from public.races where id = p_race;
  if v_season is null then raise exception 'Esa carrera no existe.'; end if;
  select * into s from public.seasons where id = v_season;

  select array_agg(driver_id order by position) into ids
  from public.race_results
  where race_id = p_race and session = p_session::public.session_kind and status = 'fin' and position is not null;
  if ids is null then raise exception 'Esta carrera no tiene posiciones cargadas para reordenar.'; end if;
  if coalesce(jsonb_typeof(p_order), '') <> 'array' or jsonb_array_length(p_order) <> cardinality(ids) then
    raise exception 'El nuevo orden tiene que incluir a todos los pilotos clasificados, ni más ni menos.';
  end if;
  if exists (select 1 from jsonb_array_elements_text(p_order) x where x !~ '^[0-9]+$') then
    raise exception 'El nuevo orden tiene pilotos inválidos.';
  end if;
  if (select count(distinct (x::text)::int) from jsonb_array_elements_text(p_order) x) <> cardinality(ids)
     or exists (select 1 from unnest(ids) id where not exists (select 1 from jsonb_array_elements_text(p_order) x where (x::text)::int = id)) then
    raise exception 'El nuevo orden no coincide con los pilotos clasificados.';
  end if;

  perform 1 from public.race_results
  where race_id = p_race and session = p_session::public.session_kind and status = 'fin' for update;

  with o as (
    select (value::text)::smallint as driver_id, ord::smallint as pos
    from jsonb_array_elements(p_order) with ordinality as t(value, ord)
  )
  update public.race_results rr
  set position = o.pos,
      points = coalesce((case when p_session = 'sprint' then s.points_sprint else s.points_race end)[o.pos], 0)
             + (case when p_session = 'carrera' and s.fastest_lap_point and rr.fastest_lap and o.pos <= 10 then 1 else 0 end)
  from o
  where rr.race_id = p_race and rr.session = p_session::public.session_kind
    and rr.driver_id = o.driver_id and rr.status = 'fin';
end $$;
revoke all on function public.admin_set_race_order(smallint, text, jsonb) from public, anon;
grant execute on function public.admin_set_race_order(smallint, text, jsonb) to authenticated;
;

-- ─────────────────────────────────────────────────────────────
-- 20261210000081_carruseles_y_cuenta_oficial.sql
-- ─────────────────────────────────────────────────────────────
-- Comunidad: carruseles (varios archivos por posteo) y cuenta oficial de la organización.
-- media_paths guarda todas las rutas (jsonb array de texto); media_path/media_kind quedan como el primero,
-- así todo lo que ya lee un solo archivo sigue funcionando igual.
alter table public.social_posts add column if not exists media_paths jsonb;
alter table public.social_posts drop constraint if exists social_posts_media_paths_check;
alter table public.social_posts add constraint social_posts_media_paths_check
  check (media_paths is null or (jsonb_typeof(media_paths) = 'array' and jsonb_array_length(media_paths) between 1 and 10));

-- Equipo “organización”: no corre en la liga (active=false, sin season_entries) pero publica como CM'S F1.
insert into public.teams (slug, name, full_name, color_primary, color_secondary, active, history)
values ('cmsf1', 'CM''S F1', 'CM''S F1 (organización)', '#E10600', '#15151E', false,
        'Cuenta oficial de la organización. Avisos, comunicados y contenido de la liga.')
on conflict (slug) do nothing;
;

-- ─────────────────────────────────────────────────────────────
-- 20261210000082_repuestos_y_reparaciones_sesiones.sql
-- ─────────────────────────────────────────────────────────────
-- Reparaciones: también en prácticas y clasificación, y con repuesto del depósito no se paga el daño.
--  · make_repair_reports: ahora corre en cualquier sesión de la temporada (no sólo carrera/sprint) y cada
--    ítem que corresponde a una pieza fabricable lleva 'part' (pieza del catálogo) y 'part_cost' (su costo).
--  · review_repair: al aprobar, un ítem marcado 'spare' consume una unidad en stock de esa pieza
--    (la montada dañada pasa a 'gastada' y la de stock a 'montada') y queda en $0; si no hay stock, se cobra.
--  · after_race_hooks: el desgaste de piezas también corre tras prácticas/qualy (menos por sesión),
--    y la valoración dinámica sigue siendo sólo de carrera/sprint.

create or replace function private.make_repair_reports(p_sim bigint) returns int
language plpgsql security definer set search_path to '' as $$
declare s record; e record; d smallint; t smallint; why text; k text; items jsonb; pu text; adv text; n int := 0;
begin
  select rs.id, rs.race_id, rs.session::text as session, ra.season_id, se.hidden into s
  from public.race_sims rs join public.races ra on ra.id = rs.race_id join public.seasons se on se.id = ra.season_id where rs.id = p_sim;
  if s.id is null or s.hidden or s.session not in ('carrera', 'sprint', 'practica1', 'practica2', 'practica3', 'practica4', 'practica5', 'clasificacion', 'clasificacion_sprint') then return 0; end if;
  for e in select * from private.race_events ev where ev.sim_id = p_sim and ev.kind in ('dnf', 'crash', 'collision', 'incident') order by ev.seq loop
    if e.kind = 'incident' and e.text not ilike '%pinchazo%' then continue; end if;
    foreach d in array coalesce(e.drivers, '{}') loop
      -- En un toque sólo se repara el auto del que lo provocó (el primero) y el otro si queda dañado (segundo, mitad)
      select team_id into t from public.season_entries where season_id = s.season_id and driver_id = d;
      if t is null then continue; end if;
      items := '[]'; pu := null; adv := null;
      if e.kind = 'crash' then
        k := 'accidente'; why := 'Accidente: el auto quedó destruido contra las barreras.';
        items := jsonb_build_array(
          jsonb_build_object('label', 'Alerón delantero', 'cost', private.repair_price('alerón delantero'), 'part', 'alerón delantero', 'part_cost', private.repair_price('alerón delantero')),
          jsonb_build_object('label', 'Piso', 'cost', private.repair_price('piso'), 'part', 'piso', 'part_cost', private.repair_price('piso')),
          jsonb_build_object('label', 'Suspensión delantera', 'cost', private.repair_price('suspensión delantera'), 'part', 'suspensión delantera', 'part_cost', private.repair_price('suspensión delantera')),
          jsonb_build_object('label', 'Chasis (revisión y reparación)', 'cost', 600000));
        adv := 'Revisar la consistencia del piloto en la simulación y el setup.';
      elsif e.kind = 'collision' then
        if d <> e.drivers[1] and e.text not ilike '%toque%' then continue; end if;
        k := 'toque'; why := e.text;
        items := jsonb_build_array(jsonb_build_object('label', 'Alerón delantero', 'cost', case when d = e.drivers[1] then private.repair_price('alerón delantero') else private.repair_price('alerón delantero') / 2 end, 'part', 'alerón delantero', 'part_cost', private.repair_price('alerón delantero')));
      elsif e.kind = 'incident' then
        if d <> e.drivers[1] then continue; end if;
        k := 'pinchazo'; why := e.text;
        items := jsonb_build_array(jsonb_build_object('label', 'Piso y suspensión (golpe al pinchar)', 'cost', 300000));
        adv := 'Parar antes: con la goma pasada de vida aumenta el riesgo de pinchazo.';
      else -- dnf: falla mecánica
        if e.text ilike '%motor%' and e.text not ilike '%MGU%' then
          k := 'motor'; pu := 'motor de combustión';
          items := jsonb_build_array(jsonb_build_object('label', 'Motor de combustión nuevo (unidad de potencia)', 'cost', private.repair_price('motor de combustión'), 'pu', pu));
          adv := 'Mejorar "motor y caja" (fiabilidad) en I+D.';
        elsif e.text ilike '%MGU-K%' then
          k := 'mgu-k'; pu := 'ERS (MGU-K)';
          items := jsonb_build_array(jsonb_build_object('label', 'MGU-K nuevo (unidad de potencia)', 'cost', private.repair_price('ERS (MGU-K)'), 'pu', pu));
          adv := 'Mejorar la fiabilidad del ERS.';
        elsif e.text ilike '%caja de cambios%' then
          k := 'caja'; items := jsonb_build_array(jsonb_build_object('label', 'Caja de cambios', 'cost', private.repair_price('motor y caja'), 'part', 'motor y caja', 'part_cost', private.repair_price('motor y caja')));
          adv := 'Mejorar "motor y caja" (fiabilidad) en I+D.';
        elsif e.text ilike '%frenos%' then
          k := 'frenos'; items := jsonb_build_array(jsonb_build_object('label', 'Frenos (discos, pastillas y hidráulica)', 'cost', private.repair_price('hidráulica y frenos'), 'part', 'hidráulica y frenos', 'part_cost', private.repair_price('hidráulica y frenos')));
          adv := 'Mejorar "hidráulica y frenos" en I+D y cuidar los frenos (no ir todo el tiempo en Atacar).';
        elsif e.text ilike '%hidráulica%' then
          k := 'hidraulica'; items := jsonb_build_array(jsonb_build_object('label', 'Sistema hidráulico', 'cost', private.repair_price('hidráulica y frenos'), 'part', 'hidráulica y frenos', 'part_cost', private.repair_price('hidráulica y frenos')));
          adv := 'Mejorar "hidráulica y frenos" en I+D.';
        elsif e.text ilike '%suspensión%' then
          k := 'suspension'; items := jsonb_build_array(jsonb_build_object('label', 'Suspensión', 'cost', private.repair_price('suspensión delantera'), 'part', 'suspensión delantera', 'part_cost', private.repair_price('suspensión delantera')));
          adv := 'Mejorar las suspensiones (chasis) en I+D.';
        elsif e.text ilike '%pincha%' then
          k := 'pinchazo'; items := jsonb_build_array(jsonb_build_object('label', 'Piso y suspensión (golpe al pinchar)', 'cost', 400000));
          adv := 'Parar antes: con la goma pasada de vida aumenta el riesgo de pinchazo.';
        else
          k := 'otra'; items := jsonb_build_array(jsonb_build_object('label', 'Revisión general', 'cost', 300000));
        end if;
        why := e.text;
      end if;
      insert into public.repair_reports (season_id, race_id, sim_id, team_id, driver_id, lap, kind, cause, items, total, pu_part, advice)
      values (s.season_id, s.race_id, p_sim, t, d, e.lap, k, why, items,
              (select coalesce(sum((x ->> 'cost')::bigint), 0) from jsonb_array_elements(items) x), pu, adv)
      on conflict (sim_id, driver_id, kind, lap) do nothing;
      if found then n := n + 1; end if;
    end loop;
  end loop;
  return n;
end $$;
revoke all on function private.make_repair_reports(bigint) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.after_race_hooks(p_sim bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s record; n int; r record; delta numeric; recent numeric; t record; why text; old_r int; new_r int;
begin
  select rs.id, rs.race_id, rs.session::text as session, ra.season_id, se.hidden, se.source into s
  from public.race_sims rs join public.races ra on ra.id = rs.race_id join public.seasons se on se.id = ra.season_id
  where rs.id = p_sim;
  if s.id is null or s.hidden or s.source <> 'cmsf1' then return; end if;

  perform private.make_repair_reports(p_sim);

  if private.flag('parts') then
    update public.part_units set condition = greatest(0, condition - case when s.session = 'carrera' then 35 when s.session = 'sprint' then 12 else 5 end)
    where season_id = s.season_id and status = 'montada';
    -- Choques: cada accidente de un piloto del equipo rompe 40 puntos más de las piezas montadas
    for t in
      select e.team_id, count(*) as crashes
      from (select unnest(ev.drivers) as driver_id from private.race_events ev where ev.sim_id = p_sim and ev.kind = 'crash') c
      join public.season_entries e on e.season_id = s.season_id and e.driver_id = c.driver_id
      group by e.team_id
    loop
      update public.part_units set condition = greatest(0, condition - 40 * t.crashes)
      where season_id = s.season_id and team_id = t.team_id and status = 'montada';
    end loop;
    update public.part_units set status = 'gastada' where season_id = s.season_id and status = 'montada' and condition <= 0;
    for t in select distinct pu.team_id from public.part_units pu where pu.season_id = s.season_id loop
      perform private.recompute_car(s.season_id, t.team_id);
    end loop;
  end if;

  if private.flag('dynamic_rating') and s.session in ('carrera', 'sprint') then
    select count(*) into n from public.race_results where race_id = s.race_id and session::text = s.session;
    for r in
      select rr.driver_id, rr.position as pos, rr.status::text as st, rr.fastest_lap, d.rating, rr.grid, rr.time_text,
             row_number() over (order by d.rating desc, d.id) as exp_pos
      from public.race_results rr join public.drivers d on d.id = rr.driver_id
      where rr.race_id = s.race_id and rr.session::text = s.session
    loop
      if exists (select 1 from public.driver_rating_log l where l.driver_id = r.driver_id and l.race_id = s.race_id and l.session = s.session) then continue; end if;
      if r.st = 'dns' then continue; end if;
      if r.st <> 'fin' then
        if coalesce(r.time_text, '') ilike '%accidente%' then delta := -2; why := 'Abandono por accidente';
        else delta := 0; why := 'Abandono por falla del auto (no resta)'; end if;
      else
        delta := (r.exp_pos - r.pos)::numeric / greatest(n, 1) * 1.5
               + (coalesce(r.grid, r.pos) - r.pos)::numeric / greatest(n, 1) * 3;
        if r.pos <= 3 then delta := delta + 0.5; end if;
        if r.pos = 1 then delta := delta + 0.5; end if;
        if r.fastest_lap then delta := delta + 0.5; end if;
        why := format('P%s (largó P%s, esperado P%s)', r.pos, coalesce(r.grid, r.pos), r.exp_pos);
      end if;
      if s.session = 'sprint' then delta := delta / 2; end if;
      delta := round(least(2, greatest(-2, delta)));
      select coalesce(sum(x.delta), 0) into recent
      from (select l.delta from public.driver_rating_log l where l.driver_id = r.driver_id order by l.at desc, l.id desc limit 2) x;
      if delta < 0 then delta := least(0, greatest(delta, -5 - recent));
      elsif delta > 0 then delta := greatest(0, least(delta, 5 - recent)); end if;
      old_r := r.rating;
      new_r := greatest(1, least(100, old_r + delta::int));
      insert into public.driver_rating_log (driver_id, race_id, session, delta, old_value, new_value, reason)
      values (r.driver_id, s.race_id, s.session, (new_r - old_r), old_r, new_r, why);
      if new_r <> old_r then update public.drivers set rating = new_r where id = r.driver_id; end if;
    end loop;
  end if;
end $function$;

create or replace function public.review_repair(p_id bigint, p_status text, p_items jsonb default null, p_note text default null, p_charge bigint default null)
returns void language plpgsql security definer set search_path to '' as $$
declare r public.repair_reports; v_items jsonb; v_pu text;
        v_new jsonb; it jsonb; v_unit bigint; v_any boolean := false;
begin
  if not private.is_admin() then raise exception 'Sólo admins'; end if;
  if p_status not in ('pendiente', 'aprobado', 'descartado') then raise exception 'Estado inválido.'; end if;
  select * into r from public.repair_reports where id = p_id for update;
  if r.id is null then raise exception 'No existe ese informe.'; end if;
  if r.status = 'aprobado' and p_status <> 'aprobado' then raise exception 'Ya está aprobado: si hay que corregirlo, hacé un ajuste aparte.'; end if;
  v_items := coalesce(p_items, r.items);
  if jsonb_typeof(v_items) <> 'array' then raise exception 'Piezas inválidas.'; end if;
  if exists (select 1 from jsonb_array_elements(v_items) x where coalesce(trim(x ->> 'label'), '') = '' or (x ->> 'cost') is null or (x ->> 'cost')::numeric < 0) then
    raise exception 'Cada pieza necesita nombre y un monto (0 o más).';
  end if;
  -- Repuestos del depósito: al aprobar, el ítem marcado 'spare' consume una unidad en stock de esa pieza
  -- (la montada dañada pasa a 'gastada') y queda en $0; si no hay stock, cobra su costo original.
  if p_status = 'aprobado' and r.status <> 'aprobado' then
    v_new := '[]';
    for it in select * from jsonb_array_elements(v_items) loop
      if coalesce(it ->> 'spare', 'false') = 'true' and coalesce(it ->> 'part', '') <> '' then
        select u.id into v_unit from public.part_units u join public.rd_catalog c on c.id = u.catalog_id
        where u.season_id = r.season_id and u.team_id = r.team_id and u.status = 'stock' and lower(c.part) = lower(it ->> 'part')
        order by u.id limit 1 for update of u;
        if v_unit is not null then
          update public.part_units set status = 'gastada'
          where season_id = r.season_id and team_id = r.team_id and status = 'montada'
            and catalog_id in (select id from public.rd_catalog where lower(part) = lower(it ->> 'part'));
          update public.part_units set status = 'montada' where id = v_unit;
          it := jsonb_set(it, '{cost}', '0'::jsonb);
          v_any := true;
        else
          it := jsonb_set(it, '{cost}', to_jsonb(coalesce((it ->> 'part_cost')::numeric, (it ->> 'cost')::numeric)));
        end if;
      end if;
      v_new := v_new || jsonb_build_array(it);
    end loop;
    v_items := v_new;
    if v_any then perform private.recompute_car(r.season_id, r.team_id); end if;
  end if;
  v_pu := (select x ->> 'pu' from jsonb_array_elements(v_items) x where x ? 'pu' and coalesce(x ->> 'pu', '') <> '' limit 1);
  update public.repair_reports set items = v_items,
         total = (select coalesce(sum(round((x ->> 'cost')::numeric)), 0) from jsonb_array_elements(v_items) x)::bigint,
         pu_part = v_pu, status = p_status, admin_note = nullif(trim(coalesce(p_note, '')), ''),
         charge_id = coalesce(p_charge, charge_id),
         reviewed_by_name = case when p_status = 'pendiente' then reviewed_by_name else private.actor_name() end,
         reviewed_at = case when p_status = 'pendiente' then reviewed_at else now() end
  where id = p_id;
  -- Unidad de potencia gastada (sólo al aprobar, una vez)
  if p_status = 'aprobado' and r.status <> 'aprobado' and v_pu is not null then
    insert into public.team_finances (season_id, team_id) values (r.season_id, r.team_id) on conflict do nothing;
    update public.team_finances
       set pu_used = coalesce(pu_used, '{}'::jsonb) || jsonb_build_object(v_pu, coalesce((pu_used ->> v_pu)::int, 0) + 1), updated_at = now()
     where season_id = r.season_id and team_id = r.team_id;
  end if;
end $$;
revoke all on function public.review_repair(bigint, text, jsonb, text, bigint) from public, anon;
grant execute on function public.review_repair(bigint, text, jsonb, text, bigint) to authenticated;
;

-- ─────────────────────────────────────────────────────────────
-- 20261210000083_noticias_de_sesion.sql
-- ─────────────────────────────────────────────────────────────
-- Noticias automáticas de cada sesión (prácticas, clasificación y sprint), pendientes de aprobación.
-- Al terminar una sesión en vivo se le pide la nota a generate-news (kind 'sesion'), que la deja
-- 'pendiente' en Noticias. Se puede apagar con el interruptor session_news en Panel → Funciones.
insert into public.feature_flags (key, label, description, enabled)
values ('session_news', 'Noticias de cada sesión',
        'Al terminar cada práctica, clasificación o sprint en vivo se arma sola una nota de la sesión (queda pendiente de aprobación en Noticias). La crónica de la carrera ya se armaba aparte.',
        true)
on conflict (key) do nothing;

alter table public.news add column if not exists sim_id bigint references public.race_sims(id) on delete set null;
create unique index if not exists news_sim_unique on public.news (sim_id) where sim_id is not null;

create or replace function private.request_session_news(p_sim bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare v_secret text;
begin
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cmsf1_cron_secret';
  if v_secret is null then return; end if;
  perform net.http_post(
    url := 'https://ksbhhczhjxorextqynjc.supabase.co/functions/v1/generate-news',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body := jsonb_build_object('sim_id', p_sim, 'kind', 'sesion'),
    timeout_milliseconds := 120000
  );
end $$;

create or replace function private.session_news_hook()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if private.flag('session_news') then perform private.request_session_news(new.id); end if;
  return new;
end $$;

drop trigger if exists race_sims_session_news on public.race_sims;
create trigger race_sims_session_news
after update of status on public.race_sims
for each row when (old.status is distinct from 'terminada' and new.status = 'terminada' and new.session <> 'carrera' and new.live)
execute function private.session_news_hook();
;

-- ─────────────────────────────────────────────────────────────
-- 20261210000084_logo_cmsf1.sql
-- ─────────────────────────────────────────────────────────────
-- Foto de perfil de la cuenta oficial en Comunidad (archivo estático del sitio: web/public/brand/).
update public.teams set logo_url = '/brand/cmsf1-avatar.png' where slug = 'cmsf1';
;

-- ─────────────────────────────────────────────────────────────
-- 20261210000085_news_kind_sesion.sql
-- ─────────────────────────────────────────────────────────────
-- El tipo de nota 'sesion' (resumen automático de prácticas/qualy/sprint) entra en el check de news.kind.
alter table public.news drop constraint if exists news_kind_check;
alter table public.news add constraint news_kind_check
  check (kind in ('manual', 'cronica', 'figura', 'estrategia', 'previa', 'auge', 'silly', 'sesion'));
;

-- ─────────────────────────────────────────────────────────────
-- 20261210000086_fotos_automaticas_noticias.sql
-- ─────────────────────────────────────────────────────────────
-- Interruptor para la foto automática de las notas generadas (livery del equipo como referencia).
insert into public.feature_flags (key, label, description, enabled)
values ('news_images', 'Fotos automáticas en noticias',
        'Al armar una nota de sesión o crónica, se genera una foto del auto del equipo protagonista usando su livery cargada como referencia y se pone como imagen de la nota. Si falla, la nota sale sin foto como hasta ahora.',
        true)
on conflict (key) do nothing;
;

-- ─────────────────────────────────────────────────────────────
-- 20261210000087_muro_en_vivo_y_tick.sql
-- ─────────────────────────────────────────────────────────────
-- Muro de boxes en vivo: estado fiel entre ticks + tick más seguido.
-- live_my_cars suma: sector_started_at/laps_done (posición relativa para el rebufo), plan vigente
-- (estrategia en vivo) y box_pending honesto: mientras el auto viene cumpliendo la orden de boxes
-- (boxAfterLap en sesiones) el botón sigue mostrando la parada pendiente en vez de liberarse.
drop function if exists public.live_my_cars(bigint);
create or replace function public.live_my_cars(p_sim bigint)
returns table (driver_id smallint, tyre text, age integer, wear_pct integer, laps_left integer, on_track boolean, lap_kind text,
               pits integer, manual boolean, box_pending boolean, pace text, is_out boolean, sets jsonb, ers text, battery integer, brakes integer, drs boolean, pending_go jsonb,
               sector_started_at bigint, laps_done integer, plan jsonb)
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
end $$;
revoke all on function public.live_my_cars(bigint) from public, anon;
grant execute on function public.live_my_cars(bigint) to authenticated;

-- 'defend' sin compañero obligatorio: defiende contra el que venga atrás (el motor ya lo soporta con for=null)
do $$
declare d text;
begin
  d := pg_get_functiondef('public.live_decide(bigint,smallint,text,jsonb)'::regprocedure);
  if position($x$mate is null and p_kind in ('let_pass', 'defend')$x$ in d) > 0 then
    d := replace(d, $x$mate is null and p_kind in ('let_pass', 'defend')$x$, $x$mate is null and p_kind = 'let_pass'$x$);
    execute d;
  end if;
end $$;

-- El reloj en vivo corre más seguido: las órdenes se procesan antes (la ventana de seguridad sigue en live-tick)
select cron.schedule('cmsf1-live-tick', '3 seconds', 'select private.live_kick()');
;

-- ─────────────────────────────────────────────────────────────
-- 20261210000088_valoraciones_ia.sql
-- ─────────────────────────────────────────────────────────────
-- Valoraciones dinámicas nuevas: la IA propone los deltas tras cada carrera/sprint y un admin los aprueba.
-- Reemplaza la métrica de "posición esperada" (castigaba al que remitaba si se esperaba que anduviera adelante).
-- Métrica de respaldo (si la IA está apagada): remontada desde la grilla + duelo con el compañero +
-- podio/victoria/vuelta rápida; abandono por accidente propio resta, por falla mecánica no.
-- Topes: ±2 por carrera y ±5 en tres carreras seguidas (igual que antes).

insert into public.feature_flags (key, label, description, enabled)
values ('ai_ratings', 'Valoraciones por IA tras cada carrera',
        'Al terminar cada carrera o sprint, la IA propone cuánto sube o baja la valoración de cada piloto (según remontada, duelo con el compañero, podio y abandonos). La propuesta queda pendiente en Panel → Valoraciones y recién al aprobarla un admin se aplican. Si está apagado, se aplica la fórmula automática de siempre.',
        true)
on conflict (key) do nothing;

create table if not exists public.rating_proposals (
  id            bigint generated always as identity primary key,
  season_id     smallint references public.seasons(id) on delete set null,
  race_id       smallint references public.races(id) on delete set null,
  session       text not null,
  sim_id        bigint references public.race_sims(id) on delete set null,
  proposals     jsonb not null default '[]',
  ai_model      text,
  status        text not null default 'pendiente' check (status in ('pendiente', 'aprobada', 'rechazada')),
  created_by_name text,
  reviewed_by_name text,
  created_at    timestamptz not null default now(),
  reviewed_at   timestamptz
);
create index rating_proposals_sim_idx on public.rating_proposals (sim_id, created_at desc);
alter table public.rating_proposals enable row level security;
drop policy if exists "valoraciones: admin lee" on public.rating_proposals;
create policy "valoraciones: admin lee" on public.rating_proposals for select to authenticated
  using ((select private.is_admin()));
drop policy if exists "valoraciones: admin resuelve" on public.rating_proposals;
create policy "valoraciones: admin resuelve" on public.rating_proposals for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create or replace function private.request_rating_proposal(p_sim bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare v_secret text;
begin
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cmsf1_cron_secret';
  if v_secret is null then return; end if;
  perform net.http_post(
    url := 'https://ksbhhczhjxorextqynjc.supabase.co/functions/v1/ai-assist',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body := jsonb_build_object('sim_id', p_sim, 'kind', 'race_ratings'),
    timeout_milliseconds := 120000
  );
end $$;

create or replace function public.review_rating_proposal(p_id bigint, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare p record; it jsonb; v_delta int; v_recent numeric; old_r int; new_r int;
begin
  if not (select private.is_admin()) then raise exception 'Sólo un admin puede aprobar valoraciones.'; end if;
  if p_status not in ('aprobada', 'rechazada') then raise exception 'Estado inválido: aprobada o rechazada.'; end if;
  select * into p from public.rating_proposals where id = p_id for update;
  if p.id is null then raise exception 'No existe esa propuesta.'; end if;
  if p.status <> 'pendiente' then raise exception 'Esta propuesta ya fue revisada.'; end if;
  if p_status = 'aprobada' then
    for it in select * from jsonb_array_elements(p.proposals) loop
      if coalesce(it ->> 'driver_id', '') !~ '^[0-9]+$' then continue; end if;
      select rating into old_r from public.drivers where id = (it ->> 'driver_id')::smallint for update;
      if old_r is null then continue; end if;
      v_delta := least(2, greatest(-2, round(coalesce((it ->> 'delta')::numeric, 0))::int));
      select coalesce(sum(x.delta), 0) into v_recent
      from (select l.delta from public.driver_rating_log l where l.driver_id = (it ->> 'driver_id')::smallint order by l.at desc, l.id desc limit 2) x;
      if v_delta < 0 then v_delta := least(0, greatest(v_delta, -5 - v_recent::int));
      elsif v_delta > 0 then v_delta := least(v_delta, 5 - v_recent::int); end if;
      new_r := greatest(1, least(100, old_r + v_delta));
      insert into public.driver_rating_log (driver_id, race_id, session, delta, old_value, new_value, reason)
      values ((it ->> 'driver_id')::smallint, p.race_id, p.session, new_r - old_r, old_r, new_r, 'IA: ' || coalesce(nullif(trim(it ->> 'reason'), ''), 'Propuesta de valoración'));
      if new_r <> old_r then update public.drivers set rating = new_r where id = (it ->> 'driver_id')::smallint; end if;
    end loop;
  end if;
  update public.rating_proposals set status = p_status, reviewed_by_name = private.actor_name(), reviewed_at = now() where id = p_id;
end $$;
revoke all on function public.review_rating_proposal(bigint, text) from public, anon;
grant execute on function public.review_rating_proposal(bigint, text) to authenticated;

CREATE OR REPLACE FUNCTION private.after_race_hooks(p_sim bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s record; n int; r record; delta numeric; recent numeric; t record; why text; old_r int; new_r int; v_mate smallint;
begin
  select rs.id, rs.race_id, rs.session::text as session, ra.season_id, se.hidden, se.source into s
  from public.race_sims rs join public.races ra on ra.id = rs.race_id join public.seasons se on se.id = ra.season_id
  where rs.id = p_sim;
  if s.id is null or s.hidden or s.source <> 'cmsf1' then return; end if;

  perform private.make_repair_reports(p_sim);

  if private.flag('parts') then
    update public.part_units set condition = greatest(0, condition - case when s.session = 'carrera' then 35 when s.session = 'sprint' then 12 else 5 end)
    where season_id = s.season_id and status = 'montada';
    -- Choques: cada accidente de un piloto del equipo rompe 40 puntos más de las piezas montadas
    for t in
      select e.team_id, count(*) as crashes
      from (select unnest(ev.drivers) as driver_id from private.race_events ev where ev.sim_id = p_sim and ev.kind = 'crash') c
      join public.season_entries e on e.season_id = s.season_id and e.driver_id = c.driver_id
      group by e.team_id
    loop
      update public.part_units set condition = greatest(0, condition - 40 * t.crashes)
      where season_id = s.season_id and team_id = t.team_id and status = 'montada';
    end loop;
    update public.part_units set status = 'gastada' where season_id = s.season_id and status = 'montada' and condition <= 0;
    for t in select distinct pu.team_id from public.part_units pu where pu.season_id = s.season_id loop
      perform private.recompute_car(s.season_id, t.team_id);
    end loop;
  end if;

  if private.flag('dynamic_rating') and s.session in ('carrera', 'sprint') then
    if private.flag('ai_ratings') then
      -- La IA propone los deltas y un admin los aprueba en Panel → Valoraciones (nada se aplica solo)
      perform private.request_rating_proposal(p_sim);
    else
      select count(*) into n from public.race_results where race_id = s.race_id and session::text = s.session;
      for r in
        select rr.driver_id, rr.position as pos, rr.status::text as st, rr.fastest_lap, d.rating, rr.grid, rr.time_text, rr.team_id
        from public.race_results rr join public.drivers d on d.id = rr.driver_id
        where rr.race_id = s.race_id and rr.session::text = s.session
      loop
        if exists (select 1 from public.driver_rating_log l where l.driver_id = r.driver_id and l.race_id = s.race_id and l.session = s.session) then continue; end if;
        if r.st = 'dns' then continue; end if;
        if r.st <> 'fin' then
          if coalesce(r.time_text, '') ilike '%accidente%' then delta := -2; why := 'Abandono por accidente';
          else delta := 0; why := 'Abandono por falla del auto (no resta)'; end if;
        else
          select min(rr2.position) into v_mate from public.race_results rr2
          where rr2.race_id = s.race_id and rr2.session::text = s.session and rr2.team_id = r.team_id and rr2.driver_id <> r.driver_id and rr2.status = 'fin';
          delta := round((coalesce(r.grid, r.pos) - r.pos)::numeric * 0.30
                       + (coalesce(v_mate, r.pos) - r.pos)::numeric * 0.35
                       + (case when r.pos <= 3 then 0.5 else 0 end)
                       + (case when r.pos = 1 then 0.5 else 0 end)
                       + (case when r.fastest_lap then 0.5 else 0 end));
          why := format('P%s (largó P%s)%s', r.pos, coalesce(r.grid, r.pos), case when v_mate is not null then format(', compañero P%s', v_mate) else '' end);
        end if;
        if s.session = 'sprint' then delta := delta / 2; end if;
        delta := round(least(2, greatest(-2, delta)));
        select coalesce(sum(x.delta), 0) into recent
        from (select l.delta from public.driver_rating_log l where l.driver_id = r.driver_id order by l.at desc, l.id desc limit 2) x;
        if delta < 0 then delta := least(0, greatest(delta, -5 - recent));
        elsif delta > 0 then delta := greatest(0, least(delta, 5 - recent)); end if;
        old_r := r.rating;
        new_r := greatest(1, least(100, old_r + delta::int));
        insert into public.driver_rating_log (driver_id, race_id, session, delta, old_value, new_value, reason)
        values (r.driver_id, s.race_id, s.session, (new_r - old_r), old_r, new_r, why);
        if new_r <> old_r then update public.drivers set rating = new_r where id = r.driver_id; end if;
      end loop;
    end if;
  end if;
end $function$;
