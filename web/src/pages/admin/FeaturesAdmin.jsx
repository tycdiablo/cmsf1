import { supabase } from '../../lib/supabase';
import { invalidate } from '../../lib/useQuery';
import { useFlags } from '../../lib/features';
import { ErrorBox, Loading } from '../../components/ui';
import { useSaver } from './shared';

const GROUPS = [
  ['Sesiones y transmisión', ['sector_times', 'race_dashboard', 'dashboard_telemetry', 'dashboard_pov', 'map_zoom']],
  ['Jefes de equipo', ['upgrade_toggle', 'parts', 'setups', 'session_control', 'tow', 'race_strategy']],
  ['Administración', ['budget_edit', 'past_identity', 'driver_table_toggle']],
  ['Simulación', ['dynamic_rating']],
];

/** Interruptor de cada función nueva: se muestran o desaparecen del sitio, cada una por separado. */
export default function FeaturesAdmin() {
  const flags = useFlags();
  const s = useSaver();
  if (flags.loading) return flags.error ? <ErrorBox error={flags.error} /> : <Loading />;
  if (flags.error || !flags.data || !Object.keys(flags.data).length) {
    return <div className="msg err">No se pudo leer la tabla de funciones. ¿Aplicaste la migración <code>20261203000022_funciones_manager.sql</code>?</div>;
  }
  const f = flags.data;
  const set = async (key, enabled) => {
    const ok = await s.run(() => supabase.from('feature_flags').update({ enabled, updated_at: new Date().toISOString() }).eq('key', key), enabled ? 'Función activada.' : 'Función desactivada.');
    if (ok) { invalidate('flags'); flags.reload(); }
  };
  const known = new Set(GROUPS.flatMap(([, k]) => k));
  const groups = [...GROUPS, ...(Object.keys(f).some((k) => !known.has(k)) ? [['Otras', Object.keys(f).filter((k) => !known.has(k))]] : [])];
  return (
    <div className="grid">
      <p className="muted" style={{ margin: 0 }}>Activá o desactivá cada función por separado. Apagada, desaparece de la web y deja de tener efecto en la simulación; no se pierde ningún dato.</p>
      {s.msg}
      {groups.map(([title, keys]) => (
        <section key={title} className="panel pad">
          <h2 className="h3" style={{ marginTop: 0 }}>{title}</h2>
          <ul className="toggles">
            {keys.filter((k) => f[k]).map((k) => (
              <li key={k}>
                <span><strong>{f[k].label}</strong><small className="faint" style={{ display: 'block' }}>{f[k].description}</small></span>
                <label className="switch"><input type="checkbox" checked={f[k].enabled} disabled={s.busy} onChange={(e) => set(k, e.target.checked)} /><span>{f[k].enabled ? 'Activada' : 'Apagada'}</span></label>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
