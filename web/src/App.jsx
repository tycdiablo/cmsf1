import { Suspense } from 'react';
import { lazyPage } from './lib/lazyPage';
import { Navigate, Routes, Route } from 'react-router-dom';
import Layout from './components/Layout';
import Home from './pages/Home';
import Calendar from './pages/Calendar';
import RaceDetail from './pages/RaceDetail';
import Standings from './pages/Standings';
import Teams from './pages/Teams';
import TeamDetail from './pages/TeamDetail';
import Drivers from './pages/Drivers';
import DriverDetail from './pages/DriverDetail';
import News from './pages/News';
import NewsDetail from './pages/NewsDetail';
import Rules from './pages/Rules';
import NotFound from './pages/NotFound';
import ResetPassword from './pages/ResetPassword';
import RecoverPassword from './pages/RecoverPassword';
import { Loading } from './components/ui';

// Cada página se baja recién cuando se entra: la portada pesa mucho menos
const TestDetail = lazyPage(() => import('./pages/TestDetail'));
const Transparency = lazyPage(() => import('./pages/Transparency'));
const History = lazyPage(() => import('./pages/History'));
const MyTeam = lazyPage(() => import('./pages/MyTeam'));
const Live = lazyPage(() => import('./pages/Live'));
const Prode = lazyPage(() => import('./pages/Prode'));
const Guides = lazyPage(() => import('./pages/Guides'));
const Account = lazyPage(() => import('./pages/Account'));
const Engines = lazyPage(() => import('./pages/Engines'));
const Sanctions = lazyPage(() => import('./pages/Sanctions'));
const Incidents = lazyPage(() => import('./pages/Incidents'));
const Endurance = lazyPage(() => import('./pages/Endurance'));
const EnduranceRace = lazyPage(() => import('./pages/Endurance').then((m) => ({ default: m.EnduranceRace })));
const Compare = lazyPage(() => import('./pages/Compare'));
const Tools = lazyPage(() => import('./pages/Tools'));
const Simulator = lazyPage(() => import('./pages/Simulator'));
const Market = lazyPage(() => import('./pages/Market'));
const Press = lazyPage(() => import('./pages/Press'));
const Telemetry = lazyPage(() => import('./pages/Telemetry'));
const DriverRoom = lazyPage(() => import('./pages/DriverRoom'));
const Expedientes = lazyPage(() => import('./pages/Expedientes'));
const Community = lazyPage(() => import('./pages/Community'));
const Merch = lazyPage(() => import('./pages/Merch'));
const Dashboard = lazyPage(() => import('./pages/Dashboard'));
const Admin = lazyPage(() => import('./pages/admin/Admin'));
const Track3DLab = lazyPage(() => import('./pages/dev/Track3DLab'));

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
        <Route path="incidentes" element={<Incidents />} />
        <Route path="resistencia" element={<Endurance />} />
        <Route path="resistencia/:slug" element={<EnduranceRace />} />
        <Route path="comparar" element={<Compare />} />
        <Route path="herramientas" element={<Tools />} />
        <Route path="cuenta" element={<Account />} />
        <Route path="admin/*" element={<Suspense fallback={<div className="wrap section"><Loading /></div>}><Admin /></Suspense>} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
