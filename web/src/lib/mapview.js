// Zoom, arrastre y seguimiento de un piloto para los mapas 2D (SessionMap y Dashboard).
import { useEffect, useRef, useState } from 'react';

export function useMapView(trackViewBox, dots, enabled) {
  const vb = trackViewBox.split(/[\s,]+/).map(Number);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState(null);
  const [follow, setFollow] = useState('');
  const svgRef = useRef(null);
  const drag = useRef(null);
  const center = useRef([0, 0]);

  useEffect(() => {
    const el = svgRef.current;
    if (!el || !enabled) return undefined;
    const onWheel = (e) => { e.preventDefault(); setZoom((z) => Math.max(1, Math.min(10, z * (e.deltaY < 0 ? 1.2 : 1 / 1.2)))); };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [enabled]);

  const z = enabled ? zoom : 1;
  const fol = enabled && follow ? dots.find((c) => String(c.id) === String(follow)) : null;
  const w = vb[2] / z, h = vb[3] / z;
  const cx = fol ? fol.x : pan?.x ?? vb[0] + vb[2] / 2;
  const cy = fol ? fol.y : pan?.y ?? vb[1] + vb[3] / 2;
  const vx = Math.max(vb[0], Math.min(vb[0] + vb[2] - w, cx - w / 2));
  const vy = Math.max(vb[1], Math.min(vb[1] + vb[3] - h, cy - h / 2));
  center.current = [vx + w / 2, vy + h / 2];
  const viewBox = z === 1 ? trackViewBox : `${vx.toFixed(2)} ${vy.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)}`;

  const handlers = enabled ? {
    onPointerDown: (e) => {
      if (zoom <= 1) return;
      drag.current = { x: e.clientX, y: e.clientY, c: [...center.current], moved: false };
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    onPointerMove: (e) => {
      const d = drag.current;
      if (!d) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const upp = w / Math.max(1, rect.width);
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < 4) return;
      d.moved = true;
      setFollow('');
      setPan({ x: d.c[0] - dx * upp, y: d.c[1] - dy * upp });
    },
    onPointerUp: () => { drag.current = null; },
    onPointerCancel: () => { drag.current = null; },
    style: { touchAction: zoom > 1 ? 'none' : 'auto', cursor: zoom > 1 ? 'grab' : 'default' },
  } : {};

  return {
    enabled, svgRef, viewBox, zoom: z, handlers, follow, dz: Math.pow(z, 0.6),
    setZoom: (v) => setZoom(Math.max(1, Math.min(10, v))),
    setFollow: (id) => { setFollow(id); if (id && zoom < 2.5) setZoom(3); },
    reset: () => { setZoom(1); setPan(null); setFollow(''); },
  };
}
