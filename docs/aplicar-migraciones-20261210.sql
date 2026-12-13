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
--   12) 20261210000089_data_circuitos.sql
--   13) 20261211000090_valoraciones_sin_companero.sql
--   14) 20261211000091_descalificar_piloto_admin.sql
--   15) 20261211000092_comunidad_edicion_y_cuentas_piloto.sql
--   16) 20261211000093_noticia_jeddah_polemica.sql
--   17) 20261211000094_valoraciones_arabia.sql
--   18) 20261212000095_duracion_neumaticos_por_circuito.sql
--   19) 20261212000096_suzuka_trazado_nuevo.sql
--   20) 20261212000097_comunidad_admin_de_su_equipo.sql
--   21) 20261212000098_trazados_sepang_indianapolis.sql
-- Se puede pegar todo junto: son 21 migraciones independientes.
--
-- Generado: 2026-12-13T00:58:56.329Z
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
;

-- ─────────────────────────────────────────────────────────────
-- 20261210000089_data_circuitos.sql
-- ─────────────────────────────────────────────────────────────
-- Data real de circuitos: largos, vueltas, tipo, dificultad de sobrepaso, vuelta base
-- promedio de carrera, curvas con nombre, zonas DRS y pérdida en boxes.
-- Los trazados SVG salen de los layouts de referencia del repo (web/src/lib/trackLayouts.js)
-- sólo si el circuito todavía no tiene SVG cargado. La vuelta base es el promedio de
-- carrera estimado (pole + tránsito de carrera), para que los tiempos del motor ronden ahí.

