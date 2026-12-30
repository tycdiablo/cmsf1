import { isBoss } from '../lib/deleg';
import { Suspense, useEffect, useState } from 'react';
import PageBoundary from './PageBoundary';
import { Loading } from './ui';
import { NavLink, Link, Outlet, useLocation } from 'react-router-dom';
import { usePageTitle } from '../lib/title';
import Logo from './Logo';
import { useAuth } from '../lib/auth';
import { useLiveRace } from '../lib/live';
import TopCountdown from './TopCountdown';
import AnimPrefs from './AnimPrefs';

// Menú de arriba corto; el resto va en el menú del celular y en el pie.
const LINKS = [
  ['/noticias', 'Noticias'],
  ['/calendario', 'Calendario'],
  ['/clasificacion', 'Tablas'],
  ['/equipos', 'Equipos'],
  ['/pilotos', 'Pilotos'],
  ['/mercado', 'Mercado'],
  ['/prode', 'Prode'],
  ['/simulador', 'Simulador'],
];
const MORE = [
  ['/resistencia', 'Resistencia'],
  ['/comunidad', 'Comunidad'],
  ['/tienda', 'Tienda'],
  ['/expedientes', 'Expedientes'],
  ['/telemetria', 'Telemetría'],
  ['/prensa', 'Prensa'],
  ['/reglamento', 'Reglamento'],
  ['/guias', 'Guías'],
  ['/historia', 'Historia'],
  ['/transparencia', 'Transparencia'],
  ['/motores', 'Motores'],
  ['/comparar', 'Cara a cara'],
  ['/incidentes', 'Incidentes'],
  ['/sanciones', 'Sanciones'],
  ['/herramientas', 'Herramientas'],
];

/** La página de la otra categoría: el acceso lo ven sólo los admins. */
export const OTRA_LIGA = 'https://cms-f2.netlify.app';

function useTheme() {
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem('cmsf1-theme'); } catch { return null; }
  });
  useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme;
    try { if (theme) localStorage.setItem('cmsf1-theme', theme); } catch { /* sin storage */ }
  }, [theme]);
  const effective = theme ?? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  return [effective, () => setTheme(effective === 'dark' ? 'light' : 'dark')];
}

function ThemeIcon({ theme }) {
  return theme === 'dark' ? (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 7a5 5 0 100 10 5 5 0 000-10zm0-5h0v3h0zM12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" stroke="currentColor" strokeWidth="2" /></svg>
  ) : (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M21 14.5A9 9 0 019.5 3a9 9 0 1011.5 11.5z" /></svg>
  );
}

