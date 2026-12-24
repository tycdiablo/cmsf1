import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useBase, teamIn } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { fmtDateTime } from '../lib/format';

/** Pronóstico del podio de una carrera. Cierra unas horas antes de la carrera (se configura en Reglas). */
export default function ProdeCard({ race }) {
  const base = useBase();
  const { me } = useAuth();
  const settings = useQuery('settings:prode', async () => supabase.from('settings').select('parc_ferme_hours').single().then(must));
  const entries = useQuery(`entries:${race.season_id}`, async () =>
    supabase.from('season_entries').select('driver_id, team_id').eq('season_id', race.season_id).then(must), [race.season_id]);
  const mine = useQuery(me ? `prode:mine:${race.id}:${me.id}` : null, async () =>
    supabase.from('predictions').select('p1, p2, p3, updated_at').eq('race_id', race.id).eq('user_id', me.id).maybeSingle().then(must), [race.id, me?.id]);
  const [pick, setPick] = useState(['', '', '']);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (mine.data) setPick([mine.data.p1, mine.data.p2, mine.data.p3].map((x) => (x == null ? '' : String(x)))); }, [mine.data]);

  if (!base.data || !settings.data || !entries.data ) return null;
  const b = base.data;
  const season = b.season[race.season_id];
  const deadline = race.starts_at ? new Date(new Date(race.starts_at).getTime() - settings.data.parc_ferme_hours * 3600000) : null;
  const open = race.status === 'programada' && (!deadline || Date.now() < deadline.getTime());
  const drivers = entries.data.map((e) => ({ ...b.driver[e.driver_id], team: teamIn(b.team[e.team_id], season?.number) }))
    .filter((d) => d.id).sort((x, y) => x.name.localeCompare(y.name));

  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const [p1, p2, p3] = pick.map(Number);
    const { error } = await supabase.rpc('set_prediction', { p_race: race.id, p_p1: p1, p_p2: p2, p_p3: p3 });
    setBusy(false);
    if (error) setMsg({ err: true, t: error.message });
    else { setMsg({ t: 'Pronóstico guardado. Lo podés cambiar hasta el cierre.' }); mine.reload(); }
  };

  return (
    <section className="panel pad" aria-labelledby={`prode-${race.id}`}>
      <h2 id={`prode-${race.id}`} className="h3" style={{ marginTop: 0 }}>Prode · {race.name}</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        {open ? (deadline ? <>Pronosticá el podio. Cierra el {fmtDateTime(deadline)}.</> : <>Pronosticá el podio. Cierra antes de la carrera, cuando se confirme la fecha.</>) : <>El prode de esta carrera {deadline ? <>cerró el {fmtDateTime(deadline)}</> : 'ya cerró'}.</>}
        {' '}<Link to="/prode">Ranking y reglas</Link>
      </p>
      {!me ? <p><Link to="/cuenta">Iniciá sesión</Link> para jugar.</p> : open ? (
        <form className="form prode-form" onSubmit={save}>
          {['1.º', '2.º', '3.º'].map((label, i) => (
            <div className="field" key={i}>
              <label htmlFor={`p${race.id}-${i}`}>{label}</label>
              <select id={`p${race.id}-${i}`} required value={pick[i]} onChange={(e) => setPick(pick.map((x, j) => (j === i ? e.target.value : x)))}>
                <option value="">Elegí un piloto</option>
                {drivers.map((d) => <option key={d.id} value={d.id} disabled={pick.includes(String(d.id)) && pick[i] !== String(d.id)}>{d.name}{d.team ? ` (${d.team.name})` : ''}</option>)}
              </select>
            </div>
          ))}
          <div className="btn-row"><button className="btn" disabled={busy}>{mine.data ? 'Cambiar pronóstico' : 'Guardar pronóstico'}</button></div>
        </form>
      ) : mine.data ? (
        <p>Tu pronóstico: {[mine.data.p1, mine.data.p2, mine.data.p3].map((id, i) => `${i + 1}.º ${b.driver[id]?.name ?? '—'}`).join(' · ')}</p>
      ) : <p className="faint">No pronosticaste esta carrera.</p>}
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
    </section>
  );
}
