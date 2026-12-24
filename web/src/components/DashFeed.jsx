import { useMemo, useState } from 'react';

// Eventos con repetición (en el minuto a minuto aparece ▶ para verlos)
export const REPLAYABLE = new Set(['overtake', 'crash', 'collision', 'spin', 'error', 'lockup', 'pit', 'penalty', 'limits', 'sc', 'vsc', 'restart', 'red', 'green', 'fastest', 'finish', 'start', 'dnf', 'blue', 'pit_wait', 'investigation', 'reaction']);

/** Categorías del minuto a minuto (por tipo de evento del motor). */
export const FEED_CATS = [
  ['all', 'Todo', null],
  ['ot', 'Adelantamientos', ['overtake']],
  ['pit', 'Boxes', ['pit', 'pit_wait']],
  ['inc', 'Incidentes', ['crash', 'collision', 'spin', 'error', 'lockup', 'dnf', 'incident']],
  ['pen', 'Sanciones', ['penalty', 'limits', 'investigation']],
  ['flag', 'Banderas', ['sc', 'vsc', 'sc_end', 'vsc_end', 'restart', 'red', 'green', 'drs', 'blue', 'finish', 'start', 'session', 'weather', 'fastest']],
  ['radio', 'Radios', ['radio']],
];

/**
 * Minuto a minuto adentro del dashboard: todos los eventos hasta el momento que se está viendo, del más nuevo al más
 * viejo, numerados con la vuelta de la carrera (la del líder) y el reloj. Se filtra por tipo y se pueden resaltar
 * los equipos que sigue el usuario.
 */
export default function DashFeed({ events, t, lapAt, mmss, highlight, info, onReplay }) {
  const [cat, setCat] = useState('all');
  const kinds = FEED_CATS.find(([k]) => k === cat)?.[2];
  const list = useMemo(() => events.filter((e) => t >= 0 && e.t <= t && (!kinds || kinds.includes(e.kind))).slice().reverse(),
    [events, t < 0 ? -1 : Math.floor(t / 1000), cat]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = useMemo(() => Object.fromEntries(FEED_CATS.map(([k, , ks]) => [k, ks ? events.filter((e) => t >= 0 && e.t <= t && ks.includes(e.kind)).length : null])),
    [events, t < 0 ? -1 : Math.floor(t / 5000)]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="dfeed">
      <div className="dfeed-cats" role="group" aria-label="Qué mostrar en el minuto a minuto">
        {FEED_CATS.map(([k, label]) => (
          <button key={k} type="button" className={'chip' + (cat === k ? ' on' : '')} aria-pressed={cat === k} onClick={() => setCat(k)}>
            {label}{counts[k] ? <small> {counts[k]}</small> : null}
          </button>
        ))}
      </div>
      <ol className="feed dfeed-list">
        {list.map((e) => (
          <li key={e.seq} className={'k-' + e.kind + (e.drivers?.some((id) => highlight?.has(info[id]?.team_id)) ? ' hl' : '')}>
            <span className="lap"><b>V{lapAt(e.t)}</b><small>{mmss(e.t)}</small></span>
            <span>{e.radio ? <><b>📻 {e.radio}:</b> <q>{e.text}</q></> : e.text}</span>
            {onReplay && REPLAYABLE.has(e.kind) && <button type="button" className="feed-replay" onClick={() => onReplay(e)} aria-label={`Ver la repetición: ${e.text}`} title="Ver la repetición">▶</button>}
          </li>
        ))}
        {!list.length && <li><span /><span className="muted">{t < 0 ? 'Arranca con la sesión.' : 'Nada por acá todavía.'}</span></li>}
      </ol>
    </div>
  );
}

/**
 * Resumen de la carrera hasta el momento: sanciones, paradas en boxes, abandonos y banderas, cada uno en su lista.
 * Es lo que antes había que ir a buscar a la transmisión.
 */
export function RaceSummary({ events, t, lapAt, mmss, info }) {
  const shown = events.filter((e) => t >= 0 && e.t <= t);
  const pick = (kinds) => shown.filter((e) => kinds.includes(e.kind)).slice().reverse();
  const groups = [
    ['Sanciones', pick(['penalty']), 'Sin sanciones.'],
    ['Paradas en boxes', pick(['pit']), 'Todavía nadie paró.'],
    ['Abandonos', pick(['dnf', 'crash']), 'Sin abandonos.'],
    ['Banderas y Safety Car', pick(['sc', 'vsc', 'sc_end', 'vsc_end', 'restart', 'red', 'green']), 'Bandera verde toda la carrera.'],
    ['Límites de pista', pick(['limits']), 'Sin avisos.'],
  ];
  const fastest = shown.filter((e) => e.kind === 'fastest').at(-1);
  return (
    <div className="rsum">
      {fastest && <p className="rsum-fast">⏱️ {fastest.text}</p>}
      {groups.map(([title, list, empty]) => (
        <section key={title}>
          <h3 className="h4">{title} <small className="faint">{list.length || ''}</small></h3>
          <ol className="feed dfeed-list">
            {list.map((e) => (
              <li key={e.seq} className={'k-' + e.kind} style={{ '--team': info[e.drivers?.[0]]?.color }}>
                <span className="lap"><b>V{lapAt(e.t)}</b><small>{mmss(e.t)}</small></span><span>{e.text}</span>
              </li>
            ))}
            {!list.length && <li><span /><span className="muted">{empty}</span></li>}
          </ol>
        </section>
      ))}
    </div>
  );
}
