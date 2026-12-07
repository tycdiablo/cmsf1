import { useMemo, useState } from 'react';
import { useBase, teamIn } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { fmtMs } from '../lib/sim';
import { Loading } from '../components/ui';
import SimGame from '../components/SimGame';

/** El simulador integrado: elegís circuito, piloto y vueltas, y corrés contra los pilotos de la liga. */
function Play() {
  const base = useBase();
  const sid = base.data?.current?.id;
  const ents = useQuery(sid ? `simentries:${sid}` : null, () => supabase.from('season_entries').select('driver_id, team_id').eq('season_id', sid).then(must), [sid]);
  const [cfg, setCfg] = useState({ circuit: '', driver: '', laps: 3 });
  const [race, setRace] = useState(null);
  const [result, setResult] = useState(null);
  const b = base.data;
  const field = useMemo(() => {
    if (!b || !ents.data) return [];
    return ents.data.map((e) => {
      const d = b.driver[e.driver_id], t = teamIn(b.team[e.team_id], b.current?.number);
      return d ? { id: d.id, name: d.name, number: d.number, rating: Number(d.rating) || 70, color: t?.color_primary ?? '#888', team: t?.name } : null;
    }).filter(Boolean).sort((x, y) => x.name.localeCompare(y.name));
  }, [b, ents.data]);
  if (!b || !ents.data) return <Loading rows={4} />;
  const circuits = b.circuits.filter((c) => c.layout_path || c.slug).sort((x, y) => x.name.localeCompare(y.name));
  const circuit = b.circuit[cfg.circuit] ?? circuits[0];
  const me = field.find((d) => String(d.id) === String(cfg.driver)) ?? field[0];
  if (race) {
    return (
      <div>
        <div className="btn-row" style={{ marginBottom: 10 }}>
          <button type="button" className="btn small ghost" onClick={() => { setRace(null); setResult(null); }}>← Salir</button>
          <span className="faint">{race.circuit.name} · {race.laps} vueltas · Flechas o WASD para manejar (en el celular, los botones).</span>
        </div>
        <SimGame key={race.key} circuit={race.circuit} me={race.me} rivals={race.rivals} laps={race.laps} onFinish={setResult} />
        {result && (
          <div className="msg ok" style={{ marginTop: 10 }}>
            🏁 Terminaste <b>{result.pos}°</b>{result.best ? <> con mejor vuelta de <b>{fmtMs(Math.round(result.best))}</b></> : null}.{' '}
            <button type="button" className="btn small" onClick={() => { setResult(null); setRace({ ...race, key: Date.now() }); }}>Correr de nuevo</button>
          </div>
        )}
      </div>
    );
  }
  return (
    <section className="panel pad">
      <h2 className="h3" style={{ marginTop: 0 }}>Armá tu carrera</h2>
      <div className="form-row">
        <div className="field"><label htmlFor="sc">Circuito</label>
          <select id="sc" value={circuit?.id ?? ''} onChange={(e) => setCfg({ ...cfg, circuit: e.target.value })}>{circuits.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
        <div className="field"><label htmlFor="sd">Tu piloto</label>
          <select id="sd" value={me?.id ?? ''} onChange={(e) => setCfg({ ...cfg, driver: e.target.value })}>{field.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.team}</option>)}</select></div>
        <div className="field"><label htmlFor="sl">Vueltas</label>
          <select id="sl" value={cfg.laps} onChange={(e) => setCfg({ ...cfg, laps: Number(e.target.value) })}>{[1, 3, 5, 10].map((n) => <option key={n} value={n}>{n}</option>)}</select></div>
      </div>
      <p className="faint" style={{ fontSize: '0.88rem' }}>Corrés contra los otros {Math.max(0, field.length - 1)} pilotos de la liga, cada uno con los colores de su equipo y su ritmo según su valoración. Largás último. Acelerá con ↑, frená con ↓ y doblá con ← →: si te pasás de velocidad en una curva, te vas al pasto.</p>
      <button type="button" className="btn" disabled={!circuit || !me} onClick={() => setRace({ key: Date.now(), circuit, laps: cfg.laps, me, rivals: field.filter((d) => d.id !== me.id) })}>¡A correr!</button>
    </section>
  );
}

