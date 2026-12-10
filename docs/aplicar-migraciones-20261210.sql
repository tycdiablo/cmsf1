-- Archivo generado por scripts/bundle-migrations.mjs — NO EDITAR A MANO.
-- Aplicar en Supabase → SQL Editor (como postgres) en este orden:
--   1) 20261210000078_chat_privado_y_defensa.sql
--   2) 20261210000079_retiro_radio_piloto_y_desgaste.sql
--   3) 20261210000080_cambiar_posiciones_admin.sql
--   4) 20261210000081_carruseles_y_cuenta_oficial.sql
-- Se puede pegar todo junto: son 4 migraciones independientes.
--
-- Generado: 2026-12-10T15:58:02.452Z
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
create policy "chat lectura por canal" on public.session_chat for select to anon, authenticated
  using (team_id is null or (select private.is_admin()) or (select private.chat_team_member(team_id)));
drop policy if exists "escribe con sesion" on public.session_chat;
create policy "chat escribe por canal" on public.session_chat for insert to authenticated
  with check (user_id = (select auth.uid())
              and (team_id is null or (select private.is_admin()) or (select private.chat_team_member(team_id))));
create index if not exists session_chat_canal_idx on public.session_chat (race_id, session, team_id, id desc);

-- Órdenes en vivo nuevas: 'defend' (defensa agresiva, sólo sesiones con features.defend_v2)
-- y 'radio' (mensaje rápido de radio de equipo, sólo con features.team_radios).
alter table private.live_decisions drop constraint if exists live_decisions_kind_check;
alter table private.live_decisions add constraint live_decisions_kind_check
  check (kind in ('box', 'cancel_box', 'pace', 'plan', 'auto', 'manual', 'go', 'ers', 'red', 'tow', 'let_pass', 'defend', 'radio'));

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
  if position($x$'tow', 'let_pass', 'defend', 'radio')$x$ in d) = 0 then raise exception 'live_decide: no encontré la lista de órdenes'; end if;
  d := replace(d, $x$'tow', 'let_pass', 'defend', 'radio')$x$, $x$'tow', 'let_pass', 'defend', 'radio', 'retire')$x$);
  if position($x$raise exception 'Modo de ERS inválido.'$x$ in d) = 0 then raise exception 'live_decide: no encontré el ancla ERS'; end if;
  d := replace(d, $x$raise exception 'Modo de ERS inválido.'; end if;$x$,
    $x$raise exception 'Modo de ERS inválido.'; end if;
  if p_kind = 'retire' and s.session not in ('carrera', 'sprint') then raise exception 'Retirar el auto es sólo en carrera o sprint.'; end if;$x$);
  execute d;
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
declare d text;
begin
  select pg_get_functiondef('private.after_race_hooks(bigint)'::regprocedure) into d;
  if position($x$then 20 else 8 end$x$ in d) = 0 then raise exception 'after_race_hooks: no encontré el desgaste por carrera'; end if;
  d := replace(d, $x$then 20 else 8 end$x$, $x$then 35 else 12 end$x$);
  execute d;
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
