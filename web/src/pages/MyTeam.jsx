import { ATTRS } from '../lib/carAttrs';
import Delegation from '../components/Delegation';
import { can, isBoss, teamOf } from '../lib/deleg';
import MerchEditor from '../components/MerchEditor';
import ScrollTabs from '../components/ScrollTabs';
import TeamAssistant from '../components/TeamAssistant';
import TeamManager from '../components/TeamManager';
import Contracts from '../components/Contracts';
import { useFlags } from '../lib/features';
import { useMemo, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useBase } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { fmtDateTime, teamVars } from '../lib/format';
import { Loading, ErrorBox, Name, LogoPlate } from '../components/ui';
import Countdown from '../components/Countdown';

const AREAS = [['aero', 'Aerodinámica'], ['chasis', 'Chasis'], ['motor', 'Unidad de potencia'], ['fiabilidad', 'Fiabilidad'], ['boxes', 'Boxes'], ['infra', 'Infraestructura']];
const EFFECT = {
  power: 'potencia', drag: 'resistencia', downforce: 'carga', grip: 'grip', efficiency: 'eficiencia', tyre_wear: 'cuidado de neumáticos',
  reliability: 'fiabilidad', pit_crew: 'pit crew', tunnel: 'eficiencia del túnel', simulator: 'precisión del simulador', factory: 'velocidad de fábrica',
};
export const PLAN_LABEL = {
  auto: 'Automática (la calculan los ingenieros)', MH: '1 parada: medio → duro', SH: '1 parada: blando → duro',
  HM: '1 parada: duro → medio', SMS: '2 paradas: blando → medio → blando', MHS: '2 paradas: medio → duro → blando',
};
// Secciones de Mi equipo (botones arriba; en el celular no queda todo apilado)
const TEAM_TABS = [['resumen', 'Resumen'], ['finde', 'Fin de semana'], ['setups', 'Setups'], ['desarrollo', 'Desarrollo'], ['motor', 'Motor'], ['desgaste', 'Desgaste'], ['finanzas', 'Finanzas'], ['contratos', 'Contratos'], ['merch', 'Merchandising'], ['permisos', 'Permisos'], ['asistente', 'Asistente']];
const STATUS = { diseño: 'En diseño', fabricación: 'En fabricación', lista: 'Lista para instalar', instalada: 'Instalada', fallida: 'Falló', cancelada: 'Cancelada' };
const money = (n) => `$ ${(Number(n) / 1e6).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} M`;
// Qué movimientos cuentan para el tope de gasto (lo mismo que suma la base en team_finances.spent). El motor del proveedor cuenta
// desde el 27/12 (mig 157); lo que cobra un equipo por venderle su motor a otro, no.
const inCap = (l) => ['diseño', 'fabricación', 'reparación'].includes(l.kind) || (l.kind === 'motor' && l.amount < 0) || (l.kind === 'reintegro' && !/^Se anuló la venta/.test(l.description ?? ''));
const CONCEPT = (l) => (l.kind === 'motor' ? (/ nuevo para el auto de /.test(l.description ?? '') ? 'Componentes de motor sueltos' : 'Motor del proveedor')
  : { diseño: 'Desarrollo (I+D)', fabricación: 'Fabricación de piezas y chasis', reintegro: 'Devoluciones por cancelar', reparación: 'Reparación por abandono', traspaso: 'Cobros y traspasos', ajuste: 'Ajustes, sanciones y devoluciones' }[l.kind] ?? l.kind);
