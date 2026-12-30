// Resistencia: circuitos, reloj y datos en vivo. La transmisión llega por WebSocket cada 5 s; entre mensajes se dibuja con lo que ya llegó.
import { useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';
import { useQuery, must } from './useQuery';
import { onTopic, freshTopic } from './liveChannel';
import { poll } from './poll';
import { trackProfile } from './telemetry';
import { CIRCUITS } from '../sim/endurance';

const DELAY = 6.5; // segundos de atraso: siempre hay un mensaje más adelante para dibujar suave

export const useEnduroRaces = () => useQuery('enduro:races', () => supabase.from('endurance_races').select('id, slug, circuit, name, starts_at, hours, status, hidden, over, rain, notes, grid, results').order('starts_at', { nullsFirst: false }).then(must));
export const useEntries = (id) => useQuery(id ? `enduro:entries:${id}` : null, () => supabase.from('endurance_entries').select('*').eq('race_id', id).order('num').then(must));

/** Trazado real (© OpenStreetMap) con la tabla «parte del tiempo de vuelta → punto del dibujo». */
export function useEnduroTrack(slug) {
  return useQuery(slug ? `enduro:track:${slug}` : null, async () => {
    const r = await fetch(`/resistencia/${slug}.json`);
    if (!r.ok) throw new Error('No se pudo cargar el circuito.');
    const T = await r.json(), C = CIRCUITS[slug], n = T.pts.length / 2, pts = Array.from({ length: n }, (_, i) => [T.pts[2 * i], T.pts[2 * i + 1]]);
    const d = `M${pts.map((p) => p.join(' ')).join('L')}Z`, v = trackProfile({ d }, { lengthKm: C.km, baseLapMs: C.lap.HYP * 1000 }).v;
    const cum = [0]; for (const x of v) cum.push(cum.at(-1) + 1 / x);
    const tot = cum.at(-1);
    const dist = (f) => { const u = (((f % 1) + 1) % 1) * tot; let a = 0, b = v.length; while (b - a > 1) { const m = (a + b) >> 1; if (cum[m] <= u) a = m; else b = m; } return (a + (u - cum[a]) / (cum[b] - cum[a])) / v.length; };
    const at = (g) => { const u = (((g % 1) + 1) % 1) * n, i = Math.floor(u) % n, k = u - Math.floor(u), p = pts[i], q = pts[(i + 1) % n]; return [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]; };
    const part = (a, b) => { const i = Math.floor(a * n), j = Math.ceil(b * n), o = []; for (let k = i; k <= j; k++) o.push(pts[k % n].join(' ')); return `M${o.join('L')}`; };
    const zones = Array.from({ length: C.zones }, (_, z) => part(dist(z / C.zones), z + 1 === C.zones ? 1 : dist((z + 1) / C.zones)));
    return { ...T, d, at, point: (f) => at(dist(f)), zones };
  });
}

/** Foto, eventos y reloj de una carrera. `now()` = segundo de carrera que se está mostrando; `pos(id, t)` = vueltas de un auto en ese momento. */
export function useEnduroLive(race) {
  const id = race?.id, on = !!race && race.status !== 'programada' || (race?.grid != null);
  const [snap, setSnap] = useState(null), [events, setEvents] = useState([]), [ready, setReady] = useState(false);
  const R = useRef(null);
  if (!R.current || R.current.id !== id) R.current = { id, buf: [], lag: Infinity, seq: 0 };
  const start = race?.starts_at ? new Date(race.starts_at).getTime() / 1000 : null;
  useEffect(() => {
    if (!id || !on) { setSnap(null); setEvents([]); return undefined; }
    const S = R.current; let alive = true, all = [];
    const add = (list) => { const got = new Set(all.map((e) => e.seq)), more = list.filter((e) => !got.has(e.seq)); if (more.length) { all = [...more, ...all].sort((a, b) => b.seq - a.seq).slice(0, 400); S.seq = Math.max(S.seq, all[0].seq); setEvents(all); } };
    const take = (d, live) => {
      if (!alive || !d || (S.buf.length && d.h <= S.buf.at(-1).h)) return;
      if (live && start) S.lag = Math.min(S.lag, Date.now() / 1000 - start - d.h);
      S.buf.push({ h: d.h, p: new Map(d.cars.map((c) => [c.id, c])) }); if (S.buf.length > 8) S.buf.shift();
      setSnap(d);
    };
    const pull = async () => {
      if (S.done || (S.seq && freshTopic(`enduro:${id}`, 16000))) return;
      const [a, b] = await Promise.all([
        supabase.from('endurance_snap').select('data').eq('race_id', id).maybeSingle().then(must),
        supabase.from('endurance_events').select('seq, t, kind, text, cars, lvl').eq('race_id', id).gt('seq', S.seq).order('seq', { ascending: false }).limit(150).then(must)]);
      if (!alive) return;
      if (a?.data) { if (start && !a.data.done && S.lag === Infinity) S.lag = Date.now() / 1000 - start - a.data.h; take(a.data); if (a.data.done) S.done = true; }
      add(b); setReady(true);
    };
    S.buf = []; S.lag = Infinity; S.seq = 0; S.done = false;
    const off = race.status === 'terminada' ? () => {} : onTopic(`enduro:${id}`, ({ ev, ...d }) => { take(d, true); if (ev) add(ev); if (d.done) S.done = true; });
    const stop = poll(pull, 10000);
    return () => { alive = false; off(); stop(); };
  }, [id, on, race?.status, start]);
  const now = () => { const S = R.current, last = S.buf.at(-1); if (!last) return 0; if (S.done || S.lag === Infinity || !start) return last.h; return Math.max(0, Math.min(last.h + 4, Date.now() / 1000 - start - S.lag - DELAY)); };
  const pos = (car, t) => {
    const B = R.current.buf; if (!B.length) return null;
    let j = B.findIndex((x) => x.h >= t); if (j < 0) j = B.length - 1;
    const b = B[j].p.get(car), a = j ? B[j - 1].p.get(car) : null; if (!b) return null;
    if (!a || B[j].h === B[j - 1].h) return { p: b.p, s: b.s };
    const k = Math.max(0, Math.min(1.8, (t - B[j - 1].h) / (B[j].h - B[j - 1].h)));
    return { p: a.p + (b.p - a.p) * k, s: k < 1 ? a.s : b.s };
  };
  return { snap, events, ready, now, pos };
}

/** Los autos propios (jefe del equipo o quien cargó el código): nafta, gomas, frenos, pilotos y plan. */
export function useEnduroWall(raceId, active) {
  const [cars, setCars] = useState(null), stop = useRef(null);
  useEffect(() => {
    if (!raceId || !active) { setCars(null); return undefined; }
    let alive = true, none = 0;
    const s = poll(async () => { if (none > 1) return; const { data, error } = await supabase.rpc('endurance_wall', { p_race: raceId }); if (error || !alive) return; none = data.length ? 0 : none + 1; setCars(data); }, 10000);
    stop.current = () => { none = 0; s.now(); };
    return () => { alive = false; s(); };
  }, [raceId, active]);
  return { cars, reload: () => stop.current?.() };
}
