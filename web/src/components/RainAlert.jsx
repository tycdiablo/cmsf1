import { rainLevel } from '../lib/weather';

/**
 * Aviso de la transmisión: cuando empieza a llover (con la intensidad) y cuando para. Se ve unos 45 s.
 * `weather`: filas del clima ya reveladas (cada una con `t` en ms de la sesión), `t`: tiempo actual de la transmisión.
 */
export default function RainAlert({ weather, t }) {
  if (!weather?.length || t == null) return null;
  let i = -1;
  for (let k = 0; k < weather.length; k++) if ((weather[k].t ?? 0) <= t) i = k;
  if (i < 1) return null;
  const cur = weather[i], prev = weather[i - 1];
  // cuándo cambió: la primera fila del tramo actual
  let j = i; while (j > 0 && ((weather[j - 1].rain ?? 0) > 0) === ((cur.rain ?? 0) > 0)) j--;
  if (j === 0 || t - (weather[j].t ?? 0) > 45000) return null;
  const lv = rainLevel(cur.rain);
  if (lv && !((prev.rain ?? 0) > 0 && j < i - 3)) {
    return <div className="rain-alert" role="status">{lv.icon} ¡Empezó a llover! <span>{lv.label}</span><small>· atentos a los neumáticos de lluvia</small></div>;
  }
  if (!lv) return <div className="rain-alert dry" role="status">☀️ Paró de llover <small>· la pista se va a ir secando</small></div>;
  return null;
}
