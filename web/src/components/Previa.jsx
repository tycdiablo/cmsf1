import { useEffect, useMemo, useRef, useState } from 'react';
import { trackFor } from '../lib/track';

/*
  Previa de la carrera, como en la tele: intro → cartel del GP con el relator → el circuito → la grilla de largada.
  Los audios viven en /previa/<voz>/ (ver public/previa/<voz>/manifest.json y entregas/previa/guion.md):
    apertura/bienvenida.mp3 · gp/<slug>-titulo.mp3 · gp/<slug>-intro.mp3 · grilla/presentacion(-sprint).mp3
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

export default function Previa({ onClose: close, raceName, round, session, circuit, grid, info }) {
  const voices = useManifest();
  const [voiceId, setVoiceId] = useState(() => { try { return localStorage.getItem('cmsf1-previa-voz') || ''; } catch { return ''; } });
  const voice = voices?.find((v) => v.id === voiceId) ?? voices?.[0] ?? null;
  const [stage, setStage] = useState('intro');
  const [shown, setShown] = useState(-1); // índice de la grilla que se está presentando
  const [skipKey, setSkipKey] = useState(0);
  const audioRef = useRef(null); // el audio del relator que está sonando
  const musicRef = useRef(null);
  const fadeRef = useRef(null);
  const ctrl = useRef(null);
  const sprint = session === 'sprint';
  const track = useMemo(() => trackFor(circuit), [circuit]);
  const slug = circuit?.slug ?? '';

  const has = (p) => !!voice?.files.has(p);

  // Música de fondo: arranca con el cartel del GP, baja cuando habla el relator y se apaga suave al cerrar.
  const MUSIC_VOL = 0.42, MUSIC_UNDER = 0.14;
  const fadeMusic = (to, ms = 500, then) => {
    const m = musicRef.current;
    if (!m) return;
    clearInterval(fadeRef.current);
    const from = m.volume, steps = Math.max(1, Math.round(ms / 40));
    let i = 0;
    fadeRef.current = setInterval(() => {
      i += 1;
      m.volume = Math.max(0, Math.min(1, from + ((to - from) * i) / steps));
      if (i >= steps) { clearInterval(fadeRef.current); then?.(); }
    }, 40);
  };
  const url = (p) => `${BASE}/${voice.id}/${p}`;
  // Audios ya bajados: así se encadenan "Tercero," + nombre + equipo sin el hueco de pedir cada archivo al momento.
  const cache = useRef(new Map());
  const clip = (p) => {
    const key = `${voice.id}/${p}`;
    let a = cache.current.get(key);
    if (!a) { a = new Audio(url(p)); a.preload = 'auto'; cache.current.set(key, a); }
    return a;
  };
  useEffect(() => {
    if (!voice) return;
    const list = ['apertura/bienvenida.mp3', `gp/${slug}-titulo.mp3`, `gp/${slug}-intro.mp3`, 'grilla/presentacion.mp3', 'grilla/presentacion-sprint.mp3', 'grilla/posicion-ultimo.mp3'];
    grid.forEach((id, i) => {
      list.push(`grilla/posicion-${String(i + 1).padStart(2, '0')}.mp3`, `pilotos/${id}-titulo.mp3`, `pilotos/${id}.mp3`);
      const t = info[id]?.team?.id; if (t) list.push(`equipos/${t}.mp3`);
    });
    list.filter((p) => voice.files.has(p)).forEach((p) => clip(p).load());
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voice?.id]);

  // Reproduce una lista de audios uno detrás del otro; los que no existen esperan `gap` ms.
  const play = async (paths, sig, gap = 900) => {
    for (const p of paths) {
      if (sig.aborted) return;
      if (!p || !voice || !has(p)) { await sleep(gap, sig); continue; }
      fadeMusic(MUSIC_UNDER, 250);
      await new Promise((res) => {
        const a = clip(p);
        audioRef.current = a;
        const done = () => { a.onended = null; a.onerror = null; res(); };
        a.onended = done; a.onerror = done;
        a.currentTime = 0;
        a.play().catch(done);
        sig.addEventListener('abort', () => { a.pause(); done(); });
      });
      fadeMusic(MUSIC_VOL, 600);
    }
  };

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
          const d = info[id];
          const last = i === grid.length - 1 && grid.length > 3;
          const pos = last && has('grilla/posicion-ultimo.mp3') ? 'grilla/posicion-ultimo.mp3' : `grilla/posicion-${String(i + 1).padStart(2, '0')}.mp3`;
          const name = has(`pilotos/${id}-titulo.mp3`) ? `pilotos/${id}-titulo.mp3` : `pilotos/${id}.mp3`;
          const team = d?.team?.id ? `equipos/${d.team.id}.mp3` : null;
          await play([pos, name, team && has(team) ? team : null].filter(Boolean), sig, 1100);
          await sleep(250, sig);
        }
        await sleep(1200, sig);
        if (!sig.aborted) setStage('fin');
      }
    })();
    return () => c.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, voices, voice?.id, skipKey]);

  useEffect(() => {
    const m = musicRef.current;
    if (!m || stage === 'intro' || !m.paused) return;
    m.volume = 0;
    m.play().then(() => fadeMusic(MUSIC_VOL, 1500)).catch(() => { /* el navegador no dejó reproducir */ });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage]);

  useEffect(() => () => { ctrl.current?.abort(); audioRef.current?.pause(); clearInterval(fadeRef.current); musicRef.current?.pause(); }, []);

  const next = () => {
    ctrl.current?.abort(); audioRef.current?.pause();
    setStage((s) => (s === 'intro' ? 'titulo' : s === 'titulo' ? 'circuito' : s === 'circuito' ? 'grilla' : 'fin'));
    setSkipKey((k) => k + 1);
  };
  const onClose = () => { ctrl.current?.abort(); audioRef.current?.pause(); if (musicRef.current && !musicRef.current.paused) fadeMusic(0, 350, close); else close(); };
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
    <div className="previa" role="dialog" aria-label="Previa de la carrera">
      <audio ref={musicRef} src={`${BASE}/musica.mp3`} preload="auto" loop />
      <div className="previa-bar">
        <span className="previa-step">{{ intro: 'Intro', titulo: 'Gran Premio', circuito: 'El circuito', grilla: 'Grilla de largada', fin: 'Previa' }[stage]}</span>
        {voices?.length > 1 && (
          <select value={voice?.id ?? ''} onChange={(e) => pickVoice(e.target.value)} aria-label="Relator">
            {voices.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
          </select>
        )}
        {stage !== 'fin' && <button type="button" className="btn small ghost" onClick={next}>Saltar ⏭</button>}
        <button type="button" className="btn small" onClick={onClose} aria-label="Cerrar la previa">✕</button>
      </div>

      {stage === 'intro' && (
        <video className="previa-video" src={`${BASE}/intro.mp4`} autoPlay playsInline onEnded={next} onError={next} />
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
                {cur.photo ? <img src={cur.photo} alt="" className="previa-photo" /> : <div className="previa-photo empty">{cur.num}</div>}
                <div className="previa-who">
                  <div className="previa-num">{cur.num}</div>
                  <div className="previa-name">{cur.name}</div>
                  <div className="previa-team">{cur.team?.logo_url ? <img src={cur.team.logo_url} alt="" /> : null}{cur.team?.name}</div>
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

      {stage === 'fin' && (
        <div className="previa-gp fin">
          <div className="previa-gp-text">
            <h1>{title}</h1>
            <p className="previa-circuit">Todo listo para la largada</p>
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
