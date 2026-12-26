import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { trackFor } from '../lib/track';
import { previaCtx, unlockPreviaAudio } from '../lib/previaAudio';
import { img } from '../lib/img';
import { setCover } from '../lib/cover';
import { crearPrevia } from '../lib/previa3d';

/*
  Previa de la carrera, como en la tele: intro en video → cartel del GP y globo → la maqueta del circuito → los neumáticos →
  la grilla, fila por fila, del fondo a la primera. Después viene la vuelta de formación. Las escenas están en src/lib/previa3d.
  Los audios viven en /previa/<voz>/ (ver public/previa/<voz>/manifest.json y entregas/previa/guion.md):
    apertura/bienvenida.mp3 · gp/<slug>-titulo.mp3 · gp/<slug>-intro.mp3 · grilla/presentacion(-sprint).mp3
    datos/<slug>.mp3 (o datos/presentacion.mp3), con los neumáticos
    grilla/posicion-NN.mp3 (o posicion-ultimo) · pilotos/<id>(-titulo).mp3
  Si falta un audio, la escena dura lo de siempre y sigue: la previa funciona aunque el relator no haya grabado todo.
*/

const BASE = '/previa';
const sleep = (ms, sig) => new Promise((res) => { const t = setTimeout(res, ms); sig?.addEventListener('abort', () => { clearTimeout(t); res(); }); });

function useManifest() {
  const [voices, setVoices] = useState(null);
  useEffect(() => {
    let off = false;
    (async () => {
      try {
        const list = await fetch(`${BASE}/voces.json`).then((r) => r.json());
        const out = [];
        for (const v of list) {
          try {
            const m = await fetch(`${BASE}/${v.id}/manifest.json`).then((r) => r.json());
            out.push({ ...v, files: new Set(m.files ?? []) });
          } catch { /* voz sin manifest */ }
        }
        if (!off) setVoices(out);
      } catch { if (!off) setVoices([]); }
    })();
    return () => { off = true; };
  }, []);
  return voices;
}

const TYRES = [['S', 'Blando', '#ff2a1c', 'El más rápido'], ['M', 'Medio', '#ffe000', 'Equilibrado'], ['H', 'Duro', '#f4f4f7', 'El que más dura'], ['I', 'Intermedio', '#22b84f', 'Pista húmeda'], ['W', 'Lluvia', '#2f8ff0', 'Pista mojada']];
/** Lo que dura cada goma si el circuito no lo tiene cargado (los mismos valores que usa el motor, TYRES en sim/live.js) */
const LIFE = { S: 0.3, M: 0.5, H: 0.72, I: 0.6, W: 0.8 };
const num = (x) => String(Math.round(Number(x) * 1000) / 1000).replace('.', ',');

/** Puntos del trazado de la página (para los circuitos que no tienen maqueta) */
function trackPts(circuit) {
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', trackFor(circuit).d);
  const L = p.getTotalLength(); return Array.from({ length: 420 }, (_, i) => { const q = p.getPointAtLength((L * i) / 420); return [q.x, q.y]; });
}

