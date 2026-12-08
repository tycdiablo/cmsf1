import { useState } from 'react';
import { shareResultsImage } from '../lib/shareImage';

/** Botones "Compartir como imagen" y "Descargar imagen": arma la imagen con los resultados (build() devuelve la descripción) y la comparte o la descarga. */
export default function ShareImageButton({ build, label = 'Compartir como imagen', className = 'btn small ghost' }) {
  const [state, setState] = useState('');
  const go = async (download) => {
    setState(download ? 'busy-dl' : 'busy');
    try {
      const r = await shareResultsImage(build(), { download });
      setState(r === 'downloaded' ? 'downloaded' : '');
      if (r === 'downloaded') setTimeout(() => setState(''), 4000);
    } catch {
      setState('error');
    }
  };
  return (
    <>
      <button type="button" className={className} onClick={() => go(false)} disabled={state.startsWith('busy')}>
        {state === 'busy' ? 'Armando la imagen…' : `📸 ${label}`}
      </button>
      <button type="button" className={className} onClick={() => go(true)} disabled={state.startsWith('busy')}>
        {state === 'busy-dl' ? 'Armando la imagen…' : '⬇️ Descargar imagen'}
      </button>
      {state === 'downloaded' && <span className="faint" role="status" style={{ fontSize: '0.85rem' }}>Imagen descargada.</span>}
      {state === 'error' && <span className="msg err" role="status">No se pudo armar la imagen.</span>}
    </>
  );
}
