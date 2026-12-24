import { useEffect, useMemo, useRef, useState } from 'react';
import { img } from '../lib/img';
import { trackFor } from '../lib/track';
import { previaCtx, unlockPreviaAudio } from '../lib/previaAudio';

/*
  Previa de la carrera, como en la tele: intro → cartel del GP con el relator → el circuito → la grilla de largada → los
  datos para seguirla (cuánto dura cada goma, boxes, DRS, clima). Después viene la vuelta de formación.
  Los audios viven en /previa/<voz>/ (ver public/previa/<voz>/manifest.json y entregas/previa/guion.md):
    apertura/bienvenida.mp3 · gp/<slug>-titulo.mp3 · gp/<slug>-intro.mp3 · grilla/presentacion(-sprint).mp3
    datos/<slug>.mp3 (o datos/presentacion.mp3)
    grilla/posicion-NN.mp3 (o posicion-ultimo) · pilotos/<id>(-titulo).mp3 · equipos/<id>.mp3
  Si falta un audio, la pantalla se queda un rato y sigue: la previa funciona aunque el relator no haya grabado todo.
*/

const BASE = '/previa';
const KIND = { velocidad: 'Circuito de alta velocidad', mixto: 'Circuito mixto', lento: 'Circuito lento y técnico' };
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

const TYRES = [['S', 'Blando', '#e10600'], ['M', 'Medio', '#ffd12e'], ['H', 'Duro', '#f4f4f7'], ['I', 'Intermedio', '#22a84a'], ['W', 'Lluvia', '#2f7fe0']];
/** Datos para seguir la carrera: cuántas vueltas aguanta cada goma (Panel → Circuitos), boxes, DRS y clima. */
function RaceData({ tech, circuit, weather, title }) {
  const laps = Number(tech?.laps) || 0;
  const life = (k) => { const v = Number(tech?.tyre_life?.[k]); return v > 0 && laps ? Math.max(1, Math.round((v > 5 ? v / 100 : v) * laps)) : null; };
  const drs = Array.isArray(tech?.drs_zones) ? tech.drs_zones.length : Number(tech?.drs_zones ?? (Array.isArray(circuit?.drs_zones) ? circuit.drs_zones.length : 0)) || 0;
  const n1 = (x) => String(Math.round(Number(x) * 10) / 10).replace('.', ',');
  const facts = [
    laps ? [laps, 'vueltas'] : null,
    tech?.pit_loss_ms ? [`${Math.round(tech.pit_loss_ms / 1000)} s`, 'se pierden al parar en boxes'] : null,
    drs ? [drs, drs === 1 ? 'zona de DRS' : 'zonas de DRS'] : null,
    weather?.rain_prob != null ? [`${Math.round(weather.rain_prob)} %`, 'probabilidad de lluvia'] : null,
    weather?.air_c != null ? [`${n1(weather.air_c)}°`, 'en el aire'] : null,
    weather?.track_c != null ? [`${n1(weather.track_c)}°`, 'en la pista'] : null,
  ].filter(Boolean);
  return (
    <div className="previa-data">
      <div className="previa-gp-text"><h2>Neumáticos</h2><p className="previa-circuit">{title} · cuánto dura cada goma</p></div>
      <ul className="previa-tyres">
        {TYRES.map(([k, name, color], i) => {
          const n = life(k);
          return (
            <li key={k} style={{ '--c': color, animationDelay: `${0.25 + i * 0.35}s` }}>
              <svg viewBox="0 0 100 100" aria-hidden="true">
                <circle cx="50" cy="50" r="48" fill="#17171f" /><circle cx="50" cy="50" r="37" fill="none" stroke={color} strokeWidth="6" strokeDasharray="88 28.2" transform="rotate(-38 50 50)" />
                <circle cx="50" cy="50" r="27" fill="#0a0a0f" stroke="#33333f" strokeWidth="2" /><text x="50" y="61" textAnchor="middle" fontSize="32" fontWeight="900" fill={color}>{k}</text>
              </svg>
              <div><strong>{name}</strong>{n ? <span><b>{n}</b> vueltas</span> : <span>—</span>}{n ? <i><em style={{ width: `${Math.min(100, (n / laps) * 100)}%` }} /></i> : null}</div>
            </li>
          );
        })}
      </ul>
      <div className="previa-facts">{facts.map(([v, l]) => <div key={l}><b>{v}</b><span>{l}</span></div>)}</div>
    </div>
  );
}