const exact = (n) => `$ ${(Number(n) / 1e6).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 3 })} M`;
function CapBreakdown({ ledger, spent, cap }) {
  const sum = (list) => [...list.reduce((m, l) => m.set(CONCEPT(l), (m.get(CONCEPT(l)) ?? 0) - Number(l.amount)), new Map())].sort((a, b) => b[1] - a[1]);
  const yes = sum(ledger.filter(inCap)), no = sum(ledger.filter((l) => !inCap(l) && l.amount < 0));
  const rows = (list) => list.map(([k, v]) => <tr key={k}><td style={{ whiteSpace: 'normal' }}>{k}</td><td className="num">{exact(v)}</td></tr>);
  return (
    <section className="section">
      <h2 className="h2">Qué cuenta para el tope</h2>
      <p className="muted" style={{ marginTop: 0 }}>El tope limita lo que gastás en el auto. Por eso «Gastado» no es la suma de todo lo que salió del saldo: los cobros y las sanciones se pagan, pero no ocupan lugar en el tope.</p>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))' }}>
        <div className="panel pad" style={{ minWidth: 0 }}><p className="kicker">Cuenta para el tope</p><table className="tower" style={{ minWidth: 0, width: '100%' }}><tbody>{rows(yes)}<tr><td><b>Gastado</b></td><td className="num"><b>{exact(spent)}</b></td></tr><tr><td>Te queda del tope</td><td className="num">{exact(cap - spent)}</td></tr></tbody></table></div>
        <div className="panel pad" style={{ minWidth: 0 }}><p className="kicker">Se paga, pero no cuenta</p>{no.length ? <table className="tower" style={{ minWidth: 0, width: '100%' }}><tbody>{rows(no)}</tbody></table> : <p className="muted">Nada por ahora.</p>}</div>
      </div>
    </section>
  );
}
const effects = (e) => Object.entries(e ?? {}).map(([k, v]) => `${v > 0 ? '+' : ''}${v} ${EFFECT[k] ?? k}`).join(' · ');

/** Radar de atributos: el auto propio contra el promedio de la grilla. */
export function Radar({ values, average, color = 'var(--red)' }) {
  const n = ATTRS.length, R = 110, cx = 150, cy = 140;
  const pt = (i, v) => {
    const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
    const r = (Math.max(0, Math.min(100, v)) / 100) * R;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  };
  // "Resistencia al aire": menos es mejor, se dibuja invertida
  const val = (src, k) => (k === 'drag' ? 100 - (src?.[k] ?? 50) : src?.[k] ?? 50);
  const poly = (src) => ATTRS.map(([k], i) => pt(i, val(src, k)).join(',')).join(' ');
  return (
    <svg viewBox="0 0 300 290" className="radar" role="img" aria-label="Atributos del auto comparados con el promedio de la grilla">
      {[25, 50, 75, 100].map((g) => <polygon key={g} points={ATTRS.map((_, i) => pt(i, g).join(',')).join(' ')} className="grid" />)}
      {ATTRS.map(([k, label], i) => {
        const [x, y] = pt(i, 118);
        return <text key={k} x={x} y={y} textAnchor={x < cx - 5 ? 'end' : x > cx + 5 ? 'start' : 'middle'} dominantBaseline="middle">{k === 'drag' ? 'Poco drag' : label.split(' ')[0]}</text>;
      })}
      {average && <polygon points={poly(average)} className="avg" />}
      <polygon points={poly(values)} className="own" style={{ fill: color, stroke: color }} />
    </svg>
  );
}

