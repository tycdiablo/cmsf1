import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useBase } from '../../lib/data';
import { useQuery, must } from '../../lib/useQuery';
import { Loading } from '../../components/ui';
import { useSaver, Field } from './shared';
import { RulesText } from '../Rules';

export default function RulesAdmin() {
  const base = useBase();
  const st = useQuery('settings', async () => supabase.from('settings').select('*').single().then(must));
  const s = useSaver();
  const [f, setF] = useState(null);
  const [preview, setPreview] = useState(false);
  const season = base.data?.current;

  useEffect(() => {
    if (st.data && season && !f) {
      setF({ ...st.data, season_name: season.name, points_race: season.points_race.join(', '), points_sprint: season.points_sprint.join(', '), fastest_lap_point: season.fastest_lap_point, rules: season.rules ?? '' });
    }
  }, [st.data, season, f]);
  if (!f) return <Loading />;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const arr = (t) => t.split(/[,\s-]+/).filter(Boolean).map(Number);

  const save = async (e) => {
    e.preventDefault();
    const pr = arr(f.points_race), ps = arr(f.points_sprint);
    if ([...pr, ...ps].some((n) => !Number.isFinite(n) || n < 0)) { s.setMsg({ err: true, t: 'Los puntos tienen que ser números separados por coma.' }); return; }
    await s.run(async () => {
      const a = await supabase.from('settings').update({
        parc_ferme_hours: Number(f.parc_ferme_hours), race_distance_pct: Number(f.race_distance_pct), live_minutes: Number(f.live_minutes),
        budget_cap: Number(f.budget_cap), summary_every_laps: Number(f.summary_every_laps), updated_at: new Date().toISOString(),
      }).eq('id', true);
      if (a.error) throw a.error;
      const b = await supabase.from('seasons').update({ name: f.season_name.trim(), points_race: pr, points_sprint: ps, fastest_lap_point: f.fastest_lap_point, rules: f.rules.trim() || null }).eq('id', season.id);
      if (b.error) throw b.error;
    }, 'Reglamento guardado. Queda en el registro público.');
    base.reload(); st.reload();
  };

  return (
    <form className="form" onSubmit={save} style={{ maxWidth: 720 }}>
      {s.msg}
      <section className="panel pad form">
        <h2 className="h3">Temporada actual</h2>
        <Field id="sn" label="Nombre"><input id="sn" required value={f.season_name} onChange={set('season_name')} /></Field>
        <Field id="pr" label="Puntos de carrera (1.º, 2.º, …)"><input id="pr" value={f.points_race} onChange={set('points_race')} /></Field>
        <Field id="ps" label="Puntos de sprint"><input id="ps" value={f.points_sprint} onChange={set('points_sprint')} /></Field>
        <label className="check"><input type="checkbox" checked={f.fastest_lap_point} onChange={set('fastest_lap_point')} /> Punto extra por vuelta rápida (si termina en el top 10)</label>
      </section>
      <section className="panel pad form">
        <h2 className="h3">Texto del reglamento</h2>
        <p className="faint" style={{ margin: 0 }}>Se publica en la sección Reglamento. Usá <span className="code">## Título</span> para cada sección, <span className="code">- </span> al principio de cada punto y <span className="code">**texto**</span> para negrita.</p>
        <div className="seg" role="tablist" style={{ justifySelf: 'start' }}>
          <button type="button" role="tab" aria-selected={!preview} className={!preview ? 'on' : ''} onClick={() => setPreview(false)}>Editar</button>
          <button type="button" role="tab" aria-selected={preview} className={preview ? 'on' : ''} onClick={() => setPreview(true)}>Vista previa</button>
        </div>
        {preview ? <RulesText text={f.rules} /> : (
          <Field id="rt" label="Reglamento"><textarea id="rt" value={f.rules} onChange={set('rules')} style={{ minHeight: 420, fontSize: '0.92rem' }} /></Field>
        )}
      </section>
      <section className="panel pad form">
        <h2 className="h3">Carreras</h2>
        <div className="form-row">
          <Field id="pf" label="Parc fermé (horas antes)"><input id="pf" type="number" min="0" max="168" value={f.parc_ferme_hours} onChange={set('parc_ferme_hours')} /></Field>
          <Field id="rd" label="Distancia (% de vueltas reales)"><input id="rd" type="number" min="5" max="100" value={f.race_distance_pct} onChange={set('race_distance_pct')} /></Field>
          <Field id="lm" label="Duración de la transmisión (min)"><input id="lm" type="number" min="5" max="120" value={f.live_minutes} onChange={set('live_minutes')} /></Field>
          <Field id="se" label="Resumen para WhatsApp cada N vueltas"><input id="se" type="number" min="1" max="50" value={f.summary_every_laps} onChange={set('summary_every_laps')} /></Field>
        </div>
      </section>
      <section className="panel pad form">
        <h2 className="h3">I+D</h2>
        <Field id="bc" label="Tope de presupuesto por temporada" hint={`${Number(f.budget_cap).toLocaleString('es-AR')} créditos`}><input id="bc" type="number" min="0" step="1000000" value={f.budget_cap} onChange={set('budget_cap')} /></Field>
      </section>
      <div><button className="btn" disabled={s.busy}>Guardar reglamento</button></div>
      <p className="faint">No existe ninguna pantalla para cambiar el rendimiento de un auto: sale sólo de las mejoras de I+D.</p>
    </form>
  );
}
