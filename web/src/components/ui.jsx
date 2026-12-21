import { Link } from 'react-router-dom';
import { img } from '../lib/img';
import { teamVars } from '../lib/format';

export function Loading({ rows = 4 }) {
  return (
    <div aria-busy="true" aria-live="polite" style={{ display: 'grid', gap: 2 }}>
      <span className="sr-only">Cargando…</span>
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton" />)}
    </div>
  );
}

export function ErrorBox({ error }) {
  if (!error) return null;
  return <div className="msg err" role="alert">No se pudo cargar: {error.message ?? String(error)}</div>;
}

export function Empty({ title, children }) {
  return <div className="empty"><strong>{title}</strong>{children}</div>;
}

export function Stripe({ team }) {
  return <span className="stripe" style={teamVars(team)} aria-hidden="true" />;
}

export function Pos({ n }) {
  return <span className={'pos' + (n === 1 ? ' p1' : '')}>{n}</span>;
}

/** Nombre al estilo F1: todo fino menos la última palabra, en grueso. */
export function Name({ name }) {
  const parts = (name ?? '').trim().split(/\s+/);
  const last = parts.pop();
  return <>{parts.length > 0 && <span className="fn">{parts.join(' ')} </span>}<span className="ln">{last}</span></>;
}

export function DriverLink({ driver }) {
  if (!driver) return <span className="faint">—</span>;
  return <Link to={`/pilotos/${driver.slug}`}><Name name={driver.name} /></Link>;
}

export function LogoPlate({ team, small }) {
  if (!team) return null;
  const ini = team.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase();
  return (
    <span className={'logo-plate' + (small ? ' sm' : '')}>
      {team.logo_url ? <img src={img(team.logo_url, 160)} alt={`Logo de ${team.name}`} /> : <span className="ini" aria-hidden="true">{ini}</span>}
    </span>
  );
}

export function TeamLink({ team }) {
  if (!team) return <span className="faint">Sin equipo</span>;
  return <Link to={`/equipos/${team.slug}`}><span className="ln">{team.name}</span></Link>;
}

export function PageHead({ title, children }) {
  return (
    <header className="page-head wrap">
      <h1 className="display h1">{title}</h1>
      {children}
    </header>
  );
}
