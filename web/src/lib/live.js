import { useEffect, useState } from 'react';
import { supabase } from './supabase';

/** Carrera que se está transmitiendo ahora (o null). Se revisa cada minuto. */
export function useLiveRace() {
  const [race, setRace] = useState(null);
  useEffect(() => {
    let alive = true;
    const check = async () => {
      const { data } = await supabase.from('races').select('id, name, round, circuit_id, laps, season_id, show_live, seasons!inner(hidden, name)')
        .eq('status', 'en_vivo').limit(10);
      if (alive) setRace((data ?? []).find((r) => !r.seasons.hidden || r.show_live) ?? null);
    };
    check();
    const t = setInterval(check, 60000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  return race;
}
