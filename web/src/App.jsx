import { lazy, Suspense } from 'react';
import { Navigate, Routes, Route } from 'react-router-dom';
import Layout from './components/Layout';
import Home from './pages/Home';
import Calendar from './pages/Calendar';
import RaceDetail from './pages/RaceDetail';
import TestDetail from './pages/TestDetail';
import Standings from './pages/Standings';
import Teams from './pages/Teams';
import TeamDetail from './pages/TeamDetail';
import Drivers from './pages/Drivers';
import DriverDetail from './pages/DriverDetail';
import News from './pages/News';
import NewsDetail from './pages/NewsDetail';
import Transparency from './pages/Transparency';
import History from './pages/History';
import Rules from './pages/Rules';
import MyTeam from './pages/MyTeam';
import Live from './pages/Live';
import Prode from './pages/Prode';
import Guides from './pages/Guides';
import Account from './pages/Account';
import Engines from './pages/Engines';
import Sanctions from './pages/Sanctions';
import Tools from './pages/Tools';
import NotFound from './pages/NotFound';
import Simulator from './pages/Simulator';
import Market from './pages/Market';
import Press from './pages/Press';
const Telemetry = lazy(() => import('./pages/Telemetry'));
import ResetPassword from './pages/ResetPassword';
import RecoverPassword from './pages/RecoverPassword';
import DriverRoom from './pages/DriverRoom';
import Expedientes from './pages/Expedientes';
import Community from './pages/Community';
import Merch from './pages/Merch';
import { Loading } from './components/ui';

const Dashboard = lazy(() => import('./pages/Dashboard'));
const Admin = lazy(() => import('./pages/admin/Admin'));
const Track3DLab = lazy(() => import('./pages/dev/Track3DLab'));

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="vivo" element={<Live />} />
        <Route path="laboratorio-3d" element={<Suspense fallback={<Loading />}><Track3DLab /></Suspense>} />
        <Route path="dev/3d" element={<Suspense fallback={<Loading />}><Track3DLab /></Suspense>} />
        <Route path="dashboard" element={<Suspense fallback={<div className="wrap section"><Loading /></div>}><Dashboard /></Suspense>} />
        <Route path="dashboard/:simId" element={<Suspense fallback={<div className="wrap section"><Loading /></div>}><Dashboard /></Suspense>} />
        <Route path="calendario" element={<Calendar />} />
        <Route path="carreras/:id" element={<RaceDetail />} />
        <Route path="tests/:id" element={<TestDetail />} />
        <Route path="clasificacion" element={<Standings />} />
        <Route path="equipos" element={<Teams />} />
        <Route path="equipos/:slug" element={<TeamDetail />} />
        <Route path="pilotos" element={<Drivers />} />
        <Route path="pilotos/:slug" element={<DriverDetail />} />
        <Route path="noticias" element={<News />} />
        <Route path="noticias/:slug" element={<NewsDetail />} />
        <Route path="transparencia" element={<Transparency />} />
        <Route path="reglamento" element={<Rules />} />
        <Route path="mi-equipo" element={<MyTeam />} />
        <Route path="mi-piloto" element={<DriverRoom />} />
        <Route path="comunidad" element={<Community />} />
        <Route path="tienda" element={<Merch />} />
        <Route path="comunidad/equipos/:slug" element={<Community />} />
        <Route path="expedientes" element={<Expedientes />} />
        <Route path="historia" element={<History />} />
        <Route path="verificar" element={<Navigate to="/transparencia" replace />} />
        <Route path="prode" element={<Prode />} />
        <Route path="mercado" element={<Market />} />
        <Route path="telemetria" element={<Suspense fallback={<div className="wrap section"><Loading /></div>}><Telemetry /></Suspense>} />
        <Route path="telemetria/:simId" element={<Suspense fallback={<div className="wrap section"><Loading /></div>}><Telemetry /></Suspense>} />
        <Route path="prensa" element={<Press />} />
        <Route path="prensa/:simId" element={<Press />} />
        <Route path="recuperar" element={<RecoverPassword />} />
        <Route path="restablecer" element={<ResetPassword />} />
        <Route path="simulador" element={<Simulator />} />
        <Route path="guias" element={<Guides />} />
        <Route path="guias/:slug" element={<Guides />} />
        <Route path="motores" element={<Engines />} />
        <Route path="sanciones" element={<Sanctions />} />
        <Route path="herramientas" element={<Tools />} />
        <Route path="cuenta" element={<Account />} />
        <Route path="admin/*" element={<Suspense fallback={<div className="wrap section"><Loading /></div>}><Admin /></Suspense>} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
