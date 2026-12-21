import { teamVars } from '../lib/format';
import { img } from '../lib/img';

/** Foto de la noticia; si no tiene, una placa oscura con el logo del equipo (o el de CM'S F1). */
export default function NewsImage({ news, team }) {
  if (news.image_url) return <img src={img(news.image_url, 1200)} alt="" />;
  return (
    <div className="news-ph" style={teamVars(team)}>
      <img src={img(team?.logo_url, 320) ?? '/logo-cmsf1-mark.webp'} alt="" />
    </div>
  );
}
