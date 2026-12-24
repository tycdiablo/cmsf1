import { supabase } from './supabase';
import { useQuery, must } from './useQuery';

/** Datos chicos que usa casi toda la app: temporadas, equipos, pilotos, circuitos. */
export function useBase() {
  return useQuery('base', async () => {
    let [seasons, teams, drivers, circuits] = await Promise.all([
      supabase.from('seasons').select('*').order('number').then(must),
      supabase.from('teams').select('*').order('name').then(must),
      supabase.from('drivers').select('*').order('name').then(must),
      supabase.from('circuits').select('*').order('name').then(must),
    ]);
    const byId = (arr) => Object.fromEntries(arr.map((x) => [x.id, x]));
    teams = teams.filter((t) => !t.merged_into); // los equipos fusionados viven como nombre anterior del nuevo
    const visible = seasons.filter((s) => !s.hidden); // la temporada "Pruebas" no se muestra
    const current = visible.find((s) => s.status === 'activa') ?? visible[visible.length - 1];
    return {
      seasons: visible, allSeasons: seasons, teams, drivers, circuits, current,
      team: byId(teams), driver: byId(drivers), circuit: byId(circuits),
      season: byId(seasons),
    };
  });
}

export function useStandings(seasonId) {
  return useQuery(seasonId ? `standings:${seasonId}` : null, async () => {
    const [drivers, teams, entries, season, results] = await Promise.all([
      supabase.from('driver_standings').select('*').eq('season_id', seasonId).then(must),
      supabase.from('constructor_standings').select('*').eq('season_id', seasonId).then(must),
      supabase.from('season_entries').select('driver_id, team_id').eq('season_id', seasonId).then(must),
      supabase.from('seasons').select('status, hidden').eq('id', seasonId).maybeSingle().then(must),
      supabase.from('race_results').select('driver_id, team_id, position, races!inner(season_id)').eq('races.season_id', seasonId).eq('session', 'carrera').not('position', 'is', null).then(must).catch(() => []),
    ]);
    // Desempate como en la F1: con los mismos puntos gana el que tiene más victorias; si siguen iguales, más segundos
    // puestos, después más terceros, y así (el mejor resultado de la temporada).
    const tally = (key) => {
      const m = new Map();
      for (const r of results) {
        const id = r[key]; if (id == null) continue;
        if (!m.has(id)) m.set(id, []);
        const c = m.get(id); c[r.position - 1] = (c[r.position - 1] ?? 0) + 1;
      }
      return m;
    };
    const byD = tally('driver_id'), byT = tally('team_id');
    const countback = (ca = [], cb = []) => { for (let k = 0; k < Math.max(ca.length, cb.length); k++) { const d = (cb[k] ?? 0) - (ca[k] ?? 0); if (d) return d; } return 0; };
    const sortD = (a, b) => b.points - a.points || countback(byD.get(a.driver_id), byD.get(b.driver_id)) || b.wins - a.wins || b.podiums - a.podiums;
    const sortT = (a, b) => b.points - a.points || countback(byT.get(a.team_id), byT.get(b.team_id)) || b.wins - a.wins || b.podiums - a.podiums;
    // Temporadas cerradas: se muestra tal cual está cargado.
    if (!season || season.status === 'historica') return { drivers: drivers.sort(sortD), teams: teams.sort(sortT), entries };
    // Temporada en juego: la tabla tiene que mostrar a TODOS los inscriptos, aunque todavía no hayan sumado.
    // (La vista sólo trae a quien ya tiene resultados; el resto entra con 0 puntos, en orden alfabético, debajo.)
    const zero = { points: 0, wins: 0, podiums: 0, poles: 0, starts: 0, dnfs: 0, fastest_lap: 0, fastest_laps: 0, adjustments: 0 };
    const byEntries = entries.length > 0;
    const haveD = new Set(drivers.map((d) => d.driver_id));
    const haveT = new Set(teams.map((t) => t.team_id));
    const wantD = byEntries ? [...new Set(entries.map((e) => e.driver_id))] : null;
    const wantT = byEntries ? [...new Set(entries.map((e) => e.team_id))] : null;
    const [dn, tn] = await Promise.all([
      (wantD ? supabase.from('drivers').select('id, name, team_id').in('id', wantD)
        : supabase.from('drivers').select('id, name, team_id').eq('active', true).eq('role_kind', 'titular')).then(must),
      (wantT ? supabase.from('teams').select('id, name').in('id', wantT)
        : supabase.from('teams').select('id, name').eq('active', true).is('merged_into', null)).then(must),
    ]);
    const alpha = (a, b) => a.name.localeCompare(b.name, 'es');
    const fillD = dn.filter((d) => !haveD.has(d.id)).sort(alpha).map((d) => ({ season_id: seasonId, driver_id: d.id, ...zero }));
    const fillT = tn.filter((t) => !haveT.has(t.id)).sort(alpha).map((t) => ({ season_id: seasonId, team_id: t.id, ...zero }));
    // Pases a mitad de temporada: en la temporada en juego cada piloto figura con su equipo actual
    // (la inscripción queda con el equipo con el que arrancó).
    const nowTeam = new Map(dn.map((d) => [d.id, d.team_id]));
    const cur = entries.map((e) => ({ ...e, team_id: nowTeam.get(e.driver_id) ?? e.team_id }));
    return { drivers: [...drivers.sort(sortD), ...fillD], teams: [...teams.sort(sortT), ...fillT], entries: cur };
  }, [seasonId]);
}

