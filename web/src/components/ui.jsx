import { Link } from 'react-router-dom';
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

export function DriverLink({ driver }) {
  if (!driver) return <span className="faint">—</span>;
  return <Link to={`/pilotos/${driver.slug}`}>{driver.name}</Link>;
}

export function TeamLink({ team }) {
  if (!team) return <span className="faint">Sin equipo</span>;
  return <Link to={`/equipos/${team.slug}`}>{team.name}</Link>;
}

export function PageHead({ title, children }) {
  return (
    <header className="page-head wrap">
      <h1 className="display h1">{title}</h1>
      {children}
    </header>
  );
}
