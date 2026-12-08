import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import Helmet, { HELMET_PATTERNS } from './Helmet';

const blank = { helmet_primary: '#e10600', helmet_secondary: '#f4f4f7', helmet_visor: '#1b1b24', helmet_pattern: 'franja', catchphrase: '', celebration: '', walkout_song: '', rival_id: '' };

/** Editor (Mi cuenta, rol piloto): casco, frase, festejo, canción de entrada y rival. */
export function FlairEditor({ driver, drivers }) {
  const [f, setF] = useState(null);
  const [msg, setMsg] = useState(null);
  useEffect(() => {
    supabase.from('driver_flair').select('*').eq('driver_id', driver.id).maybeSingle().then(({ data }) => {
      setF(data ? Object.fromEntries(Object.entries({ ...blank, ...data }).map(([k, v]) => [k, v ?? blank[k] ?? ''])) : { ...blank });
    });
  }, [driver.id]);
  if (!f) return null;
  const set = (k, v) => setF({ ...f, [k]: v });
  const save = async (e) => {
    e.preventDefault();
    const { error } = await supabase.rpc('set_driver_flair', { p: { ...f, rival_id: f.rival_id ? String(f.rival_id) : '' } });
    setMsg(error ? { err: true, t: error.message } : { t: 'Guardado: ya se ve en tu ficha de piloto.' });
  };
  return (
    <form className="panel pad form flair-editor" onSubmit={save}>
      <h3 className="h4" style={{ marginTop: 0 }}>Mi perfil de piloto</h3>
      <p className="muted" style={{ marginTop: 0 }}>Todo es opcional y público: aparece en <Link to={`/pilotos/${driver.slug}`}>tu ficha</Link>.</p>
      <div className="flair-helmet">
        <Helmet flair={f} number={driver.number} size={180} title="Vista previa de tu casco" />
        <div className="flair-colors">
          <label>Casco <input type="color" value={f.helmet_primary} onChange={(e) => set('helmet_primary', e.target.value)} /></label>
          <label>Detalles <input type="color" value={f.helmet_secondary} onChange={(e) => set('helmet_secondary', e.target.value)} /></label>
          <label>Visera <input type="color" value={f.helmet_visor} onChange={(e) => set('helmet_visor', e.target.value)} /></label>
          <label>Diseño <select value={f.helmet_pattern} onChange={(e) => set('helmet_pattern', e.target.value)}>{HELMET_PATTERNS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        </div>
      </div>
      <div className="field"><label htmlFor="fl-c">Frase de cabecera</label><input id="fl-c" maxLength={120} value={f.catchphrase} onChange={(e) => set('catchphrase', e.target.value)} placeholder="Ej.: «El que no arriesga no gana»" /></div>
      <div className="form-row">
        <div className="field"><label htmlFor="fl-f">Festejo en el podio</label><input id="fl-f" maxLength={80} value={f.celebration} onChange={(e) => set('celebration', e.target.value)} placeholder="Ej.: Shoey con fernet" /></div>
        <div className="field"><label htmlFor="fl-s">Canción de entrada</label><input id="fl-s" maxLength={80} value={f.walkout_song} onChange={(e) => set('walkout_song', e.target.value)} placeholder="Ej.: Soda Stereo – De música ligera" /></div>
      </div>
      <div className="field"><label htmlFor="fl-r">Mi rival</label>
        <select id="fl-r" value={f.rival_id ?? ''} onChange={(e) => set('rival_id', e.target.value)}>
          <option value="">— Sin rival declarado —</option>
          {drivers.filter((d) => d.id !== driver.id && d.active).sort((a, b) => a.name.localeCompare(b.name, 'es')).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <span className="hint">En tu ficha aparece el mano a mano contra él.</span>
      </div>
      <button className="btn small">Guardar</button>
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status" style={{ marginTop: 12 }}>{msg.t}</div>}
    </form>
  );
}

/** Logros que se ganan solos con los resultados. */
export function achievementsOf(results, dotdCount = 0) {
  const race = results.filter((r) => r.session === 'carrera');
  const all = results.filter((r) => r.session === 'carrera' || r.session === 'sprint');
  const fin = race.filter((r) => r.position);
  const wins = race.filter((r) => r.position === 1);
  const pods = race.filter((r) => r.position && r.position <= 3);
  const poles = race.filter((r) => r.grid === 1);
  const fl = all.filter((r) => r.fastest_lap);
  const comeback = Math.max(0, ...fin.filter((r) => r.grid).map((r) => r.grid - r.position));
  const chelem = race.some((r) => r.grid === 1 && r.position === 1 && r.fastest_lap);
  const L = [
    [race.length >= 1, '🏁', 'Debut', 'Largó su primera carrera.'],
    [all.some((r) => Number(r.points) > 0), '➕', 'Primeros puntos', 'Sumó puntos.'],
    [pods.length >= 1, '🥉', 'Podio', `Subió al podio${pods.length > 1 ? ` ${pods.length} veces` : ''}.`],
    [wins.length >= 1, '🏆', 'Ganador', `Ganó ${wins.length === 1 ? 'una carrera' : `${wins.length} carreras`}.`],
    [wins.length >= 3, '👑', 'Multicampeón de GP', 'Tres o más victorias.'],
    [poles.length >= 1, '⚡', 'Pole position', `Largó primero${poles.length > 1 ? ` ${poles.length} veces` : ''}.`],
    [fl.length >= 1, '⏱️', 'Vuelta rápida', `Hizo la vuelta más rápida${fl.length > 1 ? ` ${fl.length} veces` : ''}.`],
    [chelem, '💎', 'Pole, victoria y vuelta rápida', 'Todo en la misma carrera.'],
    [comeback >= 8, '🚀', 'Remontada', `Ganó ${comeback} puestos en una carrera.`],
    [fin.length >= 5, '🧱', 'Constante', 'Terminó 5 carreras o más.'],
    [race.length >= 10, '🎖️', 'Veterano', '10 carreras o más.'],
    [dotdCount >= 1, '⭐', 'Piloto del día', `Lo votó la gente${dotdCount > 1 ? ` ${dotdCount} veces` : ''}.`],
    [race.some((r) => r.status === 'dnf'), '🛠️', 'Abandono', 'Tuvo que abandonar una carrera. Pasa en las mejores familias.'],
  ];
  return L.filter((x) => x[0]).map(([, icon, name, help]) => ({ icon, name, help }));
}

export function Achievements({ list }) {
  if (!list.length) return <p className="muted" style={{ margin: 0 }}>Todavía no ganó ningún logro.</p>;
  return (
    <ul className="badges">
      {list.map((a) => <li key={a.name} title={a.help}><span aria-hidden="true">{a.icon}</span><b>{a.name}</b><small>{a.help}</small></li>)}
    </ul>
  );
}

/** Mano a mano contra el rival elegido (carreras en las que corrieron los dos). */
export function RivalDuel({ me, rival, myResults, rivalResults }) {
  let a = 0, c = 0, ap = 0, cp = 0, n = 0;
  for (const r of myResults.filter((x) => x.session === 'carrera')) {
    const o = rivalResults.find((x) => x.race_id === r.race_id && x.session === 'carrera');
    if (!o) continue;
    n++; ap += Number(r.points) || 0; cp += Number(o.points) || 0;
    const pa = r.position ?? 999, pc = o.position ?? 999;
    if (pa < pc) a++; else if (pc < pa) c++;
  }
  return (
    <div className="rival">
      <p style={{ margin: '0 0 8px' }}>Rival declarado: <Link to={`/pilotos/${rival.slug}`}><b>{rival.name}</b></Link></p>
      {n ? (
        <div className="rival-score">
          <div><span className="display tnum">{a}</span><small>{me.name.split(' ').pop()}</small></div>
          <span className="faint">–</span>
          <div><span className="display tnum">{c}</span><small>{rival.name.split(' ').pop()}</small></div>
          <p className="faint" style={{ gridColumn: '1 / -1', margin: '4px 0 0', fontSize: '0.8rem' }}>Quién terminó adelante en {n} {n === 1 ? 'carrera' : 'carreras'} juntos · puntos: {ap} a {cp}</p>
        </div>
      ) : <p className="muted" style={{ margin: 0 }}>Todavía no corrieron una carrera juntos.</p>}
    </div>
  );
}
