import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { poll } from './poll';

// El encabezado, la cuenta regresiva y la portada preguntan lo mismo: una sola consulta para todos
let shared = { at: 0, p: null };
function fetchLive() {
  if (!shared.p || Date.now() - shared.at > 45000) {
    shared = { at: Date.now(), p: supabase.from('races').select('id, name, round, circuit_id, laps, season_id, show_live, seasons!inner(hidden, name)')
      .eq('status', 'en_vivo').limit(10).then((r) => r) };
  }
  return shared.p;
}

/** Carrera que se está transmitiendo ahora (o null). Se revisa cada minuto. */
export function useLiveRace() {
  const [race, setRace] = useState(null);
  useEffect(() => {
    let alive = true;
    const check = async () => {
      const { data, error } = await fetchLive();
      if (error) { shared.p = null; return; } // sin respuesta: se queda como estaba
      if (alive) setRace((data ?? []).find((r) => !r.seasons.hidden || r.show_live) ?? null);
    };
    const stop = poll(check, 60000);
    return () => { alive = false; stop(); };
  }, []);
  return race;
}
