import { useMemo, useState } from 'react';
import { useBase, teamIn } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { fmtMs } from '../lib/sim';
import { Loading } from '../components/ui';
import { useAuth } from '../lib/auth';
import SIM from '../lib/simTracks.json';
import SimGame from '../components/SimGame';
import SimRecords, { useSimBoard } from '../components/SimRecords';

// «aparte»: las que armamos nosotros y ya tienen una versión mejor, hecha por un modder con permiso
const CIRCUITOS = SIM.circuitos.filter((c) => !c.aparte), APARTE = SIM.circuitos.filter((c) => c.aparte), PILOTOS = SIM.pilotos;

/** La versión simple, vista desde arriba: elegís circuito, piloto y vueltas, y corrés contra los pilotos de la liga. */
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

const JUEGO = '/simulador-juego/play';
const VRC = 'mod:cmsf1.vrc-2026/formula-1-2026';
const AUTOS = { liga: 'lc26', vrc: VRC, tc: 'mod:cmsf1.mustang-tc/ford-mustang-tc', f2002: 'mod:cmsf1.ferrari-f2002/ferrari-f2002', mp44: 'mod:cmsf1.mclaren-mp4-4/mclaren-mp4-4' };
const NOTA_AUTO = {
  tc: 'De ACTC eSports, con 23 decoraciones de la temporada 2026: se eligen en el menú del juego. La primera vez baja unos 17 MB.',
  f2002: 'V10 de 2002, sin batería ni DRS. La primera vez baja unos 8 MB.',
  mp44: 'El de Senna y Prost de 1988, V6 turbo. La primera vez baja unos 8 MB.',
};
// Decoración de cada equipo de la liga en el auto de VRC (carpetas de mods/cmsf1.vrc-2026)
const DECO = { 'Cheto Legacy': 'cheto', 'Inferno Diablo': 'inferno', 'Speed Pasión': 'speed', 'Redonditos F1 Team': 'redonditos', 'Turbo Tech': 'turbo', 'Brembo Motors': 'brembo', 'RB Boca': 'rbboca', 'La Banda de Los Cuervos': 'cuervos', 'Micho Speed': 'micho', 'Careta Speed': 'careta' };
/** El juego guarda la decoración de cada auto en el navegador (misma dirección): la dejamos elegida antes de abrirlo */
const ponerDeco = (deco) => {
  try {
    const k = 'librecorsa.carSkins', v = JSON.parse(localStorage.getItem(k) ?? '{}');
    localStorage.setItem(k, JSON.stringify({ ...v, [VRC]: `mod:cmsf1.vrc-2026/liga_${deco}` }));
  } catch { /* sin guardado: se elige en el juego */ }
};
const slugDe = (c) => ({ montreal: 'gilles-villeneuve', 'jeddah-corniche': 'jeddah', barcelona: 'barcelona-catalunya', 'oscar-y-juan-galvez': 'autodromo-oscar-y-juan-galvez' })[c?.slug] ?? c?.slug;

/**
 * El simulador 3D es una versión propia de LibreCorsa (AGPL-3.0) con los circuitos, equipos y pilotos de la liga: se arma con
 * simulador/ y queda en public/simulador-juego. Se abre como página completa (necesita su propio aislamiento para la física).
 */
