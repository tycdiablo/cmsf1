import { useEffect } from 'react';

const SITE = "CM'S F1";
const HOME = "CM'S F1 | El campeonato simulado de los Community Managers";
const DESC = "CM'S F1: el campeonato simulado de los Community Managers argentinos. Carreras en vivo, resultados, tablas, equipos, pilotos y noticias.";
const ORIGIN = 'https://cms-f1.netlify.app';
// Páginas de cada uno o de prueba: que los buscadores no las guarden (también están en public/robots.txt)
const PRIVATE = /^\/(admin|cuenta|mi-equipo|mi-piloto|recuperar|restablecer|laboratorio-3d|dev)(\/|$)/;
const clean = (t) => (t ?? '').replace(/\s+/g, ' ').trim();
const cut = (t) => (t.length <= 160 ? t : `${t.slice(0, 157).replace(/\s+\S*$/, '')}…`);

/** Crea o cambia una etiqueta del <head>; sin valor, la saca */
function head(tag, key, name, attr, value) {
  let el = document.head.querySelector(`${tag}[${key}="${name}"]`);
  if (!value) { el?.remove(); return; }
  if (!el) { el = document.createElement(tag); el.setAttribute(key, name); document.head.appendChild(el); }
  if (el.getAttribute(attr) !== value) el.setAttribute(attr, value);
}

/**
 * Título de la pestaña: "<lo que estás viendo> | CM'S F1". Sale de un elemento con data-title (si la página
 * lo define) o del primer h1 de la página, y se actualiza cuando la página termina de cargar sus datos.
 * También la descripción (la bajada de la página), la dirección oficial y si la pueden guardar los buscadores.
 */
export function usePageTitle(pathname) {
  useEffect(() => {
    let timer;
    const path = pathname.replace(/\/+$/, '') || '/';
    const update = () => {
      const el = document.querySelector('#main [data-title]') ?? document.querySelector('#main h1');
      const t = clean(el?.getAttribute?.('data-title') || el?.textContent);
      const next = path === '/' ? HOME : t ? `${t} | ${SITE}` : SITE;
      if (document.title !== next) document.title = next;
      const lede = path === '/' ? '' : clean(document.querySelector('#main .lede')?.textContent);
      const desc = lede.length >= 40 ? cut(lede) : path === '/' || !t ? DESC : cut(`${t}. ${DESC}`);
      const hide = PRIVATE.test(path) || !!document.querySelector('#main [data-noindex]');
      head('meta', 'name', 'description', 'content', desc);
      head('meta', 'name', 'robots', 'content', hide ? 'noindex' : null);
      head('link', 'rel', 'canonical', 'href', hide ? null : ORIGIN + path);
    };
    const obs = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(update, 250); });
    const main = document.getElementById('main');
    if (main) obs.observe(main, { childList: true, subtree: true, characterData: true });
    update();
    return () => { obs.disconnect(); clearTimeout(timer); };
  }, [pathname]);
}
