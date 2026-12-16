import { useEffect, useRef, useState } from 'react';

/** Barra de pestañas con flechas a los costados para correrla (además del dedo o la ruedita). */
export default function ScrollTabs({ className = '', label, children, deps = [] }) {
  const ref = useRef(null);
  const [edge, setEdge] = useState({ l: false, r: false });
  const check = () => {
    const el = ref.current; if (!el) return;
    setEdge({ l: el.scrollLeft > 4, r: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
  };
  useEffect(() => {
    const el = ref.current; if (!el) return;
    // la pestaña activa siempre a la vista
    const on = el.querySelector('.active, [aria-current="page"], .on');
    if (on) el.scrollLeft = Math.max(0, on.offsetLeft - el.clientWidth / 2 + on.clientWidth / 2);
    check();
    const ro = new ResizeObserver(check); ro.observe(el);
    return () => ro.disconnect();
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (dir) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.7, behavior: 'smooth' });
  return (
    <div className="scroll-tabs">
      <button type="button" className="st-arrow left" aria-label="Ver secciones anteriores" disabled={!edge.l} onClick={() => go(-1)}>‹</button>
      <nav ref={ref} className={className} aria-label={label} onScroll={check}>{children}</nav>
      <button type="button" className="st-arrow right" aria-label="Ver más secciones" disabled={!edge.r} onClick={() => go(1)}>›</button>
    </div>
  );
}
