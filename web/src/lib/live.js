import { useEffect, useState } from 'react';
import { supabase } from './supabase';

/** Carrera que se está transmitiendo ahora (o null). Se revisa cada minuto. */
export function useLiveRace() {
  const [race, setRace] = useState(null);
  useEffect(() => {
    let alive = true;
    const check = async () => {
      const { data } = await supabase.from('races').select('id, name, round, circuit_id, laps, season_id, seasons!inner(hidden)')
        .eq('status', 'en_vivo').eq('seasons.hidden', false).limit(1);
      if (alive) setRace(data?.[0] ?? null);
    };
    check();
    const t = setInterval(check, 60000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  return race;
}
