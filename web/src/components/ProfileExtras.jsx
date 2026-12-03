import { Link } from 'react-router-dom';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { ATTRS, attrsOf, hasAttrs } from '../lib/attrs';
import { fmtStamp } from '../lib/format';
import AttrBars from './AttrBars';

/** Perfil de piloto: etiquetas, jefe de equipo, atributos, superlicencia y cambios de rol. */
export function DriverExtras({ driver, base, color }) {
  const q = useQuery(`roles:d${driver.id}`, async () => supabase.from('role_changes').select('*').eq('driver_id', driver.id).order('at', { ascending: false }).then(must), [driver.id]);
  const principal = base.team[driver.principal_team_id];
  const a = attrsOf(driver);
  return (
    <>
      <div className="btn-row" style={{ marginBottom: 16 }}>
        {driver.role_kind === 'reserva' && <span className="tag">Piloto reserva</span>}
        {driver.car_slot && <span className="tag">Piloto {driver.car_slot}</span>}
        {driver.confirm_status === 'a_confirmar' && <span className="tag red">A confirmar</span>}
        {principal && <Link className="tag red" to={`/equipos/${principal.slug}`}>También es jefe de {principal.name}</Link>}
        {driver.superlicense_points > 0 && <span className="tag" title="Puntos de penalización en la superlicencia. Con 12 se suspende.">Superlicencia: {driver.superlicense_points}/12</span>}
      </div>
      {hasAttrs(driver) && (
        <section className="reveal" style={{ marginBottom: 32 }} aria-label="Atributos">
          <h2 className="display h3" style={{ marginBottom: 10 }}>Atributos</h2>
          <AttrBars items={ATTRS.map(([k, l, h]) => [l, a[k], h])} color={color} />
        </section>
      )}
      {q.data?.length > 0 && (
        <section style={{ marginBottom: 32 }}>
          <h3 className="faint" style={{ fontSize: '0.85rem', fontWeight: 700, marginBottom: 4 }}>Cambios de rol</h3>
          <ul className="timeline">{q.data.map((r) => <li key={r.id}><span className="faint">{fmtStamp(r.at)}</span> · {r.from_role} → <strong>{r.to_role}</strong>{r.team_id && base.team[r.team_id] ? ` · ${base.team[r.team_id].name}` : ''}{r.note ? ` · ${r.note}` : ''}</li>)}</ul>
        </section>
      )}
    </>
  );
}

/** Perfil de equipo: motor de la temporada y cambios de rol del jefe. */
export function TeamExtras({ team, base }) {
  const season = base.current;
  const q = useQuery(season ? `teamx2:${team.id}:${season.id}` : null, async () => {
    const [eng, roles, principals] = await Promise.all([
      supabase.from('team_engines').select('engine_id, engines(id, name, profile, builder_team_id)').eq('season_id', season.id).eq('team_id', team.id).maybeSingle().then(must),
      supabase.from('role_changes').select('*').eq('team_id', team.id).order('at', { ascending: false }).limit(10).then(must),
      supabase.from('drivers').select('id, slug, name').eq('principal_team_id', team.id).then(must),
    ]);
    return { eng, roles, principals };
  }, [team.id, season?.id]);
  if (!q.data) return null;
  const e = q.data.eng?.engines;
  if (!e && !q.data.roles.length && !q.data.principals.length) return null;
  return (
    <section className="section" aria-label="Motor y jefatura">
      {e && <p style={{ margin: '0 0 8px' }}><strong>Motor {season.name}:</strong> <Link to="/motores">{e.name}</Link>{e.profile ? ` · ${e.profile}` : ''}{base.team[e.builder_team_id] && base.team[e.builder_team_id].id !== team.id ? ` · fabricado por ${base.team[e.builder_team_id].name}` : ''}</p>}
      {q.data.principals.length > 0 && <p style={{ margin: '0 0 8px' }}><strong>Jefe de equipo y piloto:</strong> {q.data.principals.map((d, i) => <span key={d.id}>{i > 0 && ', '}<Link to={`/pilotos/${d.slug}`}>{d.name}</Link></span>)}</p>}
      {q.data.roles.length > 0 && <ul className="timeline">{q.data.roles.map((r) => <li key={r.id}><span className="faint">{fmtStamp(r.at)}</span> · <strong>{r.person_name}</strong>: {r.from_role} → {r.to_role}{r.note ? ` · ${r.note}` : ''}</li>)}</ul>}
    </section>
  );
}