export default function Previa({ onClose: close, raceName, round, session, circuit, tech, weather, grid, info, toFormation = null, auto = false, from = 'intro' }) {
  const voices = useManifest();
  const [voiceId, setVoiceId] = useState(() => { try { return localStorage.getItem('cmsf1-previa-voz') || ''; } catch { return ''; } });
  const voice = voices?.find((v) => v.id === voiceId) ?? voices?.[0] ?? null;
  const [stage, setStage] = useState(from);
  const [mute, setMute] = useState(false); // el navegador no dejó arrancar con sonido (la previa se abrió sola)
  const video = useRef(null);
  const [shown, setShown] = useState(-1); // índice de la grilla que se está presentando
  const [skipKey, setSkipKey] = useState(0);
  const ctrl = useRef(null);
  const sprint = session === 'sprint';
  const track = useMemo(() => trackFor(circuit), [circuit]);
  const slug = circuit?.slug ?? '';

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

  // Secuencia completa (arranca después del video)
  useEffect(() => {
    if (stage === 'intro' || !voices) return undefined;
    const c = new AbortController();
    ctrl.current = c;
    const sig = c.signal;
    (async () => {
      if (stage === 'titulo') {
        await sleep(600, sig);
        await play(['apertura/bienvenida.mp3', `gp/${slug}-titulo.mp3`], sig, 2200);
        await sleep(500, sig);
        if (!sig.aborted) setStage('circuito');
      } else if (stage === 'circuito') {
        await sleep(400, sig);
        await play([`gp/${slug}-intro.mp3`], sig, 6000);
        await sleep(600, sig);
        if (!sig.aborted) setStage('grilla');
      } else if (stage === 'grilla') {
        setShown(-1);
        await play([sprint ? 'grilla/presentacion-sprint.mp3' : 'grilla/presentacion.mp3'], sig, 1500);
        for (let i = 0; i < grid.length; i++) {
          if (sig.aborted) return;
          setShown(i);
          const id = grid[i];
          const last = i === grid.length - 1 && grid.length > 3;
          const pos = last && has('grilla/posicion-ultimo.mp3') ? 'grilla/posicion-ultimo.mp3' : `grilla/posicion-${String(i + 1).padStart(2, '0')}.mp3`;
          const name = has(`pilotos/${id}-titulo.mp3`) ? `pilotos/${id}-titulo.mp3` : `pilotos/${id}.mp3`;
          await play([pos, name], sig, 1100);
          await sleep(300, sig);
        }
        await sleep(1200, sig);
        if (!sig.aborted) setStage('datos');
      } else if (stage === 'datos') {
        const t0 = Date.now();
        await sleep(500, sig);
        await play([has(`datos/${slug}.mp3`) ? `datos/${slug}.mp3` : 'datos/presentacion.mp3'], sig, 100);
        await sleep(Math.max(1500, 18000 - (Date.now() - t0)), sig); // que dé tiempo a leer
        if (!sig.aborted) setStage('fin');
      }
    })();
    return () => c.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, voices, voice?.id, skipKey]);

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
    setStage((s) => (s === 'intro' ? 'titulo' : s === 'titulo' ? 'circuito' : s === 'circuito' ? 'grilla' : s === 'grilla' ? 'datos' : 'fin'));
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

  const cur = shown >= 0 ? info[grid[shown]] : null;
  const title = `${sprint ? 'Sprint · ' : ''}Gran Premio de ${raceName}`;

  return (
    <div className="previa" role="dialog" aria-label="Previa de la carrera" onPointerDown={unlockPreviaAudio}>
      <div className="previa-bar">
        <span className="previa-step">{{ intro: 'Intro', titulo: 'Gran Premio', circuito: 'El circuito', grilla: 'Grilla de largada', datos: 'Datos de la carrera', fin: 'Previa' }[stage]}</span>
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

      {(stage === 'titulo' || stage === 'circuito') && (
        <div className={'previa-gp ' + stage}>
          <svg className="previa-track" viewBox={track.viewBox} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
            <path d={track.d} pathLength="1" className="previa-track-bg" />
            <path d={track.d} pathLength="1" className="previa-track-line" />
          </svg>
          <div className="previa-gp-text">
            {round ? <div className="previa-round">Fecha {round}</div> : null}
            <h1>{title}</h1>
            <div className="previa-circuit">{circuit?.name}</div>
            {stage === 'circuito' && (
              <div className="previa-facts">
                {circuit?.length_km ? <div><b>{String(circuit.length_km).replace('.', ',')}</b><span>km</span></div> : null}
                {circuit?.laps ? <div><b>{circuit.laps}</b><span>vueltas</span></div> : null}
                {circuit?.turns ? <div><b>{circuit.turns}</b><span>curvas</span></div> : null}
                {circuit?.kind ? <div className="wide"><span>{KIND[circuit.kind] ?? circuit.kind}</span></div> : null}
              </div>
            )}
          </div>
        </div>
      )}

      {stage === 'grilla' && (
        <div className="previa-grid">
          <div className="previa-card" key={shown} style={{ '--team': cur?.color ?? '#e10600' }}>
            {cur ? (
              <>
                <div className="previa-pos">{shown === 0 ? 'POLE' : `P${shown + 1}`}</div>
                {cur.photo ? <img src={img(cur.photo, 900)} alt="" className="previa-photo" /> : <div className="previa-photo empty">{cur.num}</div>}
                <div className="previa-who">
                  <div className="previa-num">{cur.num}</div>
                  <div className="previa-name">{cur.name}</div>
                  <div className="previa-team">{cur.team?.logo_url ? <img src={img(cur.team.logo_url, 160)} alt="" /> : null}{cur.team?.name}</div>
                </div>
              </>
            ) : <div className="previa-wait">{sprint ? 'Grilla de la sprint' : 'Grilla de largada'}</div>}
          </div>
          <ol className="previa-list">
            {grid.map((id, i) => {
              const d = info[id];
              return (
                <li key={id} className={(i <= shown ? 'on ' : '') + (i === shown ? 'cur' : '')} style={{ '--team': d?.color ?? '#888' }}>
                  <span className="p">{i + 1}</span><span className="n">{d?.name ?? `#${id}`}</span>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {stage === 'datos' && <RaceData tech={tech ?? circuit} circuit={circuit} weather={weather} title={title} />}

      {stage === 'fin' && (
        <div className="previa-gp fin">
          <div className="previa-gp-text">
            <h1>{title}</h1>
            <p className="previa-circuit">{toFormation > 0 && toFormation < 600000 ? <>La vuelta de formación arranca en <b>{Math.floor(Math.ceil(toFormation / 1000) / 60)}:{String(Math.ceil(toFormation / 1000) % 60).padStart(2, '0')}</b></> : 'Todo listo para la largada'}</p>
            <div className="btn-row" style={{ justifyContent: 'center' }}>
              <button type="button" className="btn" onClick={() => { setShown(-1); setStage('titulo'); setSkipKey((k) => k + 1); }}>Ver de nuevo</button>
              <button type="button" className="btn ghost" onClick={onClose}>Ir a la transmisión</button>
            </div>
          </div>
        </div>
      )}

      {stage !== 'intro' && <div className="previa-credit">{voice ? `Relato: ${voice.label}` : 'Sin relato cargado'}</div>}
    </div>
  );
}
