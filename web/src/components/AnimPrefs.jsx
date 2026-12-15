import { ANIM_SECTIONS, useAnimPrefs } from '../lib/anim';

/** Panel para prender o apagar las animaciones de la página, sección por sección. */
export default function AnimPrefs({ compact = false }) {
  const [prefs, set] = useAnimPrefs();
  const all = ANIM_SECTIONS.every(([k]) => prefs[k]);
  return (
    <div className="anim-prefs">
      <label className="switch" style={{ marginBottom: 8 }}>
        <input type="checkbox" checked={all} onChange={(e) => set('*', e.target.checked)} />
        <span><strong>Todas las animaciones</strong></span>
      </label>
      <ul className="toggles" style={{ marginTop: 4 }}>
        {ANIM_SECTIONS.map(([k, label, help]) => (
          <li key={k}>
            <span><strong>{label}</strong>{!compact && <><br /><small className="faint">{help}</small></>}</span>
            <label className="switch"><input type="checkbox" checked={!!prefs[k]} onChange={(e) => set(k, e.target.checked)} aria-label={label} /><span>{prefs[k] ? 'Prendida' : 'Apagada'}</span></label>
          </li>
        ))}
      </ul>
    </div>
  );
}
