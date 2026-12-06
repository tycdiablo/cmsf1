import { useEffect } from 'react';

const SITE = "CM'S F1";
const clean = (t) => (t ?? '').replace(/\s+/g, ' ').trim();

/**
 * Título de la pestaña: "<lo que estás viendo> | CM'S F1". Sale de un elemento con data-title (si la página
 * lo define) o del primer h1 de la página, y se actualiza cuando la página termina de cargar sus datos.
 */
export function usePageTitle(pathname) {
  useEffect(() => {
    let timer;
    const update = () => {
      const el = document.querySelector('#main [data-title]') ?? document.querySelector('#main h1');
      const t = clean(el?.getAttribute?.('data-title') || el?.textContent);
      const next = t && pathname !== '/' ? `${t} | ${SITE}` : SITE;
      if (document.title !== next) document.title = next;
    };
    const obs = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(update, 250); });
    const main = document.getElementById('main');
    if (main) obs.observe(main, { childList: true, subtree: true, characterData: true });
    update();
    return () => { obs.disconnect(); clearTimeout(timer); };
  }, [pathname]);
}
