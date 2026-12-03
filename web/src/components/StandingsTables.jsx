import { Link } from 'react-router-dom';
import { Pos, Stripe, DriverLink, TeamLink, Empty } from './ui';
import { fmtPts } from '../lib/format';
import { teamOfDriver, teamIn } from '../lib/data';

export function DriverTable({ base, standings, limit, seasonId }) {
  const rows = limit ? standings.drivers.slice(0, limit) : standings.drivers;
  if (!rows.length) return <Empty title="Todavía no hay puntos">La tabla se arma con la primera carrera de la temporada.</Empty>;
  const official = rows.some((r) => r.official_total);
  return (
    <div className="table-scroll">
      <table className="tower">
        <thead>
          <tr>
            <th scope="col"><span className="sr-only">Posición</span></th>
            <th scope="col">Piloto</th>
            <th scope="col" className="num hide-sm">Victorias</th>
            <th scope="col" className="num hide-sm">Podios</th>
            {!limit && <th scope="col" className="num hide-sm">Poles</th>}
            <th scope="col" className="num">Puntos</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const d = base.driver[r.driver_id];
            const t = teamIn(teamOfDriver(base, r.driver_id, standings.entries), base.season[seasonId]?.number);
            return (
              <tr key={r.driver_id}>
                <td style={{ width: 46 }}><Pos n={i + 1} /></td>
                <td>
                  <div className="who">
                    <Stripe team={t} />
                    <div style={{ minWidth: 0 }}>
                      <DriverLink driver={d} />
                      <div className="sub">{t?.name ?? 'Sin equipo'}</div>
                    </div>
                  </div>
                </td>
                <td className="num hide-sm">{r.wins}</td>
                <td className="num hide-sm">{r.podiums}</td>
                {!limit && <td className="num hide-sm">{r.poles}</td>}
                <td className="pts">
                  {fmtPts(r.points)}
                  {Number(r.adjustments) !== 0 && (
                    <Link className="adj-flag" to={`/transparencia?temporada=${seasonId}#ajustes`} title="Tiene ajustes de puntos aprobados">
                      *<span className="sr-only">(incluye ajuste de {fmtPts(r.adjustments)} puntos)</span>
                    </Link>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {official && !limit && (
        <p className="faint" style={{ fontSize: '0.85rem', marginTop: 10 }}>
          Totales oficiales tal como figuraban en Formula Game Companion. Victorias y podios se recalculan con los resultados importados.
        </p>
      )}
    </div>
  );
}

export function TeamTable({ base, standings, limit, seasonId }) {
  const rows = limit ? standings.teams.slice(0, limit) : standings.teams;
  if (!rows.length) return <Empty title="Todavía no hay puntos">Los constructores suman desde la primera carrera.</Empty>;
  return (
    <div className="table-scroll">
      <table className="tower">
        <thead>
          <tr>
            <th scope="col"><span className="sr-only">Posición</span></th>
            <th scope="col">Equipo</th>
            <th scope="col" className="num hide-sm">Victorias</th>
            <th scope="col" className="num hide-sm">Podios</th>
            <th scope="col" className="num">Puntos</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const t = teamIn(base.team[r.team_id], base.season[seasonId]?.number);
            return (
              <tr key={r.team_id}>
                <td style={{ width: 46 }}><Pos n={i + 1} /></td>
                <td><div className="who"><Stripe team={t} /><TeamLink team={t} /></div></td>
                <td className="num hide-sm">{r.wins}</td>
                <td className="num hide-sm">{r.podiums}</td>
                <td className="pts">
                  {fmtPts(r.points)}
                  {Number(r.adjustments) !== 0 && (
                    <Link className="adj-flag" to={`/transparencia?temporada=${seasonId}#ajustes`} title="Tiene ajustes de puntos aprobados">*</Link>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!limit && rows.some((r) => r.official_total) && (
        <p className="faint" style={{ fontSize: '0.85rem', marginTop: 10 }}>
          Totales oficiales tal como figuraban en Formula Game Companion.
        </p>
      )}
    </div>
  );
}
