import { useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';
import { poll } from './poll';
import { BROADCAST_DELAY_MS } from './sim';

/**
 * Datos del muro de boxes (live_my_cars) al ritmo de la TRANSMISIÓN y continuos.
 * El motor va unos segundos adelantado y cambia batería, frenos y desgaste una vez por sector (al empezarlo ya sabe cómo va a
 * terminar). Acá se guarda lo de cada sector y, para el instante que se está viendo, se interpola entre el valor con
 * el que empezó el sector y el valor con el que termina. Así se mueve todo el tiempo y coincide con lo que se ve.
 * Con el motor paso a paso (`at_ms`) cada dato es el valor real en un instante exacto, unas 20 veces por vuelta.
 * Devuelve { cars, at(driverId) → { battery, brakes, wear_pct, ers, pace }, t }.
 */
export function useLiveWall(sim, enabled, { offset = 0, everyMs = 3000 } = {}) {
  const [cars, setCars] = useState(null);
  const hist = useRef(new Map());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled || !sim?.id) return undefined;
    let alive = true;
    hist.current = new Map(); setCars(null); // otra sesión: no se mezclan los datos
    const load = async () => {
      const { data, error } = await supabase.rpc('live_wall', { p_sim: sim.id });
      if (!alive || error) return; // si falla un pedido, queda lo último que se vio
      for (const c of data ?? []) {
        const h = hist.current.get(c.driver_id) ?? [];
        const ts = c.at_ms != null ? Number(c.at_ms) : c.sector_started_at != null ? Number(c.sector_started_at) : null;
        const row = { ts, battery: c.battery, brakes: c.brakes, wear: c.wear_pct, ers: c.ers, pace: c.pace, age: c.age, tyre: c.tyre, tyreC: c.tyre_c, exact: c.at_ms != null };
        if (ts == null) { /* en boxes o sin datos: se queda con lo último */ }
        else if (h.length && h[h.length - 1].ts === ts) h[h.length - 1] = row; // una orden a mitad de sector cambia el valor
        else if (!h.length || ts > h[h.length - 1].ts) h.push(row);
        hist.current.set(c.driver_id, h.slice(-120));
      }
      setCars(data ?? []);
    };
    const stop = poll(load, everyMs);
    const h = () => stop.now();
    window.addEventListener('cmsf1-boss-refresh', h);
    return () => { alive = false; stop(); window.removeEventListener('cmsf1-boss-refresh', h); };
  }, [sim?.id, enabled, everyMs]);
  // Reloj propio (4 veces por segundo) para que los números se muevan solos
  useEffect(() => {
    if (!enabled) return undefined;
    const id = setInterval(() => { if (!document.hidden) setNow(Date.now()); }, 250);
    return () => clearInterval(id);
  }, [enabled]);
  const startMs = sim?.starts_at ? new Date(sim.starts_at).getTime() : 0;
  const t = Math.max(0, (now + offset - startMs - BROADCAST_DELAY_MS) / Number(sim?.live_scale || 1));
  const lerp = (a, b, f) => (a == null ? b : b == null ? a : Math.round(a + (b - a) * f));
  const at = (driverId) => {
    const h = hist.current.get(driverId);
    const c = cars?.find((x) => x.driver_id === driverId);
    if (!h?.length) return c ? { battery: c.battery, brakes: c.brakes, wear_pct: c.wear_pct, tyre_c: c.tyre_c, ers: c.ers, pace: c.pace } : null;
    let i = -1;
    for (let k = h.length - 1; k >= 0; k--) if (h[k].ts <= t) { i = k; break; }
    if (i < 0) { const x = h[0]; return { battery: x.battery, brakes: x.brakes, wear_pct: x.wear, tyre_c: x.tyreC, ers: x.ers, pace: x.pace }; }
    const cur = h[i], prev = h[i - 1] ?? cur, next = h[i + 1];
    if (cur.exact) { // entre dos mediciones reales; con goma nueva no se mezcla con la anterior
      const n = next ?? cur, k = next ? Math.min(1, (t - cur.ts) / Math.max(1, next.ts - cur.ts)) : 0, same = n.tyre === cur.tyre && n.age >= cur.age;
      return { battery: lerp(cur.battery, n.battery, k), brakes: lerp(cur.brakes, n.brakes, k), wear_pct: same ? lerp(cur.wear, n.wear, k) : cur.wear, tyre_c: same ? lerp(cur.tyreC, n.tyreC, k) : cur.tyreC, ers: cur.ers, pace: cur.pace };
    }
    const dur = next ? next.ts - cur.ts : i > 0 ? cur.ts - prev.ts : 30000;
    const f = Math.max(0, Math.min(1, (t - cur.ts) / Math.max(1000, dur)));
    return { battery: lerp(prev.battery, cur.battery, f), brakes: lerp(prev.brakes, cur.brakes, f), wear_pct: lerp(prev.wear, cur.wear, f), ers: cur.ers, pace: cur.pace };
  };
  return { cars, at, t };
}
