import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useQuery, must } from '../lib/useQuery';
import { fmtDateTime } from '../lib/format';
import { Loading, ErrorBox, PageHead, Empty } from '../components/ui';
import * as current from '../sim/engine';
import * as live from '../sim/live';
import * as v1 from '../sim/engine-v1';
import * as v2 from '../sim/engine-v2';
import * as v3 from '../sim/engine-v3';
import * as v4 from '../sim/engine-v4';
import * as v5 from '../sim/engine-v5';
import * as v6 from '../sim/engine-v6';
import * as v7 from '../sim/engine-v7';

// Cada carrera se verifica con la versión del motor con la que se simuló.
const ENGINE_VERSION = current.ENGINE_VERSION;

// Motor en tiempo real (v9): la carrera se recalcula con la semilla + el registro de órdenes de los jefes,
// que se publica al terminar dentro de las entradas. El hash previo a la largada no incluye ese registro.
function withoutDecisions(input) { const { decisions, ...rest } = input; return rest; }
const liveEngine = {
  ENGINE_VERSION: live.ENGINE_VERSION,
  commitHash: (seed, input) => live.commitHash(seed, withoutDecisions(input)),
  outputHash: live.outputHash,
  simulate: (input, seed) => live.replay(withoutDecisions(input), seed, input.decisions ?? []),
};
const ENGINES = { [v1.ENGINE_VERSION]: v1, [v2.ENGINE_VERSION]: v2, [v3.ENGINE_VERSION]: v3, [v4.ENGINE_VERSION]: v4, [v5.ENGINE_VERSION]: v5, [v6.ENGINE_VERSION]: v6, [v7.ENGINE_VERSION]: v7, [current.ENGINE_VERSION]: current, [live.ENGINE_VERSION]: liveEngine };

const STATUS = { programada: 'Programada', en_vivo: 'En vivo', terminada: 'Terminada', anulada: 'Anulada' };

function Check({ ok, title, children }) {
  return (
    <li className={'check-row ' + (ok === null ? 'wait' : ok ? 'ok' : 'bad')}>
      <span className="mark" aria-hidden="true">{ok === null ? '…' : ok ? '✓' : '✗'}</span>
      <div><strong>{title}</strong>{children && <div className="muted" style={{ fontSize: '0.9rem' }}>{children}</div>}</div>
      <span className="sr-only">{ok === null ? 'comprobando' : ok ? 'coincide' : 'no coincide'}</span>
    </li>
  );
}