export default function MyTeam() {
  const { session, me, loading } = useAuth();
  const base = useBase();
  const [area, setArea] = useState('aero');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const flagsQ = useFlags();
  const fl = (k) => !!flagsQ.data?.[k]?.enabled;
  const [pace, setPace] = useState('normal');
  const [tabRaw, setTabRaw] = useState(() => { const h = window.location.hash.slice(1); if (TEAM_TABS.some(([k]) => k === h)) return h; try { return localStorage.getItem('cmsf1-myteam-tab') ?? 'resumen'; } catch { return 'resumen'; } });
  const setTabT = (k) => { setTabRaw(k); try { localStorage.setItem('cmsf1-myteam-tab', k); window.history.replaceState(null, '', `#${k}`); } catch { /* sin storage */ } };
  const season = base.data?.current;
  const teamId = teamOf(me);
  const boss = isBoss(me);
  const modeQ = useQuery(teamId && season ? `rdmode:${teamId}:${season.id}` : null, async () =>
    supabase.from('team_rd_mode').select('manual').eq('season_id', season.id).eq('team_id', teamId).maybeSingle().then(must), [teamId, season?.id]);
  // Por defecto decide el jefe: la IA sólo desarrolla si el equipo eligió "Automático"
  const rdManual = modeQ.data?.manual ?? true;
  const q = useQuery(teamId && season ? `myteam:${teamId}:${season.id}` : null, async () => {
    const [fin, ledger, projects, catalog, car, avg, races, settings, penalties, entries] = await Promise.all([
      supabase.from('team_finances').select('*').eq('season_id', season.id).eq('team_id', teamId).maybeSingle().then(must),
      supabase.from('finance_ledger').select('*').eq('season_id', season.id).eq('team_id', teamId).order('at', { ascending: false }).limit(1000).then(must),
      supabase.from('rd_projects').select('*').eq('season_id', season.id).eq('team_id', teamId).order('started_at', { ascending: false }).then(must),
      supabase.from('rd_catalog').select('*').order('area').order('part').order('level').then(must),
      supabase.from('car_attributes').select('*').eq('season_id', season.id).eq('team_id', teamId).maybeSingle().then(must),
      supabase.rpc('grid_average', { p_season: season.id }).then(must),
      supabase.from('races').select('id, name, round, starts_at, status, sprint').eq('season_id', season.id).order('round').then(must),
      supabase.from('settings').select('budget_cap, parc_ferme_hours, pu_limit').single().then(must),
      supabase.from('grid_penalties').select('*').eq('season_id', season.id).eq('team_id', teamId).is('applied_race_id', null).then(must),
      supabase.from('season_entries').select('driver_id').eq('season_id', season.id).eq('team_id', teamId).then(must),
    ]);
    const next = races.find((r) => r.status !== 'terminada' && r.starts_at && new Date(r.starts_at) > Date.now() - 3 * 3600000);
    const strategies = next ? await supabase.from('race_strategies').select('*').eq('race_id', next.id).then(must) : [];
    // Parc fermé: lo calcula la base (en fines de semana con sprint se abre entre la sprint y la clasificación del GP)
    const pfRace = races.find((r) => r.status !== 'terminada');
    const pf = pfRace ? await supabase.rpc('parc_ferme_info', { p_race: pfRace.id }).then(must).catch(() => null) : null;
    const repairsPending = await supabase.from('repair_reports').select('id', { count: 'exact', head: true }).eq('team_id', teamId).eq('status', 'pendiente').then((r) => r.count ?? 0).catch(() => 0);
    // Autos que largan desde la calle de boxes en la próxima carrera (rompieron el parc fermé o se pasaron de componentes)
    const pitStarts = pfRace ? await supabase.from('pit_starts').select('*').eq('race_id', pfRace.id).eq('team_id', teamId).then(must).catch(() => []) : [];
    return { pitStarts, fin, ledger, projects, catalog, car, avg, next, settings, penalties, entries, strategies, pf, pfRace, repairsPending };
  }, [teamId, season?.id]);

  const parc = useMemo(() => {
    const pf = q.data?.pf;
    if (!pf || !q.data?.pfRace) return null;
    const from = pf.from ? new Date(pf.from).getTime() : null;
    return { from, active: !!pf.active, sprintOpen: !!pf.sprint_open, canBreak: !!pf.can_break, session: pf.session ?? 'carrera', weekend: !!pf.weekend, race: q.data.pfRace };
  }, [q.data]);

  if (loading) return <div className="wrap section"><Loading /></div>;
  if (!session) return <Navigate to="/cuenta" replace />;
  if (!teamId) {
    return <div className="wrap section"><h1 className="h1">Mi equipo</h1><p className="muted">Esta pantalla es para los jefes de equipo. Tu cuenta no tiene un equipo asignado. Si sos piloto y tu jefe te pasó un código de permisos, cargalo en <Link to="/mi-piloto">Mi piloto</Link>.</p></div>;
  }
  if (base.error || q.error) return <div className="wrap section"><ErrorBox error={base.error || q.error} /></div>;
  if (!base.data || !q.data) return <div className="wrap section"><Loading rows={8} /></div>;

  // Piloto con permisos prestados: sólo las secciones que le habilitó el jefe
  const TAB_PERM = { finde: 'estrategia', setups: 'setup', desarrollo: 'mejoras', motor: 'motor', desgaste: 'motor', finanzas: 'finanzas' };
  const tabs = boss ? TEAM_TABS : TEAM_TABS.filter(([k]) => TAB_PERM[k] && can(me, TAB_PERM[k]));
  const tabT = tabs.some(([k]) => k === tabRaw) ? tabRaw : tabs[0]?.[0] ?? '';

  const b = base.data;
  const team = b.team[teamId];
  const d = q.data;
  const fin = d.fin ?? { balance: 0, spent: 0, tunnel_hours: 0, infra: {}, pu_used: {} };
  const cap = Number(d.settings.budget_cap);
  const installed = (part) => d.projects.filter((p) => p.status === 'instalada').map((p) => d.catalog.find((c) => c.id === p.catalog_id)).filter((c) => c?.part === part).sort((a, c) => c.level - a.level)[0];
  const running = d.projects.filter((p) => ['diseño', 'fabricación', 'lista'].includes(p.status));

  const call = async (fn, ok) => {
    setBusy(true); setMsg(null);
    const { error } = await fn();
    setBusy(false);
    if (error) setMsg({ err: true, t: error.message });
    else { setMsg({ t: ok }); q.reload(); }
  };
  const progress = (p) => {
    const now = Date.now(), s = new Date(p.started_at).getTime(), dd = new Date(p.design_done_at).getTime(), bd = new Date(p.build_done_at).getTime();
    if (p.status === 'diseño') return Math.min(1, (now - s) / Math.max(1, dd - s));
    if (p.status === 'fabricación') return Math.min(1, (now - dd) / Math.max(1, bd - dd));
    return 1;
  };

  const parts = [...new Set(d.catalog.filter((c) => c.area === area).map((c) => c.part))];

  return (
    <div className="myteam" style={teamVars(team)}>
      <header className="team-hero" style={teamVars(team)}>
        <div className="wrap">
          <div>
            <p className="kicker" style={{ color: '#a3a3b5' }}>Mi equipo · {season.name}{boss ? '' : ' · con permiso del jefe'}</p>
            <h1 className="h1">{team?.name}</h1>
          </div>
          {team?.logo_url && <LogoPlate team={team} />}
        </div>
      </header>

      <div className="wrap section" style={{ paddingTop: 16 }}>
        {d.pitStarts.map((x) => <p key={x.id} className="msg err" role="status">🚧 <strong>{b.driver[x.driver_id]?.name}</strong> larga {x.session === 'sprint' ? 'la sprint' : 'la carrera'} de {d.pfRace?.name} desde la calle de boxes: {x.reasons.join(' · ')}.</p>)}
        {parc?.active && (parc.canBreak ? (
          <div className="msg err" role="status"><strong>🚧 Parc fermé cerrado.</strong> Todavía podés cambiar setup, motor, chasis, piezas y mejoras, pero el auto que toques larga {parc.session === 'sprint' ? 'la sprint' : 'la carrera'} de {parc.race.name} desde la calle de boxes. Diseñar mejoras, fabricar piezas y cambiar la estrategia no se sanciona.</div>
        ) : (
          <div className="msg err" role="status"><strong>Parc fermé.</strong> Hasta que termine {parc.race.name}{parc.race.sprint ? ' (o la sprint, si todavía no se corrió)' : ''} no se pueden instalar, prender ni apagar mejoras ni montar piezas. Sí podés diseñar mejoras nuevas, fabricar piezas y cambiar la estrategia de carrera.</div>
        ))}
        {parc && !parc.active && parc.sprintOpen && (
          <p className="muted">Ya se corrió la sprint de {parc.race.name}: el parc fermé está abierto, podés tocar el auto hasta la clasificación del GP{parc.from ? ` (${fmtDateTime(new Date(parc.from).toISOString())})` : ''}.</p>
        )}
        {parc && !parc.active && !parc.sprintOpen && parc.from && (
          <p className="muted">Parc fermé para {parc.race.name}: {fmtDateTime(new Date(parc.from).toISOString())}. Faltan <Countdown to={new Date(parc.from).toISOString()} compact /></p>
        )}
        {q.data?.repairsPending > 0 && (
          <p className="msg" role="status">Tenés {q.data.repairsPending} {q.data.repairsPending === 1 ? 'reparación pendiente' : 'reparaciones pendientes'} de que las apruebe un admin (después se cobran). Las ves en <a href="#motor" onClick={(e) => { e.preventDefault(); setTabT('motor'); }}>Motor → Reparaciones</a>.</p>
        )}
        {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
        {!tabs.length && <p className="muted">Tu jefe te dejó manejar el muro de boxes: te aparece en <Link to="/vivo">En vivo</Link> durante cada sesión. En esta pantalla no tenés nada habilitado.</p>}

        <ScrollTabs className="team-tabs" label="Secciones de Mi equipo" deps={[tabT]}>
          {tabs.map(([k, l]) => <button key={k} type="button" className={tabT === k ? 'on' : ''} aria-current={tabT === k ? 'page' : undefined} onClick={() => setTabT(k)}>{l}</button>)}
        </ScrollTabs>

        {tabT === 'resumen' && (
          <>
        <div className="grid three money-cards">
          <div className="panel pad"><p className="kicker">Saldo</p><p className="big">{money(fin.balance)}</p></div>
          <div className="panel pad">
            <p className="kicker">Gastado / tope</p><p className="big">{money(fin.spent)} <small className="faint">de {money(cap)}</small></p>
            <div className="bar" aria-hidden="true"><i style={{ width: `${cap > 0 ? Math.min(100, Math.max(0, (fin.spent / cap) * 100)) : 0}%` }} /></div>
          </div>
          <div className="panel pad"><p className="kicker">Horas de túnel (período)</p><p className="big">{fin.tunnel_hours}</p>
            <p className="faint" style={{ margin: 0, fontSize: '0.82rem' }}>Se renuevan después de cada carrera según el puesto en constructores.</p></div>
        </div>

            <div className="grid side" style={{ marginTop: 16 }}>
              <div>
                <h2 className="h3">Atajos</h2>
                <div className="btn-row" style={{ flexWrap: 'wrap' }}>
                  {tabs.filter(([k]) => k !== 'resumen').map(([k, l]) => <button key={k} type="button" className="btn small ghost" onClick={() => setTabT(k)}>{l}</button>)}
                </div>
              </div>
          <aside className="grid" style={{ alignContent: 'start' }}>
            <section className="panel pad">
              <h2 className="h3">El auto</h2>
              <Radar values={d.car} average={d.avg} color={team?.color_primary} />
              <p className="faint" style={{ fontSize: '0.8rem', margin: 0 }}>Color: tu auto. Gris: promedio de la grilla. Los rivales no ven estos números, sólo rangos (alto, medio, bajo).</p>
              <dl className="attr-list">
                {ATTRS.map(([k, l]) => <div key={k}><dt>{l}</dt><dd>{d.car?.[k] ?? 50}<small className="faint"> / prom. {d.avg?.[k] ?? 50}</small></dd></div>)}
              </dl>
            </section>
            {d.penalties.length > 0 && (
              <section className="panel pad"><h2 className="h3">Penalizaciones pendientes</h2>
                {d.penalties.map((p) => <p key={p.id} className="msg err">{p.places} lugares en la grilla: {p.reason}</p>)}
              </section>
            )}
            <section className="panel pad">
              <h2 className="h3">Infraestructura</h2>
              <p className="faint" style={{ margin: 0, fontSize: '0.85rem' }}>
                Túnel {Number(fin.infra?.tunnel ?? 0).toFixed(1)} (−10 % de horas por nivel) · Simulador {Number(fin.infra?.simulator ?? 0).toFixed(1)} (−4 % de riesgo por nivel) · Fábrica {Number(fin.infra?.factory ?? 0).toFixed(1)} (−10 % de fabricación por nivel)
              </p>
              <p className="faint" style={{ margin: '6px 0 0', fontSize: '0.85rem' }}>La fábrica acorta sólo la fabricación (no el diseño ni el costo), también la de las mejoras que ya están en marcha cuando la instalás. El túnel y el simulador valen para las que empieces después.</p>
            </section>
          </aside>
            </div>
          </>
        )}
        {tabT === 'finde' && <TeamManager section="finde" season={season} teamId={teamId} parcActive={!!parc?.active} parc={parc} parcUntil={parc?.race?.name ?? d.next?.name} onChange={q.reload} />}
        {tabT === 'setups' && <TeamManager section="setups" season={season} teamId={teamId} parcActive={!!parc?.active} parc={parc} parcUntil={parc?.race?.name ?? d.next?.name} onChange={q.reload} />}
        {tabT === 'desarrollo' && (
          <>
            <div className="grid side" style={{ marginTop: 8 }}>
          <section>
            <h2 className="h2">Proyectos en curso</h2>
            {!running.length ? <p className="muted">No hay proyectos en marcha. Elegí una mejora abajo.</p> : (
              <ul className="projects">
                {running.map((p) => {
                  const c = d.catalog.find((x) => x.id === p.catalog_id);
                  const pr = progress(p);
                  return (
                    <li key={p.id} className="panel pad">
                      <div className="row"><strong>{c?.name}</strong><span className="tag">{STATUS[p.status]}</span></div>
                      <div className="bar" aria-label={`${Math.round(pr * 100)} %`}><i style={{ width: `${pr * 100}%` }} /></div>
                      <p className="faint" style={{ margin: '6px 0 0', fontSize: '0.85rem' }}>
                        {p.status === 'diseño' && `Diseño hasta ${fmtDateTime(p.design_done_at)}. El resultado se conoce al terminar el diseño.`}
                        {p.status === 'fabricación' && `${p.outcome_label} Fabricación hasta ${fmtDateTime(p.build_done_at)}.`}
                        {p.status === 'lista' && `${p.outcome_label} Lista para instalar.`}
                      </p>
                      <div className="btn-row" style={{ marginTop: 8 }}>
                        {p.status === 'lista' && <button className="btn small" disabled={busy || (parc?.active && !parc.canBreak)} title={parc?.active && !parc.canBreak ? 'Parc fermé: se instala cuando termina la carrera' : undefined} onClick={() => (!parc?.active || confirm(`🚧 El parc fermé está cerrado.\n\nSi la instalás ahora, ${p.driver_id ? b.driver[p.driver_id]?.name : 'los dos autos'}: larga ${parc.session === 'sprint' ? 'la sprint' : 'la carrera'} desde la calle de boxes. ¿Seguís?`)) && call(() => supabase.rpc('rd_install', { p_project: p.id, ...(parc?.active ? { p_break: true } : {}) }), `${c?.name} instalada.`)}>{parc?.active ? 'Instalar (parc fermé)' : 'Instalar'}</button>}
                        {p.status === 'diseño' && <button className="btn small ghost" disabled={busy} onClick={() => confirm('¿Cancelar? Se recupera la mitad de lo invertido.') && call(() => supabase.rpc('rd_cancel', { p_project: p.id }), 'Proyecto cancelado.')}>Cancelar</button>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            <h2 className="h2" style={{ marginTop: 28 }}>Mejoras</h2>
            {fl('rd_auto') && (
              <div className="panel pad rd-mode">
                <div className="seg" role="group" aria-label="Quién decide el desarrollo">
                  <button className={!rdManual ? 'on' : ''} aria-pressed={!rdManual} disabled={busy} onClick={() => call(() => supabase.rpc('rd_set_mode', { p_manual: false }), 'La IA del equipo se encarga del desarrollo.').then(() => modeQ.reload())}>Automático (IA)</button>
                  <button className={rdManual ? 'on' : ''} aria-pressed={rdManual} disabled={busy} onClick={() => call(() => supabase.rpc('rd_set_mode', { p_manual: true }), 'Ahora el desarrollo lo decidís vos.').then(() => modeQ.reload())}>Lo decido yo</button>
                </div>
                <p className="faint" style={{ margin: '8px 0 0', fontSize: '0.85rem' }}>
                  {rdManual
                    ? 'Vos elegís qué se diseña, cuándo y cómo. La IA no gasta nada.'
                    : 'La IA del equipo instala lo que está listo y arranca una mejora por vez, sin gastar más del 30 % del saldo ni pasarse del tope o del límite de motor. Podés seguir empezando mejoras a mano.'}
                </p>
              </div>
            )}
            {fl('rd_pace') && <p className="kicker" style={{ margin: '14px 0 0' }}>Velocidad de diseño y fabricación (para la próxima mejora que empieces)</p>}
            {fl('rd_pace') && (
              <div className="seg" role="group" aria-label="Velocidad de diseño y fabricación" style={{ marginTop: 10, flexWrap: 'wrap' }}>
                {[['acelerado', 'Apresurado: +40 % de costo, 40 % más rápido, más riesgo'], ['normal', 'Normal'], ['cuidadoso', 'Lento: −20 % de costo, 40 % más lento, menos riesgo']].map(([k, l]) => (
                  <button key={k} className={pace === k ? 'on' : ''} aria-pressed={pace === k} onClick={() => setPace(k)}>{l}</button>
                ))}
              </div>
            )}
            <div className="seg" role="tablist" style={{ margin: '8px 0 12px' }}>
              {AREAS.map(([k, l]) => <button key={k} role="tab" aria-selected={area === k} className={area === k ? 'on' : ''} onClick={() => setArea(k)}>{l}</button>)}
            </div>
            <div className="rd-tree">
              {parts.map((part) => {
                const cur = installed(part);
                const next = d.catalog.find((c) => c.area === area && c.part === part && c.level === (cur?.level ?? 0) + 1);
                const inProgress = running.some((p) => d.catalog.find((c) => c.id === p.catalog_id)?.part === part);
                const cost = (c) => Math.round(c.cost * (pace === 'acelerado' ? 1.4 : pace === 'cuidadoso' ? 0.8 : 1));
                const kt = pace === 'acelerado' ? 0.6 : pace === 'cuidadoso' ? 1.4 : 1;
                // Lo mismo que hace la base al empezar (private.rd_start_core): la fábrica acorta la fabricación y el simulador baja el riesgo
                const kb = kt * Math.max(0, 1 - 0.1 * Number(fin.infra?.factory ?? 0));
                const risk0 = next ? Math.max(0.02, next.risk - 0.04 * Number(fin.infra?.simulator ?? 0)) : 0;
                const risk = pace === 'acelerado' ? Math.min(0.9, risk0 + 0.08) : pace === 'cuidadoso' ? Math.max(0.01, risk0 * 0.7) : risk0;
                const hours = next ? Math.round(next.tunnel_hours * Math.max(0, 1 - 0.1 * Number(fin.infra?.tunnel ?? 0))) : 0;
                const why = !next ? 'Nivel máximo' : inProgress ? 'Ya hay un proyecto en curso'
                  : cost(next) > fin.balance ? 'No alcanza la plata' : fin.spent + cost(next) > cap ? 'Supera el tope' : hours > fin.tunnel_hours ? 'Faltan horas de túnel' : '';
                return (
                  <div key={part} className="rd-part">
                    <div className="levels" aria-label={`Nivel ${cur?.level ?? 0} de 4`}>
                      {[1, 2, 3, 4].map((l) => <i key={l} className={l <= (cur?.level ?? 0) ? 'on' : ''} />)}
                    </div>
                    <div>
                      <strong style={{ textTransform: 'capitalize' }}>{part}</strong>
                      {d.catalog.find((c) => c.part === part)?.is_pu && <span className="tag" style={{ marginLeft: 6 }} title="Cada mejora de la unidad de potencia cuenta como una unidad más en el auto donde se monta (ver Motor)">Unidad de potencia · cuenta por auto</span>}
                      {next ? (
                        <p className="faint" style={{ margin: '2px 0 0', fontSize: '0.85rem' }}>
                          {next.name}: {effects(next.effects)}. {money(cost(next))} · {+(Number(next.design_days) * kt).toFixed(1)} d de diseño + {+(Number(next.build_days) * kb).toFixed(1)} d de fabricación{kb < kt ? ` (sin la fábrica, ${+(Number(next.build_days) * kt).toFixed(1)})` : ''} · riesgo {Math.round(risk * 100)} %{hours ? ` · ${hours} h de túnel` : ''}
                        </p>
                      ) : <p className="faint" style={{ margin: '2px 0 0', fontSize: '0.85rem' }}>Nivel máximo instalado.</p>}
                    </div>
                    {next && <button className="btn small" disabled={busy || !!why} title={why} onClick={() => call(() => (pace === 'normal' ? supabase.rpc('rd_start', { p_catalog: next.id }) : supabase.rpc('rd_start_paced', { p_catalog: next.id, p_pace: pace })), `Arrancó el diseño de ${next.name}${pace !== 'normal' ? ` (${pace === 'acelerado' ? 'apresurado' : 'lento'})` : ''}.`)}>{why || 'Empezar'}</button>}
                  </div>
                );
              })}
            </div>
          </section>

              <TeamManager section="desarrollo" season={season} teamId={teamId} parcActive={!!parc?.active} parc={parc} parcUntil={parc?.race?.name ?? d.next?.name} onChange={q.reload} />
            </div>
          </>
        )}
        {tabT === 'motor' && <TeamManager section="motor" season={season} teamId={teamId} parcActive={!!parc?.active} parc={parc} parcUntil={parc?.race?.name ?? d.next?.name} onChange={q.reload} />}
        {tabT === 'desgaste' && <TeamManager section="desgaste" season={season} teamId={teamId} parcActive={!!parc?.active} parc={parc} parcUntil={parc?.race?.name ?? d.next?.name} onChange={q.reload} />}
        {tabT === 'finanzas' && (
          <>
        <div className="grid three money-cards">
          <div className="panel pad"><p className="kicker">Saldo</p><p className="big">{money(fin.balance)}</p></div>
          <div className="panel pad">
            <p className="kicker">Gastado / tope</p><p className="big">{money(fin.spent)} <small className="faint">de {money(cap)}</small></p>
            <div className="bar" aria-hidden="true"><i style={{ width: `${cap > 0 ? Math.min(100, Math.max(0, (fin.spent / cap) * 100)) : 0}%` }} /></div>
          </div>
          <div className="panel pad"><p className="kicker">Horas de túnel (período)</p><p className="big">{fin.tunnel_hours}</p>
            <p className="faint" style={{ margin: 0, fontSize: '0.82rem' }}>Se renuevan después de cada carrera según el puesto en constructores.</p></div>
        </div>

        <CapBreakdown ledger={d.ledger} spent={Number(fin.spent)} cap={cap} />

        <section className="section">
          <h2 className="h2">Movimientos</h2>
          <div className="table-scroll">
            <table className="tower">
              <thead><tr><th>Fecha</th><th>Concepto</th><th>Tope</th><th className="num">Monto</th></tr></thead>
              <tbody>
                {d.ledger.map((l) => (
                  <tr key={l.id}><td className="faint">{fmtDateTime(l.at)}</td><td>{l.description}</td><td className="faint">{inCap(l) ? 'Cuenta' : '—'}</td><td className={'num ' + (l.amount < 0 ? 'red' : '')}>{l.amount > 0 ? '+' : ''}{money(l.amount)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="faint" style={{ fontSize: '0.85rem' }}>Los montos de tu equipo sólo los ves vos hasta que termina la temporada: no aparecen en el <Link to="/transparencia">registro público</Link>.</p>
        </section>
          </>
        )}
        {tabT === 'contratos' && (
        <section className="section" style={{ paddingTop: 8 }} aria-labelledby="ct-h">
          <h2 id="ct-h" className="h2">Contratos de pilotos</h2>
          <p className="muted" style={{ marginTop: 0 }}>Subí los contratos de tus pilotos para que los revisen los admins.</p>
          <Contracts mode="team" teamId={teamId} season={season} />
        </section>
        )}
        {tabT === 'permisos' && <Delegation drivers={d.entries.map((e) => b.driver[e.driver_id]).filter((x) => x && (x.team_id == null || x.team_id === teamId))} />}
        {tabT === 'merch' && <section className="panel pad"><h2 className="h3" style={{ marginTop: 0 }}>Merchandising</h2><MerchEditor teamId={me.team_id} /></section>}
        {tabT === 'asistente' && (b.team[me.team_id] ? <TeamAssistant team={b.team[me.team_id]} /> : <p className="muted">No hay asistente para este equipo.</p>)}
      </div>
    </div>
  );
}
