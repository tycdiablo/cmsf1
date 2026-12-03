import { Link } from 'react-router-dom';
import { teamVars, isLight } from '../lib/format';
import { LogoPlate, Name } from './ui';

export default function TeamCard({ base, team, heading: H = 'h3' }) {
  const drivers = base.drivers.filter((d) => d.active && d.team_id === team.id);
  return (
    <Link to={`/equipos/${team.slug}`} className={'team-card' + (isLight(team.color_primary) ? ' lt' : '')} style={teamVars(team)}>
      <div style={{ minWidth: 0 }}>
        <H>{team.name}</H>
        <div className="tp">{drivers.length ? drivers.map((d, i) => <span key={d.id}>{i > 0 && ' · '}<Name name={d.name} /></span>) : 'Pilotos a confirmar'}</div>
        {team.principal_name && <div className="tp">Jefe de equipo: {team.principal_name}</div>}
      </div>
      <LogoPlate team={team} />
    </Link>
  );
}
