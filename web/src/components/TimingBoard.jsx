import { useMemo } from 'react';
import { rainLevel, trackWetness } from '../lib/weather';
import { TYRE, fmtMs } from '../lib/sim';
import { sectorClass } from '../lib/telemetry';
import { Name } from './ui';
import { usePosChanges, PosArrow } from '../lib/posChanges';

const FLAG = {
  verde: ['Pista libre', 'green'], sc: ['Safety Car', 'yellow'], vsc: ['Virtual Safety Car', 'yellow'],
  sc_end: ['SC: se va en esta vuelta', 'yellow'], vsc_end: ['VSC: termina en esta vuelta', 'yellow'], restart: ['Relanzada: manda el líder', 'yellow'],
  red: ['Bandera roja', 'red'], finish: ['Bandera a cuadros', 'chequered'],
};
const STATUS = { out: 'OUT', in: 'IN', crash: 'STOP', stopped: 'STOP', dnf: 'RET', fin: 'FIN' };
const s3 = (ms) => (ms == null || !Number.isFinite(ms) ? '—' : (ms / 1000).toFixed(3));
const gapTxt = (ms) => (ms == null ? '' : ms === 0 ? '' : `+${(ms / 1000).toFixed(3)}`);
const code = (name) => { const w = (name ?? '').trim().split(/\s+/); return (w[w.length - 1] ?? '').slice(0, 3).toUpperCase(); };

/** Estado de pista: el último aviso de bandera publicado hasta t. */
export function trackStatus(events, t) {
  let st = 'verde';
  for (const e of events) {
    if (e.t > t) continue; // los avisos vienen por orden de publicación, no siempre por hora
    if (['sc', 'vsc', 'red', 'sc_end', 'vsc_end', 'restart'].includes(e.kind)) st = e.kind;
    else if (e.kind === 'green' || (e.kind === 'session' && /arranca/i.test(e.text))) st = 'verde';
    else if (e.kind === 'finish') st = 'finish';
  }
  return st;
}

/** Franja de arriba: estado de pista, vuelta / reloj, clima. Lo que se ve en un live timing. */
export function StatusStrip({ events, weather, t, isRace, lap, total, clock, outlook = null }) {
  const st = trackStatus(events, t);
  const [label, cls] = FLAG[st] ?? FLAG.verde;
  const w = isRace ? weather.filter((x) => x.lap <= Math.max(1, lap)).at(-1) ?? weather[0] : weather.at(-1);
  return (
    <div className="lt-strip" role="group" aria-label="Estado de la sesión">
      <div className={'lt-card lt-flag ' + cls}><small>Pista</small><b>{label}</b></div>
      <div className="lt-card"><small>{isRace ? 'Vuelta' : 'Tiempo'}</small><b className="mono">{isRace ? `${Math.max(0, Math.min(lap, total))}/${total}` : clock}</b></div>
      {w && (
        <>
          <div className="lt-card"><small>Aire</small><b>{w.air_c}°</b></div>
          <div className="lt-card"><small>Asfalto</small><b>{w.track_c}°</b></div>
          <div className="lt-card"><small>Humedad</small><b>{w.humidity}%</b></div>
          <div className="lt-card"><small>Viento</small><b>{w.wind_kmh} km/h <span className="wind" style={{ transform: `rotate(${w.wind_dir}deg)` }} aria-hidden="true">↑</span></b></div>
          <div className="lt-card">{/* si el radar ya ve lluvia en camino, eso manda (la probabilidad es una estimación con lo que se ve ahora) */}
            <small>{w.rain > 0 ? 'Lluvia' : outlook?.soon ? 'Radar' : w.wet > 0.1 ? 'Pista' : 'Prob. lluvia'}</small>
            <b>{w.rain > 0 ? `${rainLevel(w.rain).icon} ${rainLevel(w.rain).label}` : outlook?.soon ? `🌧 en ~${outlook.soon.in_min} min${outlook.soon.in_laps ? ` (${outlook.soon.in_laps} v)` : ''}` : w.wet > 0.1 ? trackWetness(w.wet) : `${w.rain_prob ?? 0}%`}</b></div>
        </>
      )}
    </div>
  );
}