/**
 * CMS F1 Simulador: manejar los autos de la liga en Libre Corsa, un simulador de carreras libre (AGPL-3.0) que
 * corre en el navegador. Acá se descarga el paquete con las pinturas de los 20 pilotos de la temporada.
 */
export default function Simulator() {
  const shots = [['cmsf1-gemini-22', 'Gemini #22 · Turbo Tech'], ['cmsf1-tyc-diablo-1', 'TyC Diablo #1 · Inferno Diablo'], ['cmsf1-merentielismo-16', 'Merentielismo #16 · RB Boca']];
  return (
    <>
      <header className="page-head wrap">
        <p className="kicker">Simulador</p>
        <h1 className="display h1">CMS F1 Simulador</h1>
        <p className="lede">Corré con tu piloto en los circuitos de la liga contra los demás pilotos de CM'S F1, acá mismo.</p>
      </header>
      <div className="wrap section" style={{ paddingTop: 16 }}>
        <Play />
        <h2 className="h2" style={{ marginTop: 40 }}>Extra: los autos de la liga en Libre Corsa (3D)</h2>
        <p className="muted">Si querés manejar en 3D con volante, podés usar las pinturas de la liga en <a href="https://librecorsa.org" target="_blank" rel="noreferrer">Libre Corsa</a>, un simulador libre.</p>
        <div className="grid two">
          <section className="panel pad">
            <h2 className="h3" style={{ marginTop: 0 }}>1. Bajá el paquete CMS F1</h2>
            <p>Trae las pinturas de los <b>20 pilotos de la Temporada 4</b> para el LC26 Prototype (el auto de F1 del juego): colores de cada equipo, número y nombre.</p>
            <p><a className="btn" href="/paquete-simulador/cmsf1-pack.zip" download>Descargar paquete CMS F1 (.zip)</a></p>
            <h2 className="h3">2. Instalalo en Libre Corsa</h2>
            <ol>
              <li>Instalá la app de escritorio de Libre Corsa (desde <a href="https://librecorsa.org" target="_blank" rel="noreferrer">librecorsa.org</a>, sección de descargas). Los paquetes funcionan en la app, no en la versión del navegador.</li>
              <li>Abrí el panel <b>Mods</b> → <b>Import .zip</b> y elegí el archivo que bajaste (o dejá la carpeta en <code>Documentos/LibreCorsa/mods/</code>).</li>
              <li>Elegí el <b>LC26 Prototype</b> y en las pinturas, la de tu piloto (aparecen en <i>Installed mods</i>).</li>
            </ol>
            <h2 className="h3">3. A correr</h2>
            <p>Armá una carrera contra la IA en cualquier circuito, o una sala online privada con los demás pilotos de la liga.</p>
            <p className="faint" style={{ fontSize: '0.88rem' }}>¿Sólo querés probar? <a href="https://librecorsa.org" target="_blank" rel="noreferrer">Jugá en el navegador</a> (sin instalar nada, con las pinturas de fábrica).</p>
          </section>
          <section className="panel pad">
            <h2 className="h3" style={{ marginTop: 0 }}>Las pinturas</h2>
            <p className="faint" style={{ marginTop: 0 }}>Así se ve la plantilla de cada auto (arriba, los dos costados, trompa, cola y alerón). El juego la proyecta sobre el auto.</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
              {shots.map(([id, label]) => (
                <figure key={id} style={{ margin: 0 }}>
                  <img src={`/paquete-simulador/cmsf1-pack/skins/${id}/atlas.png`} alt={`Pintura de ${label}`} loading="lazy" style={{ width: '100%', borderRadius: 8 }} />
                  <figcaption className="faint" style={{ fontSize: '0.8rem' }}>{label}</figcaption>
                </figure>
              ))}
            </div>
            <h2 className="h3">Créditos</h2>
            <p style={{ fontSize: '0.9rem' }}>Libre Corsa es software libre (licencia AGPL-3.0) creado por Alp Yalay y su comunidad: <a href="https://github.com/librecorsa/librecorsa" target="_blank" rel="noreferrer">código fuente</a>. El paquete CMS F1 usa el LC26 Prototype con permiso del creador. Las pinturas de CM'S F1 se comparten con licencia CC BY 4.0.</p>
          </section>
        </div>
      </div>
    </>
  );
}
