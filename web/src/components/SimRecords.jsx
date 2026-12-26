import { useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useQuery, must } from '../lib/useQuery';
import { fmtMs } from '../lib/sim';
import { useAuth } from '../lib/auth';

export const useSimBoard = () => useQuery('sim:records', () => supabase.rpc('sim_board').then(must));

const AUTOS = { lc26: 'Autos de la liga (LC26)', 'vrc-2026': 'Fórmula 1 2026 (VRC)', 'mustang-tc': 'Ford Mustang TC 2026', 'ferrari-f2002': 'Ferrari F2002', 'mclaren-mp4-4': 'McLaren MP4/4', 'f12026-car': 'LC25', lc25: 'LC25' };
const AYUDA = { pro: 'Sin ayudas', semi_pro: 'Ayudas intermedias', assisted: 'Ayudas al máximo' };
const MANDO = { keyboard: 'teclado', controller: 'joystick', gamepad: 'joystick', wheel: 'volante', touch: 'celular' };

/** Tabla de récords del simulador: la mejor vuelta de cada uno por circuito, auto y piso (mig 151, `sim_board`). */
export default function SimRecords({ board, circuitos, proximo }) {
  const { session, isAdmin } = useAuth();
  const [pick, setPick] = useState('');
  const [auto, setAuto] = useState('');
  const [wet, setWet] = useState(false);
  const [msg, setMsg] = useState(null);
  const rows = useMemo(() => board.data ?? [], [board.data]);
  // Los importados (mods) sólo aparecen si alguien marcó un tiempo; van aparte de los oficiales
  const mods = useMemo(() => [...new Map(rows.filter((r) => r.board.startsWith('mod:')).map((r) => [r.board, r.name]))], [rows]);
  const sel = pick || rows.find((r) => r.board === proximo)?.board || rows[0]?.board || proximo || circuitos[0].id;
  const aqui = rows.filter((r) => r.board === sel);
  const autos = [...new Set(aqui.map((r) => r.car))];
  const car = autos.includes(auto) ? auto : autos.includes('lc26') ? 'lc26' : autos[0];
  const hayLluvia = aqui.some((r) => r.car === car && r.wet), haySeco = aqui.some((r) => r.car === car && !r.wet);
  const mojado = wet ? hayLluvia : !haySeco && hayLluvia;
  const lista = aqui.filter((r) => r.car === car && r.wet === mojado);
  const sacar = async (r) => {
    if (!window.confirm(`¿Sacar el tiempo de ${r.who} (${fmtMs(r.ms)}) en ${r.name}? No se borra: deja de verse y puede marcar otro.`)) return;
    const { error } = await supabase.rpc('sim_record_remove', { p_id: r.id });
    setMsg(error ? { err: true, t: error.message } : { t: 'Listo, ese tiempo ya no figura.' });
    if (!error) board.reload();
  };
  return (
    <section aria-labelledby="sim-rec">
      <h2 className="h2" id="sim-rec" style={{ margin: '32px 0 12px' }}>Récords de la liga</h2>
      {!session && <p className="muted">Entrá con tu cuenta antes de abrir el simulador para que tus tiempos cuenten.</p>}
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
      <div className="form-row">
        <div className="field"><label htmlFor="sr-c">Circuito</label>
          <select id="sr-c" value={sel} onChange={(e) => setPick(e.target.value)}>
            <optgroup label="Circuitos de la liga">{circuitos.map((c) => <option key={c.id} value={c.id}>{c.nombre}{rows.some((r) => r.board === c.id) ? ' ⏱' : ''}</option>)}</optgroup>
            {mods.length > 0 && <optgroup label="Importados">{mods.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</optgroup>}
          </select></div>
        {autos.length > 1 && <div className="field"><label htmlFor="sr-a">Auto</label>
          <select id="sr-a" value={car} onChange={(e) => setAuto(e.target.value)}>{autos.map((a) => <option key={a} value={a}>{AUTOS[a] ?? a}</option>)}</select></div>}
        {hayLluvia && haySeco && <div className="field"><label htmlFor="sr-p">Piso</label>
          <select id="sr-p" value={mojado ? 'm' : 's'} onChange={(e) => setWet(e.target.value === 'm')}><option value="s">Seco</option><option value="m">Mojado</option></select></div>}
      </div>
      {board.error ? <p className="msg err">No se pudieron leer los récords.</p>
        : board.loading && !board.data ? <p className="muted">Cargando…</p>
          : !lista.length ? <p className="muted">Todavía nadie marcó un tiempo acá.</p> : (
            <div className="table-scroll">
              <table className="tower">
                <thead><tr><th>Pos.</th><th>Piloto</th><th>Tiempo</th><th className="hide-sm">Diferencia</th><th className="hide-sm">Sectores</th><th className="hide-sm">Cómo</th><th className="hide-sm">Fecha</th>{isAdmin && <th><span className="sr-only">Acciones</span></th>}</tr></thead>
                <tbody>
                  {lista.map((r) => (
                    <tr key={r.id} style={r.mine ? { fontWeight: 700 } : undefined}>
                      <td>{r.pos}</td><td>{r.pos === 1 ? '🏆 ' : ''}{r.who}{r.mine ? ' (vos)' : ''}</td><td>{fmtMs(r.ms)}</td>
                      <td className="hide-sm">{r.pos === 1 ? '—' : `+${((r.ms - lista[0].ms) / 1000).toFixed(3)}`}</td>
                      <td className="hide-sm">{r.s.map((x) => (x / 1000).toFixed(3)).join(' · ')}</td>
                      <td className="hide-sm">{[AYUDA[r.assists], MANDO[r.input]].filter(Boolean).join(', ') || '—'}</td>
                      <td className="hide-sm">{new Date(r.at).toLocaleDateString('es-AR')}</td>
                      {isAdmin && <td><button type="button" className="btn small ghost" onClick={() => sacar(r)}>Sacar</button></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      <p className="faint">Cuenta tu mejor vuelta válida por circuito y auto, sin cortar la pista ni pegarle fuerte al muro. {mojado ? 'Piso mojado. ' : ''}En las pistas importadas sólo comparan los que tienen el mismo archivo.</p>
    </section>
  );
}