/**
 * Tabla de tiempos completa (estilo live timing):
 * posición, piloto, estado, neumático (compuesto, vueltas y stints), vueltas, última y mejor vuelta,
 * diferencia y intervalo, sectores 1-2-3 con colores, paradas.
 */
export default function TimingBoard({ order, info, laps, sec, t, isRace, cars, pitting, picked, onPick, liveLaps, liveTyres, liveInt, timing, sess }) {
  const rows = useMemo(() => {
    if (t < 0) return [];
    // Mejor vuelta y mejores sectores de la sesión hasta t (no "del futuro")
    let sessBest = Infinity;
    const sessSec = [Infinity, Infinity, Infinity];
    const per = new Map();
    for (const id of order) per.set(id, []);
    for (const r of laps.values()) if (r.total_ms <= t && per.has(r.driver_id)) per.get(r.driver_id).push(r);
    const secOf = new Map();
    for (const [id, list] of sec?.byDriver ?? []) for (const x of list) if (x.total_ms <= t && x.secs) secOf.set(`${id}:${x.lap}:${x.total_ms}`, x.secs);
    for (const [, list] of per) for (const r of list) {
      if (r.lap_ms && !r.deleted && r.status !== 'dnf' && r.lap_ms < sessBest) sessBest = r.lap_ms;
      const s = secOf.get(`${r.driver_id}:${r.lap}:${r.total_ms}`);
      if (s && !r.deleted) s.forEach((v, i) => { if (v < sessSec[i]) sessSec[i] = v; });
    }
    let top = null;
    return order.map((id, i) => {
      const list = (per.get(id) ?? []).sort((a, b) => a.total_ms - b.total_ms);
      const valid = list.filter((r) => r.lap_ms && !r.deleted && r.status !== 'dnf');
      const last = list.at(-1);
      const best = valid.reduce((m, r) => Math.min(m, r.lap_ms), Infinity);
      const prevBest = valid.slice(0, -1).reduce((m, r) => Math.min(m, r.lap_ms), Infinity);
      const lastSecs = last ? secOf.get(`${id}:${last.lap}:${last.total_ms}`) : null;
      const pbAll = [0, 1, 2].map((k) => valid.reduce((m, r) => Math.min(m, secOf.get(`${id}:${r.lap}:${r.total_ms}`)?.[k] ?? Infinity), Infinity));
      const pbSec = [0, 1, 2].map((k) => valid.slice(0, -1).reduce((m, r) => Math.min(m, secOf.get(`${id}:${r.lap}:${r.total_ms}`)?.[k] ?? Infinity), Infinity));
      // Stints: cada cambio de compuesto o parada abre uno nuevo
      const stints = [];
      for (const r of list) {
        const prev = stints.at(-1);
        if (!prev || prev.tyre !== r.tyre || (r.pits ?? 0) !== prev.pits) stints.push({ tyre: r.tyre, pits: r.pits ?? 0, laps: 1 });
        else prev.laps += 1;
      }
      // Clasificación: el tiempo que vale es el de su tanda (Q1, Q2 o Q3)
      const shownBest = sess ? sess.get(id)?.best ?? Infinity : best;
      if (i === 0) top = Number.isFinite(best) ? best : null;
      const car = cars.find((c) => c.id === id);
      const leadCar = cars.find((c) => c.id === order[0]), prevCar = i > 0 ? cars.find((c) => c.id === order[i - 1]) : null;
      const dnf = last?.status === 'dnf' || car?.kind === 'dnf';
      const status = dnf ? 'RET' : pitting.has(id) ? 'PIT' : STATUS[car?.kind] ?? (isRace ? '' : car ? '' : 'BOX');
      return {
        id, pos: i + 1, last, best: shownBest, lastSecs, stints, status, dnf, pbAll, sessSec,
        lastCls: last?.lap_ms && !last.deleted ? (last.lap_ms <= sessBest ? 'purple' : last.lap_ms < prevBest ? 'green' : '') : last?.deleted ? 'deleted' : '',
        bestCls: Number.isFinite(shownBest) && shownBest === sessBest ? 'purple' : '',
        secCls: lastSecs ? lastSecs.map((v, k) => (last.deleted ? '' : sectorClass(v, sessSec[k], pbSec[k]) || 'yellow')) : [],
        // En vivo: diferencias de cronometraje por líneas (como en la F1); si no, las de la última vuelta
        gap: isRace ? (dnf ? null : timing?.get(id)?.gapMs ?? last?.gap_ms ?? null) : sess ? sess.get(id)?.gapMs ?? null : Number.isFinite(best) && top != null ? best - top : null,
        int: isRace ? (dnf ? null : (timing?.get(id)?.intMs ?? liveInt?.[id] ?? last?.int_ms ?? null)) : null,
        // Doblados: vueltas de diferencia con el líder y con el auto de adelante (por lo que recorrió cada uno)
        downLead: isRace && !dnf && timing?.get(id) ? timing.get(id).lapsDown ?? 0 : isRace && !dnf && car && leadCar ? Math.max(0, Math.floor(leadCar.laps - car.laps)) : 0,
        downPrev: isRace && !dnf && timing?.get(id) ? timing.get(id).lapsDownInt ?? 0 : isRace && !dnf && car && prevCar ? Math.max(0, Math.floor(prevCar.laps - car.laps)) : 0,
        count: valid.length,
      };
    });
  }, [order, laps, sec, t < 0 ? -1 : Math.floor(t / 1000), isRace, cars, pitting, liveInt, timing, sess]);

  const moves = usePosChanges(rows.filter((r) => !r.dnf).map((r) => r.id));
  if (t < 0) return <p className="muted">La tabla arranca con la sesión.</p>;
  return (
    <div className="lt-wrap">
      <table className="lt-table">
        <thead>
          <tr>
            <th scope="col">P</th><th scope="col">Piloto</th><th scope="col" className="lt-hide-s">Estado</th><th scope="col">Neum.</th>
            <th scope="col" className="lt-hide-s">{isRace ? 'Vuelta' : 'Vtas'}</th>
            <th scope="col">Última</th><th scope="col" className="lt-hide-s">Mejor</th>
            <th scope="col">{isRace ? 'Dif.' : 'Dif. 1°'}</th>{isRace && <th scope="col" className="lt-hide-s">Int.</th>}
            <th scope="col" className="lt-hide-m">S1</th><th scope="col" className="lt-hide-m">S2</th><th scope="col" className="lt-hide-m">S3</th>
            <th scope="col" className="lt-hide-s">Paradas</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const d = info[r.id];
            // Neumático puesto ahora (motor en vivo); si no, el de la última vuelta publicada
            const st = liveTyres?.[r.id] && liveTyres[r.id] !== r.stints.at(-1)?.tyre ? { tyre: liveTyres[r.id], laps: 0 } : r.stints.at(-1);
            return (
              <tr key={r.id} className={(picked === r.id ? 'picked ' : '') + (r.dnf ? 'out' : '')} style={{ '--team': d?.color }} tabIndex={0}
                onClick={() => onPick(r.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(r.id); } }}>
                <td className="lt-pos">{r.dnf ? '—' : r.pos}<PosArrow dir={moves[r.id]} /></td>
                <td><span className="lt-drv"><span className="lt-bar" /><b className="lt-code">{code(d?.name)}</b><span className="lt-name"><Name name={d?.name} /></span></span></td>
                <td className="lt-hide-s">{r.status && <span className={'lt-st ' + r.status.toLowerCase()}>{r.status}</span>}</td>
                <td><span className="lt-tyre">
                  {st?.tyre ? <span className="ty" style={{ borderColor: TYRE[st.tyre]?.color }} title={TYRE[st.tyre]?.name}>{TYRE[st.tyre]?.short}</span> : '—'}
                  {r.last && st === r.stints.at(-1) && <small>{r.last.tyre_age ?? st?.laps}v</small>}
                  {r.stints.length > 1 && <span className="lt-stints" aria-label="Stints anteriores">{r.stints.slice(0, -1).map((x, k) => <i key={k} style={{ background: TYRE[x.tyre]?.color }} title={`${TYRE[x.tyre]?.name}: ${x.laps} v`} />)}</span>}
                </span></td>
                <td className="lt-hide-s mono">{isRace ? r.last?.lap ?? 0 : r.count}</td>
                <td className={'mono lt-time ' + r.lastCls}>{r.last?.lap_ms ? fmtMs(r.last.lap_ms) : '—'}</td>
                <td className={'mono lt-time lt-hide-s ' + r.bestCls}>{Number.isFinite(r.best) ? fmtMs(r.best) : '—'}</td>
                <td className="mono">{r.pos === 1 && !r.dnf ? (isRace ? 'Líder' : '') : r.downLead > 0 ? `+${r.downLead} V` : gapTxt(r.gap)}</td>
                {isRace && <td className="mono lt-hide-s">{r.pos === 1 ? '' : r.downPrev > 0 ? `+${r.downPrev} V` : gapTxt(r.int)}</td>}
                {liveCells(r, liveLaps?.[r.id]) ?? [0, 1, 2].map((k) => <td key={k} className={'mono lt-sec lt-hide-m ' + (r.secCls[k] ?? '')}>{s3(r.lastSecs?.[k])}</td>)}
                <td className="lt-hide-s mono">{r.last?.pits ?? 0}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="faint map-note"><i className="lg purple" /> mejor de la sesión · <i className="lg green" /> mejor propio · <i className="lg yellow" /> más lento. Con el piloto en vuelta lanzada, el sector que está corriendo muestra en vivo cuánto gana o pierde contra su mejor sector. Tocá un piloto para ver su telemetría.</p>
    </div>
  );
}

