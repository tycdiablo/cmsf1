import { useMemo } from 'react';
import { telemetryAt, speedTrace, timeToDist } from '../lib/telemetry';

/** Telemetría del piloto elegido: velocidad, marcha, RPM, acelerador y freno + curva de velocidad de la vuelta. */
export default function DriverTelemetry({ prof, driverId, progress, color, moving }) {
  const trace = useMemo(() => speedTrace(prof, driverId, 140), [prof, driverId]);
  // progress viene en fracción de tiempo (la transmisión): se pasa a distancia para que la frenada caiga en la curva
  const dist = timeToDist(prof, ((progress ?? 0) % 1 + 1) % 1);
  const now = telemetryAt(prof, driverId, dist);
  const p = ((dist % 1) + 1) % 1;
  const W = 560, H = 120;
  const x = (i) => (i / (trace.length - 1)) * W;
  const line = (key, max) => trace.map((t, i) => `${x(i).toFixed(1)},${(H - (t[key] / max) * (H - 8) - 4).toFixed(1)}`).join(' ');
  const v = moving ? now : { speed: 0, gear: 'N', rpm: 0, throttle: 0, brake: 0, drs: false };

  return (
    <div className="telemetry" style={{ '--team': color }}>
      <div className="tele-tiles">
        <div className="tele-tile big"><small>Velocidad</small><b>{v.speed}</b><span>km/h</span></div>
        <div className="tele-tile"><small>Marcha</small><b>{v.gear}</b></div>
        <div className="tele-tile"><small>RPM</small><b>{v.rpm.toLocaleString('es-AR')}</b></div>
        <div className="tele-tile"><small>DRS</small><b className={v.drs ? 'on' : ''}>{v.drs ? 'ABIERTO' : 'CERRADO'}</b></div>
      </div>
      <div className="tele-pedals" aria-label="Pedales">
        <label>Acelerador<span className="meter"><i style={{ width: `${v.throttle}%`, background: 'var(--ok)' }} /></span><b>{v.throttle}%</b></label>
        <label>Freno<span className="meter"><i style={{ width: `${v.brake}%`, background: 'var(--red)' }} /></span><b>{v.brake}%</b></label>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="tele-chart" role="img" aria-label="Velocidad a lo largo de la vuelta">
        {[0.25, 0.5, 0.75].map((g) => <line key={g} x1="0" x2={W} y1={H * g} y2={H * g} className="g" />)}
        <polyline points={line('speed', 340)} className="speed" />
        <polyline points={line('throttle', 100)} className="thr" />
        <polyline points={line('brake', 100)} className="brk" />
        {moving && <line x1={p * W} x2={p * W} y1="0" y2={H} className="cur" />}
      </svg>
      <p className="faint" style={{ fontSize: '0.78rem', margin: '4px 0 0' }}>Verde: acelerador · Rojo: freno · Blanco: velocidad. Los datos se estiman con el trazado y el ritmo del piloto.</p>
    </div>
  );
}
