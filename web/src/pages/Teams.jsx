import { Link } from 'react-router-dom';
import { useBase } from '../lib/data';
import { teamVars, isLight } from '../lib/format';
import { Loading, ErrorBox, PageHead, Stripe } from '../components/ui';

export default function Teams() {
  const base = useBase();
  if (base.error) return <div className="wrap section"><ErrorBox error={base.error} /></div>;
  if (!base.data) return <div className="wrap section"><Loading rows={6} /></div>;
  const b = base.data;
  const active = b.teams.filter((t) => t.active);
  const old = b.teams.filter((t) => !t.active);
  const driversOf = (t) => b.drivers.filter((d) => d.active && d.team_id === t.id);

  return (
    <>
      <PageHead title="Equipos"><p className="lede">{active.length} equipos en la {b.current?.name}. Mismo auto para todos al arrancar: la diferencia la hace el I+D.</p></PageHead>
      <div className="wrap section" style={{ paddingTop: 16 }}>
        <div className="grid stagger">
          {active.map((t, i) => (
            <Link key={t.id} to={`/equipos/${t.slug}`} className={`team-band reveal-x${isLight(t.color_primary) ? " lt" : ""}`} style={{ ...teamVars(t), '--i': i, minHeight: 180 }}>
              <div>
                <h2 className="display" style={{ fontSize: 'clamp(2rem, 6vw, 3.2rem)' }}>{t.name}</h2>
                <div className="tp">Jefe de equipo: {t.principal_name ?? 'a confirmar'}{t.sponsor_title ? ` · Patrocinado por ${t.sponsor_title}` : ''}</div>
                <div className="tp">{driversOf(t).map((d) => d.name).join(' · ') || 'Pilotos a confirmar'}</div>
              </div>
              {t.logo_url && <img className="logo" src={t.logo_url} alt={`Logo de ${t.name}`} />}
            </Link>
          ))}
        </div>

        <h2 className="display h2" style={{ marginTop: 56, marginBottom: 12 }}>De temporadas anteriores</h2>
        <div className="list-admin reveal">
          {old.map((t) => (
            <Link key={t.id} to={`/equipos/${t.slug}`} style={{ textDecoration: 'none', justifyContent: 'flex-start' }}>
              <Stripe team={t} /><strong>{t.name}</strong><span className="muted">{t.principal_name}</span>
            </Link>
          ))}
        </div>
      </div>
    </>
  );
}