/** Todo lo que muestran las escenas. Lo que se consulta aparte (calendario, ganadores, fotos) es opcional. */
async function buildData({ raceName, round, session, circuit, tech, weather, grid, info, seasonId }) {
  const soft = (q) => Promise.race([Promise.resolve(q).then((r) => r.data ?? []).catch(() => []), sleep(5000).then(() => [])]);
  // Si se abrió antes de que llegara el circuito completo, se lo pide acá
  if (!circuit?.length_km && (circuit?.slug ?? tech?.slug)) circuit = (await soft(supabase.from('circuits').select('*').eq('slug', circuit?.slug ?? tech.slug)))[0] ?? circuit;
  const [cal, wins, fotos, seas] = await Promise.all([
    seasonId ? soft(supabase.from('races').select('name, round, status, circuits(slug)').eq('season_id', seasonId).order('round')) : [],
    circuit?.id ? soft(supabase.from('race_results').select('driver_id, drivers(name), races!inner(circuit_id, status, seasons(number, hidden))').eq('position', 1).eq('session', 'carrera').eq('races.circuit_id', circuit.id).eq('races.status', 'terminada')) : [],
    soft(supabase.from('drivers').select('id, placa_photos').in('id', grid)),
    seasonId ? soft(supabase.from('seasons').select('name').eq('id', seasonId)) : [],
  ]);
  const laps = Number(tech?.laps ?? circuit?.laps) || null, life = (k) => { const v = Number(tech?.tyre_life?.[k]) || LIFE[k]; return v > 0 && laps ? Math.max(1, Math.round((v > 5 ? v / 100 : v) * laps)) : null; };
  const drs = Array.isArray(tech?.drs_zones) ? tech.drs_zones.length : Number(tech?.drs_zones ?? (Array.isArray(circuit?.drs_zones) ? circuit.drs_zones.length : circuit?.drs_zones)) || 0;
  const w = wins.filter((x) => x.races?.seasons && !x.races.seasons.hidden).sort((a, b) => a.races.seasons.number - b.races.seasons.number), cnt = {};
  for (const x of w) cnt[x.drivers?.name] = (cnt[x.drivers?.name] ?? 0) + 1;
  const top = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0], ph = Object.fromEntries(fotos.map((f) => [f.id, Object.fromEntries(Object.entries(f.placa_photos ?? {}).map(([k, u]) => [k, img(u, 1200)]))])), sprint = session === 'sprint', last = w.at(-1);
  return {
    slug: circuit?.slug ?? tech?.slug ?? '', place: circuit?.city || circuit?.name || raceName, country: circuit?.country || raceName, round: round ? `Fecha ${round}` : "CM'S F1",
    title: ['Gran Premio', `de ${raceName}`], kicker: `${sprint ? 'Sprint' : "CM'S F1"}${round ? ` • Fecha ${round}` : ''}`, year: seas[0]?.name ?? '', sprint,
    laps, km: circuit?.length_km ? num(circuit.length_km) : null, turns: Number(tech?.turns ?? circuit?.turns) || 0, drs, sectors: tech?.sectors ?? null, trackPts: trackPts(circuit),
    winners: w.length ? [[`${w.length > 1 ? 'Primer ganador' : 'Ganador'} · T${w[0].races.seasons.number}`, w[0].drivers?.name], top && top[1] > 1 ? [`Más victorias · ${top[1]}`, top[0]] : null, w.length > 1 ? [`Último ganador · T${last.races.seasons.number}`, last.drivers?.name] : null].filter(Boolean) : [],
    data: [['Se pierde en boxes', tech?.pit_loss_ms ? `${Math.round(tech.pit_loss_ms / 1000)} s` : null], ['Zonas de DRS', drs || null], ['Prob. de lluvia', weather?.rain_prob != null ? `${Math.round(weather.rain_prob)} %` : null], ['Aire / pista', weather?.air_c != null && weather?.track_c != null ? `${Math.round(weather.air_c)}° / ${Math.round(weather.track_c)}°` : null]],
    tyres: TYRES.map(([k, name, color, note]) => ({ k, name, color, note, laps: life(k) })),
    calendar: cal.filter((r) => r.status !== 'anulada').map((r) => ({ slug: r.circuits?.slug, name: r.name, now: r.round === round })),
    grid: grid.map((id) => { const x = info[id] ?? {}; return { id, name: x.name ?? `#${id}`, num: x.number ?? null, code: x.code ?? '', team: x.team?.name ?? '', color: x.color ?? '#888888', color2: x.team?.color_secondary, logo: img(x.team?.logo_url, 400) ?? null, photos: Object.keys(ph[id] ?? {}).length ? ph[id] : x.photo ? { cuerpo: x.photo } : {} }; }),
  };
}

