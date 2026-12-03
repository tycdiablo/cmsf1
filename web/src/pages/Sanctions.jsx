import { Link } from 'react-router-dom';
import { useBase } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { fmtStamp, money } from '../lib/format';
import { Loading, ErrorBox, Empty, PageHead, DriverLink, TeamLink } from '../components/ui';
import SeasonPicker, { useSeasonParam } from '../components/SeasonPicker';

export const SANCTION_KIND = {
  advertencia: 'Advertencia', multa: 'Multa', puntos: 'Puntos de campeonato', tiempo: 'Segundos de penalización',
  posiciones_carrera: 'Posiciones en la carrera', grilla: 'Posiciones en la grilla', superlicencia: 'Puntos de superlicencia',
  descalificacion: 'Descalificación', pitlane: 'Salida desde el pitlane',
};
export const amountText = (s) => ({
  multa: money(s.amount * 1e6), puntos: `−${s.amount} pts`, tiempo: `+${s.amount} s`, posiciones_carrera: `−${s.amount} lugares`,
  grilla: `−${s.amount} lugares`, superlicencia: `${s.amount} pts`,
}[s.kind] ?? '');

/** Registro público de sanciones y de cobros entre equipos. */
export default function Sanctions() {
  const base = useBase();
  const [sid, setSid] = useSeasonParam(base.data);
  const q = useQuery(sid ? `sanctions:${sid}` : null, async () => {
    const [sanctions, charges, races] = await Promise.all([
      supabase.from('sanctions').select('*').eq('season_id', sid).order('created_at', { ascending: false }).then(must),
      supabase.from('team_charges').select('*').eq('season_id', sid).neq('status', 'pendiente').order('proposed_at', { ascending: false }).then(must),
      supabase.from('races').select('id, round, name').eq('season_id', sid).then(must),
    ]);
    return { sanctions, charges, races: Object.fromEntries(races.map((r) => [r.id, r])) };
  }, [sid]);
  const b = base.data;
  return (
    <>
      <PageHead title="Sanciones">
        <p className="lede">Todas las sanciones y los cobros entre equipos, con quién los aplicó y por qué. Nada se hace a escondidas.</p>
        {b && <SeasonPicker base={b} value={sid} onChange={setSid} />}
      </PageHead>
      <div className="wrap section" style={{ paddingTop: 16 }}>
        <ErrorBox error={base.error || q.error} />
        {!q.data || !b ? <Loading rows={5} /> : (
          <>
            <h2 className="h2">Sanciones</h2>
            {!q.data.sanctions.length ? <Empty title="Sin sanciones en esta temporada" /> : (
              <div className="table-scroll">
                <table className="tower">
                  <thead><tr><th>Fecha</th><th>Quién</th><th>Sanción</th><th className="hide-sm">Carrera</th><th>Motivo</th></tr></thead>
                  <tbody>
                    {q.data.sanctions.map((s) => (
                      <tr key={s.id} style={s.status === 'revocada' ? { opacity: 0.55 } : undefined}>
                        <td className="faint">{fmtStamp(s.created_at)}</td>
                        <td>{s.driver_id ? <DriverLink driver={b.driver[s.driver_id]} /> : <TeamLink team={b.team[s.team_id]} />}</td>
                        <td>{SANCTION_KIND[s.kind]} {amountText(s) && <strong>{amountText(s)}</strong>}{s.status === 'revocada' && <span className="tag"> revocada</span>}</td>
                        <td className="hide-sm">{q.data.races[s.race_id] ? <Link to={`/carreras/${s.race_id}`}>F{q.data.races[s.race_id].round}</Link> : '—'}</td>
                        <td>{s.incident && <span className="tag">{s.incident}</span>} {s.reason}<span className="faint" style={{ display: 'block', fontSize: '0.8rem' }}>Aplicó {s.created_by_name}{s.revoke_note ? ` · revocada por ${s.revoked_by_name}: ${s.revoke_note}` : ''}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <h2 className="h2" style={{ marginTop: 32 }}>Cobros entre equipos</h2>
            <p className="muted">Un cobro sólo se hace si lo propone un admin y lo aprueba el otro.</p>
            {!q.data.charges.length ? <Empty title="Sin cobros en esta temporada" /> : (
              <div className="table-scroll">
                <table className="tower">
                  <thead><tr><th>Fecha</th><th>Paga</th><th className="hide-sm">Cobra</th><th className="num">Monto</th><th>Estado</th><th>Motivo</th></tr></thead>
                  <tbody>
                    {q.data.charges.map((c) => (
                      <tr key={c.id} style={c.status === 'rechazado' ? { opacity: 0.55 } : undefined}>
                        <td className="faint">{fmtStamp(c.reviewed_at ?? c.proposed_at)}</td>
                        <td><TeamLink team={b.team[c.from_team_id]} /></td>
                        <td className="hide-sm">{c.to_team_id ? <TeamLink team={b.team[c.to_team_id]} /> : <span className="faint">Fondo común</span>}</td>
                        <td className="num">{money(c.amount)}</td>
                        <td>{c.status === 'aprobado' ? 'Aprobado' : 'Rechazado'}</td>
                        <td>{c.reason}<span className="faint" style={{ display: 'block', fontSize: '0.8rem' }}>Propuso {c.proposed_by_name} · revisó {c.reviewed_by_name}{c.review_note ? ` (${c.review_note})` : ''}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
