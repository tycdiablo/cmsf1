-- Archivo generado por scripts/bundle-migrations.mjs — NO EDITAR A MANO.
-- Aplicar en Supabase → SQL Editor (como postgres) en este orden:
--   1) 20261210000078_chat_privado_y_defensa.sql
-- Se puede pegar todo junto: son 1 migración independientes.
--
-- Generado: 2026-12-10T04:23:02.040Z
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