export default function Previa({ onClose: close, raceName, round, session, circuit, tech, weather, grid, info, seasonId, toFormation = null, auto = false, from = 'intro' }) {
  const voices = useManifest();
  const [voiceId, setVoiceId] = useState(() => { try { return localStorage.getItem('cmsf1-previa-voz') || ''; } catch { return ''; } });
  const voice = voices?.find((v) => v.id === voiceId) ?? voices?.[0] ?? null;
  const [stage, setStage] = useState(from);
  const [mute, setMute] = useState(false); // el navegador no dejó arrancar con sonido (la previa se abrió sola)
  const video = useRef(null);
  const [skipKey, setSkipKey] = useState(0);
  const ctrl = useRef(null);
  const sprint = session === 'sprint';
  const slug = circuit?.slug ?? '';
  const left = useRef(toFormation); left.current = toFormation;

  // Las escenas: se arman mientras corre el video y se dibujan cuadro a cuadro según el reloj de `now3d`
  const host = useRef(null), stage3d = useRef(null), now3d = useRef(null); // { name, t0, D, st }
  const [ready3d, setReady3d] = useState(false);
  useEffect(() => {
    let off = false, raf = 0, P = null; const timers = [];
    (async () => {
      try { P = await crearPrevia(host.current, await buildData({ raceName, round, session, circuit, tech, weather, grid, info, seasonId })); } catch (e) { console.warn('previa', e); }
      if (off) { P?.dispose(); return; }
      stage3d.current = P; if (!P) { setReady3d(true); return; }
      // Con el video se arman de a una; si se entra más tarde, primero lo que falta ver y recién ahí arranca (así no se traba en el medio)
      const need = { intro: 0, titulo: 0, circuito: 2, neumaticos: 3 }[from] ?? 4, names = ['titulo', 'globo', 'circuito', 'neumaticos'].slice(need);
      if (from === 'intro') names.forEach((n, i) => timers.push(setTimeout(() => P.prepare(n), 100 + i * 900)));
      else for (const n of names) { P.prepare(n); await new Promise((r) => { setTimeout(r, 30); }); if (off) return; }
      setReady3d(true);
      const draw = () => { raf = requestAnimationFrame(draw); const c = now3d.current; if (!c) return; const T = performance.now(), t = (T - c.t0) / 1000; try { c.draw ? c.draw(P, t, T) : P.frame(c.name, Math.min(t, c.D ?? P.DUR[c.name]), c.D); } catch (e) { console.warn('previa', e); now3d.current = null; } };
      draw();
    })();
    return () => { off = true; cancelAnimationFrame(raf); timers.forEach(clearTimeout); stage3d.current?.dispose(); stage3d.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setCover(true); return () => setCover(false); }, []);

  const has = (p) => !!voice?.files.has(p);

  // Sonido con Web Audio: un volumen para la voz y otro para la música (en celulares el volumen de <audio> no se respeta).
  const MUSIC_VOL = 0.6, MUSIC_UNDER = 0.22;
  const audio = useRef(null); // { ctx, voice: GainNode, music: GainNode }
  const voiceSrc = useRef(null); // lo que está diciendo el relator
  const musicSrc = useRef(null);
  if (!audio.current) {
    const c = previaCtx();
    if (c) {
      const v = c.createGain(); v.gain.value = 1; v.connect(c.destination);
      const m = c.createGain(); m.gain.value = 0; m.connect(c.destination);
      audio.current = { ctx: c, voice: v, music: m };
    }
  }
  const fadeMusic = (to, ms = 500) => {
    const a = audio.current; if (!a) return;
    const g = a.music.gain, now = a.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(to, now + ms / 1000);
  };
  // Cada audio se baja y decodifica una sola vez (así se encadenan "Tercero," + nombre sin huecos).
  const buffers = useRef(new Map());
  const load = (path) => {
    const a = audio.current; if (!a) return Promise.resolve(null);
    if (!buffers.current.has(path)) {
      buffers.current.set(path, fetch(path).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('sin audio'))))
        .then((b) => new Promise((res, rej) => a.ctx.decodeAudioData(b, res, rej))).catch(() => null));
    }
    return buffers.current.get(path);
  };
  const url = (p) => `${BASE}/${voice.id}/${p}`;
  useEffect(() => {
    if (!voice) return;
    const list = ['apertura/bienvenida.mp3', `gp/${slug}-titulo.mp3`, `gp/${slug}-intro.mp3`, `datos/${slug}.mp3`, 'datos/presentacion.mp3', 'grilla/presentacion.mp3', 'grilla/presentacion-sprint.mp3', 'grilla/posicion-ultimo.mp3'];
    grid.forEach((id, i) => list.push(`grilla/posicion-${String(i + 1).padStart(2, '0')}.mp3`, `pilotos/${id}-titulo.mp3`, `pilotos/${id}.mp3`));
    list.filter((p) => voice.files.has(p)).forEach((p) => load(url(p)));
    load(`${BASE}/musica.mp3`);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voice?.id]);

  // Reproduce una lista de audios uno detrás del otro; los que no existen esperan `gap` ms.
  const play = async (paths, sig, gap = 900) => {
    for (const p of paths) {
      if (sig.aborted) return;
      const buf = p && voice && has(p) ? await load(url(p)) : null;
      if (sig.aborted) return;
      if (!buf || !audio.current) { await sleep(gap, sig); continue; }
      const a = audio.current;
      if (a.ctx.state !== 'running') await Promise.race([a.ctx.resume().catch(() => {}), sleep(300, sig)]);
      if (sig.aborted) return;
      // Sin permiso para el sonido: la pantalla avanza igual, al ritmo del relato
      if (a.ctx.state !== 'running') { setMute(true); await sleep(buf.duration * 1000, sig); continue; }
      setMute(false);
      fadeMusic(MUSIC_UNDER, 250);
      await new Promise((res) => {
        const src = a.ctx.createBufferSource();
        src.buffer = buf; src.connect(a.voice);
        voiceSrc.current = src;
        const done = () => { src.onended = null; res(); };
        src.onended = done;
        sig.addEventListener('abort', () => { try { src.stop(); } catch { /* ya terminó */ } done(); });
        src.start();
      });
      fadeMusic(MUSIC_VOL, 600);
    }
  };
  const stopVoice = () => { try { voiceSrc.current?.stop(); } catch { /* ya terminó */ } };

  const secs = async (paths) => { let t = 0; for (const p of paths) if (voice && has(p)) t += (await load(url(p)))?.duration ?? 0; return t; };
  // Secuencia completa (arranca después del video)
  useEffect(() => {
    if (stage === 'intro' || stage === 'fin' || !voices || !ready3d) return undefined;
    const c = new AbortController();
    ctrl.current = c;
    const sig = c.signal, start = performance.now(), run = (o) => { now3d.current = { t0: performance.now(), ...o }; };
    const until = (s) => sleep(Math.max(0, s * 1000 - (performance.now() - start)), sig); // segundos desde que empezó la escena
    (async () => {
      if (stage === 'titulo') {
        const a = ['apertura/bienvenida.mp3'], hi = await secs(a), D = Math.max(17.8, hi + 6.4); if (sig.aborted) return;
        run({ draw: (P, t) => (t < 5 ? P.frame('titulo', t) : P.frame('globo', Math.min(t - 5, D - 5), D - 5)) });
        await until(0.5); await play(a, sig, 100);
        await until(D - 3.1); await play([`gp/${slug}-titulo.mp3`], sig, 100); // justo cuando aparece el nombre del país
        await until(D); if (!sig.aborted) setStage('circuito');
      } else if (stage === 'circuito') {
        const a = [`gp/${slug}-intro.mp3`], D = Math.max(21.9, (await secs(a)) + 3.2); if (sig.aborted) return;
        run({ name: 'circuito', D });
        await until(1.4); await play(a, sig, 100);
        await until(D); if (!sig.aborted) setStage('neumaticos');
      } else if (stage === 'neumaticos') {
        const a = [has(`datos/${slug}.mp3`) ? `datos/${slug}.mp3` : 'datos/presentacion.mp3'], D = Math.max(12.4, (await secs(a)) + 3); if (sig.aborted) return;
        run({ name: 'neumaticos', D });
        await until(1.6); await play(a, sig, 100);
        await until(D); if (!sig.aborted) setStage('grilla');
      } else if (stage === 'grilla') {
        const a = [sprint ? 'grilla/presentacion-sprint.mp3' : 'grilla/presentacion.mp3'], D = Math.max(5.1, (await secs(a)) + 1.3); if (sig.aborted) return;
        // Si se abrió sola y no da el tiempo para todas las filas, arranca más adelante: lo que no puede faltar es la pole
        const all = Math.ceil(grid.length / 2), fit = auto && left.current > 0 ? Math.max(1, Math.floor((left.current / 1000 - D - 3) / 6.4)) : all, st = { row: Math.min(all, fit) - 1, at: 0, leave: 0, end: 0 };
        run({ draw: (P, t, T) => (!st.at ? P.frame('cartel', Math.min(t, D), D) : P.frame('filas', t, 0, { row: st.row, rt: (T - st.at) / 1000, next: st.leave ? Math.min(1, (T - st.leave) / 480) : 0, end: st.end ? Math.min(1, (T - st.end) / 900) : 0 })) });
        await until(0.5); await play(a, sig, 100); await until(D);
        for (; st.row >= 0; st.row--) {
          if (sig.aborted) return;
          st.at = performance.now(); st.leave = 0; await sleep(420, sig);
          for (const i of [st.row * 2 + 1, st.row * 2]) {
            const id = grid[i]; if (id == null || sig.aborted) continue;
            const last = i === grid.length - 1 && grid.length > 3;
            const pos = last && has('grilla/posicion-ultimo.mp3') ? 'grilla/posicion-ultimo.mp3' : `grilla/posicion-${String(i + 1).padStart(2, '0')}.mp3`;
            await play([pos, has(`pilotos/${id}-titulo.mp3`) ? `pilotos/${id}-titulo.mp3` : `pilotos/${id}.mp3`], sig, 1000);
            await sleep(180, sig);
          }
          await sleep(Math.max(st.row ? 0 : 1500, 3600 - (performance.now() - st.at)), sig);
          if (st.row > 0) { st.leave = performance.now(); await sleep(480, sig); } else break;
        }
        st.end = performance.now(); await sleep(900, sig);
        if (!sig.aborted) setStage('fin');
      }
    })();
    return () => c.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, ready3d, voices, voice?.id, skipKey]);

  // Música de fondo desde el cartel del GP, en loop
  useEffect(() => {
    const a = audio.current;
    if (!a || stage === 'intro' || musicSrc.current) return;
    let off = false;
    load(`${BASE}/musica.mp3`).then((buf) => {
      if (off || !buf || musicSrc.current) return;
      if (a.ctx.state !== 'running') a.ctx.resume().catch(() => {});
      const src = a.ctx.createBufferSource();
      src.buffer = buf; src.loop = true; src.connect(a.music);
      src.start();
      musicSrc.current = src;
      fadeMusic(voiceSrc.current ? MUSIC_UNDER : MUSIC_VOL, 1500);
    });
    return () => { off = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage]);

  // Al abrirse sola el navegador puede no dejar el video con sonido: arranca sin sonido y aparece el botón para prenderlo
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    v.play().catch(() => { if (video.current !== v || v.ended) return; v.muted = true; setMute(true); v.play().catch(() => {}); });
  }, []);
  const soundOn = () => { unlockPreviaAudio(); if (video.current) { video.current.muted = false; video.current.play().catch(() => {}); } setMute(false); };
  const stopAll = () => {
    ctrl.current?.abort(); stopVoice();
    const m = musicSrc.current; musicSrc.current = null;
    if (m) { try { m.stop(audio.current.ctx.currentTime + 0.4); } catch { /* ya paró */ } }
  };
  useEffect(() => () => stopAll(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const next = () => {
    unlockPreviaAudio();
    ctrl.current?.abort(); stopVoice();
    setStage((s) => ({ intro: 'titulo', titulo: 'circuito', circuito: 'neumaticos', neumaticos: 'grilla' })[s] ?? 'fin');
    setSkipKey((k) => k + 1);
  };
  const onClose = () => { fadeMusic(0, 350); stopAll(); close(); };
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') closeRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const pickVoice = (id) => { setVoiceId(id); try { localStorage.setItem('cmsf1-previa-voz', id); } catch { /* sin almacenamiento */ } };

  const title = `${sprint ? 'Sprint · ' : ''}Gran Premio de ${raceName}`;

  return (
    <div className="previa" role="dialog" aria-label="Previa de la carrera" onPointerDown={unlockPreviaAudio}>
      <div className="previa-bar">
        <span className="previa-step">{stage === 'fin' ? 'Previa' : ''}</span>
        {voices?.length > 1 && (
          <select value={voice?.id ?? ''} onChange={(e) => pickVoice(e.target.value)} aria-label="Relator">
            {voices.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
          </select>
        )}
        {mute && <button type="button" className="btn small" onClick={soundOn}>🔊 Activar sonido</button>}
        {stage !== 'fin' && <button type="button" className="btn small ghost" onClick={next}>Saltar ⏭</button>}
        <button type="button" className="btn small" onClick={onClose} aria-label="Cerrar la previa">✕</button>
      </div>

      {stage === 'intro' && (
        <video ref={video} className="previa-video" src={`${BASE}/intro.mp4?v=2`} playsInline onEnded={next} onError={next} />
      )}

      <div ref={host} className="previa-3d" hidden={stage === 'intro' || stage === 'fin'}
        role="img" aria-label={stage === 'grilla' ? `${sprint ? 'Grilla de la sprint' : 'Grilla de largada'}: ${grid.map((id, i) => `${i + 1}, ${info[id]?.name ?? id}`).join('; ')}` : title} />
      {!ready3d && stage !== 'intro' && stage !== 'fin' && <p className="previa-load">Preparando la previa…</p>}

      {stage === 'fin' && (
        <div className="previa-gp fin">
          <div className="previa-gp-text">
            <h1>{title}</h1>
            <p className="previa-circuit">{toFormation > 0 && toFormation < 600000 ? <>La vuelta de formación arranca en <b>{Math.floor(Math.ceil(toFormation / 1000) / 60)}:{String(Math.ceil(toFormation / 1000) % 60).padStart(2, '0')}</b></> : 'Todo listo para la largada'}</p>
            <div className="btn-row" style={{ justifyContent: 'center' }}>
              <button type="button" className="btn" onClick={() => { setStage('titulo'); setSkipKey((k) => k + 1); }}>Ver de nuevo</button>
              <button type="button" className="btn ghost" onClick={onClose}>Ir a la transmisión</button>
            </div>
          </div>
        </div>
      )}

      {stage !== 'intro' && <div className="previa-credit">{voice ? `Relato: ${voice.label}` : 'Sin relato cargado'}</div>}
    </div>
  );
}
