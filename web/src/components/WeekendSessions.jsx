import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useQuery, must } from '../lib/useQuery';
import { teamIn } from '../lib/data';
import { fmtMs, TYRE } from '../lib/sim';
import { Pos, Stripe, DriverLink } from './ui';
import ShareImageButton from './ShareImageButton';
import { PressLink } from '../pages/Press';

const LABEL = { practica1: 'Práctica 1', practica2: 'Práctica 2', practica3: 'Práctica 3', practica4: 'Práctica 4', practica5: 'Práctica 5', clasificacion_sprint: 'Clasificación sprint', clasificacion: 'Clasificación' };
const ORDER = Object.keys(LABEL);
const gap = (ms, top) => (ms == null || top == null ? '' : ms === top ? '' : `+${((ms - top) / 1000).toFixed(3)}`);

/**
 * Las sesiones del fin de semana que ya terminaron (prácticas y clasificación): la tabla de cada una con su mejor
 * vuelta (pública: es lo que se vio en la transmisión), y los datos de las prácticas (vueltas y tandas largas por
 * compuesto), que sólo ve el jefe de sus pilotos y cada piloto lo suyo (los admins, igual: sólo los suyos).
 */
export default function WeekendSessions({ race, b, season }) {
  const q = useQuery(`weekend:${race.id}`, async () => {
    const sims = await supabase.from('race_sims').select('id, session, status, starts_at').eq('race_id', race.id)
      .in('session', ORDER).eq('status', 'terminada').order('starts_at').then(must);
    const ids = sims.map((s) => s.id);
    const rows = ids.length ? await supabase.from('qualifying_results').select('sim_id, driver_id, pos, best_ms, laps, q1_ms, q2_ms, q3_ms').in('sim_id', ids).order('pos').then(must) : [];
    const prac = await supabase.rpc('weekend_practice', { p_race: race.id }).then((r) => r.data ?? [], () => []);
    return { sims, rows, prac };
  }, [race.id]);
  const [tab, setTab] = useState(null);

  const practice = useMemo(() => {
    const m = new Map();
    for (const r of q.data?.prac ?? []) {
      if (!m.has(r.driver_id)) m.set(r.driver_id, { laps: r.practice_laps, long: [] });
      if (r.tyre) m.get(r.driver_id).long.push(r);
    }
    return [...m.entries()].sort((a, c) => c[1].laps - a[1].laps);
  }, [q.data]);

  if (!q.data?.sims.length) return null;
  const { sims, rows } = q.data;
  const cur = sims.find((s) => s.id === tab) ?? sims[sims.length - 1];
  const list = rows.filter((r) => r.sim_id === cur.id);
  const top = list[0]?.best_ms ?? null;
  const quali = cur.session.startsWith('clasificacion');
  const teamOf = (id) => teamIn(b.team[b.driver[id]?.team_id], season.number);

  return (
    <section style={{ marginTop: 32 }} aria-labelledby="wk-h">
      <h2 id="wk-h" className="h2">Prácticas y clasificación</h2>
      <div className="seg" role="tablist" style={{ margin: '8px 0 12px', flexWrap: 'wrap' }}>
        {sims.map((s) => <button key={s.id} role="tab" aria-selected={s.id === cur.id} className={s.id === cur.id ? 'on' : ''} onClick={() => setTab(s.id)}>{LABEL[s.session]}</button>)}
      </div>
      <p style={{ margin: '0 0 10px', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Link className="btn small" to={`/vivo?sim=${cur.id}`}>Ver la repetición</Link>
        <Link className="btn small ghost" to={`/dashboard/${cur.id}`}>Dashboard: vueltas, sectores y telemetría</Link>
        <Link className="btn small ghost" to={`/telemetria/${cur.id}`}>📈 Telemetría</Link>
        <PressLink simId={cur.id} />
        <ShareImageButton build={() => ({
          title: race.name, subtitle: `${LABEL[cur.session]} · ${season.name}`, file: `${race.name}-${cur.session}`,
          columns: quali ? ['Tiempo', 'Tanda'] : ['Mejor vuelta', 'Dif.'],
          rows: list.map((r) => {
            const t = teamOf(r.driver_id);
            const seg = quali ? (r.q3_ms ? ['Q3', r.q3_ms] : r.q2_ms ? ['Q2', r.q2_ms] : ['Q1', r.q1_ms]) : null;
            return {
              pos: r.pos, name: b.driver[r.driver_id]?.name ?? '?', team: t?.name ?? '', color: t?.color_primary,
              values: quali ? [seg[1] ? fmtMs(seg[1]) : '—', seg[0]] : [r.best_ms ? fmtMs(r.best_ms) : '—', r.pos === 1 ? '' : gap(r.best_ms, top)],
            };
          }),
        })} />
      </p>
      <div className="table-scroll">
        <table className="tower">
          <thead><tr><th scope="col"><span className="sr-only">Posición</span></th><th scope="col">Piloto</th>
            {quali ? <><th scope="col" className="num">Q1</th><th scope="col" className="num">Q2</th><th scope="col" className="num">Q3</th></> : <th scope="col" className="num">Mejor vuelta</th>}
            <th scope="col" className="num">Dif.</th><th scope="col" className="num hide-sm">Vueltas</th></tr></thead>
          <tbody>
            {list.map((r) => {
              const t = teamOf(r.driver_id);
              return (
                <tr key={r.driver_id}>
                  <td style={{ width: 46 }}><Pos n={r.pos} /></td>
                  <td><div className="who"><Stripe team={t} /><div><DriverLink driver={b.driver[r.driver_id]} /><div className="sub">{t?.name ?? ''}</div></div></div></td>
                  {quali ? [r.q1_ms, r.q2_ms, r.q3_ms].map((v, k) => <td key={k} className="num mono">{v ? fmtMs(v) : '—'}</td>) : <td className="num mono">{r.best_ms ? fmtMs(r.best_ms) : '—'}</td>}
                  <td className="num mono">{r.pos === 1 ? '' : gap(r.best_ms, top)}</td>
                  <td className="num hide-sm">{r.laps}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {practice.length > 0 && (
        <div style={{ marginTop: 24 }}>
          <h3 className="h3">Datos de las prácticas de {practice.length > 1 ? 'tus pilotos' : 'tu piloto'}</h3>
          <p className="faint" style={{ margin: '0 0 6px', fontSize: '0.85rem' }}>Sólo los ves vos: cada jefe ve a sus pilotos y cada piloto lo suyo.</p>
          <p className="faint" style={{ marginTop: 0, fontSize: '0.88rem' }}>
            <b>Vueltas en prácticas:</b> conocimiento de pista. En la clasificación y la carrera, cada piloto va hasta 0,2 % más rápido por vuelta
            según lo que rodó (el máximo con 40 vueltas). <b>Tandas largas:</b> vueltas con la goma de 5 o más vueltas, a ritmo.
            En carrera, el piloto gasta menos los compuestos que probó (hasta −12 % con 12 vueltas). La caída es cuánto pierde por vuelta.
          </p>
          <div className="table-scroll">
            <table className="tower">
              <thead><tr><th scope="col">Piloto</th><th scope="col" className="num">Vueltas</th><th scope="col">Conocimiento</th><th scope="col">Tandas largas (vueltas · ritmo · caída)</th></tr></thead>
              <tbody>
                {practice.map(([id, p]) => (
                  <tr key={id}>
                    <td><div className="who"><Stripe team={teamOf(id)} /><DriverLink driver={b.driver[id]} /></div></td>
                    <td className="num">{p.laps}</td>
                    <td><span className="meter" style={{ display: 'inline-block', width: 70, verticalAlign: 'middle' }}><i style={{ width: `${Math.min(100, (p.laps / 40) * 100)}%`, background: 'var(--ok)' }} /></span> {Math.round(Math.min(1, p.laps / 40) * 100)}%</td>
                    <td>{p.long.length ? p.long.map((l) => (
                      <span key={l.tyre} style={{ marginRight: 12, whiteSpace: 'nowrap' }}>
                        <span className="ty" style={{ borderColor: TYRE[l.tyre]?.color }}>{TYRE[l.tyre]?.short}</span> {l.long_laps} v · <span className="mono">{fmtMs(l.long_avg_ms)}</span>{l.deg_ms > 0 ? <> · <span className="mono">+{(l.deg_ms / 1000).toFixed(2)}</span>/v</> : null}
                      </span>
                    )) : <span className="faint">Sin tandas largas</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
