import { useState } from 'react';
import { shareResultsImage } from '../lib/shareImage';

/** Botón "Compartir como imagen": arma la imagen con los resultados (build() devuelve la descripción) y la comparte o la descarga. */
export default function ShareImageButton({ build, label = 'Compartir como imagen', className = 'btn small ghost' }) {
  const [state, setState] = useState('');
  const go = async () => {
    setState('busy');
    try {
      const r = await shareResultsImage(build());
      setState(r === 'downloaded' ? 'downloaded' : '');
      if (r === 'downloaded') setTimeout(() => setState(''), 4000);
    } catch {
      setState('error');
    }
  };
  return (
    <>
      <button type="button" className={className} onClick={go} disabled={state === 'busy'}>
        {state === 'busy' ? 'Armando la imagen…' : `📸 ${label}`}
      </button>
      {state === 'downloaded' && <span className="faint" role="status" style={{ fontSize: '0.85rem' }}>Imagen descargada: compartila desde tu galería.</span>}
      {state === 'error' && <span className="msg err" role="status">No se pudo armar la imagen.</span>}
    </>
  );
}
