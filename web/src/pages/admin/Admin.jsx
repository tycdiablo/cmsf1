import { Link, NavLink, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { useQuery, must } from '../../lib/useQuery';
import { supabase } from '../../lib/supabase';
import { PageHead, Loading } from '../../components/ui';
import ScrollTabs from '../../components/ScrollTabs';
import { OTRA_LIGA } from '../../components/Layout';
import Adjustments from './Adjustments';
import NewsAdmin from './NewsAdmin';
import DriversAdmin from './DriversAdmin';
import TeamsAdmin from './TeamsAdmin';
import RacesAdmin from './RacesAdmin';
import CircuitsAdmin from './CircuitsAdmin';
import InvitesAdmin from './InvitesAdmin';
import RulesAdmin from './RulesAdmin';
import SimAdmin from './SimAdmin';
import PretestsAdmin from './PretestsAdmin';
import EnginesAdmin from './EnginesAdmin';
import SanctionsAdmin from './SanctionsAdmin';
import HistoryAdmin from './HistoryAdmin';
import FeaturesAdmin from './FeaturesAdmin';
import BudgetAdmin from './BudgetAdmin';
import PastIdentityAdmin from './PastIdentityAdmin';
import Contracts from '../../components/Contracts';
import RepairsAdmin from './RepairsAdmin';
import Market from '../Market';
import ExpedientesAdmin from './ExpedientesAdmin';
import PlacasAdmin from './PlacasAdmin';
import OrgAccounts from './OrgAccounts';
import RatingProposals from './RatingProposals';
import EnduranceAdmin from './EnduranceAdmin';

export default function Admin() {
  const { loading, session, isAdmin, me } = useAuth();
  const location = useLocation();
  const pending = useQuery(isAdmin ? 'adj:pending' : null, async () =>
    supabase.from('points_adjustments').select('id, proposed_by').eq('status', 'pendiente').then(must));
  const repairsPending = useQuery(isAdmin ? 'repairs:pending' : null, async () =>
    supabase.from('repair_reports').select('id', { count: 'exact', head: true }).eq('status', 'pendiente').then((r) => r.count ?? 0));
  if (loading) return <div className="wrap section"><Loading /></div>;
  if (!session) return <Navigate to="/cuenta" replace />;
  if (!isAdmin) return <div className="wrap section"><h1 className="display h2">Sólo para admins</h1><p className="muted">Tu cuenta no tiene permisos de administración.</p></div>;
  const toReview = (pending.data ?? []).filter((p) => p.proposed_by !== me.id).length;

  const tabs = [
    ['ajustes', 'Ajustes de puntos', toReview],
    ['noticias', 'Noticias'],
    ['placas', 'Placas'],
    ['pilotos', 'Pilotos'],
    ['equipos', 'Equipos'],
    ['simulacion', 'Simulación'],
    ['resistencia', 'Resistencia'],
    ['tests', 'Tests'],
    ['motores', 'Motores'],
    ['sanciones', 'Sanciones y cobros'],
    ['reparaciones', 'Reparaciones', repairsPending.data ?? 0],
    ['contratos', 'Contratos'],
    ['expedientes', 'Expedientes'],
    ['cuentas', 'Cuentas de la organización'],
    ['valoraciones', 'Valoraciones IA'],
    ['mercado', 'Mercado de pilotos'],
    ['historico', 'Historia y datos'],
    ['calendario', 'Calendario'],
    ['circuitos', 'Circuitos'],
    ['invitaciones', 'Invitaciones'],
    ['reglamento', 'Reglamento'],
    ['presupuestos', 'Presupuestos'],
    ['identidad', 'Identidad por temporada'],
    ['funciones', 'Funciones'],
  ];
  return (
    <>
      <PageHead title="Panel" ><p className="lede">Hola, {me.display_name}. Todo lo que hagas acá queda en el registro público.</p><p style={{ margin: '12px 0 0', display: 'flex', flexWrap: 'wrap', gap: 8 }}><Link className="btn small" to="/admin/placas">Placas para redes</Link><a className="btn small ghost" href={OTRA_LIGA}>Ir a CM&#8217;S F2</a></p></PageHead>
      <div className="wrap admin">
        <ScrollTabs className="admin-nav" label="Secciones del panel" deps={[location.pathname]}>
          {tabs.map(([to, label, n]) => <NavLink key={to} to={`/admin/${to}`}>{label}{n ? <span className="badge" aria-label={`${n} pendientes`}>{n}</span> : null}</NavLink>)}
          <NavLink to="/laboratorio-3d">Laboratorio 3D</NavLink>
        </ScrollTabs>
        <Routes>
          <Route index element={<Navigate to="ajustes" replace />} />
          <Route path="ajustes" element={<Adjustments onChange={pending.reload} />} />
          <Route path="noticias" element={<NewsAdmin />} />
          <Route path="placas" element={<PlacasAdmin />} />
          <Route path="pilotos" element={<DriversAdmin />} />
          <Route path="equipos" element={<TeamsAdmin />} />
          <Route path="simulacion" element={<SimAdmin />} />
          <Route path="resistencia" element={<EnduranceAdmin />} />
          <Route path="tests" element={<PretestsAdmin />} />
          <Route path="motores" element={<EnginesAdmin />} />
          <Route path="sanciones" element={<SanctionsAdmin />} />
          <Route path="reparaciones" element={<RepairsAdmin />} />
          <Route path="mercado" element={<Market adminView />} />
          <Route path="contratos" element={<section><h2 className="h2" style={{ marginTop: 0 }}>Contratos de pilotos</h2><p className="muted">Los suben los jefes de equipo desde Mi equipo. Sólo los ven su equipo y los admins.</p><Contracts mode="admin" /></section>} />
          <Route path="expedientes" element={<ExpedientesAdmin />} />
          <Route path="cuentas" element={<OrgAccounts />} />
          <Route path="valoraciones" element={<RatingProposals />} />
          <Route path="historico" element={<HistoryAdmin />} />
          <Route path="calendario" element={<RacesAdmin />} />
          <Route path="circuitos" element={<CircuitsAdmin />} />
          <Route path="invitaciones" element={<InvitesAdmin />} />
          <Route path="reglamento" element={<RulesAdmin />} />
          <Route path="presupuestos" element={<BudgetAdmin />} />
          <Route path="identidad" element={<PastIdentityAdmin />} />
          <Route path="funciones" element={<FeaturesAdmin />} />
        </Routes>
      </div>
    </>
  );
}
