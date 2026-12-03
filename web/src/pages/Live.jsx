import { Link } from 'react-router-dom';
import { PageHead } from '../components/ui';

// Etapa 2: mapa 2D, torre de tiempos, minuto a minuto y WhatsApp.
export default function Live() {
  return (
    <>
      <PageHead title="En vivo" />
      <div className="wrap section" style={{ paddingTop: 16 }}>
        <div className="soon">
          <h2 className="display h2">No hay ninguna carrera en pista</h2>
          <p style={{ color: '#c9c9d6', maxWidth: '58ch' }}>
            Cuando largue la próxima carrera, acá vas a ver el mapa del circuito con todos los autos, la torre de tiempos,
            el clima, las estrategias y el minuto a minuto para mandar al grupo. Sin login y para todos al mismo tiempo.
          </p>
          <Link className="btn" to="/calendario">Ver el calendario</Link>
        </div>
      </div>
    </>
  );
}
