import { Link } from 'react-router-dom';

export default function NotFound() {
  return (
    <div className="wrap section" data-noindex="">
      <h1 className="display h1">Bandera roja</h1>
      <p className="lede">Esta página no existe o la sacaron de pista.</p>
      <Link className="btn" to="/">Volver al inicio</Link>
    </div>
  );
}
