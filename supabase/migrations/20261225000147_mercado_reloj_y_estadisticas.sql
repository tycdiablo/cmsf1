-- Fase 2: mercado, reloj de las sesiones y tablas.

-- Ofertas: cuenta lo que ya tenés comprometido en otras subastas donde vas ganando.
create or replace function public.place_bid(p_market bigint, p_amount numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m public.driver_market; v_team smallint; v_role public.user_role; best numeric; floor_m numeric; bal bigint; held numeric;
begin
  select team_id, role into v_team, v_role from public.profiles where id = auth.uid();
  if v_team is null or v_role not in ('jefe', 'admin') then raise exception 'Sólo los jefes de equipo pueden ofertar.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Poné un monto válido.'; end if;
  if not exists (select 1 from public.teams t where t.id = v_team and t.active) then raise exception 'Tu equipo no está activo.'; end if;
  perform pg_advisory_xact_lock(hashtext('cmsf1-oferta'), v_team::int); -- dos ofertas del mismo equipo a la vez, de a una
  select * into m from public.driver_market where id = p_market for update;
  if m.id is null or not m.published then raise exception 'No existe esa subasta.'; end if;
  if m.auction_state is distinct from 'abierta' then raise exception 'Esa subasta no está abierta.'; end if;
  if m.auction_starts_at is not null and m.auction_starts_at > now() then raise exception 'El mercado todavía no abrió.'; end if;
  if m.auction_ends_at is not null and m.auction_ends_at <= now() then raise exception 'La subasta ya cerró.'; end if;
  if m.current_team_id = v_team then raise exception 'Es tu propio piloto.'; end if;
  select max(amount_m) into best from public.market_bids where market_id = p_market;
  floor_m := coalesce(m.min_price_m, 0);
  if p_amount < floor_m then raise exception 'La oferta mínima es de $ % M.', floor_m; end if;
  if best is not null and p_amount < best + 0.5 then raise exception 'Tenés que ofrecer al menos $ % M (medio millón más que la mejor oferta).', best + 0.5; end if;
  select balance into bal from public.team_finances where season_id = coalesce(m.season_id, (select id from public.seasons where status = 'activa' limit 1)) and team_id = v_team;
  if bal is null then raise exception 'Tu equipo no tiene presupuesto cargado en esta temporada.'; end if;
  select coalesce(sum(b.amount_m), 0) into held
  from public.driver_market o
  cross join lateral (select x.team_id, x.amount_m from public.market_bids x where x.market_id = o.id order by x.amount_m desc, x.id limit 1) b
  where o.id <> p_market and o.published and o.auction_state = 'abierta' and b.team_id = v_team;
  if (p_amount + held) * 1000000 > bal then
    raise exception '%', case when held > 0 then format('No te alcanza el saldo: ya tenés $ %s M comprometidos en otras subastas donde vas ganando.', held) else 'No te alcanza el saldo para esa oferta.' end;
  end if;
  insert into public.market_bids (market_id, team_id, amount_m, by_user, by_name) values (p_market, v_team, round(p_amount, 2), auth.uid(), private.actor_name());
end $function$;

-- Reloj: si dos pasadas se encuentran, cada sesión la cierra una sola (antes podía pagar los premios dos veces).
create or replace function private.race_clock()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s record; rc record;
begin
  for s in select * from public.race_sims where status = 'programada' and starts_at <= now() for update skip locked loop
    update public.race_sims set status = 'en_vivo' where id = s.id;
    update public.races set status = 'en_vivo' where id = s.race_id and status = 'programada';
  end loop;
  for s in select * from public.race_sims where status = 'en_vivo' and ends_at <= now() and (not live or output_hash <> 'pendiente') for update skip locked loop
    if s.session in ('carrera', 'sprint') then
      delete from public.race_results where race_id = s.race_id and session = s.session;
      insert into public.race_results (race_id, session, driver_id, team_id, position, status, grid, fastest_lap, time_text)
      select s.race_id, s.session, (r ->> 'driver_id')::smallint, (r ->> 'team_id')::smallint, (r ->> 'position')::smallint,
             (r ->> 'status')::public.result_status, (r ->> 'grid')::smallint, coalesce((r ->> 'fastest_lap')::boolean, false),
             r ->> 'time_text'
      from private.race_sim_secrets x cross join jsonb_array_elements(x.results) r
      where x.sim_id = s.id;
    end if;
    update public.race_sims set status = 'terminada' where id = s.id;
    perform private.reveal_sim(s.id);
    if s.session = 'carrera' then
      update public.races set status = 'terminada',
             pole_driver_id = coalesce(pole_driver_id, (select driver_id from public.qualifying_results where sim_id = s.id and pos = 1))
      where id = s.race_id;
    else
      update public.races set status = 'programada' where id = s.race_id and status = 'en_vivo'
        and not exists (select 1 from public.race_sims o where o.race_id = s.race_id and o.id <> s.id and o.status = 'en_vivo');
      if s.session = 'clasificacion' then
        update public.races set pole_driver_id = (select driver_id from public.qualifying_results where sim_id = s.id and pos = 1)
        where id = s.race_id;
      end if;
    end if;
    perform private.race_money(s.id);
    if s.session = 'carrera' and not exists (
      select 1 from public.races ra join public.seasons se on se.id = ra.season_id where ra.id = s.race_id and se.hidden
    ) then
      perform private.request_news(s.race_id, 'cronica');
    end if;
  end loop;
  for rc in
    select ra.id, w.closes from public.races ra cross join lateral private.dotd_window(ra.id) w
    where not ra.dotd_closed and ra.status = 'terminada' and w.closes <= now()
  loop
    update public.races set dotd_closed = true,
      driver_of_day_id = coalesce((select v.driver_id from public.driver_of_day_votes v where v.race_id = rc.id
                                   group by v.driver_id order by count(*) desc, min(v.created_at) limit 1), driver_of_day_id)
    where id = rc.id;
  end loop;
  -- Si quedó un fin de semana en "programada" con una sesión corriendo, se vuelve a poner en vivo
  update public.races ra set status = 'en_vivo'
  where ra.status = 'programada' and exists (select 1 from public.race_sims o where o.race_id = ra.id and o.status = 'en_vivo');
end $function$;

-- Ajustes de presupuesto: si el equipo no tiene cuenta en esa temporada, avisa en vez de anotar un movimiento que no cambió nada.
create or replace function public.review_budget(p_id bigint, p_approve boolean, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.budget_adjustments;
begin
  if not private.flag('budget_edit') then raise exception 'Esta función está desactivada.'; end if;
  if not private.is_admin() then raise exception 'Sólo los admins.'; end if;
  select * into a from public.budget_adjustments where id = p_id for update;
  if a.id is null then raise exception 'No existe ese ajuste.'; end if;
  if a.status <> 'pendiente' then raise exception 'Ese ajuste ya se resolvió.'; end if;
  if a.proposed_by = auth.uid() then raise exception 'Lo tiene que revisar otro admin: el que lo propuso no puede aprobarlo.'; end if;
  if p_approve then
    perform private.open_finances(a.season_id);
    update public.team_finances set balance = balance + a.delta, updated_at = now()
    where season_id = a.season_id and team_id = a.team_id;
    if not found then raise exception 'Ese equipo no tiene presupuesto cargado en esa temporada.'; end if;
    insert into public.finance_ledger (season_id, team_id, amount, kind, description)
    values (a.season_id, a.team_id, a.delta, 'ajuste',
            format('Ajuste de presupuesto (propuso %s, aprobó %s): %s', a.proposed_by_name, private.actor_name(), a.reason));
  end if;
  update public.budget_adjustments set status = case when p_approve then 'aprobado' else 'rechazado' end,
    reviewed_by = auth.uid(), reviewed_by_name = private.actor_name(), reviewed_at = now(), note = p_note
  where id = p_id;
end $function$;

-- Vaciar una temporada: nunca la que está en juego, ni una con valoraciones ya aplicadas (se perdería el historial).
create or replace function public.admin_clear_season_races(p_season bigint, p_confirm text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_n integer; s public.seasons;
begin
  if not private.is_admin() then raise exception 'Sólo admins.'; end if;
  select * into s from public.seasons where id = p_season;
  if not found then raise exception 'No existe esa temporada.'; end if;
  if p_confirm is distinct from 'VACIAR TEMPORADA ' || s.number then raise exception 'El texto de confirmación no coincide.'; end if;
  if s.status = 'activa' then raise exception 'Es la temporada activa: no se puede vaciar.'; end if;
  if exists (select 1 from public.driver_rating_log g join public.races r on r.id = g.race_id where r.season_id = s.id) then
    raise exception 'No se puede: alguna carrera ya cambió valoraciones de pilotos.'; end if;
  if exists (select 1 from public.finance_ledger f join public.races r on r.id = f.race_id where r.season_id = s.id) then
    raise exception 'No se puede: alguna carrera ya pagó premios o tiene movimientos de dinero.'; end if;
  delete from public.races where season_id = s.id;
  get diagnostics v_n = row_count;
  return v_n;
end $function$;

-- Tablas: los ajustes y los históricos de temporadas ocultas tampoco cuentan.
create or replace view public.driver_standings with (security_invoker = true) as
 WITH res AS (
         SELECT r.season_id,
            rr.driver_id,
            sum(rr.points) AS race_points,
            count(*) FILTER (WHERE ((rr.session = 'carrera'::public.session_kind) AND (rr."position" = 1))) AS wins,
            count(*) FILTER (WHERE ((rr.session = 'carrera'::public.session_kind) AND (rr."position" <= 3))) AS podiums,
            count(*) FILTER (WHERE (rr.session = 'carrera'::public.session_kind)) AS starts,
            count(*) FILTER (WHERE ((rr.session = 'carrera'::public.session_kind) AND (rr.status = 'dnf'::public.result_status))) AS dnfs,
            count(*) FILTER (WHERE ((rr.session = 'carrera'::public.session_kind) AND rr.fastest_lap)) AS fastest_laps,
            min(rr."position") FILTER (WHERE (rr.session = 'carrera'::public.session_kind)) AS best
           FROM ((public.race_results rr
             JOIN public.races r ON ((r.id = rr.race_id)))
             JOIN public.seasons se ON ((se.id = r.season_id)))
          WHERE (NOT se.hidden)
          GROUP BY r.season_id, rr.driver_id
        ), poles AS (
         SELECT races.season_id,
            races.pole_driver_id AS driver_id,
            count(*) AS poles
           FROM (public.races
             JOIN public.seasons se ON ((se.id = races.season_id)))
          WHERE ((races.pole_driver_id IS NOT NULL) AND (NOT se.hidden))
          GROUP BY races.season_id, races.pole_driver_id
        ), adj AS (
         SELECT points_adjustments.season_id,
            points_adjustments.driver_id,
            sum(points_adjustments.delta) AS adj
           FROM public.points_adjustments
          WHERE ((points_adjustments.status = 'aprobado'::public.adjustment_status) AND (NOT (EXISTS ( SELECT 1 FROM public.seasons zz WHERE zz.id = points_adjustments.season_id AND zz.hidden))) AND (points_adjustments.driver_id IS NOT NULL))
          GROUP BY points_adjustments.season_id, points_adjustments.driver_id
        ), keys AS (
         SELECT res_1.season_id,
            res_1.driver_id
           FROM res res_1
        UNION
         SELECT adj_1.season_id,
            adj_1.driver_id
           FROM adj adj_1
        UNION
         SELECT historic_standings.season_id,
            historic_standings.driver_id
           FROM public.historic_standings
          WHERE (NOT (EXISTS ( SELECT 1 FROM public.seasons zz WHERE zz.id = historic_standings.season_id AND zz.hidden)))
        )
 SELECT k.season_id,
    k.driver_id,
    (COALESCE(h.points, COALESCE(res.race_points, (0)::numeric)) + COALESCE(adj.adj, (0)::numeric)) AS points,
    COALESCE(res.race_points, (0)::numeric) AS computed_points,
    COALESCE(adj.adj, (0)::numeric) AS adjustments,
    (h.points IS NOT NULL) AS official_total,
    COALESCE(res.wins, (0)::bigint) AS wins,
    COALESCE(res.podiums, (0)::bigint) AS podiums,
    COALESCE(res.starts, (0)::bigint) AS starts,
    COALESCE(res.dnfs, (0)::bigint) AS dnfs,
    COALESCE(res.fastest_laps, (0)::bigint) AS fastest_laps,
    COALESCE(poles.poles, (0)::bigint) AS poles,
    res.best
   FROM ((((keys k
     LEFT JOIN res ON (((res.season_id = k.season_id) AND (res.driver_id = k.driver_id))))
     LEFT JOIN adj ON (((adj.season_id = k.season_id) AND (adj.driver_id = k.driver_id))))
     LEFT JOIN poles ON (((poles.season_id = k.season_id) AND (poles.driver_id = k.driver_id))))
     LEFT JOIN public.historic_standings h ON (((h.season_id = k.season_id) AND (h.driver_id = k.driver_id))));

create or replace view public.constructor_standings with (security_invoker = true) as
 WITH res AS (
         SELECT r.season_id,
            rr.team_id,
            sum(rr.points) AS race_points,
            count(*) FILTER (WHERE ((rr.session = 'carrera'::public.session_kind) AND (rr."position" = 1))) AS wins,
            count(*) FILTER (WHERE ((rr.session = 'carrera'::public.session_kind) AND (rr."position" <= 3))) AS podiums
           FROM ((public.race_results rr
             JOIN public.races r ON ((r.id = rr.race_id)))
             JOIN public.seasons se ON ((se.id = r.season_id)))
          WHERE ((rr.team_id IS NOT NULL) AND (NOT se.hidden))
          GROUP BY r.season_id, rr.team_id
        ), adj AS (
         SELECT points_adjustments.season_id,
            points_adjustments.team_id,
            sum(points_adjustments.delta) AS adj
           FROM public.points_adjustments
          WHERE ((points_adjustments.status = 'aprobado'::public.adjustment_status) AND (NOT (EXISTS ( SELECT 1 FROM public.seasons zz WHERE zz.id = points_adjustments.season_id AND zz.hidden))) AND (points_adjustments.team_id IS NOT NULL))
          GROUP BY points_adjustments.season_id, points_adjustments.team_id
        ), keys AS (
         SELECT res_1.season_id,
            res_1.team_id
           FROM res res_1
        UNION
         SELECT adj_1.season_id,
            adj_1.team_id
           FROM adj adj_1
        UNION
         SELECT historic_constructor_standings.season_id,
            historic_constructor_standings.team_id
           FROM public.historic_constructor_standings
          WHERE (NOT (EXISTS ( SELECT 1 FROM public.seasons zz WHERE zz.id = historic_constructor_standings.season_id AND zz.hidden)))
        )
 SELECT k.season_id,
    k.team_id,
    (COALESCE(h.points, COALESCE(res.race_points, (0)::numeric)) + COALESCE(adj.adj, (0)::numeric)) AS points,
    COALESCE(res.race_points, (0)::numeric) AS computed_points,
    COALESCE(adj.adj, (0)::numeric) AS adjustments,
    COALESCE(res.wins, (0)::bigint) AS wins,
    COALESCE(res.podiums, (0)::bigint) AS podiums,
    (h.points IS NOT NULL) AS official_total
   FROM (((keys k
     LEFT JOIN res ON (((res.season_id = k.season_id) AND (res.team_id = k.team_id))))
     LEFT JOIN adj ON (((adj.season_id = k.season_id) AND (adj.team_id = k.team_id))))
     LEFT JOIN public.historic_constructor_standings h ON (((h.season_id = k.season_id) AND (h.team_id = k.team_id))));
