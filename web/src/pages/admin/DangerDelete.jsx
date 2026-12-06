import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

/**
 * Borrado con varios avisos: muestra todo lo que se va a borrar, los bloqueos (plata, motores, cargos, I+D),
 * pide tildar que se entiende, escribir un texto exacto y una última confirmación.
 * kind: 'race' | 'season' | 'clear' (vaciar temporada = borrar todas sus carreras).
 */
export default function DangerDelete({ kind, id, onClose, onDone }) {
  const [info, setInfo] = useState(null);
  const [err, setErr] = useState(null);
  const [ok1, setOk1] = useState(false);
  const [ok2, setOk2] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    supabase.rpc('admin_delete_preview', { p_kind: kind === 'race' ? 'race' : 'season', p_id: id })
      .then(({ data, error }) => (error ? setErr(error.message) : setInfo(data)));
  }, [kind, id]);

  const clear = kind === 'clear';
  const blockers = clear ? (info?.blockers ?? []).filter((b) => b.startsWith('Alguna carrera')) : info?.blockers ?? [];
  const confirmText = clear ? info?.confirm?.replace('BORRAR', 'VACIAR') : info?.confirm;
  const ready = info && !blockers.length && ok1 && ok2 && text === confirmText;
  const what = kind === 'race' ? 'la carrera' : clear ? 'todas las carreras de la temporada' : 'la temporada completa';

  const go = async () => {
    if (!window.confirm(`Última confirmación: ¿borrar ${what} "${info.name}"? No se puede deshacer.`)) return;
    setBusy(true); setErr(null);
    const call = kind === 'race' ? supabase.rpc('admin_delete_race', { p_race: id, p_confirm: text })
      : clear ? supabase.rpc('admin_clear_season_races', { p_season: id, p_confirm: text })
        : supabase.rpc('admin_delete_season', { p_season: id, p_confirm: text });
    const { error } = await call;
    setBusy(false);
    if (error) setErr(error.message); else onDone?.();
  };

  const n = (x, one, many) => `${x} ${x === 1 ? one : many}`;
  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-labelledby="dd-h" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel pad modal danger-box">
        <h2 id="dd-h" className="h3" style={{ marginTop: 0 }}>⚠️ Borrar {what}</h2>
        {err && <div className="msg err">{err}</div>}
        {!info ? !err && <p className="muted">Revisando qué se borraría…</p> : (
          <>
            <p><strong>{info.name}</strong>{info.hidden_season ? <span className="tag" style={{ marginLeft: 8 }}>De prueba (oculta)</span> : <span className="tag red" style={{ marginLeft: 8 }}>Temporada pública</span>}</p>
            <p className="muted" style={{ marginBottom: 6 }}>Se borra para siempre:</p>
            <ul className="danger-list">
              {kind !== 'race' && <li>{n(info.races, 'carrera', 'carreras')} ({info.finished} terminadas)</li>}
              <li>{n(info.results, 'resultado', 'resultados')} cargados</li>
              <li>{n(info.sims, 'simulación', 'simulaciones')} con sus vueltas, eventos y verificación</li>
              <li>{n(info.predictions, 'pronóstico', 'pronósticos')} del Prode y {n(info.votes, 'voto', 'votos')} a Piloto del Día</li>
              <li>{n(info.chat, 'mensaje', 'mensajes')} del chat de sesión</li>
              {kind === 'season' && <li>{n(info.entries, 'inscripción', 'inscripciones')} de pilotos en la temporada (los pilotos no se borran)</li>}
              {info.news > 0 && <li>{n(info.news, 'noticia queda', 'noticias quedan')} sin carrera asociada (las noticias no se borran)</li>}
            </ul>
            {!info.hidden_season && <div className="msg err">Ojo: esto es de una temporada pública. La tabla de posiciones y las estadísticas cambian para todos.</div>}
            {blockers.length > 0 ? (
              <div className="msg err">
                <strong>No se puede borrar:</strong>
                <ul style={{ margin: '6px 0 0' }}>{blockers.map((b) => <li key={b}>{b}</li>)}</ul>
                <p style={{ margin: '6px 0 0' }}>Desde acá nunca se tocan saldos, motores, cargos ni I+D.</p>
              </div>
            ) : (
              <div className="form" style={{ gap: 10 }}>
                <label className="check"><input type="checkbox" checked={ok1} onChange={(e) => setOk1(e.target.checked)} /> Entiendo que esto no se puede deshacer.</label>
                <label className="check"><input type="checkbox" checked={ok2} onChange={(e) => setOk2(e.target.checked)} /> Revisé la lista de arriba y es lo que quiero borrar.</label>
                <label>Para confirmar, escribí exactamente: <code>{confirmText}</code>
                  <input value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" spellCheck="false" />
                </label>
              </div>
            )}
          </>
        )}
        <div className="btn-row" style={{ marginTop: 14 }}>
          <button className="btn ghost" onClick={onClose}>Cancelar</button>
          {!blockers.length && info && <button className="btn danger" disabled={!ready || busy} onClick={go}>{busy ? 'Borrando…' : 'Borrar definitivamente'}</button>}
        </div>
      </div>
    </div>
  );
}