update public.circuits set length_km = 5.412, laps = 57, kind = 'mixto', overtaking = 65, base_lap_s = 93, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.34, "hasta": 0.43}, {"desde": 0.62, "hasta": 0.71}]'::jsonb, pit_loss_s = 20, corners = '["la curva 1 (Michael Schumacher)", "la curva 2", "la curva 3", "la curva 4", "la curva 6", "la curva 8", "la curva 10", "la curva 11", "la curva 13", "la última curva"]'::jsonb, layout_path = coalesce(layout_path, 'M476 641C399.7 637.7 289.2 636.3 218 634C146.8 631.7 78.5 628.7 49 627C19.5 625.3 42.5 625.7 41 624C39.5 622.3 39.8 619.3 40 617C40.2 614.7 41 612.2 42 610C43 607.8 39.5 610.8 46 604C52.5 597.2 74.5 576.3 81 569C87.5 561.7 84.5 563.3 85 560C85.5 556.7 87.5 560.8 84 549C80.5 537.2 67.5 501.5 64 489C60.5 476.5 63 478.7 63 474C63 469.3 51 529.5 64 461C77 392.5 127.5 131.7 141 63C154.5 -5.7 143.2 52.5 145 49C146.8 45.5 149.2 43.5 152 42C154.8 40.5 158.8 40.2 162 40C165.2 39.8 167.7 40 171 41C174.3 42 178.5 43.8 182 46C185.5 48.2 188.8 51 192 54C195.2 57 197.8 60 201 64C204.2 68 203.3 67.7 211 78C218.7 88.3 234.3 111.5 247 126C259.7 140.5 278.8 157 287 165C295.2 173 292.3 171.2 296 174C299.7 176.8 300.3 177.8 309 182C317.7 186.2 340 195.2 348 199C356 202.8 354.5 202.5 357 205C359.5 207.5 361.2 211 363 214C364.8 217 367 219.2 368 223C369 226.8 370 227.3 369 237C368 246.7 363.2 271.7 362 281C360.8 290.3 361.5 289 362 293C362.5 297 363.7 301.3 365 305C366.3 308.7 367.3 311.3 370 315C372.7 318.7 360.5 310.2 381 327C401.5 343.8 473 399.8 493 416C513 432.2 499.3 420.7 501 424C502.7 427.3 503.7 432.7 503 436C502.3 439.3 500 442.2 497 444C494 445.8 490.2 446.7 485 447C479.8 447.3 490.2 449.7 466 446C441.8 442.3 374.3 430.5 340 425C305.7 419.5 276 415.3 260 413C244 410.7 249 411 244 411C239 411 234.2 412.2 230 413C225.8 413.8 222.7 414.3 219 416C215.3 417.7 215 415.8 208 423C201 430.2 182.5 452.2 177 459C171.5 465.8 175.2 462.2 175 464C174.8 465.8 174.8 468.5 176 470C177.2 471.5 164.7 470.3 182 473C199.3 475.7 252.8 483.3 280 486C307.2 488.7 314.5 487.3 345 489C375.5 490.7 422.8 494.2 463 496C503.2 497.8 546.8 498.5 586 500C625.2 501.5 676.3 504.5 698 505C719.7 505.5 711.2 504.5 716 503C720.8 501.5 724.2 499.2 727 496C729.8 492.8 731.5 488.5 733 484C734.5 479.5 735.7 474.3 736 469C736.3 463.7 735.8 458.2 735 452C734.2 445.8 733.3 438.8 731 432C728.7 425.2 724.7 417.5 721 411C717.3 404.5 714 398.8 709 393C704 387.2 696.8 380.5 691 376C685.2 371.5 685.3 371 674 366C662.7 361 635 351.2 623 346C611 340.8 607.7 338.5 602 335C596.3 331.5 593 329 589 325C585 321 581.5 316 578 311C574.5 306 570.7 301.5 568 295C565.3 288.5 563 279.8 562 272C561 264.2 561.3 255 562 248C562.7 241 563.5 237 566 230C568.5 223 570 220.3 577 206C584 191.7 601.3 156.5 608 144C614.7 131.5 613.7 134.8 617 131C620.3 127.2 624.5 123.7 628 121C631.5 118.3 634.3 117.2 638 115C641.7 112.8 646.3 109.2 650 108C653.7 106.8 656.7 107 660 108C663.3 109 666.7 111.2 670 114C673.3 116.8 676.3 120.7 680 125C683.7 129.3 646.2 59.2 692 140C737.8 220.8 910.3 530.2 955 610C999.7 689.8 959.2 615.3 960 619C960.8 622.7 961 628.8 960 632C959 635.2 962.3 633.5 954 638C945.7 642.5 920.2 655.2 910 659C899.8 662.8 901.5 660.8 893 661C884.5 661.2 895.2 661.2 859 660C822.8 658.8 739.8 657.2 676 654C612.2 650.8 552.3 644.3 476 641Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 701') where slug = 'sakhir';
update public.circuits set length_km = 6.174, laps = 50, kind = 'velocidad', overtaking = 60, base_lap_s = 90, layout_path = coalesce(layout_path, 'M748 91C718.7 101 634.2 129.7 611 138C587.8 146.3 609.5 140.2 609 141C608.5 141.8 607.5 140.8 608 143C608.5 145.2 611.5 151.7 612 154C612.5 156.3 611.3 156.2 611 157C610.7 157.8 610.7 158.3 610 159C609.3 159.7 608.2 160.5 607 161C605.8 161.5 605.3 162.2 603 162C600.7 161.8 598.8 161.5 593 160C587.2 158.5 572.8 154.3 568 153C563.2 151.7 565.8 152.2 564 152C562.2 151.8 561.3 151.5 557 152C552.7 152.5 551.5 152.8 538 155C524.5 157.2 488.5 163.2 476 165C463.5 166.8 465.8 165.5 463 166C460.2 166.5 460.3 165.8 459 168C457.7 170.2 456.2 176.3 455 179C453.8 181.7 453.2 182.5 452 184C450.8 185.5 450 186.3 448 188C446 189.7 442.8 192.5 440 194C437.2 195.5 434.3 196.5 431 197C427.7 197.5 423.2 197.2 420 197C416.8 196.8 414.2 196.5 412 196C409.8 195.5 409.7 195.7 407 194C404.3 192.3 398.8 187.8 396 186C393.2 184.2 392.2 183.7 390 183C387.8 182.3 385.8 182 383 182C380.2 182 377.5 182.2 373 183C368.5 183.8 360 185.7 356 187C352 188.3 350.7 189.8 349 191C347.3 192.2 347.3 192.2 346 194C344.7 195.8 342.2 200.2 341 202C339.8 203.8 339.8 204 339 205C338.2 206 337.8 207.2 336 208C334.2 208.8 334.7 209.8 328 210C321.3 210.2 302.5 209.3 296 209C289.5 208.7 291.7 209.3 289 208C286.3 206.7 282.2 203 280 201C277.8 199 277.5 199 276 196C274.5 193 272.2 185.8 271 183C269.8 180.2 270.5 180.3 269 179C267.5 177.7 265.5 176.2 262 175C258.5 173.8 252.2 172.8 248 172C243.8 171.2 241.7 171.2 237 170C232.3 168.8 224.5 166.5 220 165C215.5 163.5 214.3 162 210 161C205.7 160 198.7 159.5 194 159C189.3 158.5 186 158.2 182 158C178 157.8 180.3 157.7 170 158C159.7 158.3 139.2 159 120 160C100.8 161 66.5 163.2 55 164C43.5 164.8 52.5 164.2 51 165C49.5 165.8 47.3 167.5 46 169C44.7 170.5 44 172 43 174C42 176 40.3 178.7 40 181C39.7 183.3 40.3 186 41 188C41.7 190 43 191.3 44 193C45 194.7 45.2 196.5 47 198C48.8 199.5 52 201 55 202C58 203 61.7 203.7 65 204C68.3 204.3 72 204.3 75 204C78 203.7 78.5 204.2 83 202C87.5 199.8 97.3 193.8 102 191C106.7 188.2 107.3 186.8 111 185C114.7 183.2 120.3 181.2 124 180C127.7 178.8 129.5 178.5 133 178C136.5 177.5 141.5 177.2 145 177C148.5 176.8 150.8 176.8 154 177C157.2 177.2 160.5 177.2 164 178C167.5 178.8 171.5 180.7 175 182C178.5 183.3 181.5 184.3 185 186C188.5 187.7 192.3 190.2 196 192C199.7 193.8 203.2 195.8 207 197C210.8 198.2 215.7 198.7 219 199C222.3 199.3 224.7 199 227 199C229.3 199 231.2 198.7 233 199C234.8 199.3 236.5 200.2 238 201C239.5 201.8 240.8 202.5 242 204C243.2 205.5 244 207.2 245 210C246 212.8 246.3 217.8 248 221C249.7 224.2 252.8 227 255 229C257.2 231 259.2 232.2 261 233C262.8 233.8 263.3 233.5 266 234C268.7 234.5 273.2 235.5 277 236C280.8 236.5 285.7 236.8 289 237C292.3 237.2 294.2 237.2 297 237C299.8 236.8 302.8 236.5 306 236C309.2 235.5 312.3 235 316 234C319.7 233 322.3 232.3 328 230C333.7 227.7 343.5 222.8 350 220C356.5 217.2 361.8 214.8 367 213C372.2 211.2 376.5 209.8 381 209C385.5 208.2 389.7 208.2 394 208C398.3 207.8 403.7 207.8 407 208C410.3 208.2 410 208.8 414 209C418 209.2 427.5 209.2 431 209C434.5 208.8 433 208.3 435 208C437 207.7 439.5 207.8 443 207C446.5 206.2 452.3 204.3 456 203C459.7 201.7 462 200.7 465 199C468 197.3 470.2 195.5 474 193C477.8 190.5 483.8 186.5 488 184C492.2 181.5 495.3 179.7 499 178C502.7 176.3 505.3 175.5 510 174C514.7 172.5 522.2 170 527 169C531.8 168 534.7 168.3 539 168C543.3 167.7 548.5 167 553 167C557.5 167 561.8 167.7 566 168C570.2 168.3 573.3 168.3 578 169C582.7 169.7 590.5 171.3 594 172C597.5 172.7 597.3 172.5 599 173C600.7 173.5 602.3 174.7 604 175C605.7 175.3 607.5 175.3 609 175C610.5 174.7 611.5 173.8 613 173C614.5 172.2 616.5 171.2 618 170C619.5 168.8 620.2 168 622 166C623.8 164 627 160.2 629 158C631 155.8 632 154.5 634 153C636 151.5 635.3 150.7 641 149C646.7 147.3 662.3 144 668 143C673.7 142 672.5 142.5 675 143C677.5 143.5 679.8 144.5 683 146C686.2 147.5 686 148 694 152C702 156 723 166.2 731 170C739 173.8 738 173.7 742 175C746 176.3 751.3 177.2 755 178C758.7 178.8 761.2 179.7 764 180C766.8 180.3 767.5 180.2 772 180C776.5 179.8 784.7 180 791 179C797.3 178 804.8 175.3 810 174C815.2 172.7 818.2 172.2 822 171C825.8 169.8 828.8 168.3 833 167C837.2 165.7 842.3 164.7 847 163C851.7 161.3 855.7 159.7 861 157C866.3 154.3 874.5 149.7 879 147C883.5 144.3 884.7 143.5 888 141C891.3 138.5 894.8 135.3 899 132C903.2 128.7 908.5 125.3 913 121C917.5 116.7 922.2 111 926 106C929.8 101 930.8 98.3 936 91C941.2 83.7 953 68.3 957 62C961 55.7 959.8 55.3 960 53C960.2 50.7 958.8 49.7 958 48C957.2 46.3 956.3 44.3 955 43C953.7 41.7 951.7 40.5 950 40C948.3 39.5 951.7 38.7 945 40C938.3 41.3 927.8 44.2 910 48C892.2 51.8 854.7 59.2 838 63C821.3 66.8 818.5 68.5 810 71C801.5 73.5 797.3 74.7 787 78C776.7 81.3 777.3 81 748 91Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 277') where slug = 'jeddah';
update public.circuits set length_km = 6.174, laps = 50, kind = 'velocidad', overtaking = 60, base_lap_s = 90, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.34, "hasta": 0.43}, {"desde": 0.62, "hasta": 0.71}]'::jsonb, pit_loss_s = 23, corners = '["la chicana de las curvas 1 y 2", "la curva 4", "las eses rápidas del primer sector", "la curva 13 peraltada", "la salida de la curva 19", "la chicana de la curva 22", "la última horquilla de la curva 27"]'::jsonb, layout_path = coalesce(layout_path, 'M748 91C718.7 101 634.2 129.7 611 138C587.8 146.3 609.5 140.2 609 141C608.5 141.8 607.5 140.8 608 143C608.5 145.2 611.5 151.7 612 154C612.5 156.3 611.3 156.2 611 157C610.7 157.8 610.7 158.3 610 159C609.3 159.7 608.2 160.5 607 161C605.8 161.5 605.3 162.2 603 162C600.7 161.8 598.8 161.5 593 160C587.2 158.5 572.8 154.3 568 153C563.2 151.7 565.8 152.2 564 152C562.2 151.8 561.3 151.5 557 152C552.7 152.5 551.5 152.8 538 155C524.5 157.2 488.5 163.2 476 165C463.5 166.8 465.8 165.5 463 166C460.2 166.5 460.3 165.8 459 168C457.7 170.2 456.2 176.3 455 179C453.8 181.7 453.2 182.5 452 184C450.8 185.5 450 186.3 448 188C446 189.7 442.8 192.5 440 194C437.2 195.5 434.3 196.5 431 197C427.7 197.5 423.2 197.2 420 197C416.8 196.8 414.2 196.5 412 196C409.8 195.5 409.7 195.7 407 194C404.3 192.3 398.8 187.8 396 186C393.2 184.2 392.2 183.7 390 183C387.8 182.3 385.8 182 383 182C380.2 182 377.5 182.2 373 183C368.5 183.8 360 185.7 356 187C352 188.3 350.7 189.8 349 191C347.3 192.2 347.3 192.2 346 194C344.7 195.8 342.2 200.2 341 202C339.8 203.8 339.8 204 339 205C338.2 206 337.8 207.2 336 208C334.2 208.8 334.7 209.8 328 210C321.3 210.2 302.5 209.3 296 209C289.5 208.7 291.7 209.3 289 208C286.3 206.7 282.2 203 280 201C277.8 199 277.5 199 276 196C274.5 193 272.2 185.8 271 183C269.8 180.2 270.5 180.3 269 179C267.5 177.7 265.5 176.2 262 175C258.5 173.8 252.2 172.8 248 172C243.8 171.2 241.7 171.2 237 170C232.3 168.8 224.5 166.5 220 165C215.5 163.5 214.3 162 210 161C205.7 160 198.7 159.5 194 159C189.3 158.5 186 158.2 182 158C178 157.8 180.3 157.7 170 158C159.7 158.3 139.2 159 120 160C100.8 161 66.5 163.2 55 164C43.5 164.8 52.5 164.2 51 165C49.5 165.8 47.3 167.5 46 169C44.7 170.5 44 172 43 174C42 176 40.3 178.7 40 181C39.7 183.3 40.3 186 41 188C41.7 190 43 191.3 44 193C45 194.7 45.2 196.5 47 198C48.8 199.5 52 201 55 202C58 203 61.7 203.7 65 204C68.3 204.3 72 204.3 75 204C78 203.7 78.5 204.2 83 202C87.5 199.8 97.3 193.8 102 191C106.7 188.2 107.3 186.8 111 185C114.7 183.2 120.3 181.2 124 180C127.7 178.8 129.5 178.5 133 178C136.5 177.5 141.5 177.2 145 177C148.5 176.8 150.8 176.8 154 177C157.2 177.2 160.5 177.2 164 178C167.5 178.8 171.5 180.7 175 182C178.5 183.3 181.5 184.3 185 186C188.5 187.7 192.3 190.2 196 192C199.7 193.8 203.2 195.8 207 197C210.8 198.2 215.7 198.7 219 199C222.3 199.3 224.7 199 227 199C229.3 199 231.2 198.7 233 199C234.8 199.3 236.5 200.2 238 201C239.5 201.8 240.8 202.5 242 204C243.2 205.5 244 207.2 245 210C246 212.8 246.3 217.8 248 221C249.7 224.2 252.8 227 255 229C257.2 231 259.2 232.2 261 233C262.8 233.8 263.3 233.5 266 234C268.7 234.5 273.2 235.5 277 236C280.8 236.5 285.7 236.8 289 237C292.3 237.2 294.2 237.2 297 237C299.8 236.8 302.8 236.5 306 236C309.2 235.5 312.3 235 316 234C319.7 233 322.3 232.3 328 230C333.7 227.7 343.5 222.8 350 220C356.5 217.2 361.8 214.8 367 213C372.2 211.2 376.5 209.8 381 209C385.5 208.2 389.7 208.2 394 208C398.3 207.8 403.7 207.8 407 208C410.3 208.2 410 208.8 414 209C418 209.2 427.5 209.2 431 209C434.5 208.8 433 208.3 435 208C437 207.7 439.5 207.8 443 207C446.5 206.2 452.3 204.3 456 203C459.7 201.7 462 200.7 465 199C468 197.3 470.2 195.5 474 193C477.8 190.5 483.8 186.5 488 184C492.2 181.5 495.3 179.7 499 178C502.7 176.3 505.3 175.5 510 174C514.7 172.5 522.2 170 527 169C531.8 168 534.7 168.3 539 168C543.3 167.7 548.5 167 553 167C557.5 167 561.8 167.7 566 168C570.2 168.3 573.3 168.3 578 169C582.7 169.7 590.5 171.3 594 172C597.5 172.7 597.3 172.5 599 173C600.7 173.5 602.3 174.7 604 175C605.7 175.3 607.5 175.3 609 175C610.5 174.7 611.5 173.8 613 173C614.5 172.2 616.5 171.2 618 170C619.5 168.8 620.2 168 622 166C623.8 164 627 160.2 629 158C631 155.8 632 154.5 634 153C636 151.5 635.3 150.7 641 149C646.7 147.3 662.3 144 668 143C673.7 142 672.5 142.5 675 143C677.5 143.5 679.8 144.5 683 146C686.2 147.5 686 148 694 152C702 156 723 166.2 731 170C739 173.8 738 173.7 742 175C746 176.3 751.3 177.2 755 178C758.7 178.8 761.2 179.7 764 180C766.8 180.3 767.5 180.2 772 180C776.5 179.8 784.7 180 791 179C797.3 178 804.8 175.3 810 174C815.2 172.7 818.2 172.2 822 171C825.8 169.8 828.8 168.3 833 167C837.2 165.7 842.3 164.7 847 163C851.7 161.3 855.7 159.7 861 157C866.3 154.3 874.5 149.7 879 147C883.5 144.3 884.7 143.5 888 141C891.3 138.5 894.8 135.3 899 132C903.2 128.7 908.5 125.3 913 121C917.5 116.7 922.2 111 926 106C929.8 101 930.8 98.3 936 91C941.2 83.7 953 68.3 957 62C961 55.7 959.8 55.3 960 53C960.2 50.7 958.8 49.7 958 48C957.2 46.3 956.3 44.3 955 43C953.7 41.7 951.7 40.5 950 40C948.3 39.5 951.7 38.7 945 40C938.3 41.3 927.8 44.2 910 48C892.2 51.8 854.7 59.2 838 63C821.3 66.8 818.5 68.5 810 71C801.5 73.5 797.3 74.7 787 78C776.7 81.3 777.3 81 748 91Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 277') where slug = 'jeddah-corniche';
update public.circuits set length_km = 5.278, laps = 58, kind = 'mixto', overtaking = 55, base_lap_s = 80, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.34, "hasta": 0.43}, {"desde": 0.62, "hasta": 0.71}]'::jsonb, pit_loss_s = 21, corners = '["la curva 1", "el curvón de T3-T4", "la curva 6", "la chicana de T9-T10", "T11-T12", "el último curvón"]'::jsonb, layout_path = coalesce(layout_path, 'M719 494C682.8 529.5 692.3 520.8 673 540C653.7 559.2 615.3 596.8 603 609C590.7 621.2 600.5 612 599 613C597.5 614 595.3 614.8 594 615C592.7 615.2 591.8 614.3 591 614C590.2 613.7 590.3 613.5 589 613C587.7 612.5 585.2 612 583 611C580.8 610 578.5 608 576 607C573.5 606 571.2 605.7 568 605C564.8 604.3 560.2 603.3 557 603C553.8 602.7 553 602.7 549 603C545 603.3 536.8 604.2 533 605C529.2 605.8 528.7 606.7 526 608C523.3 609.3 519.5 611.2 517 613C514.5 614.8 514 616 511 619C508 622 503.3 626.7 499 631C494.7 635.3 490.5 639.2 485 645C479.5 650.8 473.7 658.3 466 666C458.3 673.7 445.3 685.2 439 691C432.7 696.8 435.3 695 428 701C420.7 707 403.5 720.5 395 727C386.5 733.5 383.5 735.5 377 740C370.5 744.5 367.2 747.3 356 754C344.8 760.7 319.8 774.5 310 780C300.2 785.5 300.8 785.2 297 787C293.2 788.8 289.5 790.5 287 791C284.5 791.5 283.5 790.5 282 790C280.5 789.5 279.2 789.3 278 788C276.8 786.7 276 786 275 782C274 778 273.7 772.8 272 764C270.3 755.2 266.5 735.5 265 729C263.5 722.5 263.5 726.2 263 725C262.5 723.8 262.7 722.7 262 722C261.3 721.3 260.7 721.7 259 721C257.3 720.3 254.5 718.7 252 718C249.5 717.3 256.8 716.7 244 717C231.2 717.3 190.7 719.3 175 720C159.3 720.7 154.5 721 150 721C145.5 721 149.8 721.3 148 720C146.2 718.7 141.3 715.3 139 713C136.7 710.7 141 715.8 134 706C127 696.2 104.3 664.7 97 654C89.7 643.3 94.8 653 90 642C85.2 631 72.8 600.3 68 588C63.2 575.7 64 574.3 61 568C58 561.7 53.3 555.3 50 550C46.7 544.7 42.7 539.5 41 536C39.3 532.5 40.2 530.8 40 529C39.8 527.2 39.5 526.5 40 525C40.5 523.5 41.3 521.8 43 520C44.7 518.2 47.8 516.3 50 514C52.2 511.7 53.8 509 56 506C58.2 503 61 499.7 63 496C65 492.3 66.8 488.8 68 484C69.2 479.2 69.5 472.3 70 467C70.5 461.7 70.5 456.7 71 452C71.5 447.3 71.8 443.5 73 439C74.2 434.5 76.2 429.3 78 425C79.8 420.7 81.3 417.3 84 413C86.7 408.7 91 402.8 94 399C97 395.2 98.7 393.2 102 390C105.3 386.8 109.5 383 114 380C118.5 377 123.8 374.2 129 372C134.2 369.8 140.3 368.3 145 367C149.7 365.7 153.5 364.8 157 364C160.5 363.2 153 364.3 166 362C179 359.7 222 352 235 350C248 348 240.8 349.8 244 350C247.2 350.2 250.5 350.3 254 351C257.5 351.7 261.7 352.8 265 354C268.3 355.2 270.8 356.2 274 358C277.2 359.8 281 362.7 284 365C287 367.3 289 369.7 292 372C295 374.3 299.2 377.2 302 379C304.8 380.8 306.5 381.8 309 383C311.5 384.2 314.2 385.2 317 386C319.8 386.8 312 385.3 326 388C340 390.7 386.8 399.3 401 402C415.2 404.7 407.5 403.7 411 404C414.5 404.3 418.5 404 422 404C425.5 404 427.3 404.2 432 404C436.7 403.8 444.7 403.5 450 403C455.3 402.5 459 402 464 401C469 400 474.7 398.3 480 397C485.3 395.7 491 394.8 496 393C501 391.2 505.7 388.2 510 386C514.3 383.8 517.2 382.8 522 380C526.8 377.2 534.3 372 539 369C543.7 366 545.7 365.7 550 362C554.3 358.3 555.5 357.3 565 347C574.5 336.7 599 309.2 607 300C615 290.8 611.3 294.5 613 292C614.7 289.5 615.8 287 617 285C618.2 283 619 282.5 620 280C621 277.5 622.5 273.3 623 270C623.5 266.7 623 263.7 623 260C623 256.3 623 251.7 623 248C623 244.3 623 241.5 623 238C623 234.5 623 230.2 623 227C623 223.8 622.7 221.7 623 219C623.3 216.3 624.2 213.5 625 211C625.8 208.5 627 206 628 204C629 202 629.2 201.3 631 199C632.8 196.7 630.2 200.3 639 190C647.8 179.7 673.7 149.2 684 137C694.3 124.8 696.3 121.8 701 117C705.7 112.2 708.8 110.7 712 108C715.2 105.3 716.5 103.5 720 101C723.5 98.5 727.8 95.7 733 93C738.2 90.3 744.2 87.7 751 85C757.8 82.3 758.2 81.8 774 77C789.8 72.2 826.3 61.5 846 56C865.7 50.5 882.3 46.5 892 44C901.7 41.5 900.8 41.7 904 41C907.2 40.3 909.2 40.2 911 40C912.8 39.8 914.2 39.5 915 40C915.8 40.5 915.2 40.8 916 43C916.8 45.2 916.2 43.5 920 53C923.8 62.5 932.7 84.2 939 100C945.3 115.8 954.7 139.3 958 148C961.3 156.7 958.7 150.3 959 152C959.3 153.7 960 155.8 960 158C960 160.2 959.7 162.5 959 165C958.3 167.5 957.3 170.3 956 173C954.7 175.7 952.5 179 951 181C949.5 183 948.8 183.7 947 185C945.2 186.3 950 183.5 940 189C930 194.5 900.5 210.3 887 218C873.5 225.7 864.2 231.7 859 235C853.8 238.3 857 237.2 856 238C855 238.8 853.7 239.2 853 240C852.3 240.8 852.2 241.8 852 243C851.8 244.2 851.7 245.8 852 247C852.3 248.2 847.8 244.3 854 250C860.2 255.7 882.3 275.2 889 281C895.7 286.8 892.8 283.5 894 285C895.2 286.5 895.2 288.2 896 290C896.8 291.8 898.3 294.2 899 296C899.7 297.8 899.8 299.3 900 301C900.2 302.7 900.2 304.3 900 306C899.8 307.7 899.7 308.8 899 311C898.3 313.2 897.2 316.7 896 319C894.8 321.3 893 323.7 892 325C891 326.3 918.8 298.8 890 327C861.2 355.2 755.2 458.5 719 494Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 831') where slug = 'albert-park';
update public.circuits set length_km = 5.807, laps = 53, kind = 'velocidad', overtaking = 30, base_lap_s = 92, drs_zones = '[{"desde": 0.06, "hasta": 0.15}]'::jsonb, pit_loss_s = 23, corners = '["la curva 1", "las eses (T3 a T6)", "la curva Dunlop", "Spoon", "130R", "la chicana de Casio"]'::jsonb, layout_path = coalesce(layout_path, 'M826 302C848.8 329.8 861.5 346 882 371C902.5 396 936.8 437 949 452C961.2 467 953.5 458 955 461C956.5 464 957.2 467.2 958 470C958.8 472.8 959.7 475.3 960 478C960.3 480.7 960.2 483.7 960 486C959.8 488.3 960.5 487 959 492C957.5 497 953 511 951 516C949 521 948.5 520.2 947 522C945.5 523.8 943.5 525.8 942 527C940.5 528.2 940 528.3 938 529C936 529.7 932.7 530.7 930 531C927.3 531.3 924.7 531.5 922 531C919.3 530.5 916.5 529.5 914 528C911.5 526.5 909.5 524.8 907 522C904.5 519.2 906.8 522.8 899 511C891.2 499.2 867.8 462.2 860 451C852.2 439.8 854.3 445.5 852 444C849.7 442.5 848.7 442.5 846 442C843.3 441.5 841 441.3 836 441C831 440.7 821 440.7 816 440C811 439.3 808.8 438.3 806 437C803.2 435.7 801.2 433.8 799 432C796.8 430.2 794.3 428.2 793 426C791.7 423.8 792.8 425.8 791 419C789.2 412.2 784.2 392.2 782 385C779.8 377.8 779.7 378.8 778 376C776.3 373.2 774.2 370.2 772 368C769.8 365.8 767.7 364.5 765 363C762.3 361.5 759 360 756 359C753 358 752.5 357.3 747 357C741.5 356.7 728.8 357.3 723 357C717.2 356.7 715 356 712 355C709 354 707.5 352.7 705 351C702.5 349.3 699.3 347.3 697 345C694.7 342.7 692.5 339.8 691 337C689.5 334.2 688.8 330.8 688 328C687.2 325.2 686.3 322.5 686 320C685.7 317.5 685.7 315.3 686 313C686.3 310.7 685.8 312.3 688 306C690.2 299.7 696.8 281.3 699 275C701.2 268.7 700.7 270.5 701 268C701.3 265.5 701.2 262.3 701 260C700.8 257.7 700.7 256.3 700 254C699.3 251.7 698.2 248.5 697 246C695.8 243.5 695.2 241.2 693 239C690.8 236.8 687.3 235 684 233C680.7 231 676.8 229 673 227C669.2 225 664.8 222.7 661 221C657.2 219.3 653.2 218.2 650 217C646.8 215.8 645.3 214.7 642 214C638.7 213.3 634.2 213.3 630 213C625.8 212.7 620.8 212 617 212C613.2 212 610.2 212.5 607 213C603.8 213.5 600.7 214.2 598 215C595.3 215.8 594 216.7 591 218C588 219.3 583.7 221.2 580 223C576.3 224.8 573 226.2 569 229C565 231.8 560 236.3 556 240C552 243.7 554 240.5 545 251C536 261.5 509.5 293.8 502 303C494.5 312.2 501.5 305.2 500 306C498.5 306.8 504.7 306.8 493 308C481.3 309.2 441.2 312.2 430 313C418.8 313.8 427.3 313.5 426 313C424.7 312.5 423 311.3 422 310C421 308.7 420.5 306.5 420 305C419.5 303.5 420.8 308.3 419 301C417.2 293.7 412.7 280 409 261C405.3 242 399.5 201.5 397 187C394.5 172.5 394.5 177.3 394 174C393.5 170.7 394 169.3 394 167C394 164.7 393.7 162.5 394 160C394.3 157.5 395.2 154.5 396 152C396.8 149.5 398 147.5 399 145C400 142.5 399.8 142.2 402 137C404.2 131.8 410.2 118.5 412 114C413.8 109.5 413 111.2 413 110C413 108.8 412.5 108 412 107C411.5 106 410.8 104.8 410 104C409.2 103.2 408.2 102.7 407 102C405.8 101.3 404.2 100.2 403 100C401.8 99.8 401.3 100.3 400 101C398.7 101.7 396.3 102.7 395 104C393.7 105.3 395 104 392 109C389 114 381.5 126.5 377 134C372.5 141.5 368.3 148.8 365 154C361.7 159.2 359.3 161.8 357 165C354.7 168.2 353 171 351 173C349 175 347.7 175 345 177C342.3 179 338.3 182.8 335 185C331.7 187.2 328.3 188.5 325 190C321.7 191.5 319.8 193 315 194C310.2 195 302 195.5 296 196C290 196.5 284.2 197 279 197C273.8 197 269.8 196.7 265 196C260.2 195.3 255.3 194.3 250 193C244.7 191.7 239.2 190 233 188C226.8 186 218.3 183.2 213 181C207.7 178.8 204.8 177 201 175C197.2 173 193.3 171.3 190 169C186.7 166.7 184.3 163.8 181 161C177.7 158.2 173.5 155.5 170 152C166.5 148.5 163 143.7 160 140C157 136.3 154.3 133.7 152 130C149.7 126.3 149.7 127 146 118C142.3 109 134 86 130 76C126 66 124 62.2 122 58C120 53.8 119.7 53.2 118 51C116.3 48.8 114.3 46.5 112 45C109.7 43.5 106.8 42.8 104 42C101.2 41.2 98.3 40.3 95 40C91.7 39.7 87.5 39.7 84 40C80.5 40.3 77.3 41.3 74 42C70.7 42.7 67.3 43 64 44C60.7 45 56.8 46.3 54 48C51.2 49.7 49 51.8 47 54C45 56.2 43.2 58.5 42 61C40.8 63.5 40.2 66.2 40 69C39.8 71.8 40.5 75.3 41 78C41.5 80.7 42.2 82.7 43 85C43.8 87.3 44.7 89.8 46 92C47.3 94.2 48.3 95.3 51 98C53.7 100.7 58 104.5 62 108C66 111.5 70.7 115.3 75 119C79.3 122.7 83.2 126 88 130C92.8 134 98.2 138.7 104 143C109.8 147.3 116.7 151.8 123 156C129.3 160.2 135.2 164.3 142 168C148.8 171.7 157.2 174.7 164 178C170.8 181.3 176.5 185.2 183 188C189.5 190.8 194.5 192 203 195C211.5 198 222.8 201.8 234 206C245.2 210.2 257 215.2 270 220C283 224.8 297.8 230.3 312 235C326.2 239.7 343 244.2 355 248C367 251.8 372.8 253.8 384 258C395.2 262.2 414.3 270.2 422 273C429.7 275.8 427.2 274.7 430 275C432.8 275.3 436 275.2 439 275C442 274.8 445 274.7 448 274C451 273.3 452.8 272.5 457 271C461.2 269.5 468 267.2 473 265C478 262.8 482.5 260.5 487 258C491.5 255.5 495.8 253 500 250C504.2 247 506 245.3 512 240C518 234.7 526.5 226.8 536 218C545.5 209.2 562 193.3 569 187C576 180.7 575.3 182 578 180C580.7 178 583 176.5 585 175C587 173.5 588.3 172 590 171C591.7 170 593.8 169.3 595 169C596.2 168.7 596.2 168.8 597 169C597.8 169.2 598.3 168.8 600 170C601.7 171.2 604.8 174.2 607 176C609.2 177.8 611.3 180 613 181C614.7 182 615.7 182 617 182C618.3 182 619.5 181.7 621 181C622.5 180.3 623.8 179.7 626 178C628.2 176.3 631.3 173.2 634 171C636.7 168.8 639 166.8 642 165C645 163.2 648.3 161 652 160C655.7 159 660 159 664 159C668 159 672 159.3 676 160C680 160.7 684 161.8 688 163C692 164.2 696.3 165.5 700 167C703.7 168.5 706.3 169.7 710 172C713.7 174.3 718 177.8 722 181C726 184.2 730.2 187.2 734 191C737.8 194.8 729.7 185.5 745 204C760.3 222.5 803.2 274.2 826 302Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 571') where slug = 'suzuka';
update public.circuits set length_km = 5.451, laps = 56, kind = 'mixto', overtaking = 60, base_lap_s = 96, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.48, "hasta": 0.57}]'::jsonb, pit_loss_s = 22, corners = '["el rulo de la curva 1", "la horquilla de T2", "la curva 6", "la horquilla de T11", "la curva larga de T14", "la última curva"]'::jsonb, layout_path = coalesce(layout_path, 'M284 762C218.2 777.8 228.7 776.8 215 780C201.3 783.2 206.7 780.8 202 781C197.3 781.2 191.8 781.7 187 781C182.2 780.3 176.8 778.3 173 777C169.2 775.7 167.5 775 164 773C160.5 771 155.5 767.7 152 765C148.5 762.3 145.7 759.8 143 757C140.3 754.2 138 751.3 136 748C134 744.7 132.5 740.5 131 737C129.5 733.5 127.7 730.7 127 727C126.3 723.3 127 719.2 127 715C127 710.8 126.7 705.8 127 702C127.3 698.2 128.2 695.2 129 692C129.8 688.8 130.7 685.8 132 683C133.3 680.2 134.8 677.7 137 675C139.2 672.3 140.8 669.5 145 667C149.2 664.5 156.7 661.2 162 660C167.3 658.8 172.5 659.2 177 660C181.5 660.8 186 663.3 189 665C192 666.7 193.5 668.2 195 670C196.5 671.8 197.5 673.7 198 676C198.5 678.3 198.3 680.7 198 684C197.7 687.3 197.2 691 196 696C194.8 701 192.2 709.8 191 714C189.8 718.2 188.8 718.5 189 721C189.2 723.5 190.2 726.3 192 729C193.8 731.7 196.7 735 200 737C203.3 739 207.8 740.7 212 741C216.2 741.3 221.5 740.2 225 739C228.5 737.8 231 736.2 233 734C235 731.8 235.7 728.7 237 726C238.3 723.3 239.5 721 241 718C242.5 715 244.8 711.7 246 708C247.2 704.3 247.5 700.3 248 696C248.5 691.7 249.2 686.2 249 682C248.8 677.8 248.5 675 247 671C245.5 667 242 661.3 240 658C238 654.7 238 655 235 651C232 647 230.5 643.5 222 634C213.5 624.5 195 607 184 594C173 581 164.7 566.5 156 556C147.3 545.5 141 540.8 132 531C123 521.2 108.5 505.2 102 497C95.5 488.8 95.2 486.5 93 482C90.8 477.5 94.7 486.8 89 470C83.3 453.2 65.7 400.3 59 381C52.3 361.7 52.2 362.8 49 354C45.8 345.2 41.5 333.5 40 328C38.5 322.5 39.3 323 40 321C40.7 319 42.2 317.5 44 316C45.8 314.5 47.7 312.2 51 312C54.3 311.8 59.5 313 64 315C68.5 317 73.8 321 78 324C82.2 327 85.2 329.5 89 333C92.8 336.5 96.3 340.2 101 345C105.7 349.8 112 355.8 117 362C122 368.2 124.7 371.5 131 382C137.3 392.5 145.5 408.2 155 425C164.5 441.8 180.7 470.7 188 483C195.3 495.3 195.5 494.2 199 499C202.5 503.8 205.3 508 209 512C212.7 516 216.7 519.8 221 523C225.3 526.2 230.2 528.8 235 531C239.8 533.2 245 534.5 250 536C255 537.5 259.5 539.3 265 540C270.5 540.7 277.5 540.7 283 540C288.5 539.3 292.8 537.5 298 536C303.2 534.5 308.8 533.5 314 531C319.2 528.5 324.2 524.5 329 521C333.8 517.5 338.7 514.2 343 510C347.3 505.8 351 502.7 355 496C359 489.3 361.8 481 367 470C372.2 459 381.5 438.7 386 430C390.5 421.3 391.3 421.5 394 418C396.7 414.5 398.8 411.5 402 409C405.2 406.5 408.7 405.2 413 403C417.3 400.8 423 397.3 428 396C433 394.7 438.3 395 443 395C447.7 395 452 395 456 396C460 397 463.5 399.2 467 401C470.5 402.8 474 405 477 407C480 409 482.7 410.8 485 413C487.3 415.2 484.8 408.7 491 420C497.2 431.3 515.5 469.5 522 481C528.5 492.5 527.2 487.2 530 489C532.8 490.8 536 491.8 539 492C542 492.2 545.2 490.8 548 490C550.8 489.2 549.5 494.3 556 487C562.5 479.7 581.2 454.2 587 446C592.8 437.8 590.3 440.7 591 438C591.7 435.3 591.3 432.5 591 430C590.7 427.5 602.2 445.8 589 423C575.8 400.2 532.7 327.5 512 293C491.3 258.5 481.7 243.3 465 216C448.3 188.7 422 143.8 412 129C402 114.2 407.3 127 405 127C402.7 127 400.3 127.8 398 129C395.7 130.2 393.5 131.7 391 134C388.5 136.3 385.5 139.8 383 143C380.5 146.2 378.5 150.5 376 153C373.5 155.5 370.7 156.8 368 158C365.3 159.2 363 159.8 360 160C357 160.2 353.2 160.5 350 159C346.8 157.5 344.3 154.5 341 151C337.7 147.5 332.7 141.7 330 138C327.3 134.3 326.5 132 325 129C323.5 126 322 123.8 321 120C320 116.2 319.2 110.3 319 106C318.8 101.7 319.5 98 320 94C320.5 90 321 85.8 322 82C323 78.2 323.7 75 326 71C328.3 67 332.7 61.5 336 58C339.3 54.5 342 52.3 346 50C350 47.7 355.3 45.5 360 44C364.7 42.5 369.8 41.7 374 41C378.2 40.3 380.8 40 385 40C389.2 40 393.7 40.2 399 41C404.3 41.8 412 43.5 417 45C422 46.5 424.8 48 429 50C433.2 52 437.2 53.2 442 57C446.8 60.8 452.8 66.8 458 73C463.2 79.2 443.7 49.7 473 94C502.3 138.3 590.5 273 634 339C677.5 405 708.7 451.7 734 490C759.3 528.3 769.8 544 786 569C802.2 594 813.3 613.2 831 640C848.7 666.8 871.2 699.2 892 730C912.8 760.8 944.7 807.8 956 825C967.3 842.2 959.3 830.3 960 833C960.7 835.7 961 838.7 960 841C959 843.3 956.5 846.2 954 847C951.5 847.8 949.5 847.7 945 846C940.5 844.3 931.8 839.7 927 837C922.2 834.3 919.7 832.7 916 830C912.3 827.3 927.5 850.7 905 821C882.5 791.3 802.5 680.7 781 652C759.5 623.3 778.7 649.7 776 649C773.3 648.3 792.7 642 765 648C737.3 654 690.2 666 610 685C529.8 704 349.8 746.2 284 762Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 887') where slug = 'shanghai';
update public.circuits set length_km = 5.412, laps = 57, kind = 'mixto', overtaking = 55, base_lap_s = 90, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.34, "hasta": 0.43}, {"desde": 0.62, "hasta": 0.71}]'::jsonb, pit_loss_s = 21, corners = '["la curva 1", "el complejo de T7 a T11", "la horquilla del estadio T16-T17"]'::jsonb, layout_path = coalesce(layout_path, 'M494 142C532 165.7 598.7 207 620 221C641.3 235 621.8 224.2 622 226C622.2 227.8 621.8 229.8 621 232C620.2 234.2 622.2 234.5 617 239C611.8 243.5 595.8 254.2 590 259C584.2 263.8 583.8 263.8 582 268C580.2 272.2 579 278.5 579 284C579 289.5 582 294.7 582 301C582 307.3 580.5 316.2 579 322C577.5 327.8 578 330.5 573 336C568 341.5 557.7 350.2 549 355C540.3 359.8 528.7 362.7 521 365C513.3 367.3 510.3 368.3 503 369C495.7 369.7 484.8 369.5 477 369C469.2 368.5 463.5 368.3 456 366C448.5 363.7 456.7 369.2 432 355C407.3 340.8 331.5 295.2 308 281C284.5 266.8 295.3 272 291 270C286.7 268 285.3 269.3 282 269C278.7 268.7 274.5 268 271 268C267.5 268 265 268.2 261 269C257 269.8 251.2 271.2 247 273C242.8 274.8 239.7 277.3 236 280C232.3 282.7 228.8 286.2 225 289C221.2 291.8 217.7 295.3 213 297C208.3 298.7 202 298.8 197 299C192 299.2 187.8 299.3 183 298C178.2 296.7 172.8 294.3 168 291C163.2 287.7 158.5 282.3 154 278C149.5 273.7 145.5 268.3 141 265C136.5 261.7 131.8 259.7 127 258C122.2 256.3 117.5 255 112 255C106.5 255 99.7 256.7 94 258C88.3 259.3 83 261 78 263C73 265 68 267.3 64 270C60 272.7 57.3 274.8 54 279C50.7 283.2 46.3 289.7 44 295C41.7 300.3 40.7 306.2 40 311C39.3 315.8 39.5 320.2 40 324C40.5 327.8 41.7 331.3 43 334C44.3 336.7 45.5 338.2 48 340C50.5 341.8 54.2 344.2 58 345C61.8 345.8 66.3 345.5 71 345C75.7 344.5 80.7 342.5 86 342C91.3 341.5 94.5 340.8 103 342C111.5 343.2 120.7 345.7 137 349C153.3 352.3 179.3 360.2 201 362C222.7 363.8 239.3 361 267 360C294.7 359 345.7 355.2 367 356C388.3 356.8 384.7 361.5 395 365C405.3 368.5 418.7 373.3 429 377C439.3 380.7 446.2 383.3 457 387C467.8 390.7 481.5 396 494 399C506.5 402 519.2 403.8 532 405C544.8 406.2 557.7 407 571 406C584.3 405 599 402.3 612 399C625 395.7 628.7 393.3 649 386C669.3 378.7 711.7 363.3 734 355C756.3 346.7 770.8 340.8 783 336C795.2 331.2 792.8 333.2 807 326C821.2 318.8 852.3 302 868 293C883.7 284 894.5 276.8 901 272C907.5 267.2 906.3 266.7 907 264C907.7 261.3 906.3 258.2 905 256C903.7 253.8 902.5 253.5 899 251C895.5 248.5 888.2 243.8 884 241C879.8 238.2 876.7 237.2 874 234C871.3 230.8 869.2 226 868 222C866.8 218 866.7 214.3 867 210C867.3 205.7 868.2 199.7 870 196C871.8 192.3 875 190 878 188C881 186 881.7 184.3 888 184C894.3 183.7 909 186 916 186C923 186 926.7 185 930 184C933.3 183 933.5 182.3 936 180C938.5 177.7 941 176 945 170C949 164 957.7 149.2 960 144C962.3 138.8 960.3 140.3 959 139C957.7 137.7 954.3 137.3 952 136C949.7 134.7 946.2 133.5 945 131C943.8 128.5 943 128.8 945 121C947 113.2 955.2 91.3 957 84C958.8 76.7 957 78.8 956 77C955 75.2 956.8 74.2 951 73C945.2 71.8 996.3 73 921 70C845.7 67 625.7 60 499 55C372.3 50 218.8 42 161 40C103.2 38 154 41.3 152 43C150 44.7 148.8 47.2 149 50C149.2 52.8 150.3 56.7 153 60C155.7 63.3 160 66 165 70C170 74 176.8 79.8 183 84C189.2 88.2 196.2 92.5 202 95C207.8 97.5 213 98.5 218 99C223 99.5 226.8 99.3 232 98C237.2 96.7 239.5 95.2 249 91C258.5 86.8 278.5 77 289 73C299.5 69 303.7 68.5 312 67C320.3 65.5 329.8 63.8 339 64C348.2 64.2 358.2 65.5 367 68C375.8 70.5 370.8 66.7 392 79C413.2 91.3 456 118.3 494 142Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 446') where slug = 'miami-autodrome';
update public.circuits set length_km = 4.909, laps = 63, kind = 'mixto', overtaking = 35, base_lap_s = 78, drs_zones = '[{"desde": 0.06, "hasta": 0.15}]'::jsonb, pit_loss_s = 22, corners = '["Tamburello", "Villeneuve", "Tosa", "Piratella", "Acque Minerali", "Rivazza"]'::jsonb, layout_path = coalesce(layout_path, 'M624 96C597.8 95.8 626.7 98.8 607 95C587.3 91.2 529 77.2 506 73C483 68.8 478.7 70.7 469 70C459.3 69.3 469.2 67.5 448 69C426.8 70.5 368.3 75.3 342 79C315.7 82.7 299.8 88.2 290 91C280.2 93.8 284.7 94.7 283 96C281.3 97.3 280.7 97.8 280 99C279.3 100.2 279.8 99.5 279 103C278.2 106.5 276 116.3 275 120C274 123.7 274.5 123.5 273 125C271.5 126.5 275.2 124.2 266 129C256.8 133.8 227.2 148.5 218 154C208.8 159.5 225.2 128.7 211 162C196.8 195.3 146 321.2 133 354C120 386.8 133 357.2 133 359C133 360.8 131.7 359 133 365C134.3 371 139.7 389.2 141 395C142.3 400.8 141.5 398.3 141 400C140.5 401.7 139 403.5 138 405C137 406.5 150.7 395.2 135 409C119.3 422.8 59.7 474.2 44 488C28.3 501.8 41.7 490.3 41 492C40.3 493.7 40 496.2 40 498C40 499.8 40.2 501 41 503C41.8 505 43.7 508.2 45 510C46.3 511.8 47.5 513.2 49 514C50.5 514.8 51.8 514.8 54 515C56.2 515.2 36.2 518.2 62 515C87.8 511.8 181.7 499.3 209 496C236.3 492.7 219 495 226 495C233 495 243.8 495.3 251 496C258.2 496.7 261.8 497.7 269 499C276.2 500.3 285.7 502.5 294 504C302.3 505.5 312.7 506.8 319 508C325.3 509.2 328.5 510.8 332 511C335.5 511.2 337.7 509.8 340 509C342.3 508.2 343.7 507.8 346 506C348.3 504.2 351.2 501.8 354 498C356.8 494.2 359.5 490.7 363 483C366.5 475.3 372.5 459.3 375 452C377.5 444.7 377.3 443.8 378 439C378.7 434.2 379.3 428.2 379 423C378.7 417.8 379.5 424.8 376 408C372.5 391.2 360.8 337.2 358 322C355.2 306.8 358.5 318.8 359 317C359.5 315.2 358.8 314.8 361 311C363.2 307.2 368 300.3 372 294C376 287.7 382.2 276.8 385 273C387.8 269.2 387.3 271.5 389 271C390.7 270.5 393.5 269.8 395 270C396.5 270.2 394 270.3 398 272C402 273.7 414.5 278.5 419 280C423.5 281.5 388.5 281.2 425 281C461.5 280.8 602 279 638 279C674 279 640 279.7 641 281C642 282.3 643.2 285 644 287C644.8 289 645.3 291.8 646 293C646.7 294.2 647 293.8 648 294C649 294.2 637.2 299.8 652 294C666.8 288.2 721 265.8 737 259C753 252.2 740.2 258 748 253C755.8 248 774.7 236.2 784 229C793.3 221.8 797.3 216.5 804 210C810.7 203.5 812.7 201.2 824 190C835.3 178.8 862.5 152 872 143C881.5 134 877.7 138 881 136C884.3 134 879.7 136.5 892 131C904.3 125.5 943.8 108.3 955 103C966.2 97.7 958.2 101 959 99C959.8 97 960 93.2 960 91C960 88.8 962.3 93.5 959 86C955.7 78.5 944 53.3 940 46C936 38.7 936.5 43 935 42C933.5 41 932.8 40.3 931 40C929.2 39.7 926.2 39.8 924 40C921.8 40.2 933 35.5 918 41C903 46.5 853 65.7 834 73C815 80.3 811.7 82 804 85C796.3 88 793.2 89.5 788 91C782.8 92.5 777 93.2 773 94C769 94.8 788.8 95.7 764 96C739.2 96.3 650.2 96.2 624 96Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 555') where slug = 'imola';
update public.circuits set length_km = 3.337, laps = 78, kind = 'lento', overtaking = 5, base_lap_s = 75, drs_zones = '[{"desde": 0.06, "hasta": 0.15}]'::jsonb, pit_loss_s = 18, corners = '["Sainte-Dévote", "Beau Rivage", "Massenet", "el Casino", "Mirabeau", "la horquilla del Grand Hotel", "el Túnel", "la chicana nueva", "Rascasse", "Anthony Noghes"]'::jsonb, layout_path = coalesce(layout_path, 'M220 281C216.5 282 213 282.2 210 282C207 281.8 205.3 281.2 202 280C198.7 278.8 193.3 276.7 190 275C186.7 273.3 186.7 273.5 182 270C177.3 266.5 184 270.3 162 254C140 237.7 70 186.7 50 172C30 157.3 43.7 168.3 42 166C40.3 163.7 39.8 161.2 40 158C40.2 154.8 41.5 150 43 147C44.5 144 46.5 142 49 140C51.5 138 54.8 136 58 135C61.2 134 64.8 134.2 68 134C71.2 133.8 74.3 134.2 77 134C79.7 133.8 81.3 133.8 84 133C86.7 132.2 90.5 130.5 93 129C95.5 127.5 95.8 126.3 99 124C102.2 121.7 108 117.7 112 115C116 112.3 120 109.5 123 108C126 106.5 128.2 106.8 130 106C131.8 105.2 133 104.3 134 103C135 101.7 136 99.8 136 98C136 96.2 135 93.7 134 92C133 90.3 131.8 88.8 130 88C128.2 87.2 125 86.8 123 87C121 87.2 119.7 87.3 118 89C116.3 90.7 118.3 92.2 113 97C107.7 101.8 91.7 114 86 118C80.3 122 81.2 120.5 79 121C76.8 121.5 74.8 121.3 73 121C71.2 120.7 69.7 119.7 68 119C66.3 118.3 64.7 119 63 117C61.3 115 59.5 111.2 58 107C56.5 102.8 55.2 96 54 92C52.8 88 52 85.8 51 83C50 80.2 49.3 78.3 48 75C46.7 71.7 43.8 67.3 43 63C42.2 58.7 42.5 52.3 43 49C43.5 45.7 43.7 44.5 46 43C48.3 41.5 44.8 40.2 57 40C69.2 39.8 97.8 40 119 42C140.2 44 166.3 48.7 184 52C201.7 55.3 213.3 58.5 225 62C236.7 65.5 243.7 68 254 73C264.3 78 276.7 85.2 287 92C297.3 98.8 305.3 105 316 114C326.7 123 340.7 133 351 146C361.3 159 371.2 179.8 378 192C384.8 204.2 385.7 205.7 392 219C398.3 232.3 409.8 257.3 416 272C422.2 286.7 424.8 292.5 429 307C433.2 321.5 438.2 344.8 441 359C443.8 373.2 444.7 383.5 446 392C447.3 400.5 447.5 406.5 449 410C450.5 413.5 453.3 412.5 455 413C456.7 413.5 457.5 412.8 459 413C460.5 413.2 462.2 413.3 464 414C465.8 414.7 468.7 415.3 470 417C471.3 418.7 471.3 421 472 424C472.7 427 474.8 431.2 474 435C473.2 438.8 468.2 444 467 447C465.8 450 465 436.3 467 453C469 469.7 475.8 523.7 479 547C482.2 570.3 483.7 578.2 486 593C488.3 607.8 491.7 626.8 493 636C494.3 645.2 493.5 644.7 494 648C494.5 651.3 494.7 653.7 496 656C497.3 658.3 498.2 659.5 502 662C505.8 664.5 513.3 668.3 519 671C524.7 673.7 530.2 675.8 536 678C541.8 680.2 549 682.5 554 684C559 685.5 560.5 686 566 687C571.5 688 577.5 689.5 587 690C596.5 690.5 615.5 690 623 690C630.5 690 629.3 690.5 632 690C634.7 689.5 636.8 688.3 639 687C641.2 685.7 642.7 684.8 645 682C647.3 679.2 650.5 673.3 653 670C655.5 666.7 657.5 663.8 660 662C662.5 660.2 664.8 659.8 668 659C671.2 658.2 664.2 659.5 679 657C693.8 654.5 741.8 646.8 757 644C772.2 641.2 767 640.8 770 640C773 639.2 773.3 639 775 639C776.7 639 778.3 639.3 780 640C781.7 640.7 783.3 641.2 785 643C786.7 644.8 788.5 648.5 790 651C791.5 653.5 792.5 656.5 794 658C795.5 659.5 796.3 660 799 660C801.7 660 804 659.7 810 658C816 656.3 827.7 652.7 835 650C842.3 647.3 848.3 644.7 854 642C859.7 639.3 863.2 637.7 869 634C874.8 630.3 882.8 625.2 889 620C895.2 614.8 902 607.8 906 603C910 598.2 910.7 595.5 913 591C915.3 586.5 918.3 579.7 920 576C921.7 572.3 921.8 570.7 923 569C924.2 567.3 924.2 567.2 927 566C929.8 564.8 936.8 562.3 940 562C943.2 561.7 944.3 562.7 946 564C947.7 565.3 948.2 564.3 950 570C951.8 575.7 955.3 590.7 957 598C958.7 605.3 959.5 609.5 960 614C960.5 618.5 960.2 621.7 960 625C959.8 628.3 960 631.5 959 634C958 636.5 955.3 638.5 954 640C952.7 641.5 953 642.5 951 643C949 643.5 944.7 642.7 942 643C939.3 643.3 937.7 644.2 935 645C932.3 645.8 930.7 645 926 648C921.3 651 913.3 658.5 907 663C900.7 667.5 893.5 671.5 888 675C882.5 678.5 880.8 680.8 874 684C867.2 687.2 863.8 688.8 847 694C830.2 699.2 789.3 710.5 773 715C756.7 719.5 757.3 719.3 749 721C740.7 722.7 733.5 723.3 723 725C712.5 726.7 700.3 729.3 686 731C671.7 732.7 650.5 734.3 637 735C623.5 735.7 614.3 735.3 605 735C595.7 734.7 589.2 733.7 581 733C572.8 732.3 563.2 732.2 556 731C548.8 729.8 543.5 727.7 538 726C532.5 724.3 527.2 722.3 523 721C518.8 719.7 516.2 718.7 513 718C509.8 717.3 507.7 717.2 504 717C500.3 716.8 494.5 716.8 491 717C487.5 717.2 485 718.3 483 718C481 717.7 480.2 716.7 479 715C477.8 713.3 477.2 711.8 476 708C474.8 704.2 472.8 697 472 692C471.2 687 471.5 683.7 471 678C470.5 672.3 470 665.8 469 658C468 650.2 466.3 639.5 465 631C463.7 622.5 464.7 621.3 461 607C457.3 592.7 447.7 561.2 443 545C438.3 528.8 435.5 521 433 510C430.5 499 429.2 487.8 428 479C426.8 470.2 427.3 463.5 426 457C424.7 450.5 424.8 451 420 440C415.2 429 402.3 402.8 397 391C391.7 379.2 390.7 377.8 388 369C385.3 360.2 382.8 347.5 381 338C379.2 328.5 378.3 320.5 377 312C375.7 303.5 374.5 293.5 373 287C371.5 280.5 370.5 278.2 368 273C365.5 267.8 362.3 261.3 358 256C353.7 250.7 346.8 244.8 342 241C337.2 237.2 333.5 235 329 233C324.5 231 319.7 229.7 315 229C310.3 228.3 305.5 228.5 301 229C296.5 229.5 292.7 230.7 288 232C283.3 233.3 277.8 235 273 237C268.2 239 262.8 241 259 244C255.2 247 253.2 251.3 250 255C246.8 258.7 242.3 263.3 240 266C237.7 268.7 237.5 269.3 236 271C234.5 272.7 233.7 274.3 231 276C228.3 277.7 223.5 280 220 281Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 775') where slug = 'montecarlo';
update public.circuits set length_km = 4.361, laps = 70, kind = 'velocidad', overtaking = 60, base_lap_s = 74, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.48, "hasta": 0.57}]'::jsonb, pit_loss_s = 22, corners = '["la curva 1", "T3-T4", "la recta del Casino", "la horquilla de T10", "el Muro de los Campeones"]'::jsonb, layout_path = coalesce(layout_path, 'M706 89C722.2 85.5 743.8 80.3 759 77C774.2 73.7 785.8 71.2 797 69C808.2 66.8 817.2 65 826 64C834.8 63 835.5 61.8 850 63C864.5 64.2 901.2 70 913 71C924.8 72 918.8 70.2 921 69C923.2 67.8 923.8 67.8 926 64C928.2 60.2 932.2 49.7 934 46C935.8 42.3 935.7 43 937 42C938.3 41 940.2 40.2 942 40C943.8 39.8 946.2 40.5 948 41C949.8 41.5 951.5 41.8 953 43C954.5 44.2 955.8 46 957 48C958.2 50 959.5 52.5 960 55C960.5 57.5 960.3 60 960 63C959.7 66 959.3 67.7 958 73C956.7 78.3 953.8 88.8 952 95C950.2 101.2 949.2 105.2 947 110C944.8 114.8 941.8 119.3 939 124C936.2 128.7 936 130.3 930 138C924 145.7 910.5 161.7 903 170C895.5 178.3 888.8 184.3 885 188C881.2 191.7 881.7 191.2 880 192C878.3 192.8 876.7 192.8 875 193C873.3 193.2 872.5 193.7 870 193C867.5 192.3 862.7 189.8 860 189C857.3 188.2 855.8 188 854 188C852.2 188 850.5 188.5 849 189C847.5 189.5 853 184.7 845 191C837 197.3 809.3 220 801 227C792.7 234 797.3 229.8 795 233C792.7 236.2 789.3 242.7 787 246C784.7 249.3 783.8 250.5 781 253C778.2 255.5 773.7 259 770 261C766.3 263 762.8 263.7 759 265C755.2 266.3 750.5 268.2 747 269C743.5 269.8 751 270 738 270C725 270 681.5 269.2 669 269C656.5 268.8 664.7 268.5 663 269C661.3 269.5 660.3 270.8 659 272C657.7 273.2 655.8 274 655 276C654.2 278 653.8 281 654 284C654.2 287 655.5 291.3 656 294C656.5 296.7 657.2 297.7 657 300C656.8 302.3 656 305.7 655 308C654 310.3 652.3 312.3 651 314C649.7 315.7 648.7 316.7 647 318C645.3 319.3 642.8 320.8 641 322C639.2 323.2 638.3 324 636 325C633.7 326 630.5 327 627 328C623.5 329 619.5 330 615 331C610.5 332 604.5 333.3 600 334C595.5 334.7 598.7 334.2 588 335C577.3 335.8 549.5 338.5 536 339C522.5 339.5 515.7 338.2 507 338C498.3 337.8 492 338.3 484 338C476 337.7 466.5 336.8 459 336C451.5 335.2 444.8 334 439 333C433.2 332 439 333.5 424 330C409 326.5 362.7 315.5 349 312C335.3 308.5 343.7 310.3 342 309C340.3 307.7 339.7 305.5 339 304C338.3 302.5 338.2 301.8 338 300C337.8 298.2 338.3 295 338 293C337.7 291 336.8 289.8 336 288C335.2 286.2 334.5 283.8 333 282C331.5 280.2 329.2 278.5 327 277C324.8 275.5 322.7 274.3 320 273C317.3 271.7 325 272.7 311 269C297 265.3 255.2 255.3 236 251C216.8 246.7 207.5 244.7 196 243C184.5 241.3 176.7 241.5 167 241C157.3 240.5 144.3 240.2 138 240C131.7 239.8 132.2 239.8 129 240C125.8 240.2 131.8 238.5 119 241C106.2 243.5 63.8 252.7 52 255C40.2 257.3 49.2 255 48 255C46.8 255 46.2 255.7 45 255C43.8 254.3 41.8 252.7 41 251C40.2 249.3 40 246.5 40 245C40 243.5 40.3 243 41 242C41.7 241 43 239.7 44 239C45 238.3 44 238.3 47 238C50 237.7 55.8 237.7 62 237C68.2 236.3 79 234.7 84 234C89 233.3 89.3 233.5 92 233C94.7 232.5 95.3 233 100 231C104.7 229 113.7 224.2 120 221C126.3 217.8 116.3 220.7 138 212C159.7 203.3 228.8 177 250 169C271.2 161 211 175.7 265 164C319 152.3 520.3 110.3 574 99C627.7 87.7 584.2 96.3 587 96C589.8 95.7 589.7 96.3 591 97C592.3 97.7 594 98.7 595 100C596 101.3 596.2 103.7 597 105C597.8 106.3 598.8 107.2 600 108C601.2 108.8 602.5 109.8 604 110C605.5 110.2 599.3 111 609 109C618.7 107 645.8 101.3 662 98C678.2 94.7 689.8 92.5 706 89Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 379') where slug = 'gilles-villeneuve';
update public.circuits set length_km = 4.361, laps = 70, kind = 'velocidad', overtaking = 60, base_lap_s = 74, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.48, "hasta": 0.57}]'::jsonb, pit_loss_s = 22, corners = '["la curva 1", "T3-T4", "la recta del Casino", "la horquilla de T10", "el Muro de los Campeones"]'::jsonb, layout_path = coalesce(layout_path, 'M706 89C722.2 85.5 743.8 80.3 759 77C774.2 73.7 785.8 71.2 797 69C808.2 66.8 817.2 65 826 64C834.8 63 835.5 61.8 850 63C864.5 64.2 901.2 70 913 71C924.8 72 918.8 70.2 921 69C923.2 67.8 923.8 67.8 926 64C928.2 60.2 932.2 49.7 934 46C935.8 42.3 935.7 43 937 42C938.3 41 940.2 40.2 942 40C943.8 39.8 946.2 40.5 948 41C949.8 41.5 951.5 41.8 953 43C954.5 44.2 955.8 46 957 48C958.2 50 959.5 52.5 960 55C960.5 57.5 960.3 60 960 63C959.7 66 959.3 67.7 958 73C956.7 78.3 953.8 88.8 952 95C950.2 101.2 949.2 105.2 947 110C944.8 114.8 941.8 119.3 939 124C936.2 128.7 936 130.3 930 138C924 145.7 910.5 161.7 903 170C895.5 178.3 888.8 184.3 885 188C881.2 191.7 881.7 191.2 880 192C878.3 192.8 876.7 192.8 875 193C873.3 193.2 872.5 193.7 870 193C867.5 192.3 862.7 189.8 860 189C857.3 188.2 855.8 188 854 188C852.2 188 850.5 188.5 849 189C847.5 189.5 853 184.7 845 191C837 197.3 809.3 220 801 227C792.7 234 797.3 229.8 795 233C792.7 236.2 789.3 242.7 787 246C784.7 249.3 783.8 250.5 781 253C778.2 255.5 773.7 259 770 261C766.3 263 762.8 263.7 759 265C755.2 266.3 750.5 268.2 747 269C743.5 269.8 751 270 738 270C725 270 681.5 269.2 669 269C656.5 268.8 664.7 268.5 663 269C661.3 269.5 660.3 270.8 659 272C657.7 273.2 655.8 274 655 276C654.2 278 653.8 281 654 284C654.2 287 655.5 291.3 656 294C656.5 296.7 657.2 297.7 657 300C656.8 302.3 656 305.7 655 308C654 310.3 652.3 312.3 651 314C649.7 315.7 648.7 316.7 647 318C645.3 319.3 642.8 320.8 641 322C639.2 323.2 638.3 324 636 325C633.7 326 630.5 327 627 328C623.5 329 619.5 330 615 331C610.5 332 604.5 333.3 600 334C595.5 334.7 598.7 334.2 588 335C577.3 335.8 549.5 338.5 536 339C522.5 339.5 515.7 338.2 507 338C498.3 337.8 492 338.3 484 338C476 337.7 466.5 336.8 459 336C451.5 335.2 444.8 334 439 333C433.2 332 439 333.5 424 330C409 326.5 362.7 315.5 349 312C335.3 308.5 343.7 310.3 342 309C340.3 307.7 339.7 305.5 339 304C338.3 302.5 338.2 301.8 338 300C337.8 298.2 338.3 295 338 293C337.7 291 336.8 289.8 336 288C335.2 286.2 334.5 283.8 333 282C331.5 280.2 329.2 278.5 327 277C324.8 275.5 322.7 274.3 320 273C317.3 271.7 325 272.7 311 269C297 265.3 255.2 255.3 236 251C216.8 246.7 207.5 244.7 196 243C184.5 241.3 176.7 241.5 167 241C157.3 240.5 144.3 240.2 138 240C131.7 239.8 132.2 239.8 129 240C125.8 240.2 131.8 238.5 119 241C106.2 243.5 63.8 252.7 52 255C40.2 257.3 49.2 255 48 255C46.8 255 46.2 255.7 45 255C43.8 254.3 41.8 252.7 41 251C40.2 249.3 40 246.5 40 245C40 243.5 40.3 243 41 242C41.7 241 43 239.7 44 239C45 238.3 44 238.3 47 238C50 237.7 55.8 237.7 62 237C68.2 236.3 79 234.7 84 234C89 233.3 89.3 233.5 92 233C94.7 232.5 95.3 233 100 231C104.7 229 113.7 224.2 120 221C126.3 217.8 116.3 220.7 138 212C159.7 203.3 228.8 177 250 169C271.2 161 211 175.7 265 164C319 152.3 520.3 110.3 574 99C627.7 87.7 584.2 96.3 587 96C589.8 95.7 589.7 96.3 591 97C592.3 97.7 594 98.7 595 100C596 101.3 596.2 103.7 597 105C597.8 106.3 598.8 107.2 600 108C601.2 108.8 602.5 109.8 604 110C605.5 110.2 599.3 111 609 109C618.7 107 645.8 101.3 662 98C678.2 94.7 689.8 92.5 706 89Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 379') where slug = 'montreal';
update public.circuits set length_km = 4.318, laps = 71, kind = 'velocidad', overtaking = 70, base_lap_s = 68, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.34, "hasta": 0.43}, {"desde": 0.62, "hasta": 0.71}]'::jsonb, pit_loss_s = 19, corners = '["la subida a T1", "la horquilla de T3", "la curva 4", "Remus (T7)", "Graz (T9-T10)"]'::jsonb, layout_path = coalesce(layout_path, 'M653 560C607.5 572.3 626.7 567 590 577C553.3 587 461 612.8 433 620C405 627.2 425 621 422 620C419 619 418.2 619 415 614C411.8 609 411.5 602.7 403 590C394.5 577.3 377.5 556.5 364 538C350.5 519.5 334.3 497.5 322 479C309.7 460.5 300.3 444.3 290 427C279.7 409.7 273.2 401.5 260 375C246.8 348.5 221.5 290.5 211 268C200.5 245.5 202.7 250.3 197 240C191.3 229.7 185.7 218.2 177 206C168.3 193.8 159.2 182.3 145 167C130.8 151.7 109 131 92 114C75 97 51.7 74.2 43 65C34.3 55.8 40.5 61.2 40 59C39.5 56.8 39 53.8 40 52C41 50.2 42.8 49 46 48C49.2 47 50.2 47 59 46C67.8 45 85.7 43 99 42C112.3 41 125.5 40.3 139 40C152.5 39.7 166.5 39.3 180 40C193.5 40.7 205.8 42 220 44C234.2 46 234.2 46.2 265 52C295.8 57.8 371 73.2 405 79C439 84.8 435.5 84.7 469 87C502.5 89.3 581.3 91.3 606 93C630.7 94.7 614 95.2 617 97C620 98.8 622.3 101.3 624 104C625.7 106.7 626.7 110 627 113C627.3 116 626.7 119.2 626 122C625.3 124.8 625.8 125.3 623 130C620.2 134.7 613.2 144.5 609 150C604.8 155.5 603.2 157.8 598 163C592.8 168.2 585 176 578 181C571 186 564.2 189.7 556 193C547.8 196.3 538.3 198.8 529 201C519.7 203.2 509.8 205.5 500 206C490.2 206.5 494.5 207.5 470 204C445.5 200.5 375.2 187.8 353 185C330.8 182.2 341.8 185.8 337 187C332.2 188.2 328 190 324 192C320 194 316.5 196 313 199C309.5 202 305.7 206.2 303 210C300.3 213.8 298.5 217.7 297 222C295.5 226.3 294.7 231.7 294 236C293.3 240.3 292.8 243.7 293 248C293.2 252.3 294 258.2 295 262C296 265.8 288.8 252.8 299 271C309.2 289.2 345 352.7 356 371C367 389.3 361 377.7 365 381C369 384.3 374.5 388.7 380 391C385.5 393.3 392.3 394.7 398 395C403.7 395.3 408.3 394.5 414 393C419.7 391.5 427.2 388.7 432 386C436.8 383.3 439.3 380.8 443 377C446.7 373.2 450.3 367.5 454 363C457.7 358.5 461.3 354.2 465 350C468.7 345.8 472 341.5 476 338C480 334.5 484.2 332 489 329C493.8 326 498.7 322.8 505 320C511.3 317.2 519.5 314.2 527 312C534.5 309.8 515.8 308.5 550 307C584.2 305.5 678.3 304.3 732 303C785.7 301.7 846.2 299.5 872 299C897.8 298.5 882.2 299 887 300C891.8 301 896.7 302.8 901 305C905.3 307.2 909.3 309.7 913 313C916.7 316.3 920.2 320.3 923 325C925.8 329.7 924.2 322.2 930 341C935.8 359.8 953 420.5 958 438C963 455.5 960 443.5 960 446C960 448.5 958.8 451 958 453C957.2 455 957.3 455.7 955 458C952.7 460.3 948.3 464 944 467C939.7 470 934.7 473 929 476C923.3 479 916.8 482 910 485C903.2 488 895.8 491 888 494C880.2 497 902.2 492 863 503C823.8 514 698.5 547.7 653 560Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 660') where slug = 'red-bull-ring';
update public.circuits set length_km = 7.004, laps = 44, kind = 'velocidad', overtaking = 65, base_lap_s = 106, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.48, "hasta": 0.57}]'::jsonb, pit_loss_s = 22, corners = '["La Source", "Eau Rouge", "Raidillon", "Les Combes", "Pouhon", "Blanchimont", "la chicana de la parada"]'::jsonb, layout_path = coalesce(layout_path, 'M138 436C109.2 452.3 64.5 478.3 49 487C33.5 495.7 46.2 488.3 45 488C43.8 487.7 42.8 486.2 42 485C41.2 483.8 40.2 482.7 40 481C39.8 479.3 39.3 478.7 41 475C42.7 471.3 45.3 468.5 50 459C54.7 449.5 63.8 428 69 418C74.2 408 76.5 405.5 81 399C85.5 392.5 91 385.5 96 379C101 372.5 105.8 365.5 111 360C116.2 354.5 109 361.2 127 346C145 330.8 202.8 282.8 219 269C235.2 255.2 222.2 265.5 224 263C225.8 260.5 227.2 258.3 230 254C232.8 249.7 238 241 241 237C244 233 245.2 232.2 248 230C250.8 227.8 254.8 225.7 258 224C261.2 222.3 263.8 221.2 267 220C270.2 218.8 272.3 217.8 277 217C281.7 216.2 290.8 215.5 295 215C299.2 214.5 299.8 214.5 302 214C304.2 213.5 305.7 213.2 308 212C310.3 210.8 304.5 214.2 316 207C327.5 199.8 360.3 179.3 377 169C393.7 158.7 407.2 150.2 416 145C424.8 139.8 425.8 139.8 430 138C434.2 136.2 436.3 135.5 441 134C445.7 132.5 437.3 135 458 129C478.7 123 520.2 111 565 98C609.8 85 693.7 60.5 727 51C760.3 41.5 757.5 42.8 765 41C772.5 39.2 769.7 40 772 40C774.3 40 777 40.2 779 41C781 41.8 782.3 43.5 784 45C785.7 46.5 787.5 48 789 50C790.5 52 791.7 55.2 793 57C794.3 58.8 795.7 59.8 797 61C798.3 62.2 799.2 63.2 801 64C802.8 64.8 805.7 65.7 808 66C810.3 66.3 806.8 67.5 815 66C823.2 64.5 848.7 58.5 857 57C865.3 55.5 862.7 56.8 865 57C867.3 57.2 868.8 57 871 58C873.2 59 876 61.2 878 63C880 64.8 869.8 50.2 883 69C896.2 87.8 944.2 157 957 176C969.8 195 959.5 180.8 960 183C960.5 185.2 960.3 186.7 960 189C959.7 191.3 959 194.8 958 197C957 199.2 955.7 200.3 954 202C952.3 203.7 950 206 948 207C946 208 944.2 207.7 942 208C939.8 208.3 937.2 209.2 935 209C932.8 208.8 931 208 929 207C927 206 924.8 204.7 923 203C921.2 201.3 923.7 205.7 918 197C912.3 188.3 894.7 159.5 889 151C883.3 142.5 885.7 147.3 884 146C882.3 144.7 880.8 143.7 879 143C877.2 142.3 875.2 142.2 873 142C870.8 141.8 876.7 138.7 866 142C855.3 145.3 822.3 157.7 809 162C795.7 166.3 801.8 164.8 786 168C770.2 171.2 732.8 177.7 714 181C695.2 184.3 681 186.7 673 188C665 189.3 668.3 188.2 666 189C663.7 189.8 661.2 191.7 659 193C656.8 194.3 655.2 195.2 653 197C650.8 198.8 648 201.5 646 204C644 206.5 642.3 209.3 641 212C639.7 214.7 638.7 217.3 638 220C637.3 222.7 637.5 222 637 228C636.5 234 635.2 249.5 635 256C634.8 262.5 635.3 263.5 636 267C636.7 270.5 637.8 273.7 639 277C640.2 280.3 641.5 284 643 287C644.5 290 645.7 292.2 648 295C650.3 297.8 654 301.5 657 304C660 306.5 662.5 307.8 666 310C669.5 312.2 665 311.5 678 317C691 322.5 723.2 334.8 744 343C764.8 351.2 791.7 361.2 803 366C814.3 370.8 809.5 370 812 372C814.5 374 816.2 375.7 818 378C819.8 380.3 821.8 383.3 823 386C824.2 388.7 824.5 391.3 825 394C825.5 396.7 826.2 399.5 826 402C825.8 404.5 824.8 406.7 824 409C823.2 411.3 822.7 413 821 416C819.3 419 815.7 424 814 427C812.3 430 811.8 431.5 811 434C810.2 436.5 809.2 439.2 809 442C808.8 444.8 809.3 448.2 810 451C810.7 453.8 811.7 456.5 813 459C814.3 461.5 816.3 464.2 818 466C819.7 467.8 821 468.5 823 470C825 471.5 817.5 467 830 475C842.5 483 886 510 898 518C910 526 900.8 521.3 902 523C903.2 524.7 904.3 526.2 905 528C905.7 529.8 905.8 531.8 906 534C906.2 536.2 906.5 538.7 906 541C905.5 543.3 907 542 903 548C899 554 887.7 569.3 882 577C876.3 584.7 872.2 590.5 869 594C865.8 597.5 865 596.5 863 598C861 599.5 859.2 601.8 857 603C854.8 604.2 852.5 604.3 850 605C847.5 605.7 844.7 606.5 842 607C839.3 607.5 836.8 608.2 834 608C831.2 607.8 827.8 606.8 825 606C822.2 605.2 820.2 604.2 817 603C813.8 601.8 810.5 600.5 806 599C801.5 597.5 795.7 596.5 790 594C784.3 591.5 777.7 587.7 772 584C766.3 580.3 761.7 576.7 756 572C750.3 567.3 745.7 563.3 738 556C730.3 548.7 716.8 535.5 710 528C703.2 520.5 700.5 516.2 697 511C693.5 505.8 696.7 511.3 689 497C681.3 482.7 658.3 438.8 651 425C643.7 411.2 647.3 417.5 645 414C642.7 410.5 639.7 407.2 637 404C634.3 400.8 632 397.8 629 395C626 392.2 622.3 389.5 619 387C615.7 384.5 613.7 382.8 609 380C604.3 377.2 596.8 372.8 591 370C585.2 367.2 583.5 367.2 574 363C564.5 358.8 542.2 348.7 534 345C525.8 341.3 528 341.8 525 341C522 340.2 519.5 340.3 516 340C512.5 339.7 507.7 338.8 504 339C500.3 339.2 500.3 338.8 494 341C487.7 343.2 475.7 348.3 466 352C456.3 355.7 447.2 358.8 436 363C424.8 367.2 407.5 374 399 377C390.5 380 390.2 379.8 385 381C379.8 382.2 373.3 383.2 368 384C362.7 384.8 357.8 385.3 353 386C348.2 386.7 351.3 387 339 388C326.7 389 289.7 391.5 279 392C268.3 392.5 276.2 391.5 275 391C273.8 390.5 272.7 390 272 389C271.3 388 271 386.8 271 385C271 383.2 271.8 380.2 272 378C272.2 375.8 272.2 373.8 272 372C271.8 370.2 271.7 368.3 271 367C270.3 365.7 269.2 364.5 268 364C266.8 363.5 265.5 363.7 264 364C262.5 364.3 266 361.8 259 366C252 370.2 242.2 377.3 222 389C201.8 400.7 166.8 419.7 138 436Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 648') where slug = 'spa-francorchamps';
update public.circuits set length_km = 5.793, laps = 53, kind = 'velocidad', overtaking = 75, base_lap_s = 84, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.34, "hasta": 0.43}, {"desde": 0.62, "hasta": 0.71}]'::jsonb, pit_loss_s = 24, corners = '["la chicana de Rettifilo", "Curva Grande", "Della Roggia", "Lesmo 1 y 2", "Ascari", "Parabolica"]'::jsonb, layout_path = coalesce(layout_path, 'M624 556C587 552.5 485 543.8 442 540C399 536.2 379.2 534.3 366 533C352.8 531.7 363.8 532.5 363 532C362.2 531.5 361.3 530.7 361 530C360.7 529.3 361 529 361 528C361 527 361 525.2 361 524C361 522.8 361 522 361 521C361 520 361.2 518.8 361 518C360.8 517.2 360.7 516.5 360 516C359.3 515.5 357.8 515.3 357 515C356.2 514.7 355.7 514.2 355 514C354.3 513.8 360.2 512.2 353 514C345.8 515.8 320.8 522.8 312 525C303.2 527.2 303.7 526.7 300 527C296.3 527.3 293.5 527 290 527C286.5 527 289.8 527.8 279 527C268.2 526.2 235.5 523 225 522C214.5 521 218.8 521.5 216 521C213.2 520.5 210.8 519.8 208 519C205.2 518.2 202.2 517.2 199 516C195.8 514.8 192.2 513.3 189 512C185.8 510.7 183.3 509.8 180 508C176.7 506.2 172.2 503.3 169 501C165.8 498.7 164 496.7 161 494C158 491.3 154.2 488.2 151 485C147.8 481.8 144.8 478.5 142 475C139.2 471.5 136.5 467.8 134 464C131.5 460.2 129.2 456.2 127 452C124.8 447.8 122.8 443.5 121 439C119.2 434.5 117.5 429.8 116 425C114.5 420.2 113.2 415.3 112 410C110.8 404.7 109.8 398.7 109 393C108.2 387.3 108.2 390 107 376C105.8 362 103.7 333.8 102 309C100.3 284.2 98 241.5 97 227C96 212.5 96.3 223.2 96 222C95.7 220.8 95.5 220.7 95 220C94.5 219.3 95 218.8 93 218C91 217.2 85.2 215.7 83 215C80.8 214.3 80.7 214.5 80 214C79.3 213.5 79.3 213 79 212C78.7 211 78.5 210.5 78 208C77.5 205.5 76.8 200.8 76 197C75.2 193.2 74.5 189.8 73 185C71.5 180.2 72.2 183.7 67 168C61.8 152.3 46.5 104.8 42 91C37.5 77.2 40.3 87.2 40 85C39.7 82.8 39.8 80.2 40 78C40.2 75.8 40.5 73.7 41 72C41.5 70.3 42.3 69.3 43 68C43.7 66.7 44.2 65.3 45 64C45.8 62.7 46.7 61.5 48 60C49.3 58.5 51.3 56.2 53 55C54.7 53.8 56.3 53.7 58 53C59.7 52.3 61.3 51.5 63 51C64.7 50.5 61 50.8 68 50C75 49.2 88.5 47.7 105 46C121.5 44.3 155.7 41 167 40C178.3 39 171.5 39.8 173 40C174.5 40.2 175 40.5 176 41C177 41.5 178 42.3 179 43C180 43.7 181 43.8 182 45C183 46.2 180 40.8 185 50C190 59.2 203.7 84.8 212 100C220.3 115.2 228.8 130 235 141C241.2 152 245.5 159.7 249 166C252.5 172.3 253.2 174.7 256 179C258.8 183.3 263.2 188.2 266 192C268.8 195.8 270.5 198.8 273 202C275.5 205.2 273.3 202 281 211C288.7 220 307.8 243.3 319 256C330.2 268.7 333.5 270.7 348 287C362.5 303.3 390.3 336.2 406 354C421.7 371.8 435.2 386.3 442 394C448.8 401.7 445.5 398.7 447 400C448.5 401.3 449.8 401.7 451 402C452.2 402.3 452.7 402 454 402C455.3 402 456.7 402.2 459 402C461.3 401.8 465.7 401.3 468 401C470.3 400.7 471 400.2 473 400C475 399.8 478.2 399.8 480 400C481.8 400.2 482.3 400.5 484 401C485.7 401.5 488 402.3 490 403C492 403.7 494 404 496 405C498 406 500 407.5 502 409C504 410.5 506.2 412.2 508 414C509.8 415.8 511.5 418.2 513 420C514.5 421.8 515.8 423.7 517 425C518.2 426.3 518.8 427.3 520 428C521.2 428.7 522.2 428.5 524 429C525.8 429.5 524.3 430 531 431C537.7 432 552.5 433.5 564 435C575.5 436.5 540.5 433.7 600 440C659.5 446.3 865.5 467.3 921 473C976.5 478.7 930.2 473.5 933 474C935.8 474.5 936.2 475.3 938 476C939.8 476.7 942.3 477 944 478C945.7 479 946.7 480.7 948 482C949.3 483.3 950.7 484.3 952 486C953.3 487.7 954.8 489.8 956 492C957.2 494.2 958.3 496.5 959 499C959.7 501.5 959.8 504.7 960 507C960.2 509.3 960.3 511 960 513C959.7 515 958.7 516.8 958 519C957.3 521.2 957 523.7 956 526C955 528.3 953.2 531 952 533C950.8 535 950.3 536.2 949 538C947.7 539.8 946 541.8 944 544C942 546.2 939.3 549 937 551C934.7 553 932.3 554.5 930 556C927.7 557.5 925.5 558.8 923 560C920.5 561.2 918 561.8 915 563C912 564.2 908.2 566 905 567C901.8 568 898.8 568.5 896 569C893.2 569.5 891.5 569.5 888 570C884.5 570.5 879.2 571.7 875 572C870.8 572.3 867 572 863 572C859 572 857 571.8 851 572C845 572.2 834.3 572.8 827 573C819.7 573.2 814 573 807 573C800 573 793.5 573.5 785 573C776.5 572.5 776.2 572 756 570C735.8 568 686 563.3 664 561C642 558.7 661 559.5 624 556Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 613') where slug = 'monza';
update public.circuits set length_km = 4.309, laps = 71, kind = 'mixto', overtaking = 75, base_lap_s = 73, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.48, "hasta": 0.57}]'::jsonb, pit_loss_s = 20, corners = '["la S de Senna", "Curva 3", "Descida do Lago", "Ferradura", "Mergulho", "Juncao", "la subida a boxes"]'::jsonb, layout_path = coalesce(layout_path, 'M700 565C742.2 554.2 863.2 522.5 900 513C936.8 503.5 915.5 509.8 921 508C926.5 506.2 928 505 933 502C938 499 947.2 493 951 490C954.8 487 954.5 486.5 956 484C957.5 481.5 959.3 478 960 475C960.7 472 960.3 469.2 960 466C959.7 462.8 958.8 458.7 958 456C957.2 453.3 958 453.7 955 450C952 446.3 945.3 439.2 940 434C934.7 428.8 926.7 422.5 923 419C919.3 415.5 919.2 415.3 918 413C916.8 410.7 916.5 407.8 916 405C915.5 402.2 914.5 399.3 915 396C915.5 392.7 915.8 391 919 385C922.2 379 930.2 367.5 934 360C937.8 352.5 940 345.8 942 340C944 334.2 945 329.7 946 325C947 320.3 947.5 316.3 948 312C948.5 307.7 949.2 304.2 949 299C948.8 293.8 947.8 286.3 947 281C946.2 275.7 945.7 272.2 944 267C942.3 261.8 939.7 255.5 937 250C934.3 244.5 931.5 239.3 928 234C924.5 228.7 920.3 222.7 916 218C911.7 213.3 906.7 209.8 902 206C897.3 202.2 892.7 198 888 195C883.3 192 878.8 190.2 874 188C869.2 185.8 875 187.2 859 182C843 176.8 798.2 162.8 778 157C757.8 151.2 756.2 151.7 738 147C719.8 142.3 695.2 135.7 669 129C642.8 122.3 619.7 117 581 107C542.3 97 469.7 77.5 437 69C404.3 60.5 399.8 59.8 385 56C370.2 52.2 357 48.3 348 46C339 43.7 335.7 43 331 42C326.3 41 323.5 40.2 320 40C316.5 39.8 312.8 40.3 310 41C307.2 41.7 305.5 42.7 303 44C300.5 45.3 297.5 46.5 295 49C292.5 51.5 289.8 55.5 288 59C286.2 62.5 285.3 65.3 284 70C282.7 74.7 282.2 76 280 87C277.8 98 273 124.5 271 136C269 147.5 268.3 150.7 268 156C267.7 161.3 268.5 163.7 269 168C269.5 172.3 270 177.3 271 182C272 186.7 273 191.7 275 196C277 200.3 280.7 204 283 208C285.3 212 286.3 216 289 220C291.7 224 295.3 228.2 299 232C302.7 235.8 305.7 238.7 311 243C316.3 247.3 316.3 247.2 331 258C345.7 268.8 380.8 294.7 399 308C417.2 321.3 427.2 328.8 440 338C452.8 347.2 464 354.3 476 363C488 371.7 502.7 383 512 390C521.3 397 526 400.7 532 405C538 409.3 544 412.8 548 416C552 419.2 553.8 421.3 556 424C558.2 426.7 559.3 428.5 561 432C562.7 435.5 564.8 440.7 566 445C567.2 449.3 567.8 452.3 568 458C568.2 463.7 567.5 473.3 567 479C566.5 484.7 566 488 565 492C564 496 562.3 499.5 561 503C559.7 506.5 559.2 508.7 557 513C554.8 517.3 550.7 524.8 548 529C545.3 533.2 543.3 535.7 541 538C538.7 540.3 537 541.3 534 543C531 544.7 527.2 546.5 523 548C518.8 549.5 514.8 550.5 509 552C503.2 553.5 494.7 555.5 488 557C481.3 558.5 478 559.3 469 561C460 562.7 442.3 565.8 434 567C425.7 568.2 423.8 567.8 419 568C414.2 568.2 409.3 568.7 405 568C400.7 567.3 395.8 565.5 393 564C390.2 562.5 389.2 560.5 388 559C386.8 557.5 386.7 556.5 386 555C385.3 553.5 384.5 552 384 550C383.5 548 382.8 545.3 383 543C383.2 540.7 384.2 538.3 385 536C385.8 533.7 385 533.5 388 529C391 524.5 399.7 513.7 403 509C406.3 504.3 406.8 503.5 408 501C409.2 498.5 409.3 496.2 410 494C410.7 491.8 411.7 490.2 412 488C412.3 485.8 412.2 483.2 412 481C411.8 478.8 411.7 477.7 411 475C410.3 472.3 410 468.5 408 465C406 461.5 402 456.8 399 454C396 451.2 393.2 449.5 390 448C386.8 446.5 383.2 445.7 380 445C376.8 444.3 374.2 443.8 371 444C367.8 444.2 364 445.2 361 446C358 446.8 356.3 447 353 449C349.7 451 344.3 455.2 341 458C337.7 460.8 338.8 460.2 333 466C327.2 471.8 313.2 486.2 306 493C298.8 499.8 295 503 290 507C285 511 281.7 514.2 276 517C270.3 519.8 263.3 521.8 256 524C248.7 526.2 238.3 528.7 232 530C225.7 531.3 222.5 531.5 218 532C213.5 532.5 209 532.8 205 533C201 533.2 197 533.8 194 533C191 532.2 189 529.3 187 528C185 526.7 183.2 526.5 182 525C180.8 523.5 180.5 520.7 180 519C179.5 517.3 179 516.7 179 515C179 513.3 179.3 511.2 180 509C180.7 506.8 176.2 508.8 183 502C189.8 495.2 209.3 478.5 221 468C232.7 457.5 247 444.7 253 439C259 433.3 255 436.7 257 434C259 431.3 263 426.5 265 423C267 419.5 267.8 416 269 413C270.2 410 271.3 408 272 405C272.7 402 272.7 398.2 273 395C273.3 391.8 273.8 389.3 274 386C274.2 382.7 274.3 379.7 274 375C273.7 370.3 273 363 272 358C271 353 270 349.5 268 345C266 340.5 263.3 335.7 260 331C256.7 326.3 251.7 320.7 248 317C244.3 313.3 241.5 311.7 238 309C234.5 306.3 234.7 306 227 301C219.3 296 204.8 286.8 192 279C179.2 271.2 164.5 262.7 150 254C135.5 245.3 113.3 231.8 105 227C96.7 222.2 101.8 225.5 100 225C98.2 224.5 96 223.8 94 224C92 224.2 90.2 225.2 88 226C85.8 226.8 83.2 227.5 81 229C78.8 230.5 77.2 231.5 75 235C72.8 238.5 70.5 244 68 250C65.5 256 64 260.3 60 271C56 281.7 47 305.5 44 314C41 322.5 42.7 318.8 42 322C41.3 325.2 40 327.5 40 333C40 338.5 41 348.2 42 355C43 361.8 44 364 46 374C48 384 51.8 405.8 54 415C56.2 424.2 56.2 422.2 59 429C61.8 435.8 68 449.2 71 456C74 462.8 73.2 462.3 77 470C80.8 477.7 89.7 494.5 94 502C98.3 509.5 100 511 103 515C106 519 108.7 522.3 112 526C115.3 529.7 119.5 533.7 123 537C126.5 540.3 129.2 543.2 133 546C136.8 548.8 141.2 551.5 146 554C150.8 556.5 156.5 558.8 162 561C167.5 563.2 170.5 564.5 179 567C187.5 569.5 200 572.8 213 576C226 579.2 242.8 583.2 257 586C271.2 588.8 283.8 589.8 298 593C312.2 596.2 329.2 601.8 342 605C354.8 608.2 365.7 609.7 375 612C384.3 614.3 391.5 617.5 398 619C404.5 620.5 407.5 620.7 414 621C420.5 621.3 428.8 621.2 437 621C445.2 620.8 455.2 620.7 463 620C470.8 619.3 476.7 618.3 484 617C491.3 615.7 497.7 614.3 507 612C516.3 609.7 516.7 608.7 540 603C563.3 597.3 620.3 584.3 647 578C673.7 571.7 657.8 575.8 700 565Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 661') where slug = 'interlagos';
update public.circuits set length_km = 5.476, laps = 64, kind = 'mixto', overtaking = 45, base_lap_s = 86, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.48, "hasta": 0.57}]'::jsonb, pit_loss_s = 21, corners = '["la curva 1", "el Ombú", "la horquilla", "la recta larga", "el curvón"]'::jsonb, layout_path = coalesce(layout_path, 'M439 359C501.8 264.5 570.3 161.7 606 110C641.7 58.3 642.5 60.7 653 49C663.5 37.3 662.5 41 669 40C675.5 39 684.8 39.8 692 43C699.2 46.2 706.2 52.5 712 59C717.8 65.5 723.8 74.8 727 82C730.2 89.2 730.3 81 731 102C731.7 123 732 186.8 731 208C730 229.2 728.8 221.2 725 229C721.2 236.8 734.8 225.3 708 255C681.2 284.7 588.8 378.8 564 407C539.2 435.2 560.2 419.2 559 424C557.8 428.8 556.7 431.8 557 436C557.3 440.2 559 444.8 561 449C563 453.2 564.8 457.3 569 461C573.2 464.7 580.8 468.8 586 471C591.2 473.2 595 473.8 600 474C605 474.2 582.2 488.5 616 472C649.8 455.5 769.8 394 803 375C836.2 356 812 363.2 815 358C818 352.8 819.2 350.3 821 344C822.8 337.7 825.7 328.5 826 320C826.3 311.5 826.2 303.2 823 293C819.8 282.8 810.5 268.2 807 259C803.5 249.8 803.3 244.3 802 238C800.7 231.7 797.8 238.8 799 221C800.2 203.2 805.8 150.2 809 131C812.2 111.8 812.7 114.2 818 106C823.3 97.8 832.5 87.8 841 82C849.5 76.2 859.3 72.8 869 71C878.7 69.2 889.5 69 899 71C908.5 73 917.8 77.8 926 83C934.2 88.2 942.3 93.3 948 102C953.7 110.7 958.2 126.5 960 135C961.8 143.5 967.8 71.5 959 153C950.2 234.5 917.5 540.2 907 624C896.5 707.8 901 645.3 896 656C891 666.7 883.7 679 877 688C870.3 697 864.2 702.5 856 710C847.8 717.5 839.5 725.8 828 733C816.5 740.2 829 744.7 787 753C745 761.3 614.8 778.7 576 783C537.2 787.3 559.5 781.2 554 779C548.5 776.8 546.2 774.3 543 770C539.8 765.7 535.7 759.2 535 753C534.3 746.8 536.7 738.7 539 733C541.3 727.3 544.5 722.5 549 719C553.5 715.5 550.5 714.7 566 712C581.5 709.3 627.2 705.8 642 703C656.8 700.2 649.8 699.3 655 695C660.2 690.7 667.7 681.7 673 677C678.3 672.3 681.3 669.2 687 667C692.7 664.8 695 665.2 707 664C719 662.8 747.2 662.3 759 660C770.8 657.7 772.7 654.3 778 650C783.3 645.7 787.5 639.8 791 634C794.5 628.2 796.8 632.8 799 615C801.2 597.2 804 544.7 804 527C804 509.3 801.5 514.3 799 509C796.5 503.7 792.8 498.8 789 495C785.2 491.2 781 488 776 486C771 484 764.7 483.5 759 483C753.3 482.5 796 455.8 742 483C688 510.2 487.7 616.7 435 646C382.3 675.3 427.8 654.5 426 659C424.2 663.5 423.3 668.7 424 673C424.7 677.3 426.8 681 430 685C433.2 689 437.7 692.8 443 697C448.3 701.2 457.7 705.7 462 710C466.3 714.3 469.2 717.7 469 723C468.8 728.3 468.7 731.7 461 742C453.3 752.3 432.2 775.2 423 785C413.8 794.8 413.2 796.8 406 801C398.8 805.2 435.8 801.5 380 810C324.2 818.5 125.2 845.3 71 852C16.8 858.7 59.5 852.7 55 850C50.5 847.3 46.5 841.8 44 836C41.5 830.2 39.5 821.5 40 815C40.5 808.5 43.8 802 47 797C50.2 792 52.5 789.8 59 785C65.5 780.2 79 770.8 86 768C93 765.2 96 766.2 101 768C106 769.8 111.5 776.8 116 779C120.5 781.2 123.3 781.5 128 781C132.7 780.5 138.7 778.7 144 776C149.3 773.3 154.2 770.2 160 765C165.8 759.8 167.5 759.7 179 745C190.5 730.3 185.7 741.3 229 677C272.3 612.7 376.2 453.5 439 359Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 892') where slug = 'autodromo-oscar-y-juan-galvez';
update public.circuits set length_km = 5.476, laps = 64, kind = 'mixto', overtaking = 45, base_lap_s = 86, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.48, "hasta": 0.57}]'::jsonb, pit_loss_s = 21, corners = '["la curva 1", "el Ombú", "la horquilla", "la recta larga", "el curvón"]'::jsonb, layout_path = coalesce(layout_path, 'M439 359C501.8 264.5 570.3 161.7 606 110C641.7 58.3 642.5 60.7 653 49C663.5 37.3 662.5 41 669 40C675.5 39 684.8 39.8 692 43C699.2 46.2 706.2 52.5 712 59C717.8 65.5 723.8 74.8 727 82C730.2 89.2 730.3 81 731 102C731.7 123 732 186.8 731 208C730 229.2 728.8 221.2 725 229C721.2 236.8 734.8 225.3 708 255C681.2 284.7 588.8 378.8 564 407C539.2 435.2 560.2 419.2 559 424C557.8 428.8 556.7 431.8 557 436C557.3 440.2 559 444.8 561 449C563 453.2 564.8 457.3 569 461C573.2 464.7 580.8 468.8 586 471C591.2 473.2 595 473.8 600 474C605 474.2 582.2 488.5 616 472C649.8 455.5 769.8 394 803 375C836.2 356 812 363.2 815 358C818 352.8 819.2 350.3 821 344C822.8 337.7 825.7 328.5 826 320C826.3 311.5 826.2 303.2 823 293C819.8 282.8 810.5 268.2 807 259C803.5 249.8 803.3 244.3 802 238C800.7 231.7 797.8 238.8 799 221C800.2 203.2 805.8 150.2 809 131C812.2 111.8 812.7 114.2 818 106C823.3 97.8 832.5 87.8 841 82C849.5 76.2 859.3 72.8 869 71C878.7 69.2 889.5 69 899 71C908.5 73 917.8 77.8 926 83C934.2 88.2 942.3 93.3 948 102C953.7 110.7 958.2 126.5 960 135C961.8 143.5 967.8 71.5 959 153C950.2 234.5 917.5 540.2 907 624C896.5 707.8 901 645.3 896 656C891 666.7 883.7 679 877 688C870.3 697 864.2 702.5 856 710C847.8 717.5 839.5 725.8 828 733C816.5 740.2 829 744.7 787 753C745 761.3 614.8 778.7 576 783C537.2 787.3 559.5 781.2 554 779C548.5 776.8 546.2 774.3 543 770C539.8 765.7 535.7 759.2 535 753C534.3 746.8 536.7 738.7 539 733C541.3 727.3 544.5 722.5 549 719C553.5 715.5 550.5 714.7 566 712C581.5 709.3 627.2 705.8 642 703C656.8 700.2 649.8 699.3 655 695C660.2 690.7 667.7 681.7 673 677C678.3 672.3 681.3 669.2 687 667C692.7 664.8 695 665.2 707 664C719 662.8 747.2 662.3 759 660C770.8 657.7 772.7 654.3 778 650C783.3 645.7 787.5 639.8 791 634C794.5 628.2 796.8 632.8 799 615C801.2 597.2 804 544.7 804 527C804 509.3 801.5 514.3 799 509C796.5 503.7 792.8 498.8 789 495C785.2 491.2 781 488 776 486C771 484 764.7 483.5 759 483C753.3 482.5 796 455.8 742 483C688 510.2 487.7 616.7 435 646C382.3 675.3 427.8 654.5 426 659C424.2 663.5 423.3 668.7 424 673C424.7 677.3 426.8 681 430 685C433.2 689 437.7 692.8 443 697C448.3 701.2 457.7 705.7 462 710C466.3 714.3 469.2 717.7 469 723C468.8 728.3 468.7 731.7 461 742C453.3 752.3 432.2 775.2 423 785C413.8 794.8 413.2 796.8 406 801C398.8 805.2 435.8 801.5 380 810C324.2 818.5 125.2 845.3 71 852C16.8 858.7 59.5 852.7 55 850C50.5 847.3 46.5 841.8 44 836C41.5 830.2 39.5 821.5 40 815C40.5 808.5 43.8 802 47 797C50.2 792 52.5 789.8 59 785C65.5 780.2 79 770.8 86 768C93 765.2 96 766.2 101 768C106 769.8 111.5 776.8 116 779C120.5 781.2 123.3 781.5 128 781C132.7 780.5 138.7 778.7 144 776C149.3 773.3 154.2 770.2 160 765C165.8 759.8 167.5 759.7 179 745C190.5 730.3 185.7 741.3 229 677C272.3 612.7 376.2 453.5 439 359Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 892') where slug = 'oscar-y-juan-galvez';
update public.circuits set length_km = 4.657, laps = 66, kind = 'mixto', overtaking = 35, base_lap_s = 82, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.48, "hasta": 0.57}]'::jsonb, pit_loss_s = 24, corners = '["la curva 1", "Campsa", "la última curva"]'::jsonb, layout_path = coalesce(layout_path, 'M451 199C515.2 239.7 564.8 271.7 605 297C645.2 322.3 662.8 332.7 692 351C721.2 369.3 749.5 388 780 407C810.5 426 854 452 875 465C896 478 899.7 480.5 906 485C912.3 489.5 910.8 490 913 492C915.2 494 917.7 495.3 919 497C920.3 498.7 920.5 499.7 921 502C921.5 504.3 922 508.2 922 511C922 513.8 921.3 516.7 921 519C920.7 521.3 920.7 523 920 525C919.3 527 919.7 526.7 917 531C914.3 535.3 906.7 546.5 904 551C901.3 555.5 902 555 901 558C900 561 898.5 565.7 898 569C897.5 572.3 897.5 574.3 898 578C898.5 581.7 899.7 587.5 901 591C902.3 594.5 898.2 588.3 906 599C913.8 609.7 940.3 644.3 948 655C955.7 665.7 950.8 660.3 952 663C953.2 665.7 954 667.8 955 671C956 674.2 957.2 678.5 958 682C958.8 685.5 959.7 688.8 960 692C960.3 695.2 960.2 697.8 960 701C959.8 704.2 959.3 707.7 959 711C958.7 714.3 958.7 717.5 958 721C957.3 724.5 956.7 728 955 732C953.3 736 949.8 741.8 948 745C946.2 748.2 945.7 749 944 751C942.3 753 939.7 755.2 938 757C936.3 758.8 937.8 758.7 934 762C930.2 765.3 920.7 773.3 915 777C909.3 780.7 905.2 782 900 784C894.8 786 888.5 788 884 789C879.5 790 877.2 789.7 873 790C868.8 790.3 863.7 790.8 859 791C854.3 791.2 850 791.3 845 791C840 790.7 835.7 790.3 829 789C822.3 787.7 812.2 785.2 805 783C797.8 780.8 791.8 778.3 786 776C780.2 773.7 774.7 771.5 770 769C765.3 766.5 785.8 778.5 758 761C730.2 743.5 629.7 681.2 603 664C576.3 646.8 599.7 660.3 598 658C596.3 655.7 594.5 653.8 593 650C591.5 646.2 589.3 639.2 589 635C588.7 630.8 590.3 628 591 625C591.7 622 591.8 619.8 593 617C594.2 614.2 595.8 611.2 598 608C600.2 604.8 603.3 600.7 606 598C608.7 595.3 610.2 594.3 614 592C617.8 589.7 624.5 585.8 629 584C633.5 582.2 636 581.7 641 581C646 580.3 654.2 580 659 580C663.8 580 666 580.3 670 581C674 581.7 678.8 582.7 683 584C687.2 585.3 689.8 586.5 695 589C700.2 591.5 692.5 585.5 714 599C735.5 612.5 804.3 658 824 670C843.7 682 829.7 670.7 832 671C834.3 671.3 835.7 672.2 838 672C840.3 671.8 843.8 670.8 846 670C848.2 669.2 849.3 668.2 851 667C852.7 665.8 854.5 664.7 856 663C857.5 661.3 859 659.2 860 657C861 654.8 861.5 652 862 650C862.5 648 863.2 647.3 863 645C862.8 642.7 861.5 638.2 861 636C860.5 633.8 868.2 650.3 860 632C851.8 613.7 821.5 546.2 812 526C802.5 505.8 806.5 516 803 511C799.5 506 795.3 500.8 791 496C786.7 491.2 781.3 486.2 777 482C772.7 477.8 778.2 479.8 765 471C751.8 462.2 710.8 436.8 698 429C685.2 421.2 690.7 425.2 688 424C685.3 422.8 684.8 422 682 422C679.2 422 674.5 422.7 671 424C667.5 425.3 664 427.7 661 430C658 432.3 656.2 433.5 653 438C649.8 442.5 645.3 452 642 457C638.7 462 635.5 465.3 633 468C630.5 470.7 629.5 471.2 627 473C624.5 474.8 620.3 477.5 618 479C615.7 480.5 624.5 477 613 482C601.5 487 571.5 499.5 549 509C526.5 518.5 491.8 533.5 478 539C464.2 544.5 470.2 541.5 466 542C461.8 542.5 456.8 542.3 453 542C449.2 541.7 446.2 540.7 443 540C439.8 539.3 437.3 539.3 434 538C430.7 536.7 426 533.7 423 532C420 530.3 419 530.3 416 528C413 525.7 408 521.3 405 518C402 514.7 428.2 566 398 508C367.8 450 254 228.3 224 170C194 111.7 220.2 161 218 158C215.8 155 213.2 153.5 211 152C208.8 150.5 207.3 149.7 205 149C202.7 148.3 199.8 147.7 197 148C194.2 148.3 190.5 149.8 188 151C185.5 152.2 184 153.3 182 155C180 156.7 178 158.7 176 161C174 163.3 172 165.5 170 169C168 172.5 165.3 178.3 164 182C162.7 185.7 162.7 187.7 162 191C161.3 194.3 160.3 198.5 160 202C159.7 205.5 160 208.7 160 212C160 215.3 159.5 218.5 160 222C160.5 225.5 161.3 228.7 163 233C164.7 237.3 167.8 243.8 170 248C172.2 252.2 172.8 253.8 176 258C179.2 262.2 185.2 268.2 189 273C192.8 277.8 196.5 283 199 287C201.5 291 203 292.8 204 297C205 301.2 205.2 307.8 205 312C204.8 316.2 204.3 318.7 203 322C201.7 325.3 199.2 328.8 197 332C194.8 335.2 192.5 338.5 190 341C187.5 343.5 185 345.3 182 347C179 348.7 175.5 350.2 172 351C168.5 351.8 163.5 351.7 161 352C158.5 352.3 160 353.3 157 353C154 352.7 147 351.5 143 350C139 348.5 136 346.3 133 344C130 341.7 137.5 350.8 125 336C112.5 321.2 70.3 269.7 58 255C45.7 240.3 53 251 51 248C49 245 47.5 240.3 46 237C44.5 233.7 43 231.5 42 228C41 224.5 40.3 220.2 40 216C39.7 211.8 39.7 207 40 203C40.3 199 41 195.5 42 192C43 188.5 43.3 186.8 46 182C48.7 177.2 53.7 169.7 58 163C62.3 156.3 67.5 148.5 72 142C76.5 135.5 81.7 129 85 124C88.3 119 86.7 120.7 92 112C97.3 103.3 111.7 80.3 117 72C122.3 63.7 121.8 64.7 124 62C126.2 59.3 127.7 58 130 56C132.3 54 135.3 51.7 138 50C140.7 48.3 142.7 47.3 146 46C149.3 44.7 154.2 43 158 42C161.8 41 164.7 40.3 169 40C173.3 39.7 179.2 39.7 184 40C188.8 40.3 192 39.8 198 42C204 44.2 177.8 26.8 220 53C262.2 79.2 386.8 158.3 451 199Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 831') where slug = 'barcelona-catalunya';
update public.circuits set length_km = 4.657, laps = 66, kind = 'mixto', overtaking = 35, base_lap_s = 82, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.48, "hasta": 0.57}]'::jsonb, pit_loss_s = 24, corners = '["la curva 1", "Campsa", "la última curva"]'::jsonb, layout_path = coalesce(layout_path, 'M451 199C515.2 239.7 564.8 271.7 605 297C645.2 322.3 662.8 332.7 692 351C721.2 369.3 749.5 388 780 407C810.5 426 854 452 875 465C896 478 899.7 480.5 906 485C912.3 489.5 910.8 490 913 492C915.2 494 917.7 495.3 919 497C920.3 498.7 920.5 499.7 921 502C921.5 504.3 922 508.2 922 511C922 513.8 921.3 516.7 921 519C920.7 521.3 920.7 523 920 525C919.3 527 919.7 526.7 917 531C914.3 535.3 906.7 546.5 904 551C901.3 555.5 902 555 901 558C900 561 898.5 565.7 898 569C897.5 572.3 897.5 574.3 898 578C898.5 581.7 899.7 587.5 901 591C902.3 594.5 898.2 588.3 906 599C913.8 609.7 940.3 644.3 948 655C955.7 665.7 950.8 660.3 952 663C953.2 665.7 954 667.8 955 671C956 674.2 957.2 678.5 958 682C958.8 685.5 959.7 688.8 960 692C960.3 695.2 960.2 697.8 960 701C959.8 704.2 959.3 707.7 959 711C958.7 714.3 958.7 717.5 958 721C957.3 724.5 956.7 728 955 732C953.3 736 949.8 741.8 948 745C946.2 748.2 945.7 749 944 751C942.3 753 939.7 755.2 938 757C936.3 758.8 937.8 758.7 934 762C930.2 765.3 920.7 773.3 915 777C909.3 780.7 905.2 782 900 784C894.8 786 888.5 788 884 789C879.5 790 877.2 789.7 873 790C868.8 790.3 863.7 790.8 859 791C854.3 791.2 850 791.3 845 791C840 790.7 835.7 790.3 829 789C822.3 787.7 812.2 785.2 805 783C797.8 780.8 791.8 778.3 786 776C780.2 773.7 774.7 771.5 770 769C765.3 766.5 785.8 778.5 758 761C730.2 743.5 629.7 681.2 603 664C576.3 646.8 599.7 660.3 598 658C596.3 655.7 594.5 653.8 593 650C591.5 646.2 589.3 639.2 589 635C588.7 630.8 590.3 628 591 625C591.7 622 591.8 619.8 593 617C594.2 614.2 595.8 611.2 598 608C600.2 604.8 603.3 600.7 606 598C608.7 595.3 610.2 594.3 614 592C617.8 589.7 624.5 585.8 629 584C633.5 582.2 636 581.7 641 581C646 580.3 654.2 580 659 580C663.8 580 666 580.3 670 581C674 581.7 678.8 582.7 683 584C687.2 585.3 689.8 586.5 695 589C700.2 591.5 692.5 585.5 714 599C735.5 612.5 804.3 658 824 670C843.7 682 829.7 670.7 832 671C834.3 671.3 835.7 672.2 838 672C840.3 671.8 843.8 670.8 846 670C848.2 669.2 849.3 668.2 851 667C852.7 665.8 854.5 664.7 856 663C857.5 661.3 859 659.2 860 657C861 654.8 861.5 652 862 650C862.5 648 863.2 647.3 863 645C862.8 642.7 861.5 638.2 861 636C860.5 633.8 868.2 650.3 860 632C851.8 613.7 821.5 546.2 812 526C802.5 505.8 806.5 516 803 511C799.5 506 795.3 500.8 791 496C786.7 491.2 781.3 486.2 777 482C772.7 477.8 778.2 479.8 765 471C751.8 462.2 710.8 436.8 698 429C685.2 421.2 690.7 425.2 688 424C685.3 422.8 684.8 422 682 422C679.2 422 674.5 422.7 671 424C667.5 425.3 664 427.7 661 430C658 432.3 656.2 433.5 653 438C649.8 442.5 645.3 452 642 457C638.7 462 635.5 465.3 633 468C630.5 470.7 629.5 471.2 627 473C624.5 474.8 620.3 477.5 618 479C615.7 480.5 624.5 477 613 482C601.5 487 571.5 499.5 549 509C526.5 518.5 491.8 533.5 478 539C464.2 544.5 470.2 541.5 466 542C461.8 542.5 456.8 542.3 453 542C449.2 541.7 446.2 540.7 443 540C439.8 539.3 437.3 539.3 434 538C430.7 536.7 426 533.7 423 532C420 530.3 419 530.3 416 528C413 525.7 408 521.3 405 518C402 514.7 428.2 566 398 508C367.8 450 254 228.3 224 170C194 111.7 220.2 161 218 158C215.8 155 213.2 153.5 211 152C208.8 150.5 207.3 149.7 205 149C202.7 148.3 199.8 147.7 197 148C194.2 148.3 190.5 149.8 188 151C185.5 152.2 184 153.3 182 155C180 156.7 178 158.7 176 161C174 163.3 172 165.5 170 169C168 172.5 165.3 178.3 164 182C162.7 185.7 162.7 187.7 162 191C161.3 194.3 160.3 198.5 160 202C159.7 205.5 160 208.7 160 212C160 215.3 159.5 218.5 160 222C160.5 225.5 161.3 228.7 163 233C164.7 237.3 167.8 243.8 170 248C172.2 252.2 172.8 253.8 176 258C179.2 262.2 185.2 268.2 189 273C192.8 277.8 196.5 283 199 287C201.5 291 203 292.8 204 297C205 301.2 205.2 307.8 205 312C204.8 316.2 204.3 318.7 203 322C201.7 325.3 199.2 328.8 197 332C194.8 335.2 192.5 338.5 190 341C187.5 343.5 185 345.3 182 347C179 348.7 175.5 350.2 172 351C168.5 351.8 163.5 351.7 161 352C158.5 352.3 160 353.3 157 353C154 352.7 147 351.5 143 350C139 348.5 136 346.3 133 344C130 341.7 137.5 350.8 125 336C112.5 321.2 70.3 269.7 58 255C45.7 240.3 53 251 51 248C49 245 47.5 240.3 46 237C44.5 233.7 43 231.5 42 228C41 224.5 40.3 220.2 40 216C39.7 211.8 39.7 207 40 203C40.3 199 41 195.5 42 192C43 188.5 43.3 186.8 46 182C48.7 177.2 53.7 169.7 58 163C62.3 156.3 67.5 148.5 72 142C76.5 135.5 81.7 129 85 124C88.3 119 86.7 120.7 92 112C97.3 103.3 111.7 80.3 117 72C122.3 63.7 121.8 64.7 124 62C126.2 59.3 127.7 58 130 56C132.3 54 135.3 51.7 138 50C140.7 48.3 142.7 47.3 146 46C149.3 44.7 154.2 43 158 42C161.8 41 164.7 40.3 169 40C173.3 39.7 179.2 39.7 184 40C188.8 40.3 192 39.8 198 42C204 44.2 177.8 26.8 220 53C262.2 79.2 386.8 158.3 451 199Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 831') where slug = 'barcelona';
update public.circuits set length_km = 5.891, laps = 52, kind = 'velocidad', overtaking = 55, base_lap_s = 89, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.48, "hasta": 0.57}]'::jsonb, pit_loss_s = 22, corners = '["Abbey", "Farm", "Village", "Brooklands", "Luffield", "Copse", "Maggotts y Becketts", "Stowe", "Club"]'::jsonb, layout_path = coalesce(layout_path, 'M49 263C46.2 231 41.3 182.7 40 163C38.7 143.3 40 150.2 41 145C42 139.8 44.2 135.7 46 132C47.8 128.3 49 126.3 52 123C55 119.7 59.7 115 64 112C68.3 109 72.7 107 78 105C83.3 103 88 102.2 96 100C104 97.8 116.2 94.7 126 92C135.8 89.3 144.7 86 155 84C165.3 82 179.2 81 188 80C196.8 79 196.3 78.8 208 78C219.7 77.2 242.5 75.7 258 75C273.5 74.3 291.2 74.3 301 74C310.8 73.7 311.7 74.3 317 73C322.3 71.7 326.8 69.2 333 66C339.2 62.8 348.3 56.8 354 54C359.7 51.2 363.3 49.7 367 49C370.7 48.3 372.7 49.5 376 50C379.3 50.5 377.7 48.8 387 52C396.3 55.2 421.5 66 432 69C442.5 72 444.8 70.3 450 70C455.2 69.7 459 68.5 463 67C467 65.5 468.3 64.8 474 61C479.7 57.2 491.3 47.5 497 44C502.7 40.5 504.2 40.7 508 40C511.8 39.3 516 39.5 520 40C524 40.5 528 40.8 532 43C536 45.2 540.3 49.2 544 53C547.7 56.8 550.7 60.8 554 66C557.3 71.2 561 78.7 564 84C567 89.3 569 94 572 98C575 102 577.2 104.5 582 108C586.8 111.5 591 113.5 601 119C611 124.5 597.8 117 642 141C686.2 165 818.2 236 866 263C913.8 290 916 294.5 929 303C942 311.5 940.2 310.7 944 314C947.8 317.3 949.8 319.7 952 323C954.2 326.3 955.7 330.3 957 334C958.3 337.7 959.7 341.5 960 345C960.3 348.5 959.5 351.5 959 355C958.5 358.5 958.2 362.5 957 366C955.8 369.5 953.8 373 952 376C950.2 379 948.8 381.5 946 384C943.2 386.5 937.5 389.3 935 391C932.5 392.7 935.7 391.8 931 394C926.3 396.2 914.5 400.2 907 404C899.5 407.8 892.3 412.7 886 417C879.7 421.3 873.7 426.5 869 430C864.3 433.5 861.7 435 858 438C854.3 441 851.8 443.3 847 448C842.2 452.7 839.8 456.5 829 466C818.2 475.5 790.3 497.8 782 505C773.7 512.2 779.5 507.3 779 509C778.5 510.7 778.7 513.2 779 515C779.3 516.8 778.2 516.3 781 520C783.8 523.7 793.2 533.3 796 537C798.8 540.7 797.7 540.2 798 542C798.3 543.8 798.3 546.2 798 548C797.7 549.8 797.5 551.2 796 553C794.5 554.8 791.3 556.8 789 559C786.7 561.2 785.2 563.3 782 566C778.8 568.7 774 572.3 770 575C766 577.7 762.2 580.2 758 582C753.8 583.8 749.7 584.7 745 586C740.3 587.3 733.5 589.2 730 590C726.5 590.8 726 591 724 591C722 591 719.8 590.8 718 590C716.2 589.2 716 587.8 713 586C710 584.2 728.2 600.2 700 579C671.8 557.8 575.8 483.5 544 459C512.2 434.5 515.8 437.5 509 432C502.2 426.5 505.2 428.5 503 426C500.8 423.5 497.5 420.5 496 417C494.5 413.5 494.5 408.7 494 405C493.5 401.3 493 398.8 493 395C493 391.2 492.8 390.3 494 382C495.2 373.7 498.8 353.2 500 345C501.2 336.8 500.7 337.2 501 333C501.3 328.8 502.2 324.5 502 320C501.8 315.5 500.8 310.5 500 306C499.2 301.5 498.7 297.2 497 293C495.3 288.8 501.3 295.7 490 281C478.7 266.3 439.7 218.5 429 205C418.3 191.5 427 201.8 426 200C425 198.2 423.7 196 423 194C422.3 192 421.8 189.8 422 188C422.2 186.2 423 184.7 424 183C425 181.3 426.5 179.2 428 178C429.5 176.8 424.7 178.5 433 176C441.3 173.5 469.3 165.8 478 163C486.7 160.2 483.3 160.5 485 159C486.7 157.5 487.3 156 488 154C488.7 152 489.3 149.3 489 147C488.7 144.7 487.5 141.8 486 140C484.5 138.2 482 137.2 480 136C478 134.8 477.5 134.3 474 133C470.5 131.7 463.5 129.7 459 128C454.5 126.3 451.2 124.3 447 123C442.8 121.7 438.2 120.8 434 120C429.8 119.2 426.2 118.5 422 118C417.8 117.5 413.3 117 409 117C404.7 117 399.2 117.3 396 118C392.8 118.7 392.2 119.5 390 121C387.8 122.5 421.8 84.7 383 127C344.2 169.3 195.5 332.5 157 375C118.5 417.5 153.5 379.3 152 382C150.5 384.7 149 387.5 148 391C147 394.5 146.2 399 146 403C145.8 407 145.8 411 147 415C148.2 419 151 424.3 153 427C155 429.7 156.7 429.8 159 431C161.3 432.2 158.8 432.7 167 434C175.2 435.3 199.8 437.7 208 439C216.2 440.3 213.5 440.5 216 442C218.5 443.5 221.2 445.5 223 448C224.8 450.5 226 453.8 227 457C228 460.2 229.2 463.5 229 467C228.8 470.5 227.3 474.8 226 478C224.7 481.2 223 483.8 221 486C219 488.2 216.3 489.7 214 491C211.7 492.3 209.5 493.3 207 494C204.5 494.7 201.7 495 199 495C196.3 495 194.7 495.2 191 494C187.3 492.8 189.8 494.3 177 488C164.2 481.7 126.5 463.2 114 456C101.5 448.8 105.8 448.5 102 445C98.2 441.5 94.8 439 91 435C87.2 431 82.3 425.3 79 421C75.7 416.7 73.3 413.3 71 409C68.7 404.7 66.7 399.5 65 395C63.3 390.5 62.3 388.7 61 382C59.7 375.3 59 374.8 57 355C55 335.2 51.8 295 49 263Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 631') where slug = 'silverstone';
update public.circuits set length_km = 4.259, laps = 72, kind = 'mixto', overtaking = 20, base_lap_s = 74, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.48, "hasta": 0.57}]'::jsonb, pit_loss_s = 21, corners = '["Tarzan", "Gerlach", "Hugenholtz", "Scheivlak", "Mastersbank", "Hans Ernst"]'::jsonb, layout_path = coalesce(layout_path, 'M152 398C170 354.3 231.2 205.8 255 149C278.8 92.2 286.8 74 295 57C303.2 40 300.5 49.5 304 47C307.5 44.5 311.8 43.2 316 42C320.2 40.8 324.8 39.8 329 40C333.2 40.2 337.2 41.3 341 43C344.8 44.7 348.8 47.2 352 50C355.2 52.8 358 56.3 360 60C362 63.7 363.2 67.7 364 72C364.8 76.3 366.8 79.3 365 86C363.2 92.7 360.3 94.3 353 112C345.7 129.7 328.2 172.5 321 192C313.8 211.5 312.5 216.3 310 229C307.5 241.7 306.3 255.5 306 268C305.7 280.5 308.2 295.5 308 304C307.8 312.5 306.8 315 305 319C303.2 323 301 324.2 297 328C293 331.8 286.7 338.7 281 342C275.3 345.3 273.8 343.8 263 348C252.2 352.2 226 362.3 216 367C206 371.7 205.7 372.2 203 376C200.3 379.8 200.5 385.7 200 390C199.5 394.3 199.2 397.8 200 402C200.8 406.2 202.7 411.3 205 415C207.3 418.7 210.7 421.8 214 424C217.3 426.2 220.2 427.3 225 428C229.8 428.7 225.3 432.7 243 428C260.7 423.3 309.7 405.8 331 400C352.3 394.2 358.5 394.5 371 393C383.5 391.5 395 390.8 406 391C417 391.2 427 392.7 437 394C447 395.3 457.7 397.2 466 399C474.3 400.8 477.8 402.8 487 405C496.2 407.2 510 410.3 521 412C532 413.7 544 415.3 553 415C562 414.7 566.8 412 575 410C583.2 408 592 406.8 602 403C612 399.2 623.2 393.8 635 387C646.8 380.2 662.3 368.2 673 362C683.7 355.8 691 353.2 699 350C707 346.8 712.2 344.7 721 343C729.8 341.3 742.8 340.3 752 340C761.2 339.7 755.5 339.8 776 341C796.5 342.2 854.7 345.2 875 347C895.3 348.8 890.7 349.3 898 352C905.3 354.7 913 359 919 363C925 367 929.8 371.7 934 376C938.2 380.3 940.8 384.2 944 389C947.2 393.8 950.7 399.3 953 405C955.3 410.7 956.8 416.7 958 423C959.2 429.3 960 436.7 960 443C960 449.3 959.2 454.7 958 461C956.8 467.3 955.8 474.3 953 481C950.2 487.7 950.7 487.2 941 501C931.3 514.8 905.5 549 895 564C884.5 579 887.2 572.7 878 591C868.8 609.3 849.3 659.2 840 674C830.7 688.8 828.8 678.5 822 680C815.2 681.5 806.5 682.7 799 683C791.5 683.3 784.8 682.8 777 682C769.2 681.2 760.7 680.3 752 678C743.3 675.7 734.2 671.8 725 668C715.8 664.2 706.3 660.5 697 655C687.7 649.5 676.5 641.5 669 635C661.5 628.5 655.3 621.2 652 616C648.7 610.8 649.2 608.2 649 604C648.8 599.8 648.8 595.7 651 591C653.2 586.3 657.5 580.2 662 576C666.5 571.8 671.7 569 678 566C684.3 563 689.8 560.3 700 558C710.2 555.7 726.3 554.7 739 552C751.7 549.3 764.2 545.8 776 542C787.8 538.2 801.2 533.3 810 529C818.8 524.7 824.7 520.8 829 516C833.3 511.2 834.7 505.5 836 500C837.3 494.5 837.8 488.8 837 483C836.2 477.2 834.7 470.5 831 465C827.3 459.5 820 453.3 815 450C810 446.7 815.5 447.3 801 445C786.5 442.7 752.5 437.5 728 436C703.5 434.5 679.5 434.5 654 436C628.5 437.5 599.2 440.7 575 445C550.8 449.3 526.8 457 509 462C491.2 467 482.5 470 468 475C453.5 480 436.8 486.2 422 492C407.2 497.8 392 503.5 379 510C366 516.5 352 526.5 344 531C336 535.5 334.8 536.3 331 537C327.2 537.7 324 537.3 321 535C318 532.7 315.8 527.8 313 523C310.2 518.2 307.7 510.2 304 506C300.3 501.8 295.8 499.5 291 498C286.2 496.5 280.3 495.8 275 497C269.7 498.2 263.2 501.8 259 505C254.8 508.2 252.2 512.2 250 516C247.8 519.8 246 521.8 246 528C246 534.2 243.3 514.2 250 553C256.7 591.8 280 724 286 761C292 798 286.5 770.3 286 775C285.5 779.7 284.7 784.7 283 789C281.3 793.3 278.2 797.7 276 801C273.8 804.3 273.5 806 270 809C266.5 812 260.2 816.7 255 819C249.8 821.3 253 822.2 239 823C225 823.8 184.7 824 171 824C157.3 824 162.8 823.7 157 823C151.2 822.3 143 821.7 136 820C129 818.3 121.3 815.5 115 813C108.7 810.5 104.7 809.3 98 805C91.3 800.7 81.3 793.3 75 787C68.7 780.7 64.2 773.2 60 767C55.8 760.8 53 756.7 50 750C47 743.3 43.7 734.2 42 727C40.3 719.8 40 715.8 40 707C40 698.2 40.7 683.5 42 674C43.3 664.5 30.5 693.8 48 650C65.5 606.2 129.7 453 147 411C164.3 369 134 441.7 152 398Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 864') where slug = 'zandvoort';
update public.circuits set length_km = 4.592, laps = 68, kind = 'mixto', overtaking = 40, base_lap_s = 82, drs_zones = '[{"desde": 0.06, "hasta": 0.15}]'::jsonb, pit_loss_s = 21, corners = '["la curva 1", "el tobogán", "la horquilla", "el curvón norte"]'::jsonb where slug = 'juan-manuel-fangio';
update public.circuits set length_km = 5.513, laps = 56, kind = 'mixto', overtaking = 65, base_lap_s = 97, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.48, "hasta": 0.57}]'::jsonb, pit_loss_s = 22, corners = '["la subida a T1", "las eses de T3 a T6", "la horquilla de T11", "la recta larga a T12", "el triple ápice T18-T19", "el complejo final"]'::jsonb, layout_path = coalesce(layout_path, 'M225 471C259.8 498.5 290.3 523.3 308 537C325.7 550.7 324.3 548.7 331 553C337.7 557.3 344 560.7 348 563C352 565.3 353.5 566.3 355 567C356.5 567.7 356.2 567 357 567C357.8 567 359 567.3 360 567C361 566.7 362.2 565.7 363 565C363.8 564.3 364.7 563.8 365 563C365.3 562.2 365 561 365 560C365 559 368 566.2 365 557C362 547.8 351.3 517.7 347 505C342.7 492.3 340.5 486.2 339 481C337.5 475.8 338.3 476.2 338 474C337.7 471.8 337 470.3 337 468C337 465.7 337.7 462.5 338 460C338.3 457.5 338.3 455.5 339 453C339.7 450.5 340.8 447.7 342 445C343.2 442.3 344.7 439.3 346 437C347.3 434.7 348.3 433.2 350 431C351.7 428.8 353.8 426 356 424C358.2 422 360.3 420.7 363 419C365.7 417.3 362.5 419.8 372 414C381.5 408.2 408.7 391.2 420 384C431.3 376.8 436 373.8 440 371C444 368.2 442.7 368.5 444 367C445.3 365.5 446.8 363.5 448 362C449.2 360.5 450.2 359.7 451 358C451.8 356.3 452.3 353.8 453 352C453.7 350.2 453.7 350.3 455 347C456.3 343.7 459.5 335.2 461 332C462.5 328.8 462.8 329.7 464 328C465.2 326.3 466.3 323.7 468 322C469.7 320.3 472.2 319 474 318C475.8 317 476.3 317.2 479 316C481.7 314.8 486.7 312.5 490 311C493.3 309.5 496.7 308.3 499 307C501.3 305.7 502.7 304.3 504 303C505.3 301.7 506 300.5 507 299C508 297.5 509.3 296 510 294C510.7 292 510.5 289.8 511 287C511.5 284.2 512.5 279.8 513 277C513.5 274.2 513.5 272.5 514 270C514.5 267.5 515.3 264.2 516 262C516.7 259.8 517.2 258.8 518 257C518.8 255.2 519.8 252.8 521 251C522.2 249.2 523.7 247.7 525 246C526.3 244.3 527.3 242.7 529 241C530.7 239.3 533 237.7 535 236C537 234.3 538.7 232.5 541 231C543.3 229.5 546.3 228.3 549 227C551.7 225.7 554.5 223.8 557 223C559.5 222.2 562 222.2 564 222C566 221.8 567.3 222 569 222C570.7 222 571.8 221.7 574 222C576.2 222.3 572.8 220 582 224C591.2 228 620.3 242 629 246C637.7 250 632.3 247.7 634 248C635.7 248.3 637.7 248.3 639 248C640.3 247.7 639.8 247.3 642 246C644.2 244.7 648.5 242.5 652 240C655.5 237.5 659.8 233.8 663 231C666.2 228.2 668.3 226.2 671 223C673.7 219.8 676.7 215 679 212C681.3 209 683.2 206.8 685 205C686.8 203.2 688.2 202.2 690 201C691.8 199.8 694.2 198.7 696 198C697.8 197.3 699 197.2 701 197C703 196.8 705.7 196.7 708 197C710.3 197.3 712.8 198.2 715 199C717.2 199.8 719.3 200.7 721 202C722.7 203.3 723.8 205.7 725 207C726.2 208.3 727.2 208.8 728 210C728.8 211.2 729.2 212.5 730 214C730.8 215.5 732 217.7 733 219C734 220.3 734.8 221.2 736 222C737.2 222.8 738.7 223.7 740 224C741.3 224.3 729 227.2 744 224C759 220.8 814.8 208.5 830 205C845.2 201.5 833.5 203.7 835 203C836.5 202.3 838 201.7 839 201C840 200.3 832.2 209.5 841 199C849.8 188.5 876.2 157 892 138C907.8 119 925.8 97.5 936 85C946.2 72.5 949.2 68.8 953 63C956.8 57.2 957.8 52.7 959 50C960.2 47.3 960 48 960 47C960 46 959.5 44.7 959 44C958.5 43.3 957.7 43.5 957 43C956.3 42.5 955.8 41.5 955 41C954.2 40.5 953 40.2 952 40C951 39.8 950.3 39.8 949 40C947.7 40.2 960 35.8 944 41C928 46.2 878.8 63 853 71C827.2 79 811.5 83.2 789 89C766.5 94.8 743.8 100.3 718 106C692.2 111.7 656.8 118.8 634 123C611.2 127.2 597.8 128.5 581 131C564.2 133.5 565 134.2 533 138C501 141.8 415.7 150.8 389 154C362.3 157.2 376 156.3 373 157C370 157.7 371.5 157.3 371 158C370.5 158.7 370.2 160.2 370 161C369.8 161.8 369.7 162.2 370 163C370.3 163.8 370 163.7 372 166C374 168.3 375 167.7 382 177C389 186.3 406.2 210.7 414 222C421.8 233.3 426.3 240.7 429 245C431.7 249.3 430 246.7 430 248C430 249.3 429.5 251.5 429 253C428.5 254.5 428 256 427 257C426 258 424.2 258.5 423 259C421.8 259.5 421.5 259.7 420 260C418.5 260.3 419.5 261.2 414 261C408.5 260.8 391.8 259.7 387 259C382.2 258.3 385.8 257.7 385 257C384.2 256.3 382.8 255.7 382 255C381.2 254.3 380.7 254 380 253C379.3 252 379.2 252.2 378 249C376.8 245.8 374.3 237.5 373 234C371.7 230.5 371 229.8 370 228C369 226.2 370.5 226.8 367 223C363.5 219.2 352.3 208.3 349 205C345.7 201.7 348 203.5 347 203C346 202.5 344.2 202.3 343 202C341.8 201.7 343.3 201.3 340 201C336.7 200.7 326.3 200.2 323 200C319.7 199.8 320.8 199.8 320 200C319.2 200.2 318.7 200.3 318 201C317.3 201.7 316.5 203 316 204C315.5 205 315 206 315 207C315 208 310.3 199.8 316 210C321.7 220.2 341.2 254.2 349 268C356.8 281.8 360.5 287.7 363 293C365.5 298.3 364 297.7 364 300C364 302.3 363.3 305 363 307C362.7 309 362.3 310.2 362 312C361.7 313.8 361.8 315.3 361 318C360.2 320.7 358.5 324.5 357 328C355.5 331.5 353.3 336.3 352 339C350.7 341.7 350.5 342.5 349 344C347.5 345.5 345.2 346.8 343 348C340.8 349.2 341.7 348.3 336 351C330.3 353.7 314.3 361.7 309 364C303.7 366.3 305.8 364.8 304 365C302.2 365.2 300.7 365 298 365C295.3 365 291.2 365.3 288 365C284.8 364.7 282 363.8 279 363C276 362.2 273.3 361.2 270 360C266.7 358.8 262.2 357.5 259 356C255.8 354.5 253.3 352.5 251 351C248.7 349.5 246.7 348.8 245 347C243.3 345.2 247 348.5 241 340C235 331.5 218.3 308.5 209 296C199.7 283.5 189.5 270.7 185 265C180.5 259.3 183.2 262.7 182 262C180.8 261.3 179.5 261.3 178 261C176.5 260.7 174.5 260.2 173 260C171.5 259.8 170.7 259.8 169 260C167.3 260.2 165.2 260.3 163 261C160.8 261.7 158.2 263.2 156 264C153.8 264.8 167.8 258.3 150 266C132.2 273.7 66.8 302 49 310C31.2 318 44.3 312.7 43 314C41.7 315.3 41.5 316.7 41 318C40.5 319.3 40 320.8 40 322C40 323.2 40.5 324.2 41 325C41.5 325.8 42.2 326.2 43 327C43.8 327.8 36.7 322.5 46 330C55.3 337.5 69.2 348.5 99 372C128.8 395.5 190.2 443.5 225 471Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 607') where slug = 'austin';
update public.circuits set length_km = 4.653, laps = 66, kind = 'mixto', overtaking = 50, base_lap_s = 83, drs_zones = '[{"desde": 0.06, "hasta": 0.15}]'::jsonb, pit_loss_s = 24, corners = '["la curva 1", "la subida a T3", "T5", "Craig Jones (T9)", "la última curva"]'::jsonb, layout_path = coalesce(layout_path, 'M426 493C384.2 505.2 233 548.7 183 563C133 577.3 136.8 576.2 126 579C115.2 581.8 120.3 580.5 118 580C115.7 579.5 114.3 577.8 112 576C109.7 574.2 106.3 571.8 104 569C101.7 566.2 104.5 568 98 559C91.5 550 74.2 527.7 65 515C55.8 502.3 47.2 490 43 483C38.8 476 40.3 476 40 473C39.7 470 36.8 483.2 41 465C45.2 446.8 60.2 381.8 65 364C69.8 346.2 68.2 359.3 70 358C71.8 356.7 74.2 356.5 76 356C77.8 355.5 79.2 354.8 81 355C82.8 355.2 85 355.7 87 357C89 358.3 86.3 352.5 93 363C99.7 373.5 120.2 409 127 420C133.8 431 131 426.3 134 429C137 431.7 142.2 434.3 145 436C147.8 437.7 148.2 438 151 439C153.8 440 157.3 441.8 162 442C166.7 442.2 112 458.7 179 440C246 421.3 497 349.2 564 330C631 310.8 577.2 327 581 325C584.8 323 586 320.5 587 318C588 315.5 587.7 312.7 587 310C586.3 307.3 584.8 304 583 302C581.2 300 579.7 299 576 298C572.3 297 582.3 298.3 561 296C539.7 293.7 470.7 286.2 448 284C425.3 281.8 433.2 282.7 425 283C416.8 283.3 406.3 284.7 399 286C391.7 287.3 386.7 289 381 291C375.3 293 385.3 287.5 365 298C344.7 308.5 278.7 344.2 259 354C239.3 363.8 251.2 356.7 247 357C242.8 357.3 238 356.8 234 356C230 355.2 227 354.3 223 352C219 349.7 220.7 350.8 210 342C199.3 333.2 168 307.2 159 299C150 290.8 156.7 295.2 156 293C155.3 290.8 154.8 289 155 286C155.2 283 155.7 278.3 157 275C158.3 271.7 160.8 268.2 163 266C165.2 263.8 130 268.3 170 262C210 255.7 362.3 234 403 228C443.7 222 410 227.3 414 226C418 224.7 423.2 221.8 427 220C430.8 218.2 433.2 217.8 437 215C440.8 212.2 445.8 207.8 450 203C454.2 198.2 450.3 207.8 462 186C473.7 164.2 508.8 92.5 520 72C531.2 51.5 524.8 66.3 529 63C533.2 59.7 537.8 55.5 545 52C552.2 48.5 565.7 44 572 42C578.3 40 579.7 40 583 40C586.3 40 589.5 41 592 42C594.5 43 596 44.2 598 46C600 47.8 596.8 31.5 604 53C611.2 74.5 634 153.5 641 175C648 196.5 643.7 178.8 646 182C648.3 185.2 651.3 190 655 194C658.7 198 663 202.5 668 206C673 209.5 679.2 212.8 685 215C690.8 217.2 683.7 216 703 219C722.3 222 783.2 230.8 801 233C818.8 235.2 807.3 233 810 232C812.7 231 814.5 229.2 817 227C819.5 224.8 823.5 222.2 825 219C826.5 215.8 826.2 211.5 826 208C825.8 204.5 824.8 200.3 824 198C823.2 195.7 836.8 207.3 821 194C805.2 180.7 745.2 132.5 729 118C712.8 103.5 725.3 110.7 724 107C722.7 103.3 720.8 100.3 721 96C721.2 91.7 722.7 85.5 725 81C727.3 76.5 731.2 72.5 735 69C738.8 65.5 744.5 62.2 748 60C751.5 57.8 751.7 57.2 756 56C760.3 54.8 769.3 53.5 774 53C778.7 52.5 780.3 52.7 784 53C787.7 53.3 792 53.7 796 55C800 56.3 802.5 57.5 808 61C813.5 64.5 810.2 60.7 829 76C847.8 91.3 903.3 137.5 921 153C938.7 168.5 931 163.8 935 169C939 174.2 942.5 179.5 945 184C947.5 188.5 948 191 950 196C952 201 955.3 208.2 957 214C958.7 219.8 959.5 224.5 960 231C960.5 237.5 960.5 246.5 960 253C959.5 259.5 958.2 264.3 957 270C955.8 275.7 955 281.3 953 287C951 292.7 948 298.3 945 304C942 309.7 938.8 315.8 935 321C931.2 326.2 926.5 330.7 922 335C917.5 339.3 913.3 343 908 347C902.7 351 969 335.2 890 359C811 382.8 511.3 467.7 434 490C356.7 512.3 467.8 480.8 426 493Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 620') where slug = 'portimao';
update public.circuits set length_km = 5.842, laps = 53, kind = 'mixto', overtaking = 45, base_lap_s = 96, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.48, "hasta": 0.57}]'::jsonb, pit_loss_s = 23, corners = '["la chicana de T1", "Signes", "Beausset"]'::jsonb, layout_path = coalesce(layout_path, 'M522 368C546.2 386.3 602 428.5 629 449C656 469.5 674.3 483.7 684 491C693.7 498.3 685.8 492.8 687 493C688.2 493.2 690 492.3 691 492C692 491.7 692.3 491.5 693 491C693.7 490.5 694.7 489.8 695 489C695.3 488.2 694.8 491.3 695 486C695.2 480.7 695.7 462.8 696 457C696.3 451.2 696.7 452.5 697 451C697.3 449.5 697.3 449 698 448C698.7 447 700 446.3 701 445C702 443.7 702.7 441.5 704 440C705.3 438.5 707.2 437.3 709 436C710.8 434.7 712.8 432.8 715 432C717.2 431.2 719.8 431.3 722 431C724.2 430.7 725.7 430 728 430C730.3 430 733.5 430.5 736 431C738.5 431.5 741 432.2 743 433C745 433.8 746.5 434.8 748 436C749.5 437.2 749.8 437.7 752 440C754.2 442.3 758.2 447.2 761 450C763.8 452.8 766 454.5 769 457C772 459.5 775.7 462.8 779 465C782.3 467.2 785.7 468.3 789 470C792.3 471.7 795.5 473.7 799 475C802.5 476.3 806.5 477.2 810 478C813.5 478.8 816.3 479.5 820 480C823.7 480.5 827.8 480.8 832 481C836.2 481.2 841.2 481.2 845 481C848.8 480.8 851.8 480.7 855 480C858.2 479.3 860.8 478 864 477C867.2 476 870.7 475.2 874 474C877.3 472.8 881 471.3 884 470C887 468.7 889.7 467.3 892 466C894.3 464.7 896.3 463 898 462C899.7 461 900.5 460.5 902 460C903.5 459.5 905.5 459.3 907 459C908.5 458.7 909.5 458 911 458C912.5 458 914.5 458.3 916 459C917.5 459.7 918.7 461 920 462C921.3 463 922.8 463.8 924 465C925.2 466.2 926.3 467.8 927 469C927.7 470.2 927.5 470.8 928 472C928.5 473.2 929.7 474.3 930 476C930.3 477.7 930 479.7 930 482C930 484.3 930.2 487.8 930 490C929.8 492.2 929.5 493.3 929 495C928.5 496.7 927.8 498.3 927 500C926.2 501.7 924.8 503.5 924 505C923.2 506.5 925.8 503.8 922 509C918.2 514.2 905.5 530 901 536C896.5 542 897.2 541.7 895 545C892.8 548.3 890.3 552.2 888 556C885.7 559.8 882.7 564.8 881 568C879.3 571.2 878.7 573 878 575C877.3 577 877.2 578.5 877 580C876.8 581.5 877 582.7 877 584C877 585.3 876.7 586.7 877 588C877.3 589.3 878.3 590.7 879 592C879.7 593.3 880.2 594.7 881 596C881.8 597.3 882.7 598.7 884 600C885.3 601.3 887.2 602.5 889 604C890.8 605.5 892.8 607.7 895 609C897.2 610.3 899.7 611.2 902 612C904.3 612.8 906.8 613.7 909 614C911.2 614.3 913 614 915 614C917 614 919 614.2 921 614C923 613.8 925 613.5 927 613C929 612.5 931.2 611.8 933 611C934.8 610.2 936.3 609 938 608C939.7 607 941.7 606 943 605C944.3 604 944.8 603 946 602C947.2 601 948.8 600.3 950 599C951.2 597.7 952 595.7 953 594C954 592.3 955.2 590.5 956 589C956.8 587.5 957.5 586.5 958 585C958.5 583.5 958.7 581.7 959 580C959.3 578.3 959.8 576.7 960 575C960.2 573.3 960 587 960 570C960 553 960 490.3 960 473C960 455.7 960.2 468 960 466C959.8 464 959.3 462.7 959 461C958.7 459.3 958.5 457.8 958 456C957.5 454.2 956.7 452.2 956 450C955.3 447.8 954.8 445 954 443C953.2 441 952.2 439.8 951 438C949.8 436.2 948.3 433.8 947 432C945.7 430.2 944.7 428.7 943 427C941.3 425.3 938.8 423.7 937 422C935.2 420.3 933.7 418.5 932 417C930.3 415.5 928.7 414 927 413C925.3 412 923.7 411.7 922 411C920.3 410.3 924.2 411.8 917 409C909.8 406.2 893 399.3 879 394C865 388.7 848 382.7 833 377C818 371.3 805 366 789 360C773 354 753.3 347.2 737 341C720.7 334.8 699.7 326.3 691 323C682.3 319.7 687 321.8 685 321C683 320.2 686.5 323 679 318C671.5 313 647.7 296.3 640 291C632.3 285.7 634.7 287.5 633 286C631.3 284.5 632.3 285.5 630 282C627.7 278.5 621.3 268.3 619 265C616.7 261.7 617.2 262.8 616 262C614.8 261.2 613.5 260.5 612 260C610.5 259.5 608.3 259.2 607 259C605.7 258.8 605 258.7 604 259C603 259.3 602 260.3 601 261C600 261.7 601 260.3 598 263C595 265.7 586 274.3 583 277C580 279.7 581.2 278.5 580 279C578.8 279.5 577.2 280 576 280C574.8 280 580.7 281.8 573 279C565.3 276.2 559.5 274 530 263C500.5 252 427.3 224.7 396 213C364.7 201.3 378 206.5 342 193C306 179.5 213.2 144.5 180 132C146.8 119.5 149.8 120.7 143 118C136.2 115.3 140.2 116.7 139 116C137.8 115.3 136.8 114.8 136 114C135.2 113.2 134.7 111.8 134 111C133.3 110.2 132.7 110 132 109C131.3 108 130.7 106.2 130 105C129.3 103.8 129.7 106 128 102C126.3 98 121.7 85 120 81C118.3 77 118.8 79.3 118 78C117.2 76.7 116 74.7 115 73C114 71.3 113.2 69.7 112 68C110.8 66.3 109.2 64.3 108 63C106.8 61.7 106.7 61.7 105 60C103.3 58.3 100.2 55 98 53C95.8 51 94 49.3 92 48C90 46.7 88.2 46 86 45C83.8 44 81.2 42.8 79 42C76.8 41.2 74.5 40.3 73 40C71.5 39.7 71.3 39.8 70 40C68.7 40.2 66.5 40.7 65 41C63.5 41.3 62.2 41.5 61 42C59.8 42.5 59.2 43.2 58 44C56.8 44.8 55 46 54 47C53 48 52.5 49 52 50C51.5 51 52.8 47.7 51 53C49.2 58.3 42.8 76.5 41 82C39.2 87.5 40.2 85 40 86C39.8 87 39.8 87.2 40 88C40.2 88.8 40.5 90.3 41 91C41.5 91.7 42.2 91.7 43 92C43.8 92.3 44.5 92.8 46 93C47.5 93.2 47.7 93.5 52 93C56.3 92.5 67.8 90.5 72 90C76.2 89.5 75.2 89.8 77 90C78.8 90.2 81.2 90.5 83 91C84.8 91.5 86.7 92.3 88 93C89.3 93.7 90 94 91 95C92 96 93.2 97.8 94 99C94.8 100.2 95.3 100.8 96 102C96.7 103.2 97.7 104.8 98 106C98.3 107.2 97.8 108 98 109C98.2 110 99 111 99 112C99 113 98.5 112.5 98 115C97.5 117.5 96.3 124.5 96 127C95.7 129.5 95.8 129 96 130C96.2 131 96.7 132 97 133C97.3 134 97.3 135.2 98 136C98.7 136.8 99.8 137.2 101 138C102.2 138.8 100.5 138.2 105 141C109.5 143.8 121.2 151 128 155C134.8 159 140.2 162 146 165C151.8 168 157.7 170.7 163 173C168.3 175.3 174.2 177.3 178 179C181.8 180.7 183.3 181.7 186 183C188.7 184.3 191.2 185.3 194 187C196.8 188.7 199.5 190.7 203 193C206.5 195.3 210.5 197.5 215 201C219.5 204.5 225.3 210.3 230 214C234.7 217.7 239.7 220.2 243 223C246.3 225.8 247 228 250 231C253 234 258.5 238.7 261 241C263.5 243.3 263.2 243.8 265 245C266.8 246.2 267 245.3 272 248C277 250.7 290 258.3 295 261C300 263.7 300 263.5 302 264C304 264.5 305.3 264 307 264C308.7 264 310.3 264.3 312 264C313.7 263.7 315.3 262.8 317 262C318.7 261.2 320.7 260.2 322 259C323.3 257.8 323.8 256.3 325 255C326.2 253.7 327.8 252.3 329 251C330.2 249.7 331 248.2 332 247C333 245.8 333.8 244.7 335 244C336.2 243.3 337.5 243.3 339 243C340.5 242.7 342.3 242.2 344 242C345.7 241.8 347.2 242 349 242C350.8 242 353.2 241.7 355 242C356.8 242.3 358.7 243.3 360 244C361.3 244.7 358.7 242.7 363 246C367.3 249.3 377 257.2 386 264C395 270.8 406.2 278.8 417 287C427.8 295.2 439.8 304.3 451 313C462.2 321.7 472.2 329.8 484 339C495.8 348.2 497.8 349.7 522 368Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 654') where slug = 'paul-ricard';
update public.circuits set length_km = 4.381, laps = 70, kind = 'lento', overtaking = 15, base_lap_s = 80, drs_zones = '[{"desde": 0.06, "hasta": 0.15}]'::jsonb, pit_loss_s = 21, corners = '["la curva 1", "la curva 2", "las eses de T4-T5", "T11", "la chicana final"]'::jsonb, layout_path = coalesce(layout_path, 'M733 650C677.2 720.2 638 769.2 612 802C586 834.8 584 838.8 577 847C570 855.2 572.3 850 570 851C567.7 852 565.3 852.8 563 853C560.7 853.2 558.2 852.7 556 852C553.8 851.3 551.7 850.2 550 849C548.3 847.8 547.2 846.7 546 845C544.8 843.3 543.7 841.3 543 839C542.3 836.7 542.2 834.5 542 831C541.8 827.5 541.8 825.8 542 818C542.2 810.2 542.2 793.7 543 784C543.8 774.3 545.3 767.5 547 760C548.7 752.5 550.5 746.2 553 739C555.5 731.8 559 723.5 562 717C565 710.5 568 705 571 700C574 695 562.2 709.7 580 687C597.8 664.3 660.8 586.2 678 564C695.2 541.8 681.8 557 683 554C684.2 551 684.7 548.8 685 546C685.3 543.2 685.5 539.7 685 537C684.5 534.3 682.8 532.5 682 530C681.2 527.5 681.2 524.3 680 522C678.8 519.7 676.8 517.8 675 516C673.2 514.2 670.8 512.3 669 511C667.2 509.7 666 509 664 508C662 507 659.8 505.7 657 505C654.2 504.3 649.7 504.2 647 504C644.3 503.8 643.2 503.5 641 504C638.8 504.5 636.5 506.2 634 507C631.5 507.8 637.3 502.8 626 509C614.7 515.2 577.8 537.5 566 544C554.2 550.5 558.3 547.2 555 548C551.7 548.8 548.7 549.2 546 549C543.3 548.8 541.8 547.8 539 547C536.2 546.2 532.2 545 529 544C525.8 543 534.5 548 520 541C505.5 534 478.3 520.2 442 502C405.7 483.8 329 445.7 302 432C275 418.3 287 424.5 280 420C273 415.5 266.8 410.5 260 405C253.2 399.5 243.5 390.7 239 387C234.5 383.3 235 384 233 383C231 382 229 381.5 227 381C225 380.5 223.3 379.8 221 380C218.7 380.2 234.2 376.3 213 382C191.8 387.7 115.3 408.7 94 414C72.7 419.3 88 414.2 85 414C82 413.8 79 413.5 76 413C73 412.5 69.8 412 67 411C64.2 410 61.5 408.7 59 407C56.5 405.3 54.2 403.5 52 401C49.8 398.5 47.7 394.8 46 392C44.3 389.2 43 386.7 42 384C41 381.3 40.3 379.2 40 376C39.7 372.8 39.5 368.5 40 365C40.5 361.5 41.7 358.7 43 355C44.3 351.3 45.7 347.3 48 343C50.3 338.7 54.5 333 57 329C59.5 325 60.5 322.5 63 319C65.5 315.5 69 311.8 72 308C75 304.2 76.8 300.5 81 296C85.2 291.5 82.7 294.3 97 281C111.3 267.7 154.2 227.3 167 216C179.8 204.7 172 213.7 174 213C176 212.3 177.2 212.2 179 212C180.8 211.8 183.2 211.3 185 212C186.8 212.7 188.3 214.5 190 216C191.7 217.5 193.5 219.5 195 221C196.5 222.5 197.7 224 199 225C200.3 226 201.2 226.7 203 227C204.8 227.3 207.5 227.3 210 227C212.5 226.7 201.8 229.3 218 225C234.2 220.7 290.2 205.8 307 201C323.8 196.2 316.2 197.3 319 196C321.8 194.7 322.5 194.2 324 193C325.5 191.8 326.7 190.5 328 189C329.3 187.5 331 185.8 332 184C333 182.2 333.3 181 334 178C334.7 175 334.5 176 336 166C337.5 156 341.2 127.8 343 118C344.8 108.2 345.5 109.8 347 107C348.5 104.2 350.5 102.8 352 101C353.5 99.2 354 97.7 356 96C358 94.3 361.5 92.2 364 91C366.5 89.8 368.7 89.7 371 89C373.3 88.3 375.3 87.3 378 87C380.7 86.7 383.8 86.7 387 87C390.2 87.3 381.2 86.7 397 89C412.8 91.3 465.3 99 482 101C498.7 103 492.8 101.2 497 101C501.2 100.8 503.7 100.5 507 100C510.3 99.5 513.8 99 517 98C520.2 97 511.7 102.7 526 94C540.3 85.3 588.3 54.8 603 46C617.7 37.2 610.8 42 614 41C617.2 40 619.3 40.2 622 40C624.7 39.8 627.3 39.8 630 40C632.7 40.2 635.3 40.5 638 41C640.7 41.5 643.5 42.2 646 43C648.5 43.8 650.7 44.7 653 46C655.3 47.3 643.5 36.3 660 51C676.5 65.7 722.5 108 752 134C781.5 160 818.2 190.7 837 207C855.8 223.3 859.8 226.8 865 232C870.2 237.2 867.3 236.2 868 238C868.7 239.8 869 241.2 869 243C869 244.8 868.5 247.2 868 249C867.5 250.8 867.2 252.5 866 254C864.8 255.5 871.2 249 861 258C850.8 267 815.7 298.3 805 308C794.3 317.7 803.5 308.3 797 316C790.5 323.7 771.8 346.5 766 354C760.2 361.5 763 358.7 762 361C761 363.3 760.7 365.5 760 368C759.3 370.5 758.2 373.5 758 376C757.8 378.5 758.2 380.3 759 383C759.8 385.7 761.2 389.5 763 392C764.8 394.5 767.7 396.3 770 398C772.3 399.7 774.8 400.8 777 402C779.2 403.2 780.7 404.5 783 405C785.3 405.5 788.5 405.2 791 405C793.5 404.8 795.5 404.7 798 404C800.5 403.3 803.7 402.3 806 401C808.3 399.7 801 409.3 812 396C823 382.7 859.8 335.7 872 321C884.2 306.3 881.7 311 885 308C888.3 305 889.2 304.3 892 303C894.8 301.7 898.5 300.7 902 300C905.5 299.3 909.5 299 913 299C916.5 299 919.8 299.3 923 300C926.2 300.7 929.2 301.7 932 303C934.8 304.3 937.5 306.2 940 308C942.5 309.8 944.7 311.3 947 314C949.3 316.7 952.2 320.5 954 324C955.8 327.5 957 331.2 958 335C959 338.8 960 343 960 347C960 351 959 355 958 359C957 363 955.8 367.3 954 371C952.2 374.7 983.8 334.5 947 381C910.2 427.5 788.8 579.8 733 650Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 893') where slug = 'hungaroring';
update public.circuits set length_km = 4.574, laps = 67, kind = 'velocidad', overtaking = 60, base_lap_s = 80, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.48, "hasta": 0.57}]'::jsonb, pit_loss_s = 22, corners = '["la horquilla de T1", "la recta larga", "el estadio (T6 a T8)", "la curva de la tribuna Mercedes"]'::jsonb, layout_path = coalesce(layout_path, 'M115 466C99.3 433.8 89.3 414.2 77 390C64.7 365.8 47.2 333.3 41 321C34.8 308.7 39.8 317.7 40 316C40.2 314.3 39 318.2 42 311C45 303.8 54 282.2 58 273C62 263.8 63.3 261.5 66 256C68.7 250.5 71.2 244.8 74 240C76.8 235.2 80 231.2 83 227C86 222.8 87.7 220.2 92 215C96.3 209.8 100.2 205.3 109 196C117.8 186.7 120.7 184.5 145 159C169.3 133.5 235.8 62.7 255 43C274.2 23.3 258.2 41.5 260 41C261.8 40.5 264.2 39.8 266 40C267.8 40.2 269.2 40.8 271 42C272.8 43.2 275 44.5 277 47C279 49.5 281.3 53.3 283 57C284.7 60.7 286.2 65.3 287 69C287.8 72.7 287.8 75 288 79C288.2 83 287.8 89.3 288 93C288.2 96.7 288.7 98.5 289 101C289.3 103.5 289 105.3 290 108C291 110.7 293.3 114.3 295 117C296.7 119.7 297.7 121.8 300 124C302.3 126.2 303.2 126.3 309 130C314.8 133.7 326 140.7 335 146C344 151.3 353.5 157 363 162C372.5 167 382.7 171.5 392 176C401.3 180.5 411 185.3 419 189C427 192.7 432.3 195 440 198C447.7 201 456.5 204.3 465 207C473.5 209.7 483 212 491 214C499 216 504.3 217.3 513 219C521.7 220.7 534.5 222.7 543 224C551.5 225.3 556.5 226.2 564 227C571.5 227.8 580.7 228.7 588 229C595.3 229.3 600.3 229.2 608 229C615.7 228.8 625.5 228.7 634 228C642.5 227.3 650.5 226.3 659 225C667.5 223.7 675.8 222 685 220C694.2 218 700.2 217.2 714 213C727.8 208.8 729.3 209.3 768 195C806.7 180.7 915.5 138.5 946 127C976.5 115.5 949.3 125.8 951 126C952.7 126.2 954.7 127 956 128C957.3 129 958.3 130.7 959 132C959.7 133.3 960 134.7 960 136C960 137.3 959.8 138.8 959 140C958.2 141.2 967 135 955 143C943 151 922 164.8 887 188C852 211.2 770.3 265.7 745 282C719.7 298.3 738.5 285.2 735 286C731.5 286.8 752 290.2 724 287C696 283.8 594.2 270.3 567 267C539.8 263.7 562.8 266.3 561 267C559.2 267.7 557.3 268.8 556 271C554.7 273.2 553.7 276.2 553 280C552.3 283.8 551.8 288.8 552 294C552.2 299.2 553 305.7 554 311C555 316.3 556.2 321.3 558 326C559.8 330.7 562.2 334.8 565 339C567.8 343.2 572.8 347.8 575 351C577.2 354.2 577.3 355.7 578 358C578.7 360.3 578.8 362.7 579 365C579.2 367.3 579.2 369.7 579 372C578.8 374.3 579 376.2 578 379C577 381.8 574.8 386.2 573 389C571.2 391.8 569.2 393.7 567 396C564.8 398.3 563.5 400 560 403C556.5 406 560.8 403.7 546 414C531.2 424.3 498.5 446.8 471 465C443.5 483.2 397.3 512.7 381 523C364.7 533.3 375.8 525.8 373 527C370.2 528.2 366.8 529.3 364 530C361.2 530.7 358.8 531 356 531C353.2 531 349.8 530.5 347 530C344.2 529.5 341.7 528.8 339 528C336.3 527.2 333.5 526.3 331 525C328.5 523.7 326.7 522 324 520C321.3 518 318.2 516.2 315 513C311.8 509.8 320 518.8 305 501C290 483.2 239.3 422.7 225 406C210.7 389.3 221.2 402.5 219 401C216.8 399.5 214.3 397.7 212 397C209.7 396.3 207.3 397 205 397C202.7 397 200.3 396.3 198 397C195.7 397.7 192.8 399.7 191 401C189.2 402.3 188.5 403.3 187 405C185.5 406.7 183.2 408.8 182 411C180.8 413.2 180.3 415.5 180 418C179.7 420.5 179.8 423.3 180 426C180.2 428.7 178.7 426 181 434C183.3 442 191.2 466.2 194 474C196.8 481.8 196.5 478.7 198 481C199.5 483.3 201 485.8 203 488C205 490.2 207.7 492.3 210 494C212.3 495.7 213.2 496.3 217 498C220.8 499.7 229 502.3 233 504C237 505.7 238.7 506.3 241 508C243.3 509.7 244.8 511.7 247 514C249.2 516.3 249.5 515.8 254 522C258.5 528.2 270 544.8 274 551C278 557.2 277.2 556.8 278 559C278.8 561.2 278.8 562.2 279 564C279.2 565.8 279.3 567.8 279 570C278.7 572.2 278.2 574.8 277 577C275.8 579.2 274.2 581 272 583C269.8 585 270.3 584.3 264 589C257.7 593.7 240.8 606.3 234 611C227.2 615.7 226 615.8 223 617C220 618.2 218.3 617.8 216 618C213.7 618.2 211.8 618.3 209 618C206.2 617.7 202 617.2 199 616C196 614.8 193.7 613.2 191 611C188.3 608.8 185.5 606 183 603C180.5 600 178 596.3 176 593C174 589.7 181.2 604.2 171 583C160.8 561.8 130.7 498.2 115 466Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 658') where slug = 'hockenheim';
update public.circuits set length_km = 6.003, laps = 51, kind = 'velocidad', overtaking = 70, base_lap_s = 104, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.34, "hasta": 0.43}, {"desde": 0.62, "hasta": 0.71}]'::jsonb, pit_loss_s = 24, corners = '["la curva 1", "el castillo (T8 a T12)", "la bajada de T8", "la recta larga"]'::jsonb, layout_path = coalesce(layout_path, 'M886 212C908.7 202.3 942.2 188.2 954 183C965.8 177.8 956 182.2 957 181C958 179.8 959.5 177.5 960 176C960.5 174.5 960.2 173.7 960 172C959.8 170.3 962.2 173.3 959 166C955.8 158.7 947.2 141.3 941 128C934.8 114.7 928.3 100.2 922 86C915.7 71.8 906.7 50.5 903 43C899.3 35.5 901.2 41.5 900 41C898.8 40.5 907.5 35.8 896 40C884.5 44.2 854.8 56.7 831 66C807.2 75.3 784 82.8 753 96C722 109.2 678.5 129.8 645 145C611.5 160.2 568.8 179.2 552 187C535.2 194.8 545.5 189.7 544 192C542.5 194.3 537.5 185.3 543 201C548.5 216.7 571.3 271 577 286C582.7 301 581 288.3 577 291C573 293.7 564.7 296.8 553 302C541.3 307.2 520 315.5 507 322C494 328.5 483.3 336 475 341C466.7 346 461.2 348.5 457 352C452.8 355.5 451.2 358.7 450 362C448.8 365.3 449.2 368.3 450 372C450.8 375.7 454.5 381.2 455 384C455.5 386.8 454.3 387.2 453 389C451.7 390.8 458 386.3 447 395C436 403.7 404.2 427.8 387 441C369.8 454.2 354.2 466.3 344 474C333.8 481.7 330 484 326 487C322 490 321.8 491.2 320 492C318.2 492.8 316.7 493 315 492C313.3 491 314.7 498 310 486C305.3 474 291.5 432.8 287 420C282.5 407.2 284.3 411 283 409C281.7 407 280.5 407.8 279 408C277.5 408.2 276.2 410.3 274 410C271.8 409.7 268.3 407.2 266 406C263.7 404.8 262.8 403.5 260 403C257.2 402.5 252 403 249 403C246 403 243.7 403.5 242 403C240.3 402.5 239.8 401.7 239 400C238.2 398.3 238 396.3 237 393C236 389.7 234.5 383.2 233 380C231.5 376.8 229.8 375 228 374C226.2 373 227.5 372.3 222 374C216.5 375.7 203.5 380.7 195 384C186.5 387.3 183.8 388.2 171 394C158.2 399.8 133.3 411 118 419C102.7 427 87.2 436.8 79 442C70.8 447.2 71.7 446.8 69 450C66.3 453.2 65.7 453.3 63 461C60.3 468.7 56.7 483 53 496C49.3 509 43.2 530.5 41 539C38.8 547.5 39.3 530.8 40 547C40.7 563.2 44.2 619.8 45 636C45.8 652.2 44.7 641.8 45 644C45.3 646.2 31.7 640.3 47 649C62.3 657.7 119.3 686.8 137 696C154.7 705.2 147.5 701.3 153 704C158.5 706.7 165.2 709.8 170 712C174.8 714.2 179 716.3 182 717C185 717.7 186 717.7 188 716C190 714.3 191 712.2 194 707C197 701.8 201.8 692.5 206 685C210.2 677.5 215 669.7 219 662C223 654.3 227.5 643.5 230 639C232.5 634.5 222.5 645.5 234 635C245.5 624.5 286.7 587.3 299 576C311.3 564.7 305.5 570.7 308 567C310.5 563.3 311.8 563.7 314 554C316.2 544.3 319.5 518 321 509C322.5 500 321.8 502.8 323 500C324.2 497.2 325.3 494.7 328 492C330.7 489.3 322.3 496.8 339 484C355.7 471.2 410.3 428.5 428 415C445.7 401.5 440.7 405.8 445 403C449.3 400.2 447.7 401.2 454 398C460.3 394.8 467.7 390.8 483 384C498.3 377.2 525.3 365.8 546 357C566.7 348.2 586.8 339.7 607 331C627.2 322.3 649.3 312.7 667 305C684.7 297.3 687.8 295.7 713 285C738.2 274.3 789.2 253.2 818 241C846.8 228.8 863.3 221.7 886 212Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 757') where slug = 'baku';
update public.circuits set length_km = 4.94, laps = 62, kind = 'lento', overtaking = 25, base_lap_s = 97, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.34, "hasta": 0.43}, {"desde": 0.62, "hasta": 0.71}]'::jsonb, pit_loss_s = 24, corners = '["la curva 1", "la curva 3", "Memorial", "la chicana de T7", "Puente Anderson"]'::jsonb, layout_path = coalesce(layout_path, 'M940 267C945.3 306.7 954.7 380.7 958 407C961.3 433.3 960 420.5 960 425C960 429.5 959.2 431.2 958 434C956.8 436.8 957.5 435 953 442C948.5 449 935.3 469.3 931 476C926.7 482.7 928.5 480.7 927 482C925.5 483.3 923.7 483.5 922 484C920.3 484.5 920 485 917 485C914 485 915.7 484.7 904 484C892.3 483.3 871.3 483.2 847 481C822.7 478.8 774.7 473.2 758 471C741.3 468.8 750 469.2 747 468C744 466.8 742.2 465.7 740 464C737.8 462.3 735.7 461 734 458C732.3 455 730.8 450 730 446C729.2 442 729 437.2 729 434C729 430.8 730.3 428.8 730 427C729.7 425.2 729.5 423.8 727 423C724.5 422.2 719.2 422.2 715 422C710.8 421.8 715 422.7 702 422C689 421.3 678.5 420.3 637 418C595.5 415.7 487.3 410 453 408C418.7 406 437.3 407.2 431 406C424.7 404.8 420.3 403 415 401C409.7 399 412.5 404.8 399 394C385.5 383.2 349.5 349.7 334 336C318.5 322.3 311.5 316.5 306 312C300.5 307.5 302.8 309.7 301 309C299.2 308.3 297.5 308 295 308C292.5 308 288.5 308.2 286 309C283.5 309.8 281.7 311.7 280 313C278.3 314.3 278.7 310.3 276 317C273.3 323.7 267 342.5 264 353C261 363.5 261.7 362 258 380C254.3 398 250 420.2 242 461C234 501.8 215.7 597 210 625C204.3 653 208.7 627.8 208 629C207.3 630.2 207 631 206 632C205 633 203.7 634.3 202 635C200.3 635.7 198 635.8 196 636C194 636.2 191.5 636.2 190 636C188.5 635.8 188.8 636.8 187 635C185.2 633.2 181.5 628.3 179 625C176.5 621.7 174.2 618.7 172 615C169.8 611.3 168 606 166 603C164 600 165.7 601.8 160 597C154.3 592.2 139 580 132 574C125 568 121.8 564.7 118 561C114.2 557.3 111.3 554.7 109 552C106.7 549.3 105.8 549.3 104 545C102.2 540.7 98.8 530.7 98 526C97.2 521.3 98.7 519.5 99 517C99.3 514.5 99.2 513.3 100 511C100.8 508.7 103.7 505.2 104 503C104.3 500.8 103.5 499.2 102 498C100.5 496.8 98.3 497.2 95 496C91.7 494.8 86 493 82 491C78 489 75.2 486.8 71 484C66.8 481.2 61.2 477.2 57 474C52.8 470.8 48.5 467.8 46 465C43.5 462.2 43 460.2 42 457C41 453.8 40.3 449.5 40 446C39.7 442.5 38.2 440.8 40 436C41.8 431.2 41.8 433.2 51 417C60.2 400.8 78.3 369 95 339C111.7 309 140 257 151 237C162 217 157.7 223.5 161 219C164.3 214.5 168.8 212 171 210C173.2 208 171.3 207.8 174 207C176.7 206.2 182.8 204.2 187 205C191.2 205.8 194.7 209.2 199 212C203.3 214.8 200.8 210 213 222C225.2 234 261.3 273.2 272 284C282.7 294.8 275.3 286.8 277 287C278.7 287.2 280.5 286.5 282 285C283.5 283.5 281.5 286.8 286 278C290.5 269.2 300 248.5 309 232C318 215.5 333.8 189.2 340 179C346.2 168.8 344 172.7 346 171C348 169.3 349.3 168.7 352 169C354.7 169.3 359.5 171.7 362 173C364.5 174.3 338.5 160.3 367 177C395.5 193.7 500.8 255.3 533 273C565.2 290.7 552.3 280.8 560 283C567.7 285.2 536.8 283.2 579 286C621.2 288.8 772.5 298 813 300C853.5 302 818.5 299.2 822 298C825.5 296.8 830.3 295 834 293C837.7 291 841.3 289 844 286C846.7 283 848.7 278.7 850 275C851.3 271.3 852 270.2 852 264C852 257.8 851.5 248.2 850 238C848.5 227.8 847.5 218.2 843 203C838.5 187.8 827.3 158.3 823 147C818.7 135.7 818.5 138.7 817 135C815.5 131.3 814.8 128.7 814 125C813.2 121.3 812.3 117.7 812 113C811.7 108.3 811.5 105.3 812 97C812.5 88.7 813.5 71 815 63C816.5 55 818.7 52.7 821 49C823.3 45.3 826.5 42.5 829 41C831.5 39.5 833.8 39.8 836 40C838.2 40.2 839.8 40.3 842 42C844.2 43.7 847.2 48 849 50C850.8 52 851.8 52.5 853 54C854.2 55.5 854.3 57.2 856 59C857.7 60.8 859.3 62.8 863 65C866.7 67.2 873.5 70.2 878 72C882.5 73.8 885.3 75.7 890 76C894.7 76.3 902 73.8 906 74C910 74.2 912 75.5 914 77C916 78.5 917 80.5 918 83C919 85.5 918.7 77.7 920 92C921.3 106.3 922.7 139.8 926 169C929.3 198.2 934.7 227.3 940 267Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 676') where slug = 'marina-bay';
update public.circuits set length_km = 4.304, laps = 71, kind = 'mixto', overtaking = 70, base_lap_s = 78, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.48, "hasta": 0.57}]'::jsonb, pit_loss_s = 21, corners = '["el complejo de T1 a T3", "Moisés Solana", "la Peraltada"]'::jsonb, layout_path = coalesce(layout_path, 'M208 53C258 60.2 385.7 78.2 436 85C486.3 91.8 484.7 91.3 510 94C535.3 96.7 568.7 99 588 101C607.3 103 603.5 102.8 626 106C648.5 109.2 678.7 113.5 723 120C767.3 126.5 858 139.7 892 145C926 150.3 920.2 150.5 927 152C933.8 153.5 931.5 153.2 933 154C934.5 154.8 935.3 155.8 936 157C936.7 158.2 936.7 159.7 937 161C937.3 162.3 938.8 157.3 938 165C937.2 172.7 933 199.3 932 207C931 214.7 931.7 209.8 932 211C932.3 212.2 930.7 211.8 934 214C937.3 216.2 948.2 222 952 224C955.8 226 955.7 224.8 957 226C958.3 227.2 959.5 229.5 960 231C960.5 232.5 960.7 230 960 235C959.3 240 957.5 252.8 956 261C954.5 269.2 953.3 276.3 951 284C948.7 291.7 945.2 299.8 942 307C938.8 314.2 946.5 301.7 932 327C917.5 352.3 883.3 412.7 855 459C826.7 505.3 778.5 579 762 605C745.5 631 757.2 612.3 756 615C754.8 617.7 755 619.2 755 621C755 622.8 755.3 624.5 756 626C756.7 627.5 753.8 626.5 759 630C764.2 633.5 782 643.7 787 647C792 650.3 788.5 648.8 789 650C789.5 651.2 790.2 652.7 790 654C789.8 655.3 789.2 656.7 788 658C786.8 659.3 792.5 654.8 783 662C773.5 669.2 740.5 694 731 701C721.5 708 727.5 703.5 726 704C724.5 704.5 723.3 704.2 722 704C720.7 703.8 720.3 704.2 718 703C715.7 701.8 709.8 698.7 708 697C706.2 695.3 707.2 695 707 693C706.8 691 703.2 717.2 707 685C710.8 652.8 726.2 531.8 730 500C733.8 468.2 730.3 495.8 730 494C729.7 492.2 729 490.7 728 489C727 487.3 725.5 485.5 724 484C722.5 482.5 724.5 483.5 719 480C713.5 476.5 697.3 467.3 691 463C684.7 458.7 683.7 456.5 681 454C678.3 451.5 677 450.8 675 448C673 445.2 671 441.7 669 437C667 432.3 665.2 424.5 663 420C660.8 415.5 658.3 412.8 656 410C653.7 407.2 651.5 405 649 403C646.5 401 644 399.7 641 398C638 396.3 647 396 631 393C615 390 560.8 382.7 545 380C529.2 377.3 538.5 378.3 536 377C533.5 375.7 531.5 373.3 530 372C528.5 370.7 527.8 370.3 527 369C526.2 367.7 527.3 370.5 525 364C522.7 357.5 515.5 336.8 513 330C510.5 323.2 511.5 325.2 510 323C508.5 320.8 507.2 319.5 504 317C500.8 314.5 503.8 315.2 491 308C478.2 300.8 440.7 280.8 427 274C413.3 267.2 416.5 269.3 409 267C401.5 264.7 421.8 266.3 382 260C342.2 253.7 206 234.3 170 229C134 223.7 167 228.7 166 228C165 227.3 164.7 226.2 164 225C163.3 223.8 162.5 222.7 162 221C161.5 219.3 161.7 225 161 215C160.3 205 159.3 176.3 158 161C156.7 145.7 154 130 153 123C152 116 152.8 120.2 152 119C151.2 117.8 149.3 116.8 148 116C146.7 115.2 145.5 114.3 144 114C142.5 113.7 140.8 113 139 114C137.2 115 135.3 117.2 133 120C130.7 122.8 127 128.7 125 131C123 133.3 122.5 133.2 121 134C119.5 134.8 117.8 135.7 116 136C114.2 136.3 112.2 136.5 110 136C107.8 135.5 105.5 134.2 103 133C100.5 131.8 97.7 130 95 129C92.3 128 94.2 128 87 127C79.8 126 58.8 124 52 123C45.2 122 47.5 121.7 46 121C44.5 120.3 44 120.2 43 119C42 117.8 40.5 115.5 40 114C39.5 112.5 39.7 112.5 40 110C40.3 107.5 40.8 103 42 99C43.2 95 45 90.2 47 86C49 81.8 51.2 78.2 54 74C56.8 69.8 60.3 64.8 64 61C67.7 57.2 71.7 53.8 76 51C80.3 48.2 85.3 45.8 90 44C94.7 42.2 99.5 40.7 104 40C108.5 39.3 111.7 39.7 117 40C122.3 40.3 120.8 39.8 136 42C151.2 44.2 158 45.8 208 53Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 744') where slug = 'hermanos-rodriguez';
update public.circuits set length_km = 5.281, laps = 58, kind = 'mixto', overtaking = 45, base_lap_s = 84, drs_zones = '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.48, "hasta": 0.57}]'::jsonb, pit_loss_s = 23, corners = '["la curva 1", "la horquilla de T5", "la chicana de T6-T7", "el hotel (T9)"]'::jsonb, layout_path = coalesce(layout_path, 'M555 261C548.8 216.7 541.2 155.3 538 133C534.8 110.7 537.2 129 536 127C534.8 125 533.2 122.5 531 121C528.8 119.5 525.5 118.7 523 118C520.5 117.3 518.5 116.8 516 117C513.5 117.2 523.8 115.2 508 119C492.2 122.8 437 136 421 140C405 144 414.7 141.7 412 143C409.3 144.3 407.3 145.8 405 148C402.7 150.2 399.7 153.5 398 156C396.3 158.5 397.5 155.8 395 163C392.5 170.2 386 191 383 199C380 207 379 207.5 377 211C375 214.5 373.2 217.2 371 220C368.8 222.8 366.5 225.7 364 228C361.5 230.3 358.3 232.2 356 234C353.7 235.8 353.2 237.3 350 239C346.8 240.7 340.8 242.8 337 244C333.2 245.2 330.5 245.7 327 246C323.5 246.3 320 246.3 316 246C312 245.7 307.3 245 303 244C298.7 243 298 242.2 290 240C282 237.8 265.2 233 255 231C244.8 229 236.3 228.5 229 228C221.7 227.5 216.7 227.8 211 228C205.3 228.2 211.2 227.2 195 229C178.8 230.8 136 236.2 114 239C92 241.8 72.5 244.7 63 246C53.5 247.3 58.8 246.7 57 247C55.2 247.3 53.7 247.2 52 248C50.3 248.8 48.7 250.2 47 252C45.3 253.8 43.2 257.2 42 259C40.8 260.8 40.3 261.7 40 263C39.7 264.3 39.8 265.5 40 267C40.2 268.5 40.5 270.5 41 272C41.5 273.5 42.2 274.7 43 276C43.8 277.3 45 279 46 280C47 281 47.5 281.3 49 282C50.5 282.7 50.2 282.3 55 284C59.8 285.7 68.3 289.3 78 292C87.7 294.7 75.5 288 113 300C150.5 312 259 349.2 303 364C347 378.8 357.7 382.5 377 389C396.3 395.5 406.7 399 419 403C431.3 407 439.2 409.5 451 413C462.8 416.5 471.3 418.3 490 424C508.7 429.7 539.8 439.5 563 447C586.2 454.5 617 465 629 469C641 473 633.2 470.5 635 471C636.8 471.5 638.7 472 640 472C641.3 472 642 471.5 643 471C644 470.5 645.5 470.3 646 469C646.5 467.7 646.3 467.3 646 463C645.7 458.7 644.3 447.2 644 443C643.7 438.8 643.3 439.3 644 438C644.7 436.7 640 437.5 648 435C656 432.5 683.3 425.3 692 423C700.7 420.7 695.7 422.7 700 421C704.3 419.3 712.8 415.3 718 413C723.2 410.7 725.3 410.3 731 407C736.7 403.7 745.3 398.2 752 393C758.7 387.8 764.8 382.2 771 376C777.2 369.8 774.5 373.8 789 356C803.5 338.2 843.8 286.8 858 269C872.2 251.2 869.5 255 874 249C878.5 243 881 239.2 885 233C889 226.8 894 218.5 898 212C902 205.5 904.8 201.8 909 194C913.2 186.2 918.7 174.2 923 165C927.3 155.8 930 149.8 935 139C940 128.2 948.8 109.3 953 100C957.2 90.7 958.8 87.5 960 83C961.2 78.5 960.3 76.3 960 73C959.7 69.7 959.2 66.2 958 63C956.8 59.8 954.7 56.3 953 54C951.3 51.7 949.7 50.3 948 49C946.3 47.7 944.8 47 943 46C941.2 45 939.2 43.8 937 43C934.8 42.2 932.2 41.5 930 41C927.8 40.5 926.8 40 924 40C921.2 40 916 40.5 913 41C910 41.5 908.3 42.2 906 43C903.7 43.8 901.3 44.8 899 46C896.7 47.2 894 48.3 892 50C890 51.7 888.7 53.7 887 56C885.3 58.3 883.5 61.3 882 64C880.5 66.7 879 68.8 878 72C877 75.2 877.5 65.8 876 83C874.5 100.2 870.3 157.8 869 175C867.7 192.2 868.3 183.3 868 186C867.7 188.7 867.5 189.3 867 191C866.5 192.7 870.5 187 865 196C859.5 205 839.8 236 834 245C828.2 254 831.3 248.5 830 250C828.7 251.5 828.2 252.8 826 254C823.8 255.2 827.5 254.5 817 257C806.5 259.5 772.7 267.2 763 269C753.3 270.8 760.2 268.7 759 268C757.8 267.3 756.7 266.2 756 265C755.3 263.8 756.2 268.3 755 261C753.8 253.7 750.3 228.5 749 221C747.7 213.5 747.7 217.3 747 216C746.3 214.7 745.8 214.2 745 213C744.2 211.8 743.5 210.2 742 209C740.5 207.8 738.3 206.7 736 206C733.7 205.3 735.5 205.2 728 205C720.5 204.8 698.2 204.5 691 205C683.8 205.5 686.7 206.8 685 208C683.3 209.2 682 210.5 681 212C680 213.5 679.7 214.8 679 217C678.3 219.2 677.5 222.5 677 225C676.5 227.5 676.2 229.3 676 232C675.8 234.7 675.8 238.2 676 241C676.2 243.8 674.7 233.3 677 249C679.3 264.7 687.8 319.5 690 335C692.2 350.5 690 339.3 690 342C690 344.7 690.3 347.8 690 351C689.7 354.2 688.7 358.3 688 361C687.3 363.7 687 365.3 686 367C685 368.7 683.3 369.7 682 371C680.7 372.3 685.8 370.3 678 375C670.2 379.7 645.3 393 635 399C624.7 405 620.2 408.7 616 411C611.8 413.3 612.3 412.3 610 413C607.7 413.7 604.3 414.5 602 415C599.7 415.5 598.3 415.8 596 416C593.7 416.2 590.2 416.2 588 416C585.8 415.8 584.5 415.8 583 415C581.5 414.2 580 412.3 579 411C578 409.7 577.7 409 577 407C576.3 405 578.7 423.3 575 399C571.3 374.7 561.2 305.3 555 261Z'), layout_viewbox = coalesce(layout_viewbox, '0 0 1000 512') where slug = 'yas-marina';
update public.circuits set length_km = 3.1, laps = 80, kind = 'lento', overtaking = 20, base_lap_s = 68, drs_zones = '[{"desde": 0.06, "hasta": 0.15}]'::jsonb, pit_loss_s = 19, corners = '["la curva del puerto", "la horquilla de la Casa Rosada", "la chicana de Puerto Madero", "la curva de la Costanera"]'::jsonb where slug = 'circuito-callejero-de-buenos-aires';

