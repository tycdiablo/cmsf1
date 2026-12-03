import { Link } from 'react-router-dom';
import { useBase } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { money, teamVars } from '../lib/format';
import { Loading, ErrorBox, Empty, PageHead, TeamLink } from '../components/ui';
import AttrBars from '../components/AttrBars';

export const ENGINE_ATTRS = [
  ['power', 'Potencia'], ['top_speed', 'Velocidad punta'], ['acceleration', 'Aceleración'], ['durability', 'Durabilidad'],
  ['efficiency', 'Eficiencia'], ['drivability', 'Conducibilidad'], ['cooling', 'Refrigeración'],
];

export default function Engines() {
  const base = useBase();
  const q = useQuery('engines:public', async () => {
    const [engines, assigned, st] = await Promise.all([
      supabase.from('engines').select('*').eq('active', true).order('name').then(must),
      supabase.from('team_engines').select('season_id, team_id, engine_id').then(must),
      supabase.from('settings').select('engine_works_pct, engine_sale_pct, engine_customer_pct').single().then(must),
    ]);
    return { engines, assigned, st };
  });
  const b = base.data;
  const cur = b?.current;
  return (
    <>
      <PageHead title="Motores">
        <p className="lede">Los motores los crean los admins, incluso a nombre de una escudería que los fabrica y los vende a otros equipos.</p>
      </PageHead>
      <div className="wrap section" style={{ paddingTop: 16 }}>
        <ErrorBox error={base.error || q.error} />
        {!q.data || !b ? <Loading rows={5} /> : (
          <>
            <div className="panel pad" style={{ marginBottom: 20 }}>
              <h2 className="h3" style={{ marginTop: 0 }}>Cómo se pagan</h2>
              <ul className="muted" style={{ margin: 0, paddingLeft: 18 }}>
                <li>El equipo que fabrica un motor y lo usa él mismo paga el <strong>{q.data.st.engine_works_pct} %</strong> de su precio.</li>
                <li>Un equipo cliente paga el <strong>{q.data.st.engine_customer_pct} %</strong>.</li>
                <li>El fabricante cobra el <strong>{q.data.st.engine_sale_pct} %</strong> del precio por cada motor que vende.</li>
              </ul>
              <p className="faint" style={{ marginBottom: 0, fontSize: '0.85rem' }}>Los porcentajes los pueden cambiar los admins desde el panel y cada cambio queda en el <Link to="/transparencia">registro público</Link>. El precio es por los dos autos.</p>
            </div>
            {!q.data.engines.length ? <Empty title="Todavía no hay motores cargados">Cuando los admins los creen, aparecen acá con todos sus atributos.</Empty> : (
              <div className="grid two">
                {q.data.engines.map((e) => {
                  const maker = b.team[e.builder_team_id];
                  const users = q.data.assigned.filter((a) => a.engine_id === e.id && a.season_id === cur?.id).map((a) => b.team[a.team_id]).filter(Boolean);
                  return (
                    <article key={e.id} className="panel pad engine-card" style={teamVars(maker)}>
                      <header>
                        <h3 className="display h3">{e.name}</h3>
                        <span>{e.profile && <span className="tag red">{e.profile}</span>} <strong>{money(e.price)}</strong></span>
                      </header>
                      <p className="muted" style={{ margin: 0 }}>Fabricante: {maker ? <TeamLink team={maker} /> : 'Independiente'}</p>
                      {e.description && <p style={{ margin: 0 }}>{e.description}</p>}
                      <AttrBars items={ENGINE_ATTRS.map(([k, l]) => [l, e[k]])} color={maker?.color_primary} />
                      {users.length > 0 && <p className="faint" style={{ margin: 0 }}>Lo usan en {cur?.name}: {users.map((t, i) => <span key={t.id}>{i > 0 && ', '}<TeamLink team={t} /></span>)}</p>}
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
