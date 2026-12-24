import { supabase } from './supabase';
import { useQuery, must } from './useQuery';

export const SESSION_NAME = {
  practica1: 'Práctica 1', practica2: 'Práctica 2', practica3: 'Práctica 3', practica4: 'Práctica 4', practica5: 'Práctica 5',
  clasificacion: 'Clasificación', clasificacion_sprint: 'Clasificación sprint', sprint: 'Sprint', carrera: 'Carrera',
  test: 'Test de pretemporada',
};

/** A dónde lleva el evento: las sesiones de un fin de semana a su carrera; los tests a su propia página. */
export const eventLink = (ev) => (ev.kind === 'test' ? `/tests/${ev.testId}` : `/carreras/${ev.raceId}`);

/**
 * Próximas sesiones con fecha (también las que faltan de un fin de semana que ya está en vivo) (prácticas, clasificación, sprint y carrera) de la temporada activa.
 * Las carreras sin fecha definida no aparecen: no hay nada que contar.
 * También entran los tests de pretemporada (no cancelados): si uno está más cerca que la próxima carrera,
 * la cuenta regresiva apunta al test.
 */
export function useUpcoming() {
  return useQuery('upcoming:sessions', async () => {
    const races = await supabase.from('races')
      .select('id, name, round, starts_at, sprint_at, sprint, seasons!inner(hidden, status)')
      .in('status', ['programada', 'en_vivo']).eq('seasons.status', 'activa').eq('seasons.hidden', false).then(must);
    // Tests de pretemporada: si falla esta consulta (por ejemplo, la migración todavía no se aplicó) no se rompe nada.
    const tests = await supabase.from('pretests')
      .select('id, name, race_id, starts_at, seasons!inner(hidden, status)')
      .eq('cancelled', false).eq('seasons.hidden', false).in('seasons.status', ['activa', 'futura'])
      .gt('starts_at', new Date(Date.now() - 60000).toISOString())
      .then((r) => r.data ?? [], () => []);
    const events = tests.map((t) => ({ kind: 'test', testId: t.id, raceId: t.race_id, raceName: t.name, round: null, session: 'test', at: t.starts_at }));
    if (!races.length) return events.sort((a, b) => new Date(a.at) - new Date(b.at));
    const sess = await supabase.from('race_sessions').select('race_id, session, starts_at').in('race_id', races.map((r) => r.id)).then(must);
    for (const r of races) {
      const own = sess.filter((s) => s.race_id === r.id);
      const has = (k) => own.some((s) => s.session === k);
      for (const s of own) events.push({ raceId: r.id, raceName: r.name, round: r.round, session: s.session, at: s.starts_at });
      if (r.starts_at && !has('carrera')) events.push({ raceId: r.id, raceName: r.name, round: r.round, session: 'carrera', at: r.starts_at });
      if (r.sprint && r.sprint_at && !has('sprint')) events.push({ raceId: r.id, raceName: r.name, round: r.round, session: 'sprint', at: r.sprint_at });
    }
    return events.filter((e) => e.at).sort((a, b) => new Date(a.at) - new Date(b.at));
  });
}

/** La próxima sesión que todavía no empezó (o null). */
export const nextEvent = (events, now = Date.now()) => events?.find((e) => new Date(e.at).getTime() > now) ?? null;

// ───────────── Tests de pretemporada
export const TEST_COLS = 'id, name, season_id, race_id, circuit_id, starts_at, duration_min, cancelled, notes, races(status, race_sims(id, session, status, starts_at, ends_at)), pretest_drivers(driver_id, team_id)';
export const testStatusLabel = { programada: 'Programado', en_vivo: 'En vivo', terminada: 'Terminado', cancelada: 'Cancelado', sin_simular: 'Sin simular' };

/** La simulación vigente de un test (la que no se anuló), si ya está sellada. */
export function testSim(t) {
  const race = Array.isArray(t.races) ? t.races[0] : t.races;
  return (race?.race_sims ?? []).filter((x) => x.session === 'practica1' && x.status !== 'anulada')
    .sort((a, b) => new Date(b.starts_at) - new Date(a.starts_at))[0] ?? null;
}

/** programada · en_vivo · terminada · cancelada · sin_simular (pasó la hora y nunca se simuló) */
export function testStatus(t, now = Date.now()) {
  if (t.cancelled) return 'cancelada';
  const sim = testSim(t);
  if (sim) {
    if (sim.status === 'terminada') return 'terminada';
    if (sim.ends_at && new Date(sim.ends_at).getTime() <= now) return 'terminada';
    if (sim.status === 'en_vivo' || (sim.starts_at && new Date(sim.starts_at).getTime() <= now)) return 'en_vivo';
    return 'programada';
  }
  if (!t.starts_at) return 'programada';
  return new Date(t.starts_at).getTime() + (Number(t.duration_min) || 60) * 60000 < now ? 'sin_simular' : 'programada';
}

/** Tests de una temporada (o de todas), por fecha. Si todavía no existe la tabla, devuelve []. */
export function useTests(seasonId) {
  return useQuery(seasonId ? `pretests:${seasonId}` : null, async () => {
    const r = await supabase.from('pretests').select(TEST_COLS).eq('season_id', seasonId).order('starts_at');
    return r.error ? [] : r.data;
  }, [seasonId]);
}