function SimCheck({ sim }) {
  const [res, setRes] = useState(null);
  useEffect(() => {
    if (!sim.seed) return;
    let alive = true;
    (async () => {
      const r = {};
      try {
        const eng = ENGINES[sim.engine_version];
        if (!eng) throw new Error(`Esta página no tiene el motor ${sim.engine_version}.`);
        const { simulate, commitHash, outputHash } = eng;
        r.hashIn = (await commitHash(sim.seed, sim.input)) === sim.input_hash;
        const t0 = performance.now();
        const out = simulate(sim.input, sim.seed);
        r.ms = Math.round(performance.now() - t0);
        r.hashOut = (await outputHash(out)) === sim.output_hash;
        if (sim.status !== 'anulada') {
          const { data: feed } = await supabase.rpc('live_feed', { p_sim: sim.id, p_after_lap: 0, p_after_seq: -1 });
          // Las vueltas transmitidas en vivo se calculan por tramos: una orden de ritmo/ERS que llega
          // a mitad de sector se redondea al tramo en vivo y en el replay se aplica en su instante
          // exacto; eso puede mover unos pocos ms el sector de esa vuelta (y el total acumulado).
          // El hash del resultado (control de arriba) no depende de eso: sigue siendo exacto.
          const byKey = new Map(out.laps.map((x) => [`${x.lap}:${x.driver_id}`, x]));
          let exact = 0, tol = 0, bad = 0, maxDiff = 0;
          for (const x of feed.laps) {
            const y = byKey.get(`${x.lap}:${x.driver_id}`);
            if (!y || y.status !== x.status) { bad++; continue; }
            const d = Math.abs((y.total_ms || 0) - (x.total_ms || 0));
            maxDiff = Math.max(maxDiff, d);
            if (d === 0 && y.lap_ms === x.lap_ms) exact++;
            else if (d <= 25 && Math.abs((y.lap_ms || 0) - (x.lap_ms || 0)) <= 25) tol++;
            else bad++;
          }
          r.laps = bad === 0 && feed.laps.length === out.laps.length;
          r.lapCount = feed.laps.length;
          r.lapDetail = { exact, tol, bad, maxDiff };
          const raceLike = sim.session === 'carrera' || sim.session === 'sprint';
          const { data: official } = raceLike
            ? await supabase.from('race_results').select('driver_id, position, status').eq('race_id', sim.race_id).eq('session', sim.session)
            : await supabase.from('qualifying_results').select('driver_id, position:pos').eq('sim_id', sim.id);
          const pos = (arr) => arr.filter((x) => (x.status ?? 'fin') === 'fin').sort((a, b) => a.position - b.position).map((x) => x.driver_id).join(',');
          r.results = official?.length ? pos(official) === pos(out.results) : null;
        }
        r.winner = sim.input.drivers.find((d) => d.id === out.results[0]?.driver_id)?.name;
      } catch (e) { r.error = e.message; }
      if (alive) setRes(r);
    })();
    return () => { alive = false; };
  }, [sim.id, sim.seed]);

  const download = () => {
    const blob = new Blob([JSON.stringify({ semilla: sim.seed, entradas: sim.input }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `cmsf1-simulacion-${sim.id}.json`; a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <section className="panel pad" aria-labelledby="ver-h">
      <h2 id="ver-h" className="h2">{sim.races.name}{sim.session === 'sprint' ? ' (sprint)' : ''}</h2>
      <p className="muted" style={{ marginTop: 4 }}>{STATUS[sim.status]} · largada {fmtDateTime(sim.starts_at)} · simulada por {sim.created_by_name ?? 'un admin'} · motor {sim.engine_version}</p>
      <dl className="hashes">
        <div><dt>Hash publicado antes de largar (semilla + entradas)</dt><dd className="code">{sim.input_hash}</dd></div>
        <div><dt>{sim.live ? 'Huella del resultado (en tiempo real se publica al terminar)' : 'Huella del resultado, también publicada antes'}</dt><dd className="code">{sim.output_hash}</dd></div>
        <div><dt>Semilla</dt><dd className="code">{sim.seed ?? `Se publica cuando termina la transmisión (${fmtDateTime(sim.ends_at)}).`}</dd></div>
      </dl>
      {sim.status === 'anulada' && <p className="msg err">Anulada antes de largar: {sim.cancel_reason}</p>}
      {sim.seed && (
        <>
          <h3 className="h3" style={{ marginTop: 18 }}>Comprobación en tu navegador</h3>
          {!res ? <Loading rows={3} /> : res.error ? <p className="msg err">{res.error}</p> : (
            <ol className="checks">
              <Check ok={res.hashIn} title="La semilla y las entradas dan el hash publicado">Nadie cambió pilotos, valoraciones, autos ni clima después de sellar la carrera.</Check>
              {sim.live && <Check ok={res.hashOut} title={`Las órdenes de los jefes (${(sim.input.decisions ?? []).length}) están en el registro y dan la misma carrera`}>Corrida en tiempo real: cada orden quedó registrada con el instante en que llegó y vale desde el sector siguiente.</Check>}
              <Check ok={res.hashOut} title={`El simulador da exactamente la misma carrera (${res.ms} ms)`}>Corrida acá mismo, con el mismo código que usa el servidor. Ganador: {res.winner}.</Check>
              {res.laps !== undefined && <Check ok={res.laps} title={`Las ${res.lapCount} vueltas transmitidas coinciden una por una`}>
                {res.lapDetail && (res.lapDetail.tol > 0 || res.lapDetail.bad > 0) && `${res.lapDetail.exact} exactas; ${res.lapDetail.tol} con diferencia de redondeo de hasta ${res.lapDetail.maxDiff} ms por órdenes a mitad de sector en vivo${res.lapDetail.bad ? `; ${res.lapDetail.bad} no coinciden` : ''}.`}
              </Check>}
              {res.results !== undefined && <Check ok={res.results} title="El resultado oficial coincide">{res.results === null ? 'Todavía no se cargó el resultado oficial.' : null}</Check>}
            </ol>
          )}
          <button className="btn small ghost" onClick={download} style={{ marginTop: 12 }}>Descargar semilla y entradas (JSON)</button>
        </>
      )}
    </section>
  );
}

export default function Verify() {
  const [params, setParams] = useSearchParams();
  const id = params.get('sim');
  const list = useQuery('sims:list', async () =>
    supabase.from('race_sims').select('id, status, starts_at, session, races!inner(name, seasons!inner(name, hidden))').order('starts_at', { ascending: false }).limit(40).then(must));
  const one = useQuery(id ? `sim:verify:${id}` : null, async () =>
    supabase.from('race_sims').select('*, races(name)').eq('id', id).single().then(must), [id]);

  return (
    <>
      <PageHead title="Verificar carrera">
        <p className="lede">Antes de largar se publica una huella (hash) de la semilla y las entradas. Al terminar se publican la semilla y, en las carreras en tiempo real, el registro de órdenes de los jefes: con eso, esta página vuelve a correr la carrera en tu navegador y la compara con lo que se transmitió.</p>
      </PageHead>
      <div className="wrap section" style={{ paddingTop: 16 }}>
        <div className="grid side">
          <div className="grid">
            {id ? (one.error ? <ErrorBox error={one.error} /> : !one.data ? <Loading rows={4} /> : <SimCheck sim={one.data} />)
              : <Empty title="Elegí una carrera">De la lista. Las que todavía no terminaron muestran el hash, pero no la semilla.</Empty>}
            <section className="prose">
              <h2 className="h2">Cómo funciona</h2>
              <p>Al programar la carrera, el servidor congela los datos de entrada (pilotos, valoraciones, atributos de cada auto, circuito y pronóstico), genera una semilla al azar y simula clasificación y carrera completas. Antes de largar publica dos huellas: la de semilla + entradas y la del resultado.</p>
              <p>Las vueltas se guardan en una tabla que nadie puede leer, ni los admins desde la página: el servidor sólo entrega cada vuelta cuando llega su hora en la transmisión. Los puntos se suman recién cuando termina.</p>
              <p>Si después de sellarla alguien cambiara un dato o el resultado, las huellas dejarían de coincidir. Por eso decimos <strong>verificable</strong>: no es imposible hacer trampa para el dueño de la base, pero cualquier trampa queda a la vista.</p>
              <h3 className="h3">Valoración del piloto → sub-valores</h3>
              <p>Ritmo = valoración. Consistencia = 40 + 0,6 × valoración. Probabilidad de error por vuelta = 0,15 % + (100 − valoración) × 0,008 %. Ataque y defensa = valoración.</p>
              <p className="faint">Motor actual: {ENGINE_VERSION}. El código es el mismo en el servidor y en esta página.</p>
            </section>
          </div>
          <aside>
            <h2 className="h3" style={{ marginBottom: 8 }}>Carreras simuladas</h2>
            {!list.data ? <Loading rows={4} /> : !list.data.length ? <p className="muted">Todavía no se simuló ninguna.</p> : (
              <ol className="sim-list">
                {list.data.map((s) => (
                  <li key={s.id}>
                    <button className={String(s.id) === id ? 'on' : ''} onClick={() => setParams({ sim: s.id })}>
                      <span>{s.races.name}{s.races.seasons.hidden ? ' (prueba)' : ''}</span>
                      <small className="faint">{STATUS[s.status]} · {fmtDateTime(s.starts_at)}</small>
                    </button>
                  </li>
                ))}
              </ol>
            )}
            <p style={{ marginTop: 16 }}><Link to="/transparencia">Registro público de cambios</Link></p>
          </aside>
        </div>
      </div>
    </>
  );
}
