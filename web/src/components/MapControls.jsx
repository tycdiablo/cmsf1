/** Botones de zoom y seguimiento de un piloto para los mapas 2D. */
export default function MapControls({ view, drivers, info }) {
  if (!view.enabled) return null;
  return (
    <div className="map-controls" role="group" aria-label="Zoom y seguimiento del mapa">
      <div className="seg">
        <button type="button" onClick={() => view.setZoom(view.zoom / 1.4)} aria-label="Alejar" disabled={view.zoom <= 1}>−</button>
        <button type="button" className="on" aria-live="polite">{view.zoom.toFixed(1)}×</button>
        <button type="button" onClick={() => view.setZoom(view.zoom * 1.4)} aria-label="Acercar">+</button>
      </div>
      <label className="map-follow">
        <span>Seguir a</span>
        <select value={view.follow} onChange={(e) => view.setFollow(e.target.value)}>
          <option value="">Nadie</option>
          {drivers.map((d) => <option key={d.id} value={d.id}>{info[d.id]?.name ?? d.name}</option>)}
        </select>
      </label>
      {(view.zoom > 1 || view.follow) && <button type="button" className="btn small dark" onClick={view.reset}>Ver toda la pista</button>}
    </div>
  );
}
