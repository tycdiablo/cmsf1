import { useSearchParams } from 'react-router-dom';

/** Selector de temporada que vive en la URL (?temporada=ID). */
export function useSeasonParam(base) {
  const [params, setParams] = useSearchParams();
  const fromUrl = Number(params.get('temporada'));
  const id = base?.season[fromUrl] ? fromUrl : base?.current?.id;
  const set = (v) => { const p = new URLSearchParams(params); p.set('temporada', v); setParams(p, { replace: true }); };
  return [id, set];
}

export default function SeasonPicker({ base, value, onChange }) {
  return (
    <label>
      <span className="sr-only">Temporada</span>
      <select className="inline" value={value ?? ''} onChange={(e) => onChange(Number(e.target.value))}>
        {[...base.seasons].reverse().map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
    </label>
  );
}
