import { Link } from 'react-router-dom';
import { useBase } from '../lib/data';
import { Loading, ErrorBox, PageHead, LogoPlate } from '../components/ui';
import TeamCard from '../components/TeamCard';

export default function Teams() {
  const base = useBase();
  if (base.error) return <div className="wrap section"><ErrorBox error={base.error} /></div>;
  if (!base.data) return <div className="wrap section"><Loading rows={6} /></div>;
  const b = base.data;
  const active = b.teams.filter((t) => t.active);
  const old = b.teams.filter((t) => !t.active && t.slug !== 'cmsf1'); // la cuenta oficial no es un equipo de la liga

  return (
    <>
      <PageHead title="Equipos"><p className="lede">{active.length} equipos en la {b.current?.name}. Mismo auto para todos al arrancar: la diferencia la hace el I+D.</p></PageHead>
      <div className="wrap section" style={{ paddingTop: 16 }}>
        <div className="grid two">
          {active.map((t) => <TeamCard key={t.id} base={b} team={t} heading="h2" />)}
        </div>

        <h2 className="h2" style={{ marginTop: 56, marginBottom: 12 }}>De temporadas anteriores</h2>
        <div className="list-admin">
          {old.map((t) => (
            <Link key={t.id} to={`/equipos/${t.slug}`} style={{ textDecoration: 'none', justifyContent: 'flex-start' }}>
              <LogoPlate team={t} small /><strong>{t.name}</strong><span className="muted">{t.principal_name}</span>
            </Link>
          ))}
        </div>
      </div>
    </>
  );
}
