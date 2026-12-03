import { supabase } from './supabase';
import { useQuery, must } from './useQuery';

/** Datos chicos que usa casi toda la app: temporadas, equipos, pilotos, circuitos. */
export function useBase() {
  return useQuery('base', async () => {
    const [seasons, teams, drivers, circuits] = await Promise.all([
      supabase.from('seasons').select('*').order('number').then(must),
      supabase.from('teams').select('*').order('name').then(must),
      supabase.from('drivers').select('*').order('name').then(must),
      supabase.from('circuits').select('*').order('name').then(must),
    ]);
    const byId = (arr) => Object.fromEntries(arr.map((x) => [x.id, x]));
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
    const [drivers, teams, entries] = await Promise.all([
      supabase.from('driver_standings').select('*').eq('season_id', seasonId).then(must),
      supabase.from('constructor_standings').select('*').eq('season_id', seasonId).then(must),
      supabase.from('season_entries').select('driver_id, team_id').eq('season_id', seasonId).then(must),
    ]);
    const sortFn = (a, b) => b.points - a.points || b.wins - a.wins || b.podiums - a.podiums;
    return { drivers: drivers.sort(sortFn), teams: teams.sort(sortFn), entries };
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
  const top = (rows) => [...rows].sort((a, b) => b.points - a.points)[0];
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
  return a ? { ...team, name: a.name, logo_url: a.logo_url ?? team.logo_url } : team;
}