insert into public.circuits (slug, name, country, city, length_km, laps, kind, overtaking, base_lap_s, drs_zones, corners, pit_loss_s)
values ('sepang', 'Sepang', 'Malasia', 'Sepang', 5.543, 56, 'mixto', 55, 97, '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.48, "hasta": 0.57}]'::jsonb, '["las horquillas de T1-T2", "la curva 4", "la horquilla de T9", "la última curva"]'::jsonb, 23)
on conflict (slug) do nothing;
insert into public.circuits (slug, name, country, city, length_km, laps, kind, overtaking, base_lap_s, drs_zones, corners, pit_loss_s)
values ('istanbul-park', 'Istanbul Park', 'Turquía', 'Estambul', 5.338, 58, 'mixto', 50, 90, '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.48, "hasta": 0.57}]'::jsonb, '["la curva 1", "el triple ápice de T8", "la curva 12"]'::jsonb, 22)
on conflict (slug) do nothing;
insert into public.circuits (slug, name, country, city, length_km, laps, kind, overtaking, base_lap_s, drs_zones, corners, pit_loss_s)
values ('indianapolis', 'Indianapolis', 'Estados Unidos', 'Indianápolis', 4.192, 73, 'mixto', 50, 72, '[{"desde": 0.06, "hasta": 0.15}]'::jsonb, '["el peralte de T1", "las eses del infield", "la horquilla"]'::jsonb, 21)
on conflict (slug) do nothing;
insert into public.circuits (slug, name, country, city, length_km, laps, kind, overtaking, base_lap_s, drs_zones, corners, pit_loss_s)
values ('las-vegas', 'Las Vegas Strip', 'Estados Unidos', 'Las Vegas', 6.201, 50, 'velocidad', 70, 96, '[{"desde": 0.06, "hasta": 0.15}, {"desde": 0.48, "hasta": 0.57}]'::jsonb, '["el complejo inicial", "la recta principal", "la Esfera", "la horquilla de T14"]'::jsonb, 20)
on conflict (slug) do nothing;
insert into public.circuits (slug, name, country, city, length_km, laps, kind, overtaking, base_lap_s, drs_zones, corners, pit_loss_s)
values ('little-saint-james', 'Little Saint James', 'Islas Vírgenes', 'Little Saint James', 3.95, 74, 'lento', 20, 71, '[{"desde": 0.06, "hasta": 0.15}]'::jsonb, '["la bajada al puerto", "el hairpin del faro", "la curva de la playa", "el puente"]'::jsonb, 19)
on conflict (slug) do nothing;

