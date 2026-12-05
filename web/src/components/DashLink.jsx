import { Link } from 'react-router-dom';
import { useFlag } from '../lib/features';

/** Botón que lleva al dashboard de una sesión (sólo si la función está prendida). */
export default function DashLink({ simId }) {
  const on = useFlag('race_dashboard');
  if (!on) return null;
  return <p style={{ marginTop: 16 }}><Link className="btn" to={`/dashboard/${simId}`}>Abrir dashboard de la sesión</Link></p>;
}
