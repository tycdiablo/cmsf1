import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useBase, teamIn } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { fmtDateTime } from '../lib/format';
import { Stripe } from './ui';
import ShareImageButton from './ShareImageButton';

/**
 * Votación del Piloto del Día: una por cuenta, abierta desde la largada
 * hasta 30 minutos después de la bandera a cuadros. Los porcentajes se ven al cerrar.
 */
export default function DriverOfDay({ race }) {
  const base = useBase();
  const { me } = useAuth();
  const tally = useQuery(`dotd:${race.id}`, async () =>
    supabase.rpc('dotd_tally', { p_race: race.id }).then(must), [race.id]);
  const entries = useQuery(`entries:${race.season_id}`, async () =>
    supabase.from('season_entries').select('driver_id, team_id').eq('season_id', race.season_id).then(must), [race.season_id]);
  const mine = useQuery(me ? `dotd:mine:${race.id}:${me.id}` : null, async () =>
    supabase.from('driver_of_day_votes').select('driver_id').eq('race_id', race.id).maybeSingle().then(must), [race.id, me?.id]);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const reloadTally = tally.reload;
  useEffect(() => { const t = setInterval(() => reloadTally(), 30000); return () => clearInterval(t); }, [race.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = tally.data ?? [];
  if (!base.data || !rows.length || !['en_vivo', 'terminada'].includes(race.status)) return null; // sin carrera simulada no hay votación
  const b = base.data;
  const season = b.season[race.season_id];
  const open = rows[0].open;
  const total = rows[0].total ?? 0;
  const results = rows.filter((r) => r.driver_id).sort((a, c) => c.votes - a.votes);

  const vote = async (driverId) => {
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc('vote_driver_of_day', { p_race: race.id, p_driver: driverId });
    setBusy(false);
    if (error) setMsg({ err: true, t: error.message });
    else { setMsg({ t: 'Voto registrado. Podés cambiarlo hasta que cierre.' }); tally.reload(); mine.reload(); }
  };

  return (
    <section className="panel pad dotd" aria-labelledby={`dotd-${race.id}`}>
      <h2 id={`dotd-${race.id}`} className="h3" style={{ marginTop: 0 }}>Piloto del Día</h2>
      {open ? (
        <>
          <p className="muted" style={{ marginTop: 0 }}>Votación abierta hasta {fmtDateTime(rows[0].closes)} · {total} {total === 1 ? 'voto' : 'votos'}. Los resultados se ven cuando cierra.</p>
          {!me ? <p><Link to="/cuenta">Iniciá sesión</Link> para votar.</p> : (
            <div className="dotd-grid">
              {(entries.data ?? []).map((e) => {
                const d = b.driver[e.driver_id];
                const t = teamIn(b.team[e.team_id], season?.number);
                const on = mine.data?.driver_id === e.driver_id;
                return (
                  <button key={e.driver_id} className={'dotd-btn' + (on ? ' on' : '')} disabled={busy} onClick={() => vote(e.driver_id)} aria-pressed={on}>
                    <Stripe team={t} /> <span>{d?.name}</span>
                  </button>
                );
              })}
            </div>
          )}
          {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
        </>
      ) : (
        <>
          <p className="muted" style={{ marginTop: 0 }}>Votación cerrada · {total} {total === 1 ? 'voto' : 'votos'}.</p>
          {!results.length ? <p className="faint">Nadie votó.</p> : (
            <>
            <p style={{ margin: '0 0 10px' }}>
              <ShareImageButton label="Compartir como imagen" build={() => ({
                title: 'Piloto del Día', subtitle: `${race.name ? `${race.name} · ` : ''}${total} ${total === 1 ? 'voto' : 'votos'}`,
                file: `piloto-del-dia-${race.id}`, columns: ['Votos'],
                note: results[0] ? `🏆 ${b.driver[results[0].driver_id]?.name} es el Piloto del Día` : null,
                rows: results.map((r, i) => {
                  const e = (entries.data ?? []).find((x) => x.driver_id === r.driver_id);
                  const t = teamIn(b.team[e?.team_id ?? b.driver[r.driver_id]?.team_id], season?.number);
                  return { pos: i + 1, name: b.driver[r.driver_id]?.name ?? '?', team: t?.name ?? '', color: t?.color_primary, values: [`${r.pct}%`] };
                }),
              })} />
            </p>
            <ol className="dotd-results">
              {results.map((r) => (
                <li key={r.driver_id}>
                  <span>{b.driver[r.driver_id]?.name}</span>
                  <span className="bar" aria-hidden="true"><span style={{ width: `${r.pct}%` }} /></span>
                  <strong>{r.pct}%</strong>
                </li>
              ))}
            </ol>
            </>
          )}
        </>
      )}
    </section>
  );
}
