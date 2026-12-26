import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { fmtStamp } from '../lib/format';
import { img } from '../lib/img';

const FIELD = {
  name: 'Nombre', number: 'Número', logo_url: 'Logo', livery_url: 'Livery', photo_url: 'Foto', helmet_url: 'Casco',
  color_primary: 'Color principal', color_secondary: 'Color secundario',
};
const isImg = (f) => f.endsWith('_url');
const Val = ({ f, v }) => (v == null || v === '' ? <span className="faint">—</span> : isImg(f) ? <img src={img(v, 200)} alt="" /> : f.startsWith('color') ? <span><span style={{ display: 'inline-block', width: 14, height: 14, background: v, verticalAlign: 'middle' }} /> {v}</span> : <strong>{v}</strong>);

/** Cambios de imagen (logo, livery, colores, nombre, foto, casco) de un equipo o un piloto. */
export default function BrandingHistory({ teamId, driverId, title = 'Cambios de imagen' }) {
  const key = teamId ? `brand:t${teamId}` : `brand:d${driverId}`;
  const q = useQuery(key, async () => {
    let r = supabase.from('branding_changes').select('*').order('at', { ascending: false }).limit(30);
    r = teamId ? r.eq('team_id', teamId) : r.eq('driver_id', driverId);
    return r.then(must);
  }, [teamId, driverId]);
  if (!q.data?.length) return null;
  return (
    <section className="section" aria-labelledby={key}>
      <h2 id={key} className="display h2" style={{ marginBottom: 12 }}>{title}</h2>
      <ul className="timeline">
        {q.data.map((c) => (
          <li key={c.id}>
            <span className="faint">{fmtStamp(c.at)}</span> · {FIELD[c.field] ?? c.field}: <Val f={c.field} v={c.old_value} /> → <Val f={c.field} v={c.new_value} />
            {c.note && <span className="muted"> · {c.note}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