-- Carreras del calendario de la temporada activa que no tenían circuito asignado
update public.races set circuit_id = (select id from public.circuits where slug = 'sepang') where id = 65 and circuit_id is null;
update public.races set circuit_id = (select id from public.circuits where slug = 'little-saint-james') where id = 66 and circuit_id is null;
update public.races set circuit_id = (select id from public.circuits where slug = 'indianapolis') where id = 68 and circuit_id is null;
update public.races set circuit_id = (select id from public.circuits where slug = 'hockenheim') where id = 73 and circuit_id is null;
update public.races set circuit_id = (select id from public.circuits where slug = 'paul-ricard') where id = 74 and circuit_id is null;
update public.races set circuit_id = (select id from public.circuits where slug = 'istanbul-park') where id = 77 and circuit_id is null;
update public.races set circuit_id = (select id from public.circuits where slug = 'las-vegas') where id = 83 and circuit_id is null;
;

-- ─────────────────────────────────────────────────────────────
-- 20261211000090_valoraciones_sin_companero.sql
-- ─────────────────────────────────────────────────────────────
-- Valoraciones dinámicas sin duelo con el compañero: el delta depende sólo del desempeño
-- propio en la carrera (remontada/caída desde la grilla, podio/victoria/vuelta rápida,
-- abandono por accidente propio). Que le gane o pierda a su compañero de equipo ya no
-- suma ni resta. Resto de la función idéntico a la migración 88.

