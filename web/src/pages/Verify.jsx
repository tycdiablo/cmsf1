import { Link } from 'react-router-dom';
import { PageHead } from '../components/ui';

// Etapa 2: re-ejecuta el simulador en el navegador con la semilla publicada.
export default function Verify() {
  return (
    <>
      <PageHead title="Verificar carrera"><p className="lede">Cada carrera publica antes de largar una huella (hash) de su semilla y de todos los datos de entrada. Al terminar se publica la semilla.</p></PageHead>
      <div className="wrap section prose" style={{ paddingTop: 16 }}>
        <p>Con esa semilla, esta página va a correr el mismo simulador en tu navegador y comparar vuelta por vuelta con lo que se transmitió. Si alguien hubiera tocado algo después de publicar la huella, no coincidiría.</p>
        <p className="muted">Disponible desde la primera carrera simulada. Mientras tanto, todo cambio de datos queda en el <Link to="/transparencia">registro público</Link>.</p>
      </div>
    </>
  );
}