export default function Simulator() {
  const base = useBase();
  const { me } = useAuth();
  const b = base.data;
  const mio = b && me?.driver_id ? b.driver[me.driver_id]?.name : null;
  const [piloto, setPiloto] = useState(() => { try { return localStorage.getItem('cmsf1-sim-piloto') ?? ''; } catch { return ''; } });
  const [auto, setAuto] = useState(() => { try { return localStorage.getItem('cmsf1-sim-auto') ?? 'liga'; } catch { return 'liga'; } });
  const [simple, setSimple] = useState(false);
  const board = useSimBoard();
  const record = (id) => board.data?.find((r) => r.board === id && r.pos === 1 && r.car === 'lc26' && !r.wet);
  const sid = b?.current?.id;
  const prox = useQuery(sid ? `sim:prox:${sid}` : null, () => supabase.from('races').select('circuit_id').eq('season_id', sid).gt('starts_at', new Date().toISOString()).order('starts_at').limit(1).then(must), [sid]);
  const proximo = slugDe(b?.circuit?.[prox.data?.[0]?.circuit_id]);
  const elegido = piloto || PILOTOS.find((p) => p.nombre === mio)?.livery || PILOTOS[0].livery;
  const ir = (c) => `${JUEGO}?track=${c.id}&livery=${elegido}&car=${encodeURIComponent(AUTOS[auto] ?? AUTOS.liga)}`;
  const lista = [...CIRCUITOS].sort((x, y) => (y.slug === proximo) - (x.slug === proximo));
  const equipos = [...new Set(PILOTOS.map((p) => p.equipo))];
  const [deco, setDeco] = useState(() => { try { return localStorage.getItem('cmsf1-sim-deco') ?? ''; } catch { return ''; } });
  const decoElegida = deco || DECO[PILOTOS.find((p) => p.livery === elegido)?.equipo] || 'juego';
  const elegirDeco = (v) => { setDeco(v); try { localStorage.setItem('cmsf1-sim-deco', v); } catch { /* sin guardado */ } };
  const alAbrir = () => { if (auto === 'vrc' && decoElegida !== 'juego') ponerDeco(decoElegida); };
  const elegirAuto = (v) => { setAuto(v); try { localStorage.setItem('cmsf1-sim-auto', v); } catch { /* sin guardado */ } };
  const elegir = (v) => { setPiloto(v); try { localStorage.setItem('cmsf1-sim-piloto', v); } catch { /* sin guardado */ } };
  const tarjeta = (c) => (
    <li key={c.id}>
      <a className={`panel sim-card${c.slug === proximo ? ' prox' : ''}`} href={ir(c)} onClick={alAbrir} onAuxClick={alAbrir}>
        <svg viewBox="0 0 100 100" aria-hidden="true"><path d={c.d} /></svg>
        <span><b>{c.nombre}</b><small>{c.pais} · {c.km.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} km · {c.curvas} curvas</small>{record(c.id) && <small>🏆 {fmtMs(record(c.id).ms)} · {record(c.id).who}</small>}{c.slug === proximo && <small className="sim-prox">Próxima carrera</small>}</span>
      </a>
    </li>
  );
  return (
    <>
      <header className="page-head wrap">
        <p className="kicker">Simulador</p>
        <h1 className="display h1">CM'S F1 Simulador</h1>
        <p className="lede">Manejá los autos de la liga en 3D, en los {CIRCUITOS.length} circuitos del campeonato: solo, contra la IA o en una sala con otros pilotos.</p>
      </header>
      <div className="wrap section" style={{ paddingTop: 16 }}>
        <div className="field" style={{ maxWidth: 360 }}>
          <label htmlFor="simm">Modelo de auto</label>
          <select id="simm" value={auto} onChange={(e) => elegirAuto(e.target.value)}>
            <option value="liga">Autos de la liga</option>
            <option value="vrc">Fórmula 1 2026 (VRC Modding Team)</option>
            <option value="tc">Ford Mustang TC 2026</option>
            <option value="f2002">Ferrari F2002</option>
            <option value="mp44">McLaren MP4/4 (1988)</option>
          </select>
          {auto === 'vrc' && <small className="faint">La primera vez baja unos 25 MB.</small>}
          {NOTA_AUTO[auto] && <small className="faint">{NOTA_AUTO[auto]}</small>}
        </div>
        {auto === 'vrc' && (
          <div className="field" style={{ maxWidth: 360 }}>
            <label htmlFor="simd">Decoración</label>
            <select id="simd" value={decoElegida} onChange={(e) => elegirDeco(e.target.value)}>
              <optgroup label="Equipos de la liga">{Object.entries(DECO).map(([t, d]) => <option key={d} value={d}>{t}</option>)}</optgroup>
              <option value="juego">Elegirla en el juego (Alpine, Ferrari, McLaren…)</option>
            </select>
          </div>
        )}
        <div className="field" style={{ maxWidth: 360, display: auto in AUTOS && auto !== 'liga' ? 'none' : undefined }}>
          <label htmlFor="simp">Tu piloto</label>
          <select id="simp" value={elegido} onChange={(e) => elegir(e.target.value)}>
            {equipos.map((t) => <optgroup key={t} label={t}>{PILOTOS.filter((p) => p.equipo === t).map((p) => <option key={p.livery} value={p.livery}>{p.nombre}</option>)}</optgroup>)}
          </select>
        </div>
        <h2 className="h2" style={{ margin: '24px 0 12px' }}>Elegí el circuito</h2>
        <ul className="sim-grid">
          {lista.map(tarjeta)}
        </ul>
        {APARTE.length > 0 && (
          <details style={{ marginTop: 20 }}>
            <summary><b>Versiones anteriores</b> ({APARTE.length}): las que armamos nosotros, más livianas</summary>
            <ul className="sim-grid" style={{ marginTop: 12 }}>{APARTE.map(tarjeta)}</ul>
          </details>
        )}
        <SimRecords board={board} circuitos={SIM.circuitos} proximo={lista[0]?.id} />
        <div className="grid two" style={{ marginTop: 32 }}>
          <section className="panel pad">
            <h2 className="h3" style={{ marginTop: 0 }}>Cómo se maneja</h2>
            <ul>
              <li><b>Teclado:</b> W acelera, S frena, A y D doblan. C cambia la cámara y Esc abre el menú.</li>
              <li><b>Volante o joystick:</b> conectalo y configuralo en Ajustes. En Chrome o Edge los volantes compatibles tienen fuerza (force feedback).</li>
              <li><b>Celular:</b> aparecen los controles en pantalla. Ponelo acostado.</li>
              <li>Las ayudas (tracción, ABS, línea de carrera), el setup, el clima y las gomas se eligen en el menú del juego.</li>
              <li>Para correr con otros: Multijugador, crear sala y pasar el código.</li>
            </ul>
            <p className="faint">La primera vez descarga unos 25 MB, y hasta 45 MB más en los circuitos más detallados (los que hicieron otros autores). Necesita aceleración gráfica: si va lento, bajá la calidad en Ajustes.</p>
          </section>
          <section className="panel pad">
            <h2 className="h3" style={{ marginTop: 0 }}>De dónde sale</h2>
            <p>Es una versión modificada de <a href="https://librecorsa.org" target="_blank" rel="noreferrer">LibreCorsa</a>, el simulador de código abierto de Alp Yalay (KhazP). La física, las cámaras y la IA son las originales; con las ayudas al máximo se suma un control de estabilidad nuestro, y manejando solo la batería queda siempre al 100 %. Los circuitos, equipos y pilotos son de la liga. No es un producto oficial de LibreCorsa.</p>
            <p>Licencia AGPL-3.0: <a href="https://github.com/tycdiablo/cmsf1/tree/revision-opus/simulador" target="_blank" rel="noreferrer">código de esta versión</a> · <a href="/simulador-juego/about">créditos y licencias</a>. Trazados y edificios: © colaboradores de OpenStreetMap. Con permiso de sus autores: callejero de Buenos Aires, de CTF9000; Autódromo Gálvez, de Jotracks; Spa, de Kunos Simulazioni; Monza y Silverstone, de Pyyer sobre las pistas de Kunos; Suzuka, de Pyyer sobre la de Reboot Team; Interlagos, de Pyyer sobre la de Reiza Studios; Mónaco, Bakú, Jeddah, Las Vegas, Hermanos Rodríguez, Gilles Villeneuve, Sepang y Marina Bay, de Pyyer; Sakhir y Austin, de Fenryr; Istanbul Park, de EuroRacers; Mar del Plata 2013, de Facundo Galella; y Termas de Río Hondo, de Hannii22. El Fórmula 1 2026 y el sonido de los autos de la liga son de VRC Modding Team; el Ford Mustang TC, de ACTC eSports (APVS Labs); el McLaren MP4/4, de MAK-Corp; la Ferrari F2002, de un modder de Assetto Corsa. Todos con permiso.</p>
            <p className="faint">Lo que hagas acá no cambia nada del campeonato.</p>
          </section>
        </div>
        <h2 className="h2" style={{ marginTop: 32 }}>Versión simple</h2>
        <p className="muted">Para computadoras o celulares que no pueden con el 3D: una carrera rápida vista desde arriba.</p>
        {simple ? <Play /> : <button type="button" className="btn ghost" onClick={() => setSimple(true)}>Abrir la versión simple</button>}
      </div>
    </>
  );
}