update public.feature_flags
set description = 'Al terminar cada carrera o sprint, la IA propone cuánto sube o baja la valoración de cada piloto según su desempeño (remontada desde la grilla, podio, vuelta rápida y abandonos; sin comparar con su compañero). La propuesta queda pendiente en Panel → Valoraciones y recién al aprobarla un admin se aplican. Si está apagado, se aplica la fórmula automática de siempre.'
where key = 'ai_ratings';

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
          delta := round((coalesce(r.grid, r.pos) - r.pos)::numeric * 0.30
                       + (case when r.pos <= 3 then 0.5 else 0 end)
                       + (case when r.pos = 1 then 0.5 else 0 end)
                       + (case when r.fastest_lap then 0.5 else 0 end));
          why := format('P%s (largó P%s)', r.pos, coalesce(r.grid, r.pos));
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
;

-- ─────────────────────────────────────────────────────────────
-- 20261211000091_descalificar_piloto_admin.sql
-- ─────────────────────────────────────────────────────────────
-- Admin: descalificar a un piloto de una carrera/sprint ya corrida (y revertirlo).
-- El piloto pasa a estado 'dsq', sin posición ni puntos; los de atrás suben un puesto
-- y se les recalculan los puntos con la escala de la temporada (mismo criterio que
-- admin_set_race_order). La posición original queda guardada en dsq_position para poder
-- revertir. El punto de vuelta rápida del descalificado se pierde (no se transfiere).
-- No toca la plata ya pagada (team_finances) ni las valoraciones ya aplicadas.
-- Todo cambio queda en el registro público (trigger de auditoría sobre race_results).

