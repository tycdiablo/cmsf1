-- Fase 2 de la auditoría: reglas de juego y permisos. No toca saldos, cobros ni resultados guardados.

-- Sugerencias de los pilotos: la estrategia aprobada se guarda en SU sesión (la de la sprint pisaba la del domingo). Sólo las revisa el jefe del equipo.
create or replace function public.review_driver_suggestion(p_id bigint, p_approve boolean, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me record;
  s public.driver_suggestions;
begin
  if p_approve is null then raise exception 'Tenés que aprobar o rechazar la sugerencia.'; end if;
  if length(coalesce(p_note, '')) > 1500 then raise exception 'La respuesta puede tener hasta 1500 caracteres.'; end if;
  select * into me from private.my_team_season('estrategia', coalesce((select z.driver_id from public.driver_suggestions z where z.id = p_id), (-1)::smallint));
  select * into s from public.driver_suggestions where id = p_id and team_id = me.team_id for update;
  if s.id is null then raise exception 'Esa sugerencia no es de tu equipo.'; end if;
  if s.status <> 'pendiente' then raise exception 'La sugerencia ya fue revisada o retirada.'; end if;

  if p_approve then
    if s.kind = 'plan' then
      perform public.save_session_plan(s.race_id, s.session, s.driver_id, s.payload ->> 'mode',
        coalesce(s.payload -> 'runs', '[]'::jsonb), nullif(s.payload ->> 'tow_for', '')::smallint,
        nullif(s.payload ->> 'tow_seg', '')::smallint);
    elsif s.payload ->> 'mode' = 'auto' then
      perform public.set_strategy(s.race_id, s.driver_id, 'auto', s.session);
    else
      perform public.set_custom_strategy(s.race_id, s.driver_id, s.payload ->> 'start',
        coalesce(s.payload -> 'stops', '[]'::jsonb), coalesce(s.payload ->> 'start_set', 'new'), s.session);
    end if;
  end if;

  update public.driver_suggestions
  set status = case when p_approve then 'aprobada' else 'rechazada' end,
      review_note = nullif(trim(coalesce(p_note, '')), ''), reviewed_by = auth.uid(),
      reviewed_by_name = private.actor_name(), reviewed_at = now(), updated_at = now()
  where id = s.id;
end $function$;

-- Códigos de invitación: dos personas no pueden quedar como jefes del mismo equipo y un jefe no pierde su lugar por cargar un código de otro rol.
create or replace function public.redeem_invite(p_code text, p_team smallint DEFAULT NULL::smallint)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v public.invites; v_team smallint; me public.profiles;
begin
  if auth.uid() is null then raise exception 'Iniciá sesión primero.'; end if;
  select * into v from public.invites where code = upper(trim(p_code)) and used_at is null and expires_at > now() for update;
  if v.code is null then raise exception 'El código no existe, ya se usó o venció. Pedile uno nuevo a un admin.'; end if;
  select * into me from public.profiles where id = auth.uid();
  v_team := v.team_id;
  if me.role = 'jefe' and (v.role <> 'jefe' or coalesce(v.team_id, p_team) is distinct from me.team_id) then
    raise exception 'Tu cuenta ya es la de un jefe de equipo: este código la cambiaría. Pedile a un admin que te libere primero.';
  end if;
  if v.role = 'jefe' then -- los que canjean a la vez para el mismo equipo pasan de a uno
    perform 1 from public.teams t where t.id = coalesce(v.team_id, p_team) for update;
  end if;
  if v.role = 'jefe' and v_team is null then
    if p_team is null then raise exception 'Elegí de qué equipo sos jefe.'; end if;
    if not private.team_free_for_boss(p_team) then raise exception 'Ese equipo ya tiene jefe o no está activo.'; end if;
    v_team := p_team;
  elsif p_team is not null and p_team is distinct from v.team_id then
    raise exception 'Este código es para otro equipo.';
  end if;
  if v.role = 'jefe' and exists (select 1 from public.profiles p where p.team_id = v_team and p.role = 'jefe' and p.id <> auth.uid()) then
    raise exception 'Ese equipo ya tiene jefe.';
  end if;
  perform set_config('cmsf1.redeem', '1', true);
  update public.profiles set
    role = case when me.role = 'admin' then 'admin'::public.user_role else v.role end,  -- un admin no pierde su rol
    team_id = coalesce(v_team, team_id),
    driver_id = coalesce(v.driver_id, driver_id)
  where id = auth.uid();
  perform set_config('cmsf1.redeem', '', true);
  update public.invites set used_by = auth.uid(), used_at = now(), team_id = v_team where code = v.code;
  return (select t.name from public.teams t where t.id = v_team);
end $function$;

-- Estrategias: «custom» sin paradas guardadas no es una estrategia, y una parada sin vuelta o sin neumático se rechaza.
create or replace function public.set_strategy(p_race smallint, p_driver smallint, p_plan text, p_session text DEFAULT 'carrera'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me record; r public.races;
begin
  select * into me from private.my_team_season('estrategia', p_driver);
  select * into r from public.races where id = p_race;
  if r.season_id is distinct from me.season_id then raise exception 'Esa carrera no es de la temporada actual.'; end if;
  if p_plan is null or p_plan = 'custom' then raise exception 'Para una estrategia propia, cargá las paradas.'; end if;
  if p_session is null or p_session not in ('carrera', 'sprint') then raise exception 'Sesión inválida.'; end if;
  if p_session = 'sprint' and not coalesce(r.sprint, false) then raise exception 'Esta fecha no tiene sprint.'; end if;
  if private.strategy_locked(p_race, p_session) then
    raise exception 'La % ya está armada: la estrategia quedó fija. En pista mandá a boxes desde el muro de boxes.', case p_session when 'sprint' then 'sprint' else 'carrera' end;
  end if;
  if not exists (select 1 from public.season_entries where season_id = me.season_id and driver_id = p_driver and team_id = me.team_id) then
    raise exception 'Ese piloto no es de tu equipo.';
  end if;
  if p_session = 'sprint' then
    insert into public.race_strategies (race_id, driver_id, team_id, plan, sprint_plan, updated_at, updated_by_name)
    values (p_race, p_driver, me.team_id, 'auto', p_plan, now(), private.actor_name())
    on conflict (race_id, driver_id) do update set sprint_plan = excluded.sprint_plan, updated_at = now(), updated_by_name = excluded.updated_by_name;
  else
    insert into public.race_strategies (race_id, driver_id, team_id, plan, updated_at, updated_by_name)
    values (p_race, p_driver, me.team_id, p_plan, now(), private.actor_name())
    on conflict (race_id, driver_id) do update set plan = excluded.plan, updated_at = now(), updated_by_name = excluded.updated_by_name;
  end if;
end $function$;

create or replace function public.set_custom_strategy(p_race smallint, p_driver smallint, p_start text, p_stops jsonb, p_start_set text DEFAULT 'new'::text, p_session text DEFAULT 'carrera'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me record; r public.races; s jsonb; last_pct numeric := 0; n int := 0; stops jsonb := '[]'; v_set text; v_custom jsonb;
begin
  if not private.flag('race_strategy') then raise exception 'Esta función está desactivada.'; end if;
  select * into me from private.my_team_season('estrategia', p_driver);
  select * into r from public.races where id = p_race;
  if r.season_id is distinct from me.season_id then raise exception 'Esa carrera no es de la temporada actual.'; end if;
  if p_session is null or p_session not in ('carrera', 'sprint') then raise exception 'Sesión inválida.'; end if;
  if p_session = 'sprint' and not coalesce(r.sprint, false) then raise exception 'Esta fecha no tiene sprint.'; end if;
  if private.strategy_locked(p_race, p_session) then
    raise exception 'La % ya está armada: la estrategia quedó fija. En pista mandá a boxes desde el muro de boxes.', case p_session when 'sprint' then 'sprint' else 'carrera' end;
  end if;
  if not exists (select 1 from public.season_entries where season_id = me.season_id and driver_id = p_driver and team_id = me.team_id) then
    raise exception 'Ese piloto no es de tu equipo.';
  end if;
  if p_start is null or p_start not in ('S', 'M', 'H') then raise exception 'Neumático de salida inválido.'; end if;
  if coalesce(p_start_set, 'new') not in ('new', 'used') then raise exception 'Juego de salida inválido.'; end if;
  for s in select * from jsonb_array_elements(coalesce(p_stops, '[]')) loop
    n := n + 1;
    if n > 3 then raise exception 'Máximo 3 paradas.'; end if;
    if coalesce(s ->> 'tyre', '') not in ('S', 'M', 'H') then raise exception 'Neumático inválido.'; end if;
    v_set := coalesce(s ->> 'set', 'new');
    if v_set not in ('new', 'used') then raise exception 'Juego inválido en la parada %.', n; end if;
    if (s ->> 'pct') is null then raise exception 'Falta la vuelta de la parada %.', n; end if;
    if (s ->> 'pct')::numeric <= last_pct + 0.05 or (s ->> 'pct')::numeric > 0.92 then raise exception 'Las paradas tienen que estar en orden y dentro de la carrera.'; end if;
    last_pct := (s ->> 'pct')::numeric;
    stops := stops || jsonb_build_array(jsonb_build_object('pct', round(last_pct, 3), 'tyre', s ->> 'tyre', 'set', v_set));
  end loop;
  -- En la sprint se puede ir sin parar (es corta); en la carrera hace falta al menos una parada
  if n = 0 and p_session = 'carrera' then raise exception 'Agregá al menos una parada.'; end if;
  v_custom := jsonb_build_object('start', p_start, 'start_set', coalesce(p_start_set, 'new'), 'stops', stops);
  if p_session = 'sprint' then
    insert into public.race_strategies (race_id, driver_id, team_id, plan, sprint_plan, sprint_custom, updated_at, updated_by_name)
    values (p_race, p_driver, me.team_id, 'auto', 'custom', v_custom, now(), private.actor_name())
    on conflict (race_id, driver_id) do update set sprint_plan = 'custom', sprint_custom = excluded.sprint_custom, updated_at = now(), updated_by_name = excluded.updated_by_name;
  else
    insert into public.race_strategies (race_id, driver_id, team_id, plan, custom, updated_at, updated_by_name)
    values (p_race, p_driver, me.team_id, 'custom', v_custom, now(), private.actor_name())
    on conflict (race_id, driver_id) do update set plan = 'custom', custom = excluded.custom, updated_at = now(), updated_by_name = excluded.updated_by_name;
  end if;
end $function$;

-- Plan de carrera: la orden directa se valida igual que la pantalla, y no se pueden pedir juegos que no quedan.
create or replace function public.live_decide(p_sim bigint, p_driver smallint, p_kind text, p_value jsonb DEFAULT NULL::jsonb)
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
  if p_kind not in ('box', 'cancel_box', 'pace', 'plan', 'auto', 'manual', 'go', 'ers', 'tow', 'let_pass', 'defend', 'radio', 'retire') then raise exception 'Orden desconocida.'; end if;
  if p_kind in ('box', 'go') and p_value is not null and coalesce(p_value ->> 'tyre', '') not in ('', 'S', 'M', 'H', 'I', 'W') then raise exception 'Compuesto inválido.'; end if;
  if p_kind = 'go' and coalesce(p_value ->> 'kind', 'push') not in ('push', 'long') then raise exception 'Tipo de tanda inválido.'; end if;
  if p_kind in ('box', 'go') and p_value is not null and coalesce(p_value ->> 'set', '') not in ('', 'new', 'used', 'keep') then raise exception 'Juego de neumáticos inválido.'; end if;
  if p_kind = 'box' and p_value ->> 'set' = 'keep' then raise exception 'En boxes hay que cambiar el juego.'; end if;
  if p_kind = 'plan' then
    if jsonb_typeof(p_value -> 'stints') is distinct from 'array' or jsonb_array_length(p_value -> 'stints') not between 1 and 12 then raise exception 'Plan inválido.'; end if;
    if exists (select 1 from jsonb_array_elements(p_value -> 'stints') with ordinality z(e, o)
               where coalesce(e ->> 'tyre', '') not in ('S', 'M', 'H', 'I', 'W') or coalesce(e ->> 'until', '') !~ '^[0-9]{1,4}$' or coalesce(e ->> 'set', 'new') not in ('new', 'used'))
       or exists (select 1 from (select (e ->> 'until')::int as u, lag((e ->> 'until')::int) over (order by o) as prev
                                 from jsonb_array_elements(p_value -> 'stints') with ordinality z(e, o)) q where q.u < q.prev) then
      raise exception 'Plan inválido: revisá los neumáticos y el orden de las paradas.';
    end if;
  end if;
  if p_kind = 'pace' and coalesce(p_value #>> '{}', '') not in ('push', 'normal', 'conserve') then raise exception 'Ritmo inválido.'; end if;
  if p_kind = 'ers' and coalesce(p_value #>> '{}', '') not in ('recharge', 'balanced', 'attack') then raise exception 'Modo de ERS inválido.'; end if;
    if p_kind = 'retire' and s.session not in ('carrera', 'sprint') then raise exception 'Retirar el auto es sólo en carrera o sprint.'; end if;
  if not private.can_order(p_sim, p_driver, p_kind) then raise exception 'Sólo el jefe de ese equipo (o un piloto suyo con ese permiso) puede darle esa orden.'; end if;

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
    if mate is null and p_kind = 'let_pass' then raise exception 'Elegí a qué compañero apunta la orden.'; end if;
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
  perform private.box_guard(s, p_driver, p_kind, p_value);
  insert into private.live_decisions (sim_id, t_ms, driver_id, kind, value, by_user, by_name)
  values (p_sim, greatest(0, floor(extract(epoch from (clock_timestamp() - s.starts_at)) * 1000)::integer), p_driver, p_kind, p_value,
          auth.uid(), private.actor_name())
  returning id into v_id;
  return v_id;
end $function$;

create or replace function public.update_race_plan(p_sim bigint, p_driver smallint, p_stops jsonb, p_auto boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare cur jsonb; x jsonb; stints jsonb := '[]'; i int; k int; n int := 0; last int; t text; tset text; v_lap int; v_total int;
begin
  if not private.can_order(p_sim, p_driver, 'plan') then raise exception 'Sólo el jefe de ese equipo puede cambiar la estrategia de ese piloto.'; end if;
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
  -- Juegos que le quedan (cuando la sesión ya los tiene cargados)
  if jsonb_typeof(cur -> 'bag') = 'object' then
    for x in select jsonb_build_object('tyre', e ->> 'tyre', 'nuevos', count(*) filter (where coalesce(e ->> 'set', 'new') = 'new'), 'todos', count(*))
             from jsonb_array_elements(coalesce(p_stops, '[]')) e group by e ->> 'tyre' loop
      if (x ->> 'nuevos')::int > coalesce((cur -> 'bag' -> 'n' ->> (x ->> 'tyre'))::int, 0) then
        raise exception 'No te alcanzan los juegos nuevos de %: te quedan %.', private.tyre_name(x ->> 'tyre'), coalesce((cur -> 'bag' -> 'n' ->> (x ->> 'tyre'))::int, 0);
      end if;
      if (x ->> 'todos')::int > coalesce((cur -> 'bag' -> 'n' ->> (x ->> 'tyre'))::int, 0) + coalesce(jsonb_array_length(cur -> 'bag' -> 'u' -> (x ->> 'tyre')), 0) then
        raise exception 'No te alcanzan los juegos de % para esas paradas.', private.tyre_name(x ->> 'tyre');
      end if;
    end loop;
  end if;
  if p_auto and (cur ->> 'manual')::boolean then perform public.live_decide(p_sim, p_driver, 'auto', null); end if;
  perform public.live_decide(p_sim, p_driver, 'plan', jsonb_build_object('stints', stints));
end $function$;

-- I+D: sólo proyectos de la temporada en juego, y un equipo sin presupuesto cargado no arranca proyectos.
create or replace function public.rd_cancel(p_project bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me record; p public.rd_projects; refund bigint;
begin
  select * into me from private.my_team_season('mejoras', null);

  select * into p from public.rd_projects where id = p_project and team_id = me.team_id and season_id = me.season_id for update;
  if p.id is null then raise exception 'No es un proyecto de tu equipo.'; end if;
  if p.status <> 'diseño' then raise exception 'Sólo se cancela en la etapa de diseño.'; end if;
  refund := p.cost / 2;
  update public.rd_projects set status = 'cancelada' where id = p.id;
  update public.team_finances set balance = balance + refund, spent = spent - refund, tunnel_hours = tunnel_hours + p.tunnel_hours / 2, updated_at = now()
  where season_id = p.season_id and team_id = p.team_id;
  insert into public.finance_ledger (season_id, team_id, amount, kind, description, project_id)
  values (p.season_id, p.team_id, refund, 'reintegro', 'Cancelación (se recupera la mitad)', p.id);
end $function$;

create or replace function public.rd_install(p_project bigint, p_break boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me record; p public.rd_projects; broke boolean;
begin
  select * into me from private.my_team_season('mejoras', null);
  select * into p from public.rd_projects where id = p_project and team_id = me.team_id and season_id = me.season_id;
  if p.id is null then raise exception 'No es un proyecto de tu equipo.'; end if;
  broke := private.parc_break(me.season_id, me.team_id, array(select t from private.team_drivers(p.season_id, p.team_id) t where p.driver_id is null or t = p.driver_id), 'Mejora instalada', p_break);
  perform private.rd_install_core(p_project, broke);
end $function$;

create or replace function private.rd_start_core(p_season smallint, p_team smallint, p_catalog smallint, p_pace text, p_uid uuid, p_actor text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.rd_catalog; f public.team_finances; v_id bigint; v_cost bigint;
        hours int; design numeric; build numeric; risk numeric; r numeric; outcome numeric; label text;
        k_cost numeric; k_time numeric;
begin
  if p_pace = 'apresurado' then p_pace := 'acelerado'; elsif p_pace = 'lento' then p_pace := 'cuidadoso'; end if;
  if p_pace not in ('normal', 'acelerado', 'cuidadoso') then raise exception 'Ritmo desconocido.'; end if;

  perform private.open_finances(p_season);
  select * into c from public.rd_catalog where id = p_catalog;
  if c.id is null then raise exception 'No existe esa mejora.'; end if;
  select * into f from public.team_finances where season_id = p_season and team_id = p_team for update;
  if f.team_id is null then raise exception 'Tu equipo no tiene presupuesto cargado en esta temporada.'; end if;
  if exists (select 1 from public.rd_projects where season_id = p_season and team_id = p_team
             and catalog_id in (select id from public.rd_catalog where area = c.area and part = c.part)
             and status in ('diseño', 'fabricación', 'lista')) then
    raise exception 'Ya hay un proyecto de % en curso.', c.part;
  end if;
  if c.level > 1 and not exists (select 1 from public.rd_projects p join public.rd_catalog x on x.id = p.catalog_id
             where p.season_id = p_season and p.team_id = p_team and p.status = 'instalada'
               and x.area = c.area and x.part = c.part and x.level = c.level - 1) then
    raise exception 'Primero tenés que instalar el nivel % de %.', c.level - 1, c.part;
  end if;
  k_cost := case p_pace when 'acelerado' then 1.4 when 'cuidadoso' then 0.8 else 1 end;
  k_time := case p_pace when 'acelerado' then 0.6 when 'cuidadoso' then 1.4 else 1 end;
  v_cost := round(c.cost * k_cost);
  hours := round(c.tunnel_hours * greatest(0, 1 - 0.1 * coalesce((f.infra ->> 'tunnel')::numeric, 0)));
  if hours > f.tunnel_hours then raise exception 'No te alcanzan las horas de túnel (necesitás %, tenés %).', hours, f.tunnel_hours; end if;
  if v_cost > f.balance then raise exception 'No te alcanza la plata.'; end if;
  if f.spent + v_cost > (select budget_cap from public.settings) then raise exception 'Te pasarías del tope de presupuesto.'; end if;
  design := c.design_days * k_time;
  build := c.build_days * k_time * greatest(0, 1 - 0.1 * coalesce((f.infra ->> 'factory')::numeric, 0));
  risk := greatest(0.02, c.risk - 0.04 * coalesce((f.infra ->> 'simulator')::numeric, 0));
  if p_pace = 'acelerado' then risk := least(0.9, risk + 0.08); elsif p_pace = 'cuidadoso' then risk := greatest(0.01, risk * 0.7); end if;
  r := random();
  if r < risk * 0.35 then outcome := 0; label := 'Falló: el diseño no funcionó en el túnel.';
  elsif r < risk then outcome := round((0.55 + random() * 0.35)::numeric, 2); label := 'Salió peor de lo esperado.';
  elsif r > 0.9 then outcome := round((1.15 + random() * 0.2)::numeric, 2); label := 'Salió mejor de lo esperado.';
  else outcome := round((0.9 + random() * 0.25)::numeric, 2); label := 'Salió como se esperaba.';
  end if;
  insert into public.rd_projects (season_id, team_id, catalog_id, cost, tunnel_hours, design_done_at, build_done_at, started_by, started_by_name, pace)
  values (p_season, p_team, c.id, v_cost, hours, now() + make_interval(secs => design * 86400),
          now() + make_interval(secs => (design + build) * 86400), p_uid, p_actor, p_pace)
  returning id into v_id;
  insert into private.rd_outcomes values (v_id, outcome, label);
  update public.team_finances set balance = balance - v_cost, spent = spent + v_cost, tunnel_hours = tunnel_hours - hours, updated_at = now()
  where season_id = p_season and team_id = p_team;
  insert into public.finance_ledger (season_id, team_id, amount, kind, description, project_id)
  values (p_season, p_team, -v_cost, 'diseño', 'Proyecto: ' || c.name || case p_pace when 'acelerado' then ' (apresurado)' when 'cuidadoso' then ' (lento)' else '' end, v_id);
  return v_id;
end $function$;

-- Gomas: sólo para fechas de la temporada en juego.
create or replace function public.approve_auto_tyres(p_race smallint, p_session text, p_driver smallint, p_new_sets smallint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me record;
begin
  select * into me from private.my_team_season('estrategia', p_driver);
  if not exists (select 1 from public.races r where r.id = p_race and r.season_id = me.season_id) then raise exception 'Esa carrera no es de la temporada actual.'; end if;
  if p_session not in ('practica1', 'practica2', 'practica3', 'clasificacion', 'clasificacion_sprint') then raise exception 'Sólo prácticas y clasificación.'; end if;
  if not private.my_driver_check(p_driver, me.team_id) then raise exception 'Ese piloto no es de tu equipo.'; end if;
  if exists (select 1 from public.race_sessions s where s.race_id = p_race and s.session::text = p_session and s.starts_at <= now() + interval '20 minutes') then
    raise exception 'Ya se está armando la sesión: la aprobación quedó cerrada.';
  end if;
  insert into public.auto_tyre_approvals (race_id, session, driver_id, team_id, new_sets, approved_by, approved_by_name, approved_at)
  values (p_race, p_session, p_driver, me.team_id, greatest(0, least(13, coalesce(p_new_sets, 0))), auth.uid(), private.actor_name(), now())
  on conflict (race_id, session, driver_id) do update set new_sets = excluded.new_sets, approved_by = excluded.approved_by,
    approved_by_name = excluded.approved_by_name, approved_at = now();
end $function$;

create or replace function public.set_tyre_choice(p_race smallint, p_driver smallint, p_alloc jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me record; st jsonb; base jsonb; mins jsonb; total int; k text; v int; s int := 0; clean jsonb := '{}'::jsonb;
begin
  select * into me from private.my_team_season('estrategia', p_driver);
  if not private.my_driver_check(p_driver, me.team_id) then raise exception 'Ese piloto no es de tu equipo.'; end if;
  if not exists (select 1 from public.races r where r.id = p_race and r.season_id = me.season_id) then raise exception 'Esa carrera no es de la temporada actual.'; end if;
  select tyre_choice, tyre_allocation into st, base from public.settings limit 1;
  if not coalesce((st->>'enabled')::boolean, false) then raise exception 'La elección de gomas está apagada.'; end if;
  if private.tyre_choice_closed(p_race) then raise exception 'El fin de semana ya arrancó: la elección de gomas quedó cerrada.'; end if;
  mins := coalesce(st->'min', '{}'::jsonb);
  total := coalesce((base->>'S')::int, 0) + coalesce((base->>'M')::int, 0) + coalesce((base->>'H')::int, 0);
  foreach k in array array['S', 'M', 'H'] loop
    v := coalesce((p_alloc->>k)::int, 0);
    if v < coalesce((mins->>k)::int, 0) then
      raise exception 'Tenés que llevar al menos % juegos de %.', (mins->>k)::int, case k when 'S' then 'blandos' when 'M' then 'medios' else 'duros' end;
    end if;
    s := s + v; clean := clean || jsonb_build_object(k, v);
  end loop;
  if s <> total then raise exception 'Son % juegos secos en total (elegiste %).', total, s; end if;
  insert into public.tyre_choices (race_id, driver_id, team_id, alloc, chosen_by, chosen_by_name, chosen_at)
  values (p_race, p_driver, me.team_id, clean, auth.uid(), private.actor_name(), now())
  on conflict (race_id, driver_id) do update set alloc = excluded.alloc, team_id = excluded.team_id,
    chosen_by = excluded.chosen_by, chosen_by_name = excluded.chosen_by_name, chosen_at = now();
end $function$;

-- Sala de prensa: hablan los pilotos y los jefes que participaron de esa sesión.
create or replace function private.press_speaker(p_sim bigint)
 RETURNS TABLE(uid uuid, name text, role user_role, team_id smallint, driver_id smallint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.id, p.display_name, p.role, p.team_id, p.driver_id
  from public.profiles p
  join public.race_sims s on s.id = p_sim
  where p.id = auth.uid()
    and (
      (p.role = 'piloto' and (s.input -> 'drivers') @> jsonb_build_array(jsonb_build_object('id', p.driver_id)))
      or (p.role in ('jefe', 'admin') and (s.input -> 'drivers') @> jsonb_build_array(jsonb_build_object('team_id', p.team_id)))
    )
$function$;

-- Reordenar una carrera: se bloquean las filas antes de leerlas (dos admins a la vez).
create or replace function public.admin_set_race_order(p_race smallint, p_session text, p_order jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.seasons; v_season smallint; ids smallint[];
begin
  if not (select private.is_admin()) then raise exception 'Sólo un admin puede cambiar las posiciones de una carrera.'; end if;
  if p_session not in ('carrera', 'sprint') then raise exception 'Las posiciones se cambian en la carrera o el sprint.'; end if;
  select season_id into v_season from public.races where id = p_race;
  if v_season is null then raise exception 'Esa carrera no existe.'; end if;
  select * into s from public.seasons where id = v_season;

  perform 1 from public.race_results
  where race_id = p_race and session = p_session::public.session_kind and status = 'fin' for update;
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
end $function$;
