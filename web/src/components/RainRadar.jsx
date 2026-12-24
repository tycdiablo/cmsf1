import { poll } from '../lib/poll';
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { rainLevel } from '../lib/weather';

/**
 * Radar de lluvia (weather_outlook): antes de la sesión, cómo larga y si se espera lluvia en los primeros 15 minutos;
 * en vivo, aviso si empieza (o para) de llover en los próximos ~12 minutos. El plan completo nunca llega a la página.
 */
/** Lo que ve el radar ahora (se actualiza cada 20 s). Lo usan el aviso y la tarjeta de clima del Dashboard. */
export function useRainOutlook(simId) {
  const [o, setO] = useState(null);
  useEffect(() => {
    if (!simId) return undefined;
    let alive = true;
    const load = () => supabase.rpc('weather_outlook', { p_sim: simId }).then(({ data, error }) => { if (alive && !error) setO(data ?? null); }, () => {});
    const stop = poll(load, 20000);
    return () => { alive = false; stop(); };
  }, [simId]);
  return o;
}

export default function RainRadar({ simId, compact = false }) {
  const o = useRainOutlook(simId);
  if (!o?.ready || o.over) return null;
  if (o.pre) {
    const lv = rainLevel(o.start?.rain);
    const early = o.early && rainLevel(o.early.rain);
    return (
      <div className={'rain-alert' + (lv || early ? '' : ' dry')} role="status">
        {lv ? <>{lv.icon} Pronóstico para la largada: <span>{lv.label}</span></> : <>☀️ Pronóstico para la largada: <span>seco</span></>}
        {early && !lv && <small>· {early.icon} se espera {early.label.toLowerCase()} a los ~{o.early.in_min} min</small>}
        {!early && !lv && !compact && <small>· sin lluvia en los primeros 15 minutos</small>}
      </div>
    );
  }
  // en carrera el clima cambia por vuelta: se dice también en cuántas vueltas
  const laps = (x) => (x?.in_laps ? ` (${x.in_laps === 1 ? 'la vuelta que viene' : `en ${x.in_laps} vueltas`})` : '');
  if (o.soon) { const lv = rainLevel(o.soon.rain); return <div className="rain-alert" role="status">📡 Radar: se viene la lluvia en ~{o.soon.in_min} min{laps(o.soon)} <span>({lv?.label.toLowerCase()})</span><small>· atentos a los neumáticos</small></div>; }
  if (o.stops) return <div className="rain-alert dry" role="status">📡 Radar: para de llover en ~{o.stops.in_min} min{laps(o.stops)}<small>· la pista sigue mojada un rato</small></div>;
  return null;
}
