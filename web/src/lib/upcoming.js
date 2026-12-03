import { supabase } from './supabase';
import { useQuery, must } from './useQuery';

export const SESSION_NAME = {
  practica1: 'Práctica 1', practica2: 'Práctica 2', practica3: 'Práctica 3',
  clasificacion: 'Clasificación', clasificacion_sprint: 'Clasificación sprint', sprint: 'Sprint', carrera: 'Carrera',
};

/**
 * Próximas sesiones con fecha (prácticas, clasificación, sprint y carrera) de la temporada activa.
 * Las carreras sin fecha definida no aparecen: no hay nada que contar.
 */
export function useUpcoming() {
  return useQuery('upcoming:sessions', async () => {
    const races = await supabase.from('races')
      .select('id, name, round, starts_at, sprint_at, sprint, seasons!inner(hidden, status)')
      .eq('status', 'programada').eq('seasons.status', 'activa').eq('seasons.hidden', false).then(must);
    if (!races.length) return [];
    const sess = await supabase.from('race_sessions').select('race_id, session, starts_at').in('race_id', races.map((r) => r.id)).then(must);
    const events = [];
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
