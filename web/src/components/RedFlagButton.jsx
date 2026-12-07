import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';

/**
 * Dirección de carrera (sólo admins): muestra la bandera roja en una sesión en vivo. El motor la aplica en ese
 * instante: en prácticas y qualy todos vuelven a boxes y se frena el reloj; en carrera se detiene y se relarga
 * detrás del Safety Car. Queda en el registro público de decisiones.
 */
export default function RedFlagButton({ sim }) {
  const { isAdmin } = useAuth();
  const [min, setMin] = useState(10);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const running = sim?.live && ['programada', 'en_vivo'].includes(sim.status) && sim.output_hash === 'pendiente';
  if (!isAdmin || !running || !sim.input?.features?.red_flags) return null;
  const go = async () => {
    if (!window.confirm(`¿Mostrar bandera roja? La sesión se detiene unos ${min} minutos.`)) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc('live_red_flag', { p_sim: sim.id, p_minutes: Number(min) || 10 });
    setBusy(false);
    setMsg(error ? { err: true, t: error.message } : { t: 'Bandera roja: se aplica en unos segundos.' });
  };
  return (
    <div className="red-flag-ctl" role="group" aria-label="Dirección de carrera">
      <label className="faint" htmlFor="rf-min" style={{ fontSize: '0.8rem' }}>Minutos</label>
      <input id="rf-min" type="number" min="1" max="30" value={min} onChange={(e) => setMin(e.target.value)} style={{ width: 56 }} />
      <button type="button" className="btn small" style={{ background: '#d00' }} disabled={busy} onClick={go}>🟥 Bandera roja</button>
      {msg && <span className={'msg ' + (msg.err ? 'err' : 'ok')} style={{ margin: 0, padding: '4px 8px' }}>{msg.t}</span>}
    </div>
  );
}