export default function Layout() {
  const [theme, toggle] = useTheme();
  const [open, setOpen] = useState(false);
  const { session, me, isAdmin } = useAuth();
  const loc = useLocation();
  usePageTitle(loc.pathname);
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); }, [loc.pathname]);
  const live = useLiveRace();

  return (
    <>
      <a className="skip" href="#main">Saltar al contenido</a>
      <TopCountdown />
      <header className="top">
        <div className="wrap">
          <Link to="/" className="brand" aria-label="CM'S F1, inicio"><Logo /></Link>
          <nav className="nav" aria-label="Principal">
            {LINKS.map(([to, label]) => <NavLink key={to} to={to}>{label}</NavLink>)}
          </nav>
          {live && <Link className="live-pill top-live" to="/vivo"><span className="live-dot on" aria-hidden="true" />En vivo</Link>}
          <Link className="icon-btn" to="/comunidad" aria-label="Comunidad" title="Comunidad de equipos">
            <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4V5z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /><path d="M8 9h8M8 12h5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
          </Link>
          <button className="icon-btn" onClick={toggle} aria-label={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}>
            <ThemeIcon theme={theme} />
          </button>
          {(isBoss(me) || me?.deleg) && <Link className="icon-btn" to="/mi-equipo">Mi equipo</Link>}
          {me?.role === 'piloto' && me?.driver_id && <Link className="icon-btn" to="/mi-piloto">Mi piloto</Link>}
          {isAdmin && <Link className="icon-btn" to="/admin">Panel</Link>}
          {isAdmin && <a className="icon-btn otra-liga" href={OTRA_LIGA} title="Ir a la página de CM'S F2">F2</a>}
          <Link className="icon-btn" to="/cuenta">{session ? (me?.display_name?.split(' ')[0] ?? 'Cuenta') : 'Ingresar'}</Link>
          <button className="icon-btn burger" aria-expanded={open} aria-controls="drawer" aria-label="Menú" onClick={() => setOpen(!open)}>
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
              {open ? <path d="M5 5l14 14M19 5L5 19" stroke="currentColor" strokeWidth="2.5" /> : <path d="M3 6h18M3 12h18M3 18h12" stroke="currentColor" strokeWidth="2.5" />}
            </svg>
          </button>
        </div>
      </header>
      <nav id="drawer" className={'drawer' + (open ? ' open' : '')} aria-label="Menú móvil" hidden={!open}>
        <NavLink to="/" end>Inicio</NavLink>
        {live && <NavLink to="/vivo">En vivo</NavLink>}
        {[...LINKS, ...MORE].map(([to, label]) => <NavLink key={to} to={to}>{label}</NavLink>)}
        {(isBoss(me) || me?.deleg) && <NavLink to="/mi-equipo">Mi equipo</NavLink>}
        {me?.role === 'piloto' && me?.driver_id && <NavLink to="/mi-piloto">Mi piloto</NavLink>}
        {isAdmin && <NavLink to="/admin">Panel admin</NavLink>}
        {isAdmin && <a href={OTRA_LIGA}>Ir a CM&#8217;S F2</a>}
      </nav>
      <main id="main">
        {/* La página entra con un fundido (se apaga en Animaciones, abajo de todo) */}
        <div className="page-anim" key={loc.pathname}>
          <PageBoundary><Suspense fallback={<div className="wrap section"><Loading rows={6} /></div>}><Outlet /></Suspense></PageBoundary>
        </div>
      </main>
      <footer className="foot">
        <div className="wrap">
          <div>
            <div style={{ width: 120 }}><Logo full /></div>
            <p style={{ maxWidth: '52ch' }}>
              CM&#8217;S F1 es un campeonato simulado de la comunidad. No tiene relación con la Fórmula 1 ni con la FIA.
              Todo cambio queda en el <Link to="/transparencia">registro público</Link>.
            </p>
          </div>
          <div className="foot-links">
            <Link to="/calendario">Calendario</Link>
            <Link to="/clasificacion">Tablas</Link>
            <Link to="/historia">Temporadas anteriores</Link>
            <Link to="/reglamento">Reglamento</Link>
            <Link to="/mercado">Mercado de pilotos</Link>
            <Link to="/prensa">Conferencias de prensa</Link>
            <Link to="/comunidad">Comunidad de equipos</Link>
            <Link to="/expedientes">Expedientes</Link>
            <Link to="/prode">Prode</Link>
            <Link to="/guias">Guías</Link>
            <Link to="/guias/por-que-no-se-puede-amanar">¿Se puede amañar?</Link>
            <Link to="/transparencia">Transparencia</Link>
            <Link to="/motores">Motores</Link>
            <Link to="/resistencia">Resistencia</Link>
            <Link to="/comparar">Cara a cara</Link>
            <Link to="/incidentes">Incidentes</Link>
            <Link to="/sanciones">Sanciones</Link>
            <Link to="/herramientas">Herramientas</Link>
            <Link to="/cuenta">Mi cuenta</Link>
          </div>
        </div>
        <div className="wrap">
          <details className="foot-anim">
            <summary>✨ Animaciones de la página</summary>
            <AnimPrefs compact />
          </details>
        </div>
      </footer>
    </>
  );
}
