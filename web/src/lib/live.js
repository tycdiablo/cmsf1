import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { poll } from './poll';

// El encabezado, la cuenta regresiva y la portada preguntan lo mismo: una sola consulta para todos
let shared = { at: 0, p: null };
function fetchLive() {
  if (!shared.p || Date.now() - shared.at > 45000) {
    shared = { at: Date.now(), p: supabase.from('races').select('id, name, round, circuit_id, laps, season_id, show_live, seasons!inner(hidden, name)')
      .eq('status', 'en_vivo').limit(10).then((r) => r) };
    // Unos minutos antes de largar ya está la previa: «En vivo» aparece también ahí
    shared.pre = supabase.from('race_sims').select('id, races!inner(id, name, round, circuit_id, laps, season_id, show_live, seasons!inner(hidden, name))')
      .eq('status', 'programada').in('session', ['carrera', 'sprint']).lte('starts_at', new Date(Date.now() + 6 * 60000).toISOString()).limit(5).then((r) => r);
  }
  return Promise.all([shared.p, shared.pre]);
}

/** Carrera que se está transmitiendo ahora, o que larga en minutos (`previa: true`), o null. Se revisa cada minuto. */
export function useLiveRace() {
  const [race, setRace] = useState(null);
  useEffect(() => {
    let alive = true;
    const check = async () => {
      let r;
      try { r = await fetchLive(); } catch (e) { shared = { at: 0, p: null }; throw e; } // una falla de red no queda guardada 45 s
      const [{ data, error }, pre] = r;
      if (error) { shared.p = null; return; } // sin respuesta: se queda como estaba
      const seen = (r) => !r.seasons.hidden || r.show_live;
      const soon = (pre?.data ?? []).map((x) => ({ ...x.races, previa: true })).find(seen);
      if (alive) setRace((data ?? []).find(seen) ?? soon ?? null);
    };
    const stop = poll(check, 60000);
    return () => { alive = false; stop(); };
  }, []);
  return race;
}
