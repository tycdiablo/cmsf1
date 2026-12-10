import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';

const PRESETS = ['Estoy cómodo con el ritmo', 'Las gomas se están cayendo', 'Creo que entro a boxes en esta vuelta', 'Hay vibración en el auto', 'Estoy para atacar'];

/** Radio del piloto: le llega al muro de boxes y se publica en la transmisión como radio de equipo. */
export default function PilotRadio({ sim }) {
  const { session, me } = useAuth();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const running = sim?.live && ['programada', 'en_vivo'].includes(sim.status) && sim.output_hash === 'pendiente';
  if (!session || me?.role !== 'piloto' || !me?.driver_id || !running) return null;

  const send = async (txt) => {
    const t = (txt ?? text).trim();
    if (!t) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc('pilot_radio', { p_sim: sim.id, p_text: t.slice(0, 180) });
    setBusy(false);
    if (error) { setMsg({ err: true, t: error.message }); return; }
    setMsg({ t: 'Radio enviada a tu muro de boxes.' });
    setText('');
  };

  return (
    <section className="panel pad" aria-labelledby="pilot-radio-h" style={{ marginBottom: 16 }}>
      <h2 id="pilot-radio-h" className="h3" style={{ marginTop: 0 }}>📻 Radio al muro</h2>
      <p className="faint" style={{ marginTop: 0 }}>Le llega a tu jefe de equipo y se publica en la transmisión.</p>
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
      <div className="btn-row" style={{ marginBottom: 8 }}>
        {PRESETS.map((p) => <button key={p} type="button" className="btn small ghost" disabled={busy} onClick={() => send(p)}>{p}</button>)}
      </div>
      <form className="form" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <div className="field">
          <label htmlFor="pr-text">O escribí vos (hasta 180 caracteres)</label>
          <input id="pr-text" maxLength={180} value={text} onChange={(e) => setText(e.target.value)} placeholder="Ej.: el auto de adelante me frena menos…" />
        </div>
        <div><button className="btn small" disabled={busy || !text.trim()}>{busy ? 'Enviando…' : 'Enviar radio'}</button></div>
      </form>
    </section>
  );
}