alter table public.race_results add column if not exists dsq_position smallint;

create or replace function public.admin_disqualify_driver(p_race smallint, p_session text, p_driver smallint, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.seasons; v_season smallint; v_row public.race_results;
begin
  if not (select private.is_admin()) then raise exception 'Sólo un admin puede descalificar a un piloto.'; end if;
  if p_session not in ('carrera', 'sprint') then raise exception 'La descalificación es en la carrera o el sprint.'; end if;
  if length(coalesce(trim(p_reason), '')) < 10 then raise exception 'El motivo de la descalificación es obligatorio (mínimo 10 caracteres).'; end if;
  select season_id into v_season from public.races where id = p_race;
  if v_season is null then raise exception 'Esa carrera no existe.'; end if;
  select * into s from public.seasons where id = v_season;

  select * into v_row from public.race_results
  where race_id = p_race and session = p_session::public.session_kind and driver_id = p_driver
  for update;
  if v_row.driver_id is null then raise exception 'Ese piloto no tiene resultado en esa carrera.'; end if;
  if v_row.status <> 'fin' or v_row.position is null then raise exception 'Ese piloto ya no está clasificado en esa carrera (estado: %s).', v_row.status; end if;

  perform 1 from public.race_results
  where race_id = p_race and session = p_session::public.session_kind and status = 'fin' and driver_id <> p_driver
  for update;

  update public.race_results
  set status = 'dsq', position = null, points = 0, fastest_lap = false,
      dsq_position = v_row.position,
      time_text = 'DSQ: ' || left(trim(p_reason), 120)
  where race_id = p_race and session = p_session::public.session_kind and driver_id = p_driver;

  update public.race_results rr
  set position = rr.position - 1,
      points = coalesce((case when p_session = 'sprint' then s.points_sprint else s.points_race end)[rr.position - 1], 0)
             + (case when p_session = 'carrera' and s.fastest_lap_point and rr.fastest_lap and rr.position - 1 <= 10 then 1 else 0 end)
  where rr.race_id = p_race and rr.session = p_session::public.session_kind
    and rr.status = 'fin' and rr.position > v_row.position;
end $$;
revoke all on function public.admin_disqualify_driver(smallint, text, smallint, text) from public, anon;
grant execute on function public.admin_disqualify_driver(smallint, text, smallint, text) to authenticated;

create or replace function public.admin_undisqualify_driver(p_race smallint, p_session text, p_driver smallint)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.seasons; v_season smallint; v_row public.race_results; v_from boolean;
begin
  if not (select private.is_admin()) then raise exception 'Sólo un admin puede revertir una descalificación.'; end if;
  if p_session not in ('carrera', 'sprint') then raise exception 'Esto es para la carrera o el sprint.'; end if;
  select season_id into v_season from public.races where id = p_race;
  if v_season is null then raise exception 'Esa carrera no existe.'; end if;
  select * into s from public.seasons where id = v_season;

  select * into v_row from public.race_results
  where race_id = p_race and session = p_session::public.session_kind and driver_id = p_driver
  for update;
  if v_row.driver_id is null or v_row.status <> 'dsq' then raise exception 'Ese piloto no está descalificado en esa carrera.'; end if;
  if v_row.dsq_position is null then raise exception 'No se conoce la posición original de la descalificación.'; end if;

  -- Recuperar el tiempo original y si tenía vuelta rápida, del registro de auditoría
  select (a.old_data ->> 'fastest_lap')::boolean into v_from
  from public.audit_log a
  where a.table_name = 'race_results' and a.action = 'UPDATE'
    and (a.new_data ->> 'driver_id')::smallint = p_driver
    and (a.new_data ->> 'race_id')::smallint = p_race
    and a.new_data ->> 'session' = p_session
    and a.old_data ->> 'status' = 'fin' and a.new_data ->> 'status' = 'dsq'
  order by a.id desc limit 1;

  perform 1 from public.race_results
  where race_id = p_race and session = p_session::public.session_kind and status = 'fin'
  for update;

  update public.race_results rr
  set position = rr.position + 1,
      points = coalesce((case when p_session = 'sprint' then s.points_sprint else s.points_race end)[rr.position + 1], 0)
             + (case when p_session = 'carrera' and s.fastest_lap_point and rr.fastest_lap and rr.position + 1 <= 10 then 1 else 0 end)
  where rr.race_id = p_race and rr.session = p_session::public.session_kind
    and rr.status = 'fin' and rr.position >= v_row.dsq_position;

  update public.race_results
  set status = 'fin', position = v_row.dsq_position,
      points = coalesce((case when p_session = 'sprint' then s.points_sprint else s.points_race end)[v_row.dsq_position], 0)
             + (case when p_session = 'carrera' and s.fastest_lap_point and coalesce(v_from, false) and v_row.dsq_position <= 10 then 1 else 0 end),
      fastest_lap = coalesce(v_from, false), dsq_position = null,
      time_text = (select a.old_data ->> 'time_text' from public.audit_log a
                   where a.table_name = 'race_results' and a.action = 'UPDATE'
                     and (a.new_data ->> 'driver_id')::smallint = p_driver
                     and (a.new_data ->> 'race_id')::smallint = p_race
                     and a.new_data ->> 'session' = p_session
                     and a.old_data ->> 'status' = 'fin' and a.new_data ->> 'status' = 'dsq'
                   order by a.id desc limit 1)
  where race_id = p_race and session = p_session::public.session_kind and driver_id = p_driver;
end $$;
revoke all on function public.admin_undisqualify_driver(smallint, text, smallint) from public, anon;
grant execute on function public.admin_undisqualify_driver(smallint, text, smallint) to authenticated;
;

-- ─────────────────────────────────────────────────────────────
-- 20261211000092_comunidad_edicion_y_cuentas_piloto.sql
-- ─────────────────────────────────────────────────────────────
-- Comunidad: un admin ya no edita posteos de equipos ajenos. Edita sólo el jefe del
-- equipo dueño del posteo; los posteos de la cuenta oficial (slug 'cmsf1') los puede
-- editar un admin. Borrar sigue igual (dueño o admin, por moderación).
drop policy if exists "social edita su equipo o admin" on public.social_posts;
create policy "social edita su equipo u oficial" on public.social_posts for update to authenticated
  using (((select private.my_role()) = 'jefe' and team_id = (select private.my_team()))
      or ((select private.is_admin()) and team_id = (select id from public.teams where slug = 'cmsf1')))
  with check (((select private.my_role()) = 'jefe' and team_id = (select private.my_team()))
      or ((select private.is_admin()) and team_id = (select id from public.teams where slug = 'cmsf1')));

-- Cuentas de jefes/admins que además son pilotos: se les carga su driver_id en el perfil
-- (sólo si todavía no tienen piloto vinculado). Casos puntuales pedidos:
update public.profiles set driver_id = 28 where driver_id is null and role = 'admin' and team_id = 2; -- TyC Diablo (admin y piloto de Inferno Diablo)
update public.profiles set driver_id = 22 where driver_id is null and role = 'jefe' and team_id = 5;  -- Pou Soviético
update public.profiles set driver_id = 29 where driver_id is null and role = 'jefe' and team_id = 22; -- TyC Micho
update public.profiles set driver_id = 45 where driver_id is null and role = 'jefe' and team_id = 20; -- Merentielismo
update public.profiles set driver_id = 38 where driver_id is null and role = 'jefe' and team_id = 19; -- Futbolero CAI
update public.profiles set driver_id = 52 where driver_id is null and role = 'jefe' and team_id = 23; -- TyC Careta
update public.profiles set driver_id = 19 where driver_id is null and role = 'jefe' and team_id = 4;  -- Meme Fútbol
update public.profiles set driver_id = 63 where driver_id is null and role = 'jefe' and team_id = 21; -- Hinchada C.F.C
-- Barrido general: cualquier otra cuenta de jefe/admin cuyo nombre visible sea el de un
-- piloto activo de su mismo equipo queda vinculada (p. ej. Claude, equipo 16).
update public.profiles p set driver_id = d.id
from public.drivers d
where p.driver_id is null and p.role in ('jefe', 'admin') and d.active
  and p.team_id = d.team_id and lower(p.display_name) = lower(d.name);
;

-- ─────────────────────────────────────────────────────────────
-- 20261211000093_noticia_jeddah_polemica.sql
-- ─────────────────────────────────────────────────────────────
-- Actualización de la noticia del triunfo de TyC Diablo en Jeddah (id 34, ya publicada):
-- se le agrega al final la explicación de la polémica por las valoraciones y la resolución final.
update public.news
set body = coalesce(body, '') || $nota$

Actualización (11/12): la polémica y la resolución final

La victoria de TyC Diablo en Jeddah quedó envuelta en una polémica que la propia comunidad llevó a revisión: en el archivo público de la carrera, el piloto de Inferno Diablo figuraba con 95,3 de valoración y su compañero TyC Real con 94,9, por encima de los 93 y 92 de sus fichas públicas, y circularon versiones sobre un ritmo en Bahréin incompatible con el resto. La Dirección investigó los datos completos —entradas selladas por hash antes de largar, vueltas transmitidas, resultados e historial de valoraciones— y el 11 de diciembre dictó la resolución final del caso, que se desestima la denuncia y confirma ambos resultados.

El veredicto se apoya en que el número del archivo no es la valoración pública, sino la suma de tres componentes iguales para todos: la valoración de la ficha (93 de Diablo, 92 de Real), un ajuste por los atributos del piloto, y un bono por el setup guardado por el equipo ese fin de semana, que va de −4 a +3 y en el equipo de Inferno rindió +2,3 y +1,9 por haber afinado bien el auto en las prácticas —el mismo bono, +2,3, obtuvo Pou Soviético, segundo en Jeddah a apenas 0,271 s de Diablo—. En Bahréin, la ventaja de 54,7 s se explicó por el desgaste: Diablo paró en la vuelta 17 y corrió con goma dura fresca, mientras Meme Fútbol estiró ese compuesto hasta la vuelta 40; hasta la mitad de carrera, ambos rodaban prácticamente empatados.

Además, la re-simulación independiente de la carrera reproduce exactamente el hash oficial del resultado, lo que descarta cualquier alteración posterior. La valoración dinámica —que sube o baja el puntaje de cada piloto después de cada gran premio según su remontada, el podio, la vuelta rápida y los abandonos, con topes de ±2 por carrera— estaba activa y visible, con historial público en la ficha de cada piloto. Con la resolución firme, no hay descalificaciones: el campeonato sigue su curso y la documentación completa del caso quedó a disposición en el registro público y en la página de verificación de carreras.
$nota$
where id = 34 and coalesce(body, '') not like '%Actualización (11/12): la polémica%';
;

-- ─────────────────────────────────────────────────────────────
-- 20261211000094_valoraciones_arabia.sql
-- ─────────────────────────────────────────────────────────────
-- Valoraciones dinámicas de Arabia Saudita (carrera 63) cargadas por fórmula vigente (mig 90:
-- sólo desempeño propio, sin duelo con el compañero). Misma cuenta que after_race_hooks en su
-- rama automática: remontada/caída desde la grilla (0,30 por puesto) + podio/victoria/vuelta
-- rápida (0,5 c/u), accidente propio −2, falla mecánica 0; topes ±2 por carrera y ±5 en tres.
-- Idempotente: si un piloto ya tiene su movimiento cargado para esta carrera, se lo saltea.
-- Además se cierra cualquier propuesta IA pendiente de esta sesión para que no se aplique dos veces.
do $$
declare r record; delta numeric; recent numeric; old_r int; new_r int; why text;
begin
  for r in
    select rr.driver_id, rr.position as pos, rr.status::text as st, rr.fastest_lap, d.rating, rr.grid, rr.time_text
    from public.race_results rr join public.drivers d on d.id = rr.driver_id
    where rr.race_id = 63 and rr.session = 'carrera'
  loop
    if exists (select 1 from public.driver_rating_log l where l.driver_id = r.driver_id and l.race_id = 63 and l.session = 'carrera') then continue; end if;
    if r.st = 'dns' then continue; end if;
    if r.st <> 'fin' then
      if coalesce(r.time_text, '') ilike '%accidente%' then delta := -2; why := 'Abandono por accidente';
      else delta := 0; why := 'Abandono por falla del auto (no resta)'; end if;
    else
      delta := round((coalesce(r.grid, r.pos) - r.pos)::numeric * 0.30
                   + (case when r.pos <= 3 then 0.5 else 0 end)
                   + (case when r.pos = 1 then 0.5 else 0 end)
                   + (case when r.fastest_lap then 0.5 else 0 end));
      why := format('P%s (largó P%s)', r.pos, coalesce(r.grid, r.pos));
    end if;
    delta := round(least(2, greatest(-2, delta)));
    select coalesce(sum(x.delta), 0) into recent
    from (select l.delta from public.driver_rating_log l where l.driver_id = r.driver_id order by l.at desc, l.id desc limit 2) x;
    if delta < 0 then delta := least(0, greatest(delta, -5 - recent));
    elsif delta > 0 then delta := greatest(0, least(delta, 5 - recent)); end if;
    old_r := r.rating;
    new_r := greatest(1, least(100, old_r + delta::int));
    insert into public.driver_rating_log (driver_id, race_id, session, delta, old_value, new_value, reason)
    values (r.driver_id, 63, 'carrera', new_r - old_r, old_r, new_r, why);
    if new_r <> old_r then update public.drivers set rating = new_r where id = r.driver_id; end if;
  end loop;
end $$;

update public.rating_proposals
set status = 'rechazada', reviewed_by_name = 'Sistema (migración 94: ya cargadas por fórmula)', reviewed_at = now()
where sim_id = 59 and status = 'pendiente';
;

-- ─────────────────────────────────────────────────────────────
-- 20261212000095_duracion_neumaticos_por_circuito.sql
-- ─────────────────────────────────────────────────────────────
-- Panel → Circuitos: duración de cada compuesto por circuito (fracción de la carrera
-- simulada hasta el "bajón"/cliff de cada goma). Ej.: {"S":0.3,"M":0.5,"H":0.72,"I":0.6,"W":0.8}.
-- Si es null o falta un compuesto, el motor usa sus valores por defecto (los de siempre).
-- Lo leen live.js y engine.js vía input.circuit.tyre_life (lo arma simulate-race).
alter table public.circuits add column if not exists tyre_life jsonb;

comment on column public.circuits.tyre_life is 'Vida útil por compuesto como fracción de la carrera simulada (S/M/H/I/W). Null = defaults del motor.';
;

-- ─────────────────────────────────────────────────────────────
-- 20261212000096_suzuka_trazado_nuevo.sql
-- ─────────────────────────────────────────────────────────────
-- Suzuka: nuevo trazado SVG reconstruido desde el modelo 3D (sigue el asfalto en todo el
-- circuito, incluido el cruce; el anterior tenía un tramo cortado por el infield y un codo en la
-- horquilla). El largo nuevo calza con tracks.json (path_len 2790,02) vía el gate del 1 %.
update public.circuits set layout_path = 'M826.2 302.3L827.5 303.9L828.9 305.5L830.2 307.1L831.5 308.7L832.8 310.3L834.1 311.9L835.4 313.6L836.7 315.2L838 316.8L839.4 318.4L840.7 320L842 321.6L843.3 323.2L844.6 324.9L845.9 326.5L847.2 328.1L848.5 329.7L849.8 331.3L851.1 333L852.4 334.6L853.8 336.2L855.1 337.8L856.4 339.4L857.7 341L859 342.7L860.3 344.3L861.6 345.9L862.9 347.6L864.1 349.2L865.4 350.9L866.7 352.5L867.9 354.2L869.2 355.8L870.4 357.5L871.7 359.1L873 360.8L874.3 362.4L875.6 364L876.9 365.6L878.3 367.2L879.7 368.8L881 370.3L882.4 371.9L883.8 373.5L885.1 375L886.5 376.6L887.8 378.2L889.2 379.8L890.5 381.4L891.9 383L893.2 384.6L894.5 386.2L895.8 387.8L897.2 389.4L898.5 391L899.8 392.6L901.1 394.2L902.5 395.8L903.8 397.4L905.1 399L906.5 400.6L907.8 402.2L909.1 403.8L910.4 405.4L911.8 407L913.1 408.6L914.4 410.2L915.8 411.8L917.1 413.4L918.4 415L919.7 416.6L921.1 418.2L922.5 419.8L923.8 421.4L925.1 423L926.3 424.7L927.4 426.5L928.4 428.3L929.4 430.1L930.3 432L931.2 433.9L932 435.8L932.7 437.7L933.6 439.6L934.5 441.5L935.5 443.3L936.5 445.1L937.6 446.9L938.9 448.5L940.4 450L942 451.3L943.7 452.5L945.4 453.7L947.1 455L948.8 456.1L950.5 457.2L952.2 458.5L953.6 460L954.7 461.8L955.6 463.6L956.3 465.6L957 467.6L957.6 469.6L958.1 471.6L958.5 473.6L958.8 475.7L959 477.7L959.2 479.8L959.3 481.9L959.3 484L959.2 486.1L959 488.1L958.7 490.2L958.3 492.2L957.9 494.3L957.4 496.3L956.9 498.3L956.3 500.3L955.6 502.3L955 504.2L954.3 506.2L953.6 508.2L952.8 510.1L952 512L951.1 513.9L950.1 515.7L949 517.5L947.8 519.2L946.5 520.8L945.1 522.3L943.6 523.8L941.9 525.1L940.2 526.2L938.4 527.2L936.5 528.1L934.5 528.8L932.5 529.3L930.5 529.6L928.4 529.9L926.3 529.9L924.2 529.8L922.2 529.5L920.2 529.1L918.2 528.4L916.3 527.6L914.4 526.7L912.5 525.8L910.7 524.7L909 523.5L907.4 522.3L905.7 521L904.1 519.7L902.6 518.3L901 516.9L899.6 515.4L898.2 513.8L896.8 512.3L895.5 510.6L894.3 508.9L893.3 507.2L892.3 505.3L891.6 503.4L890.9 501.4L890.2 499.5L889.3 497.5L888.4 495.7L887.5 493.8L886.6 492L885.6 490.1L884.5 488.4L883.3 486.6L882.2 484.9L881 483.2L879.8 481.4L878.7 479.7L877.5 478L876.4 476.3L875.2 474.5L874 472.8L872.8 471.1L871.6 469.4L870.5 467.7L869.3 465.9L868.2 464.2L867.1 462.4L865.9 460.7L864.8 459L863.6 457.2L862.5 455.5L861.3 453.8L860 452.2L858.6 450.6L857.1 449.1L855.6 447.7L853.9 446.5L852.2 445.4L850.3 444.4L848.4 443.7L846.4 443L844.4 442.5L842.4 442L840.3 441.7L838.3 441.4L836.2 441.2L834.1 441L832 440.9L830 440.8L827.9 440.7L825.8 440.5L823.7 440.3L821.7 440.1L819.6 439.9L817.5 439.6L815.5 439.1L813.5 438.6L811.5 438L809.5 437.3L807.6 436.5L805.7 435.6L803.9 434.6L802.2 433.4L800.6 432.2L799 430.8L797.6 429.3L796.3 427.7L795 426L793.9 424.2L793 422.4L792.1 420.5L791.4 418.5L790.7 416.6L790 414.6L789.4 412.6L788.9 410.6L788.4 408.6L787.8 406.6L787.2 404.6L786.7 402.6L786.2 400.5L785.7 398.5L785.1 396.5L784.6 394.5L784 392.5L783.4 390.5L782.7 388.5L782.1 386.6L781.3 384.6L780.6 382.7L779.7 380.8L778.7 379L777.7 377.1L776.6 375.4L775.5 373.7L774.2 372L772.8 370.4L771.4 368.9L769.9 367.5L768.3 366.2L766.6 365L764.8 363.8L763 362.8L761.2 361.8L759.3 361L757.4 360.2L755.4 359.6L753.4 359L751.4 358.5L749.3 358.1L747.3 357.8L745.2 357.5L743.1 357.4L741 357.2L739 357.1L736.9 357.1L734.8 357L732.7 357L730.6 356.9L728.6 356.8L726.5 356.8L724.4 356.6L722.3 356.3L720.3 356L718.2 355.6L716.2 355.2L714.2 354.6L712.3 353.9L710.3 353.1L708.4 352.2L706.6 351.3L704.8 350.2L703.1 349L701.4 347.8L699.9 346.4L698.4 345L696.9 343.5L695.6 341.9L694.3 340.2L693.2 338.5L692.1 336.7L691.1 334.9L690.3 333L689.5 331L688.8 329.1L688.3 327.1L687.8 325L687.4 323L687.1 320.9L687 318.9L686.9 316.8L687 314.7L687.2 312.6L687.4 310.6L687.8 308.5L688.3 306.5L688.8 304.5L689.4 302.5L690 300.5L690.7 298.5L691.4 296.6L692.1 294.6L692.7 292.6L693.4 290.7L694.1 288.7L694.8 286.8L695.5 284.8L696.2 282.8L696.8 280.8L697.5 278.9L698.1 276.9L698.6 274.9L699.1 272.8L699.5 270.8L699.9 268.7L700.1 266.7L700.2 264.6L700.2 262.5L700.1 260.4L699.9 258.4L699.6 256.3L699.2 254.3L698.6 252.3L698 250.3L697.2 248.4L696.3 246.5L695.3 244.7L694.1 242.9L692.9 241.3L691.5 239.7L690.1 238.2L688.5 236.8L686.9 235.5L685.3 234.2L683.5 233.1L681.8 232L680 230.9L678.2 229.9L676.4 228.9L674.5 227.9L672.7 226.9L670.8 226L669 225L667.1 224.1L665.2 223.2L663.3 222.4L661.4 221.5L659.5 220.7L657.6 219.9L655.7 219.2L653.7 218.4L651.8 217.7L649.8 217L647.8 216.4L645.8 215.8L643.8 215.3L641.8 214.8L639.7 214.4L637.7 214L635.6 213.7L633.6 213.4L631.5 213.2L629.4 213L627.4 212.8L625.3 212.7L623.2 212.6L621.1 212.5L619 212.5L617 212.6L614.9 212.7L612.8 212.8L610.7 213L608.7 213.3L606.6 213.6L604.6 214L602.5 214.4L600.5 214.9L598.5 215.5L596.5 216.1L594.6 216.8L592.6 217.6L590.7 218.3L588.8 219.2L586.9 220L585 220.8L583.1 221.7L581.2 222.6L579.3 223.5L577.5 224.5L575.7 225.5L573.9 226.5L572.1 227.6L570.4 228.8L568.6 229.9L566.9 231.1L565.3 232.4L563.6 233.6L562 234.9L560.4 236.3L558.8 237.6L557.2 239L555.7 240.4L554.2 241.8L552.7 243.2L551.1 244.7L549.7 246.1L548.3 247.7L546.9 249.2L545.5 250.7L544.1 252.3L542.7 253.8L541.3 255.4L540 257L538.6 258.6L537.3 260.2L535.9 261.8L534.6 263.4L533.3 265L532 266.6L530.7 268.2L529.3 269.8L528 271.4L526.6 273L525.3 274.6L524 276.2L522.7 277.8L521.3 279.4L520 281L518.7 282.6L517.4 284.2L516.1 285.8L514.8 287.4L513.4 289L512.1 290.6L510.8 292.3L509.5 293.9L508.2 295.5L506.9 297.2L505.6 298.8L504.3 300.4L502.8 301.8L501.3 303.2L499.6 304.5L497.9 305.7L496.1 306.7L494.1 307.3L492.1 307.8L490 308.1L488 308.4L485.9 308.6L483.8 308.8L481.8 309L479.7 309.2L477.6 309.3L475.5 309.5L473.5 309.7L471.4 309.8L469.3 310L467.2 310.2L465.2 310.3L463.1 310.5L461 310.7L458.9 310.8L456.9 311L454.8 311.2L452.7 311.4L450.6 311.5L448.6 311.5L446.5 311.5L444.4 311.4L442.3 311.2L440.3 310.6L438.4 309.8L436.6 308.8L434.9 307.7L433.2 306.5L431.5 305.2L429.9 303.9L428.3 302.6L426.6 301.3L424.9 300.2L423 299.4L421 298.7L419.1 297.9L417.4 296.7L416.5 294.9L416.1 292.8L415.8 290.8L415.6 288.7L415.2 286.7L414.6 284.7L414.1 282.6L413.6 280.6L413.1 278.6L412.6 276.6L412.1 274.6L411.6 272.6L411.1 270.5L410.6 268.5L410.2 266.5L409.8 264.4L409.4 262.4L409 260.3L408.6 258.3L408.2 256.3L407.8 254.2L407.4 252.2L407.1 250.1L406.7 248.1L406.4 246L406.1 244L405.7 241.9L405.4 239.8L405.1 237.8L404.7 235.7L404.4 233.7L404 231.6L403.7 229.6L403.4 227.5L403 225.5L402.7 223.4L402.4 221.4L402.1 219.3L401.8 217.2L401.4 215.2L401.1 213.1L400.8 211.1L400.5 209L400.2 207L399.9 204.9L399.5 202.8L399.2 200.8L398.9 198.7L398.5 196.7L398.2 194.6L397.8 192.6L397.5 190.5L397.2 188.5L396.8 186.4L396.4 184.4L396 182.3L395.7 180.3L395.4 178.2L395.1 176.2L394.9 174.1L394.6 172L394.5 170L394.5 167.9L394.5 165.8L394.6 163.7L394.7 161.6L394.9 159.6L395.3 157.5L395.7 155.5L396.2 153.5L396.8 151.5L397.4 149.5L398.1 147.5L398.8 145.5L399.5 143.6L400.3 141.7L401 139.7L401.8 137.8L402.6 135.9L403.4 133.9L404.2 132L405.1 130.1L405.9 128.2L406.7 126.3L407.4 124.4L408.2 122.4L408.9 120.5L409.5 118.5L409.9 116.4L410.1 114.4L410.1 112.3L409.9 110.2L409.4 108.2L408.2 106.5L406.6 105.2L404.7 104.3L402.7 103.8L400.7 103.7L398.7 104.4L396.9 105.4L395.3 106.7L393.7 108.1L392.3 109.6L391 111.2L389.8 112.9L388.7 114.7L387.6 116.4L386.5 118.2L385.4 120L384.3 121.8L383.3 123.6L382.2 125.3L381.1 127.1L380.1 128.9L379 130.7L377.9 132.5L376.8 134.3L375.8 136.1L374.8 137.9L373.7 139.7L372.6 141.4L371.5 143.2L370.5 145L369.3 146.7L368.2 148.5L367.1 150.3L366 152L364.9 153.8L363.7 155.5L362.6 157.2L361.4 158.9L360.2 160.6L358.9 162.3L357.6 163.9L356.3 165.6L355 167.2L353.7 168.8L352.3 170.3L350.8 171.8L349.3 173.2L347.8 174.6L346.2 176L344.6 177.3L343 178.6L341.3 179.9L339.7 181.1L337.9 182.3L336.2 183.5L334.5 184.6L332.7 185.7L330.9 186.7L329.1 187.7L327.2 188.7L325.3 189.5L323.4 190.4L321.5 191.1L319.5 191.8L317.5 192.5L315.5 193.1L313.5 193.6L311.5 194L309.5 194.4L307.4 194.7L305.3 195L303.3 195.3L301.2 195.5L299.1 195.7L297.1 195.9L295 196.1L292.9 196.2L290.8 196.3L288.8 196.5L286.7 196.5L284.6 196.6L282.5 196.7L280.4 196.7L278.4 196.7L276.3 196.6L274.2 196.5L272.1 196.4L270 196.2L268 196L265.9 195.8L263.8 195.5L261.8 195.2L259.7 194.9L257.7 194.5L255.6 194.1L253.6 193.6L251.6 193.2L249.6 192.7L247.5 192.2L245.5 191.7L243.5 191.1L241.5 190.5L239.5 189.9L237.5 189.3L235.5 188.7L233.6 188.1L231.6 187.5L229.6 186.8L227.6 186.2L225.7 185.5L223.7 184.8L221.7 184.1L219.8 183.4L217.8 182.6L215.9 181.9L214 181.1L212.1 180.2L210.2 179.4L208.3 178.6L206.4 177.7L204.5 176.8L202.7 175.8L200.8 174.8L199 173.8L197.2 172.8L195.4 171.7L193.7 170.6L191.9 169.5L190.2 168.3L188.5 167.1L186.8 165.8L185.2 164.6L183.6 163.3L182 161.9L180.3 160.6L178.7 159.3L177.2 158L175.6 156.6L174.1 155.1L172.6 153.7L171.1 152.3L169.6 150.8L168.1 149.3L166.7 147.8L165.4 146.2L164 144.6L162.6 143.2L161 141.8L159.3 140.6L157.5 139.5L155.6 138.6L153.6 138.1L151.6 137.9L149.5 138.1L147.4 138.4L145.4 138.7L143.3 139L141.3 139.4L139.2 139.8L137.2 140.1L135.1 140.4L133 140.6L131 140.9L128.9 141L126.8 141.2L124.7 141.2L122.7 141.2L120.6 141.1L118.5 141L116.4 140.8L114.4 140.5L112.3 140L110.3 139.6L108.3 139L106.3 138.4L104.4 137.7L102.4 136.9L100.5 136.1L98.7 135.2L96.8 134.2L95 133.2L93.2 132.2L91.4 131L89.7 129.9L88 128.7L86.4 127.4L84.7 126.1L83.1 124.8L81.5 123.4L80 122L78.5 120.6L77.1 119.1L75.7 117.6L74.2 116L72.9 114.5L71.5 112.9L70.3 111.2L69 109.6L67.8 107.9L66.7 106.1L65.6 104.4L64.5 102.6L63.5 100.7L62.5 98.9L61.7 97L60.9 95.1L60.1 93.1L59.5 91.2L59 89.2L58.5 87.1L58.1 85.1L57.8 83L57.6 81L57.5 78.9L57.5 76.8L57.7 74.7L58 72.7L58.4 70.6L58.9 68.6L59.5 66.6L60.3 64.7L61.2 62.8L62.3 61L63.4 59.3L64.6 57.6L66 56L67.4 54.5L68.9 53.1L70.5 51.7L72.2 50.5L73.9 49.3L75.7 48.2L77.5 47.2L79.4 46.3L81.3 45.7L83.3 45.5L85.6 45.9L88.2 46.7L91.2 47.4L94.3 47.7L97.2 47.2L99.7 45.8L101.3 43.4L102 40.4L101.9 37.4L101 34.5L99.4 31.8L97.3 29.7L94.7 28.6L92 28.8L89.3 30.2L87 32.4L85.1 34.9L83.5 37.3L82.1 39.2L80.6 40.5L78.8 41.2L76.8 41.5L74.7 41.9L72.7 42.4L70.6 42.8L68.6 43.3L66.6 43.8L64.6 44.4L62.7 45.1L60.7 45.9L58.8 46.7L56.9 47.6L55.1 48.6L53.4 49.8L51.7 51L50.1 52.3L48.6 53.8L47.2 55.3L46 57L44.8 58.7L43.8 60.6L43 62.5L42.3 64.4L41.8 66.4L41.5 68.5L41.3 70.6L41.2 72.6L41.3 74.7L41.6 76.8L41.9 78.8L42.4 80.9L43 82.9L43.7 84.8L44.5 86.7L45.4 88.6L46.3 90.5L47.4 92.2L48.6 93.9L49.8 95.6L51.1 97.3L52.5 98.8L53.9 100.3L55.4 101.8L56.9 103.2L58.4 104.7L60 106.1L61.5 107.4L63.1 108.8L64.6 110.2L66.2 111.6L67.8 112.9L69.4 114.3L71 115.6L72.6 116.9L74.1 118.3L75.7 119.6L77.3 121L78.9 122.3L80.5 123.7L82.1 125L83.7 126.4L85.3 127.7L86.9 129L88.5 130.4L90.1 131.7L91.7 133L93.3 134.3L94.9 135.6L96.5 136.9L98.1 138.3L99.8 139.6L101.4 140.8L103.1 142.1L104.7 143.3L106.4 144.6L108.1 145.8L109.8 147L111.5 148.2L113.2 149.4L114.9 150.5L116.6 151.7L118.4 152.9L120.1 154L121.8 155.2L123.5 156.4L125.3 157.5L127 158.6L128.8 159.8L130.5 160.9L132.3 162L134.1 163.1L135.8 164.2L137.6 165.2L139.4 166.3L141.3 167.3L143.1 168.2L144.9 169.2L146.8 170.1L148.7 171.1L150.6 171.9L152.4 172.8L154.3 173.7L156.2 174.6L158.1 175.5L160 176.4L161.9 177.2L163.7 178.1L165.6 179.1L167.5 180L169.3 180.9L171.2 181.9L173 182.8L174.9 183.8L176.7 184.7L178.6 185.6L180.5 186.5L182.4 187.3L184.3 188.2L186.2 189L188.2 189.7L190.1 190.5L192.1 191.2L194 191.9L196 192.6L197.9 193.3L199.9 194L201.9 194.7L203.8 195.3L205.8 196L207.8 196.7L209.7 197.4L211.7 198L213.7 198.7L215.6 199.4L217.6 200.1L219.6 200.8L221.5 201.5L223.5 202.2L225.4 202.9L227.4 203.6L229.3 204.3L231.3 205.1L233.2 205.8L235.2 206.5L237.1 207.3L239.1 208L241 208.7L243 209.5L244.9 210.2L246.8 211L248.8 211.8L250.7 212.5L252.7 213.3L254.6 214L256.5 214.8L258.5 215.6L260.4 216.4L262.3 217.1L264.3 217.8L266.2 218.6L268.2 219.3L270.1 220L272.1 220.7L274 221.4L276 222.2L277.9 222.9L279.9 223.6L281.8 224.4L283.8 225.1L285.8 225.8L287.7 226.5L289.7 227.2L291.6 227.9L293.6 228.6L295.5 229.3L297.5 230L299.5 230.7L301.4 231.3L303.4 232L305.4 232.7L307.4 233.3L309.3 234L311.3 234.7L313.3 235.3L315.2 236L317.2 236.6L319.2 237.3L321.2 237.9L323.2 238.5L325.2 239.1L327.2 239.7L329.2 240.3L331.1 240.9L333.1 241.5L335.1 242.1L337.1 242.7L339.1 243.3L341.1 243.9L343.1 244.5L345.1 245.1L347.1 245.7L349.1 246.2L351.1 246.8L353.1 247.4L355.1 248.1L357.1 248.7L359 249.3L361 250L363 250.6L365 251.3L366.9 251.9L368.9 252.6L370.9 253.3L372.8 254L374.8 254.7L376.8 255.4L378.7 256.1L380.7 256.8L382.6 257.6L384.6 258.3L386.5 259.1L388.4 259.8L390.4 260.5L392.3 261.3L394.3 262L396.2 262.8L398.1 263.6L400.1 264.3L402 265.1L403.9 265.9L405.9 266.6L407.8 267.4L409.7 268.2L411.7 268.9L413.6 269.7L415.6 270.4L417.5 271.1L419.5 271.7L421.5 272.3L423.5 272.9L425.5 273.4L427.6 273.8L429.6 274.1L431.7 274.4L433.8 274.5L435.9 274.6L437.9 274.5L440 274.4L442.1 274.2L444.1 274L446.2 273.6L448.2 273.2L450.3 272.7L452.3 272.2L454.3 271.7L456.3 271.1L458.3 270.4L460.2 269.7L462.2 269L464.1 268.3L466.1 267.6L468 266.8L469.9 266L471.9 265.2L473.8 264.4L475.7 263.5L477.5 262.6L479.4 261.7L481.3 260.8L483.1 259.9L485 258.9L486.8 257.9L488.6 256.9L490.4 255.8L492.2 254.8L494 253.7L495.7 252.5L497.4 251.4L499.1 250.2L500.8 249L502.5 247.7L504.1 246.4L505.8 245.1L507.4 243.8L509 242.5L510.6 241.2L512.1 239.8L513.7 238.4L515.2 237L516.8 235.6L518.3 234.2L519.9 232.8L521.4 231.4L523 230L524.5 228.6L526 227.2L527.5 225.8L529.1 224.4L530.6 223L532.1 221.6L533.6 220.1L535.2 218.7L536.7 217.3L538.2 215.9L539.8 214.5L541.3 213.1L542.8 211.6L544.3 210.2L545.8 208.8L547.3 207.3L548.8 205.9L550.3 204.5L551.9 203.1L553.4 201.6L554.9 200.2L556.4 198.8L557.9 197.4L559.4 195.9L561 194.5L562.5 193.1L564 191.7L565.6 190.3L567.1 188.9L568.7 187.5L570.3 186.2L571.9 184.9L573.5 183.6L575.1 182.3L576.8 181L578.5 179.8L580.1 178.5L581.8 177.3L583.5 176.1L585.3 175.1L587.2 174.1L589.1 173.3L591 172.5L593 172L595.1 171.8L597.1 172L599.2 172.5L601.2 173.1L603.2 173.7L605.2 174.2L607.1 174.9L609.1 175.6L611.1 176.1L613.2 176.4L615.2 176.3L617.3 176.1L619.4 175.7L621.4 175.3L623.4 174.8L625.4 174.3L627.4 173.6L629.3 172.8L631.2 172L633.1 171.1L634.9 170.1L636.7 169L638.5 168L640.3 166.9L642.1 165.8L643.8 164.7L645.7 163.7L647.6 162.8L649.5 162.1L651.5 161.4L653.5 160.8L655.5 160.3L657.5 160L659.6 159.7L661.7 159.6L663.7 159.5L665.8 159.5L667.9 159.6L670 159.7L672.1 159.9L674.1 160.2L676.2 160.5L678.2 160.9L680.3 161.3L682.3 161.7L684.3 162.2L686.3 162.7L688.3 163.3L690.3 163.9L692.3 164.6L694.3 165.2L696.2 166L698.2 166.7L700.1 167.5L702 168.4L703.9 169.3L705.7 170.2L707.6 171.2L709.4 172.2L711.1 173.3L712.9 174.4L714.6 175.6L716.3 176.8L718 178L719.7 179.2L721.3 180.5L722.9 181.8L724.5 183.1L726.2 184.5L727.7 185.8L729.3 187.2L730.9 188.6L732.4 190L733.8 191.5L735.3 193L736.7 194.5L738.1 196L739.5 197.5L740.9 199.1L742.2 200.7L743.6 202.3L744.9 203.9L746.3 205.5L747.6 207.1L748.9 208.7L750.2 210.3L751.5 211.9L752.9 213.5L754.2 215.1L755.5 216.7L756.9 218.3L758.2 219.9L759.5 221.5L760.9 223.1L762.2 224.7L763.5 226.3L764.8 227.9L766.2 229.5L767.5 231.1L768.8 232.7L770.1 234.4L771.4 236L772.8 237.6L774.1 239.2L775.4 240.8L776.8 242.4L778.1 244L779.4 245.6L780.7 247.2L782.1 248.8L783.4 250.4L784.7 252L786.1 253.6L787.4 255.2L788.7 256.8L790 258.4L791.3 260L792.7 261.6L794 263.2L795.3 264.8L796.7 266.4L798 268L799.3 269.6L800.6 271.2L801.9 272.8L803.3 274.4L804.6 276L806 277.6L807.3 279.2L808.6 280.8L809.9 282.4L811.2 284L812.6 285.7L813.9 287.3L815.2 288.9L816.5 290.5L817.8 292.1L819.2 293.7L820.5 295.3L821.8 296.9L823.1 298.5L824.5 300.1L825.8 301.7Z', layout_viewbox = '0 0 1000 571' where slug = 'suzuka';
;

-- ─────────────────────────────────────────────────────────────
-- 20261212000097_comunidad_admin_de_su_equipo.sql
-- ─────────────────────────────────────────────────────────────
-- Comunidad: además del jefe del equipo, un admin que también es el jefe de un equipo
-- (TyC Diablo en Inferno Diablo, TyC Cheto en Cheto Legacy) puede editar los posteos
-- de SU equipo. La cuenta oficial CMSF1 la siguen pudiendo editar todos los admins.
-- Reemplaza la política de la migración 92.
drop policy if exists "social edita su equipo u oficial" on public.social_posts;
create policy "social edita su equipo u oficial" on public.social_posts for update to authenticated
  using (((select private.my_role()) = 'jefe' and team_id = (select private.my_team()))
      or ((select private.is_admin()) and (team_id = (select private.my_team())
          or team_id = (select id from public.teams where slug = 'cmsf1'))))
  with check (((select private.my_role()) = 'jefe' and team_id = (select private.my_team()))
      or ((select private.is_admin()) and (team_id = (select private.my_team())
          or team_id = (select id from public.teams where slug = 'cmsf1'))));
;

-- ─────────────────────────────────────────────────────────────
-- 20261212000098_trazados_sepang_indianapolis.sql
-- ─────────────────────────────────────────────────────────────
-- Sepang e Indianápolis: trazado SVG propio (antes caían en la pista genérica de reserva).
-- Salen de los modelos 3D de Sketchfab descargados (puntos leídos sobre el asfalto en planta);
-- el mapa 2D y el 3D simple los usan desde que se aplica esta migración. Los modelos 3D de
-- estas dos pistas todavía no están alineados/cargados (estructuras complejas), quedan para después.
update public.circuits set layout_path = 'M322.7 301.4C367.6 301.4 464.5 297.3 535.5 294.3C606.4 291.4 691.5 288.4 748.2 283.7C805 279 844 264.8 875.9 266C907.8 267.1 926.1 276 939.7 290.8C953.3 305.6 962.2 331 957.4 354.6C952.7 378.3 932 405.4 911.3 432.6C890.7 459.8 860.5 489.4 833.3 517.7C806.1 546.1 773.6 574.5 748.2 602.8C722.8 631.2 700.9 666.7 680.9 687.9C660.8 709.2 654.3 727 627.7 730.5C601.1 734 560.3 722.2 521.3 709.2C482.3 696.2 438.5 673.8 393.6 652.5C348.7 631.2 292 606.4 251.8 581.6C211.6 556.7 182 531.9 152.5 503.5C122.9 475.2 92.8 444.4 74.5 411.3C56.1 378.3 43.7 336.9 42.6 305C41.4 273 47.9 244.7 67.4 219.9C86.9 195 119.4 178.5 159.6 156C199.8 133.6 260 104 308.5 85.1C357 66.2 405.4 46.1 450.4 42.6C495.3 39 536.6 52 578 63.8C619.4 75.7 663.1 98.1 698.6 113.5C734 128.8 763.6 140.7 790.8 156C818 171.4 868.8 194.4 861.7 205.7C854.6 216.9 814.4 219.3 748.2 223.4C682 227.5 559.1 228.1 464.5 230.5C370 232.9 243.5 234 180.9 237.6C118.2 241.1 88.7 244.1 88.7 251.8C88.7 259.5 151.3 276.6 180.9 283.7C210.4 290.8 242.3 291.4 266 294.3C289.6 297.3 277.8 301.4 322.7 301.4Z', layout_viewbox = '0 0 1000 773' where slug = 'sepang';
update public.circuits set layout_path = 'M394.2 372.3C400.2 394.8 521.9 375.9 576.6 375.9C631.4 375.9 677.6 376.5 722.6 372.3C767.6 368 813.9 362.5 846.7 350.4C879.6 338.2 901.5 321.2 919.7 299.3C938 277.4 951.3 247 956.2 219C961.1 191 957.4 155.7 948.9 131.4C940.4 107.1 927 87.6 905.1 73C883.2 58.4 838.2 40.1 817.5 43.8C796.8 47.4 787.1 74.2 781 94.9C774.9 115.6 784.7 150.9 781 167.9C777.4 184.9 787.1 194 759.1 197.1C731.1 200.1 674 188.6 613.1 186.1C552.3 183.7 455 181.9 394.2 182.5C333.3 183.1 287.1 180 248.2 189.8C209.2 199.5 182.5 222.6 160.6 240.9C138.7 259.1 133.8 287.1 116.8 299.3C99.8 311.4 70.6 304.1 58.4 313.9C46.2 323.6 34.1 346.7 43.8 357.7C53.5 368.6 90 379.6 116.8 379.6C143.6 379.6 186.1 368.6 204.4 357.7C222.6 346.7 226.3 329.7 226.3 313.9C226.3 298.1 182.5 272.5 204.4 262.8C226.3 253 301.7 259.1 357.7 255.5C413.6 251.8 534.1 221.4 540.1 240.9C546.2 260.3 388.1 349.8 394.2 372.3Z', layout_viewbox = '0 0 1000 423' where slug = 'indianapolis';