/**
 * Sectores de la vuelta en curso, en tiempo real: los cerrados con su color y el que está corriendo con el delta
 * contra el mejor sector propio (verde/violeta si va mejorando, amarillo si va perdiendo). Vueltas de salida y
 * de entrada no se comparan.
 */
function liveCells(r, live) {
  if (!live || ['in', 'out', 'cool'].includes(live.kind)) return null;
  return [0, 1, 2].map((k) => {
    const v = live.done[k];
    if (v != null) return <td key={k} className={'mono lt-sec lt-hide-m ' + (sectorClass(v, r.sessSec[k], r.pbAll[k]) || 'yellow')}>{s3(v)}</td>;
    if (k === live.cur && live.proj != null) {
      const pb = r.pbAll[k];
      if (!Number.isFinite(pb)) return <td key={k} className="mono lt-sec lt-hide-m lt-live">{(live.elapsed / 1000).toFixed(1)}</td>;
      const d = (live.proj - pb) * live.frac;
      const cls = d < 0 ? (live.proj < r.sessSec[k] ? 'purple' : 'green') : 'yellow';
      return <td key={k} className={'mono lt-sec lt-hide-m lt-live ' + cls} title="Delta en vivo contra su mejor sector">{d < 0 ? '−' : '+'}{(Math.abs(d) / 1000).toFixed(2)}</td>;
    }
    return <td key={k} className="mono lt-sec lt-hide-m faint">·</td>;
  });
}

