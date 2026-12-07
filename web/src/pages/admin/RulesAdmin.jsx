import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useBase } from '../../lib/data';
import { useQuery, must } from '../../lib/useQuery';
import { Loading } from '../../components/ui';
import { useSaver, Field } from './shared';
import { RulesText } from '../Rules';

const NEW_SESS = [['practica1', 'Práctica 1'], ['practica2', 'Práctica 2'], ['practica3', 'Práctica 3'], ['clasificacion_sprint', 'Clasificación sprint'],
  ['sprint', 'Sprint'], ['clasificacion', 'Clasificación'], ['carrera', 'Carrera']];

export default function RulesAdmin() {
  const base = useBase();
  const st = useQuery('settings', async () => supabase.from('settings').select('*').single().then(must));
  const s = useSaver();
  const [f, setF] = useState(null);
  const [preview, setPreview] = useState(false);
  const season = base.data?.current;

  useEffect(() => {
    if (st.data && season && !f) {
      setF({ ...st.data, season_name: season.name, points_race: season.points_race.join(', '), points_sprint: season.points_sprint.join(', '), fastest_lap_point: season.fastest_lap_point, rules: season.rules ?? '',
        prize_race: (st.data.prize_race ?? []).map((n) => n / 1e6).join(', '), prize_sprint: (st.data.prize_sprint ?? []).map((n) => n / 1e6).join(', '),
        prize_season: (st.data.prize_season ?? []).map((n) => n / 1e6).join(', '), start_funds: (st.data.start_funds ?? 0) / 1e6,
        repair_cost: (st.data.repair_cost ?? 0) / 1e6, tyre_allocation: { S: 8, M: 3, H: 2, I: 4, W: 3, ...(st.data.tyre_allocation ?? {}) },
        tyre_new_limits: Object.fromEntries(NEW_SESS.map(([k]) => [k, { S: '', M: '', H: '', ...(st.data.tyre_new_limits?.[k] ?? {}) }])) });
    }
  }, [st.data, season, f]);
  if (!f) return <Loading />;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const arr = (t) => t.split(/[,\s-]+/).filter(Boolean).map(Number);
  const millions = (t) => String(t).split(/[;,\s]+/).filter(Boolean).map((x) => Math.round(Number(x.replace(',', '.')) * 1e6));

  const save = async (e) => {
    e.preventDefault();
    const pr = arr(f.points_race), ps = arr(f.points_sprint);
    if ([...pr, ...ps].some((n) => !Number.isFinite(n) || n < 0)) { s.setMsg({ err: true, t: 'Los puntos tienen que ser números separados por coma.' }); return; }
    await s.run(async () => {
      const a = await supabase.from('settings').update({
        parc_ferme_hours: Number(f.parc_ferme_hours), race_distance_pct: Number(f.race_distance_pct), live_minutes: Number(f.live_minutes),
        budget_cap: Number(f.budget_cap), summary_every_laps: Number(f.summary_every_laps), updated_at: new Date().toISOString(),
        start_funds: Math.round(Number(f.start_funds) * 1e6), repair_cost: Math.round(Number(f.repair_cost) * 1e6),
        prize_race: millions(f.prize_race), prize_sprint: millions(f.prize_sprint), prize_season: millions(f.prize_season),
        tunnel_hours_base: Number(f.tunnel_hours_base), pu_limit: Number(f.pu_limit), pu_grid_penalty: Number(f.pu_grid_penalty),
        tyre_allocation: Object.fromEntries(Object.entries(f.tyre_allocation).map(([k, v]) => [k, Math.max(0, Math.min(20, Math.round(Number(v) || 0)))])),
        // Vacío = sin límite para ese compuesto en esa sesión
        tyre_new_limits: Object.fromEntries(Object.entries(f.tyre_new_limits).map(([ss, v]) => [ss, Object.fromEntries(Object.entries(v).filter(([, n]) => n !== '' && n != null).map(([k, n]) => [k, Math.max(0, Math.min(20, Math.round(Number(n) || 0)))]))])),
      }).eq('id', true);
      if (a.error) throw a.error;
      const b = await supabase.from('seasons').update({ name: f.season_name.trim(), points_race: pr, points_sprint: ps, fastest_lap_point: f.fastest_lap_point, rules: f.rules.trim() || null }).eq('id', season.id);
      if (b.error) throw b.error;
    }, 'Reglamento guardado. Queda en el registro público.');
    base.reload(); st.reload();
  };

  return (
    <>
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
          <Field id="pf" label="Cierre del prode (horas antes de la carrera)" hint="El parc fermé (setups, estrategia y mejoras congelados) arranca solo 5 minutos antes de la clasificación."><input id="pf" type="number" min="0" max="168" value={f.parc_ferme_hours} onChange={set('parc_ferme_hours')} /></Field>
          <Field id="rd" label="Distancia (% de vueltas reales)" hint="Cada vuelta se transmite a ritmo real (~1:30), así que esto define cuánto dura la carrera: 28 % ≈ 16 vueltas ≈ 25 minutos."><input id="rd" type="number" min="5" max="100" value={f.race_distance_pct} onChange={set('race_distance_pct')} /></Field>

          <Field id="se" label="Resumen para WhatsApp cada N vueltas"><input id="se" type="number" min="1" max="50" value={f.summary_every_laps} onChange={set('summary_every_laps')} /></Field>
        </div>
      </section>
      <section className="panel pad form">
        <h2 className="h3">Economía e I+D</h2>
        <div className="form-row">
          <Field id="bc" label="Tope de gasto por temporada" hint={`$ ${(Number(f.budget_cap) / 1e6).toLocaleString('es-AR')} M`}><input id="bc" type="number" min="0" step="1000000" value={f.budget_cap} onChange={set('budget_cap')} /></Field>
          <Field id="sf" label="Fondo inicial (millones)"><input id="sf" type="number" min="0" step="1" value={f.start_funds} onChange={set('start_funds')} /></Field>
          <Field id="rc" label="Reparación tras un choque (millones)"><input id="rc" type="number" min="0" step="0.1" value={f.repair_cost} onChange={set('repair_cost')} /></Field>
        </div>
        <Field id="pr2" label="Premios por carrera (millones, del 1.º para abajo)"><input id="pr2" value={f.prize_race} onChange={set('prize_race')} /></Field>
        <Field id="ps2" label="Premios por sprint (millones)"><input id="ps2" value={f.prize_sprint} onChange={set('prize_sprint')} /></Field>
        <Field id="pt2" label="Premio de fin de temporada por puesto en constructores (millones)"><input id="pt2" value={f.prize_season} onChange={set('prize_season')} /></Field>
        <div className="form-row">
          <Field id="th2" label="Horas de túnel base por período" hint="El 1.º recibe el 70 %, el último el 115 %."><input id="th2" type="number" min="0" value={f.tunnel_hours_base} onChange={set('tunnel_hours_base')} /></Field>
          <Field id="pl2" label="Límite de componentes de motor"><input id="pl2" type="number" min="1" max="20" value={f.pu_limit} onChange={set('pu_limit')} /></Field>
          <Field id="pg2" label="Penalización si se pasa (lugares)"><input id="pg2" type="number" min="0" max="20" value={f.pu_grid_penalty} onChange={set('pu_grid_penalty')} /></Field>
        </div>
        <h3 className="h3" style={{ marginTop: 16 }}>Juegos de neumáticos por fin de semana</h3>
        <p className="faint" style={{ marginTop: 0 }}>Cuántos juegos de cada compuesto tiene cada piloto para todo el fin de semana (prácticas, qualy y carrera). Se aplica con la función "Juegos de neumáticos por fin de semana" prendida y el motor en vivo. Un cambio vale para las sesiones que se programen después.</p>
        <div className="form-row">
          {[['S', 'Blandos'], ['M', 'Medios'], ['H', 'Duros'], ['I', 'Intermedios'], ['W', 'Lluvia']].map(([k, l]) => (
            <Field key={k} id={'ty' + k} label={l}><input id={'ty' + k} type="number" min="0" max="20" value={f.tyre_allocation[k]} onChange={(e) => setF({ ...f, tyre_allocation: { ...f.tyre_allocation, [k]: e.target.value } })} /></Field>
          ))}
        </div>
        <h3 className="h3" style={{ marginTop: 16 }}>Juegos nuevos que se pueden estrenar por sesión</h3>
        <p className="faint" style={{ marginTop: 0 }}>Como en la F1: cada sesión tiene un cupo de juegos nuevos por compuesto. Si se acaba, el auto sale con un usado de ese compuesto (o el más parecido). Vacío = sin límite. Intermedios y lluvia no tienen cupo.</p>
        <div className="table-scroll"><table className="sessions-table">
          <thead><tr><th scope="col">Sesión</th><th scope="col">Blandos</th><th scope="col">Medios</th><th scope="col">Duros</th></tr></thead>
          <tbody>
            {NEW_SESS.map(([k, l]) => (
              <tr key={k}><th scope="row">{l}</th>
                {['S', 'M', 'H'].map((t) => (
                  <td key={t}><input aria-label={`${l}: ${t}`} type="number" min="0" max="20" style={{ width: 64 }} value={f.tyre_new_limits[k][t]}
                    onChange={(e) => setF({ ...f, tyre_new_limits: { ...f.tyre_new_limits, [k]: { ...f.tyre_new_limits[k], [t]: e.target.value } } })} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table></div>
      </section>
      <div><button className="btn" disabled={s.busy}>Guardar reglamento</button></div>
      <p className="faint">No existe ninguna pantalla para cambiar el rendimiento de un auto: sale sólo de las mejoras de I+D.</p>
    </form>
    <SeasonPrize base={base.data} />
    </>
  );
}

const money = (n) => `$ ${(Number(n) / 1e6).toLocaleString('es-AR', { maximumFractionDigits: 1 })} M`;

/** Premio de fin de temporada: se paga solo al terminar la última carrera; acá se ve y se puede pagar a mano. */
function SeasonPrize({ base }) {
  const seasons = base.seasons.filter((x) => x.source !== 'fgc');
  const [sid, setSid] = useState(base.current?.id ?? seasons.at(-1)?.id);
  const s = useSaver();
  const paid = useQuery(sid ? `season_prizes:${sid}` : null, async () =>
    supabase.from('season_prizes').select('*').eq('season_id', sid).order('position').then(must), [sid]);
  const pending = useQuery(sid ? `races_pending:${sid}` : null, async () =>
    supabase.from('races').select('id', { count: 'exact', head: true }).eq('season_id', sid).neq('status', 'terminada').then((r) => { if (r.error) throw r.error; return r.count; }), [sid]);
  const pay = async (force) => {
    const msg = force ? 'Quedan carreras sin correr. ¿Pagar igual el premio con la tabla actual? No se puede deshacer.' : '¿Pagar el premio de fin de temporada? No se puede deshacer.';
    if (!window.confirm(msg)) return;
    if (await s.run(() => supabase.rpc('pay_season_prizes', { p_season: sid, p_force: force }), 'Premio pagado.')) paid.reload();
  };
  if (!seasons.length) return null;
  return (
    <section className="panel pad form" style={{ marginTop: 24 }} aria-labelledby="sp-h">
      <h2 id="sp-h" className="h3">Premio de fin de temporada</h2>
      <p className="muted" style={{ marginTop: 0 }}>Se paga solo cuando termina la última carrera de la temporada, según la tabla de constructores. Queda en el historial de esa temporada y cada equipo lo cobra como fondo extra al abrir la temporada siguiente.</p>
      <Field id="sp-s" label="Temporada">
        <select id="sp-s" value={sid ?? ''} onChange={(e) => setSid(Number(e.target.value))}>
          {seasons.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </Field>
      {s.msg}
      {!paid.data ? <Loading rows={2} /> : paid.data.length ? (
        <>
          <p>Pagado el {new Date(paid.data[0].paid_at).toLocaleString('es-AR')} · {paid.data[0].paid_by_name}</p>
          <ol className="list-plain">
            {paid.data.map((p) => (
              <li key={p.team_id}>P{p.position} · {base.team[p.team_id]?.name} · {Number(p.points)} pts · <strong>{money(p.amount)}</strong>{p.credited_season_id ? ` · cobrado en ${base.season[p.credited_season_id]?.name ?? 'la temporada siguiente'}` : ''}</li>
            ))}
          </ol>
        </>
      ) : (
        <>
          <p>{pending.data ? `Todavía no se pagó. Quedan ${pending.data} carreras sin correr.` : 'Todavía no se pagó.'}</p>
          <div className="btn-row">
            {pending.data ? <button type="button" className="btn ghost" disabled={s.busy} onClick={() => pay(true)}>Pagar igual con la tabla actual</button>
              : <button type="button" className="btn" disabled={s.busy} onClick={() => pay(false)}>Pagar ahora</button>}
          </div>
        </>
      )}
    </section>
  );
}
