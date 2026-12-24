import { Suspense, useEffect, useRef, useState } from 'react';
import { lazyPage } from '../lib/lazyPage';
import { BROADCAST_DELAY_MS } from '../lib/sim';
import { FORMATION_MS, PREVIA_MS, previaStage } from '../lib/prerace';
import { unlockPreviaAudio } from '../lib/previaAudio';

const Previa = lazyPage(() => import('./Previa'));

/** Semáforo de largada: se prende una luz por segundo y se apagan todas juntas. `t`: ms desde la hora de largada. */
export function Lights({ t }) {
  // Las luces se prenden en los últimos 6 segundos antes de la largada (una por segundo) y se apagan juntas
  const lit = t - (BROADCAST_DELAY_MS - 6000);
  const on = t < 0 || lit < 0 ? 0 : t >= BROADCAST_DELAY_MS ? 0 : Math.min(5, Math.floor(lit / 1000) + 1);
  const out = t >= BROADCAST_DELAY_MS;
  const left = Math.max(0, Math.ceil((BROADCAST_DELAY_MS - t) / 1000));
  return (
    <div className="lights" role="img" aria-label={out ? 'Luces apagadas: largada' : `${on} de 5 luces encendidas`}>
      <div className="lights-row">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="light-col"><span className={i < on ? 'on' : ''} /><span className={i < on ? 'on' : ''} /></div>
        ))}
      </div>
      <p>{out ? '¡Luces apagadas y largan!' : on ? 'Atentos…' : `Vuelta de formación · largan en ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}</p>
    </div>
  );
}

function useAutoPref() {
  const [on, setOn] = useState(() => { try { return localStorage.getItem('cmsf1-previa-auto') !== '0'; } catch { return true; } });
  return [on, (v) => { setOn(v); try { localStorage.setItem('cmsf1-previa-auto', v ? '1' : '0'); } catch { /* sin storage */ } }];
}

/**
 * Previa de la carrera, compartida por la transmisión y el Dashboard: se abre sola antes de la vuelta de formación y se
 * cierra cuando esa vuelta empieza. El que entra tarde la agarra por donde va.
 * `toStart`: ms que faltan para la hora de largada; `ready`: ya están los datos (circuito, pilotos).
 */
export function usePrevia({ simId, toStart, ready }) {
  const [open, setOpen] = useState(false); // false · { auto, from }
  const [auto, setAuto] = useAutoPref();
  const done = useRef(null);
  const toFormation = toStart - FORMATION_MS;
  const inWindow = toFormation <= PREVIA_MS && toFormation > 0;
  useEffect(() => {
    if (!simId || !ready || !auto || !inWindow || done.current === simId) return;
    done.current = simId;
    const from = previaStage(toFormation);
    if (open || !from) return;
    unlockPreviaAudio();
    setOpen({ auto: true, from });
  }, [simId, ready, auto, inWindow]); // eslint-disable-line react-hooks/exhaustive-deps
  // Empieza la vuelta de formación: la previa se corta, también si la abrieron a mano
  const forming = toFormation <= 0;
  const was = useRef(forming);
  useEffect(() => { if (forming && !was.current) setOpen(false); was.current = forming; }, [forming]);
  return {
    open, auto, setAuto,
    show: () => { unlockPreviaAudio(); setOpen({ from: 'intro' }); },
    close: () => setOpen(false),
    toFormation,
  };
}

export function PreviaHost({ previa, sim, circuit, grid, info }) {
  if (!previa.open) return null;
  return (
    <Suspense fallback={null}>
      <Previa auto={!!previa.open.auto} from={previa.open.from} toFormation={previa.toFormation} onClose={previa.close}
        raceName={sim.races?.name ?? sim.input?.race?.name ?? ''} round={sim.races?.round} session={sim.session}
        circuit={circuit ?? sim.input?.circuit} tech={sim.input?.circuit} weather={sim.input?.weather} grid={grid} info={info} seasonId={sim.races?.season_id} />
    </Suspense>
  );
}