/** Dirección de carrera (banderas, sanciones, límites) y radios por separado, como en el live timing. */
export function RaceControl({ events, t, mmss }) {
  const shown = events.filter((e) => e.t <= t);
  const rc = shown.filter((e) => ['sc', 'vsc', 'sc_end', 'vsc_end', 'restart', 'red', 'green', 'drs', 'penalty', 'limits', 'session', 'finish', 'start', 'weather'].includes(e.kind)).reverse().slice(0, 40);
  const radios = shown.filter((e) => e.kind === 'radio').reverse().slice(0, 30);
  return (
    <div className="lt-rc">
      <section aria-labelledby="rc-h">
        <h3 id="rc-h" className="h3">Dirección de carrera</h3>
        <ol className="feed dash-feed">
          {rc.map((e) => <li key={e.seq} className={'k-' + e.kind}><span className="lap">{mmss(e.t)}</span><span>{e.text}</span></li>)}
          {!rc.length && <li><span /><span className="muted">Sin mensajes.</span></li>}
        </ol>
      </section>
      <section aria-labelledby="rad-h">
        <h3 id="rad-h" className="h3">Radios</h3>
        <ol className="feed dash-feed">
          {radios.map((e) => <li key={e.seq} className="k-radio"><span className="lap">{mmss(e.t)}</span><span>{e.radio ? <b>{e.radio}: </b> : null}{e.text}</span></li>)}
          {!radios.length && <li><span /><span className="muted">Sin radios todavía.</span></li>}
        </ol>
      </section>
    </div>
  );
}