export function useRaces(seasonId) {
  return useQuery(seasonId ? `races:${seasonId}` : null, async () =>
    supabase.from('races').select('*').eq('season_id', seasonId).order('round').then(must), [seasonId]);
}

export async function fetchAdjustments(seasonId) {
  let q = supabase.from('points_adjustments').select('*').order('proposed_at', { ascending: false });
  if (seasonId) q = q.eq('season_id', seasonId);
  return q.then(must);
}

/** Equipo de un piloto en una temporada (por season_entries) o su equipo actual. */
export function teamOfDriver(base, driverId, entries) {
  const e = entries?.find((x) => x.driver_id === driverId);
  return base.team[e?.team_id ?? base.driver[driverId]?.team_id] ?? null;
}

/** Campeones de una temporada: los decretados por los admins si los hay, si no el primero de la tabla. */
export function championsOf(season, ds, cs) {
  // Desempate como en la F1: puntos, victorias, podios
  const top = (rows) => [...rows].sort((a, b) => b.points - a.points || (b.wins ?? 0) - (a.wins ?? 0) || (b.podiums ?? 0) - (a.podiums ?? 0))[0];
  const d = top(ds.filter((x) => x.season_id === season.id));
  const c = top(cs.filter((x) => x.season_id === season.id));
  const pick = (id, key, row) => (id ? { [key]: id, points: (key === 'driver_id' ? ds : cs).find((x) => x.season_id === season.id && x[key] === id)?.points } : row);
  return {
    driver: pick(season.champion_driver_id, 'driver_id', d),
    team: pick(season.champion_team_id, 'team_id', c),
    decreed: !!(season.champion_driver_id || season.champion_team_id),
  };
}

/** El equipo como se llamaba en esa temporada (por ejemplo Cheto Racing en la T1). */
export function teamIn(team, seasonNumber) {
  if (!team || seasonNumber == null) return team;
  const a = (team.aliases ?? []).find((x) => x.seasons?.includes(seasonNumber));
  return a ? { ...team, name: a.name, logo_url: a.logo_url ?? team.logo_url, color_primary: a.color_primary ?? team.color_primary, color_secondary: a.color_secondary ?? team.color_secondary } : team;
}

/** El piloto como se llamaba en esa temporada (cambio de nombre). */
export function driverIn(driver, seasonNumber) {
  if (!driver || seasonNumber == null) return driver;
  const a = (driver.aliases ?? []).find((x) => x.seasons?.includes(seasonNumber));
  return a ? { ...driver, name: a.name } : driver;
}

/**
 * Fecha de una noticia, la misma para ordenarlas y para mostrarla. Las redactadas con IA (sesiones, carreras) van por
 * cuándo se escribieron, que es al terminar la sesión: si un admin aprueba varias juntas días después, igual quedan
 * en el orden en que pasaron. Las escritas a mano, por la fecha de publicación.
 */
export const newsDate = (n) => ((n.sim_id || n.ai_generated) && n.created_at) || n.published_at || n.created_at;

/** Destacada primero y después de la más nueva a la más vieja */
export function sortNews(rows) {
  const at = (n) => new Date(newsDate(n) ?? 0).getTime();
  return [...(rows ?? [])].sort((a, b) => Number(!!b.featured) - Number(!!a.featured) || at(b) - at(a));
}
