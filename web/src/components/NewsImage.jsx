import { teamVars } from '../lib/format';

/** Foto de la noticia; si no tiene, una placa oscura con el logo del equipo (o el de CM'S F1). */
export default function NewsImage({ news, team }) {
  if (news.image_url) return <img src={news.image_url} alt="" />;
  return (
    <div className="news-ph" style={teamVars(team)}>
      <img src={team?.logo_url ?? '/logo-cmsf1-mark.webp'} alt="" />
    </div>
  );
}
