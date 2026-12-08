-- La temporada oculta de pruebas no cuenta para las estadísticas (victorias, podios, poles, puntos): sus carreras
-- quedan guardadas (no se borra nada) pero las vistas de campeonato ignoran las temporadas ocultas.
create or replace view public.driver_standings with (security_invoker = true) as
 WITH res AS (
         SELECT r.season_id, rr.driver_id, sum(rr.points) AS race_points,
            count(*) FILTER (WHERE ((rr.session = 'carrera'::session_kind) AND (rr."position" = 1))) AS wins,
            count(*) FILTER (WHERE ((rr.session = 'carrera'::session_kind) AND (rr."position" <= 3))) AS podiums,
            count(*) FILTER (WHERE (rr.session = 'carrera'::session_kind)) AS starts,
            count(*) FILTER (WHERE ((rr.session = 'carrera'::session_kind) AND (rr.status = 'dnf'::result_status))) AS dnfs,
            count(*) FILTER (WHERE ((rr.session = 'carrera'::session_kind) AND rr.fastest_lap)) AS fastest_laps,
            min(rr."position") FILTER (WHERE (rr.session = 'carrera'::session_kind)) AS best
           FROM race_results rr JOIN races r ON r.id = rr.race_id JOIN seasons se ON se.id = r.season_id
          WHERE NOT se.hidden
          GROUP BY r.season_id, rr.driver_id
        ), poles AS (
         SELECT races.season_id, races.pole_driver_id AS driver_id, count(*) AS poles
           FROM races JOIN seasons se ON se.id = races.season_id
          WHERE races.pole_driver_id IS NOT NULL AND NOT se.hidden
          GROUP BY races.season_id, races.pole_driver_id
        ), adj AS (
         SELECT points_adjustments.season_id, points_adjustments.driver_id, sum(points_adjustments.delta) AS adj
           FROM points_adjustments
          WHERE ((points_adjustments.status = 'aprobado'::adjustment_status) AND (points_adjustments.driver_id IS NOT NULL))
          GROUP BY points_adjustments.season_id, points_adjustments.driver_id
        ), keys AS (
         SELECT res_1.season_id, res_1.driver_id FROM res res_1
        UNION
         SELECT adj_1.season_id, adj_1.driver_id FROM adj adj_1
        UNION
         SELECT historic_standings.season_id, historic_standings.driver_id FROM historic_standings
        )
 SELECT k.season_id, k.driver_id,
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
   FROM keys k
     LEFT JOIN res ON res.season_id = k.season_id AND res.driver_id = k.driver_id
     LEFT JOIN adj ON adj.season_id = k.season_id AND adj.driver_id = k.driver_id
     LEFT JOIN poles ON poles.season_id = k.season_id AND poles.driver_id = k.driver_id
     LEFT JOIN historic_standings h ON h.season_id = k.season_id AND h.driver_id = k.driver_id;

create or replace view public.constructor_standings with (security_invoker = true) as
 WITH res AS (
         SELECT r.season_id, rr.team_id, sum(rr.points) AS race_points,
            count(*) FILTER (WHERE ((rr.session = 'carrera'::session_kind) AND (rr."position" = 1))) AS wins,
            count(*) FILTER (WHERE ((rr.session = 'carrera'::session_kind) AND (rr."position" <= 3))) AS podiums
           FROM race_results rr JOIN races r ON r.id = rr.race_id JOIN seasons se ON se.id = r.season_id
          WHERE rr.team_id IS NOT NULL AND NOT se.hidden
          GROUP BY r.season_id, rr.team_id
        ), adj AS (
         SELECT points_adjustments.season_id, points_adjustments.team_id, sum(points_adjustments.delta) AS adj
           FROM points_adjustments
          WHERE ((points_adjustments.status = 'aprobado'::adjustment_status) AND (points_adjustments.team_id IS NOT NULL))
          GROUP BY points_adjustments.season_id, points_adjustments.team_id
        ), keys AS (
         SELECT res_1.season_id, res_1.team_id FROM res res_1
        UNION
         SELECT adj_1.season_id, adj_1.team_id FROM adj adj_1
        UNION
         SELECT historic_constructor_standings.season_id, historic_constructor_standings.team_id FROM historic_constructor_standings
        )
 SELECT k.season_id, k.team_id,
    (COALESCE(h.points, COALESCE(res.race_points, (0)::numeric)) + COALESCE(adj.adj, (0)::numeric)) AS points,
    COALESCE(res.race_points, (0)::numeric) AS computed_points,
    COALESCE(adj.adj, (0)::numeric) AS adjustments,
    COALESCE(res.wins, (0)::bigint) AS wins,
    COALESCE(res.podiums, (0)::bigint) AS podiums,
    (h.points IS NOT NULL) AS official_total
   FROM keys k
     LEFT JOIN res ON res.season_id = k.season_id AND res.team_id = k.team_id
     LEFT JOIN adj ON adj.season_id = k.season_id AND adj.team_id = k.team_id
     LEFT JOIN historic_constructor_standings h ON h.season_id = k.season_id AND h.team_id = k.team_id;
