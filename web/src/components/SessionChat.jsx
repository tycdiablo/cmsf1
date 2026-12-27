import { poll } from '../lib/poll';
import { onChat, anyFresh } from '../lib/liveChannel';
import { useCallback, useEffect, useRef, useState } from 'react';
import { img } from '../lib/img';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';

const PRIVATE = 'equipo:';
const hhmm = (iso) => new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' });

/** Redimensiona una imagen en el navegador. square=true devuelve un cuadrado (stickers). */
async function shrink(file, max, { square = false, type = 'image/jpeg', quality = 0.82 } = {}) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = square ? max : Math.round(bmp.width * scale);
  const h = square ? max : Math.round(bmp.height * scale);
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  if (square) {
    const s = Math.min(max / bmp.width, max / bmp.height);
    const dw = bmp.width * s, dh = bmp.height * s;
    ctx.drawImage(bmp, (w - dw) / 2, (h - dh) / 2, dw, dh);
  } else ctx.drawImage(bmp, 0, 0, w, h);
  return new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('No se pudo procesar la imagen.'))), type, quality));
}

/** Con `team`, el archivo va al depósito privado del equipo y se guarda como "equipo:<ruta>" (se abre con dirección firmada). */
async function uploadChat(uid, blob, ext, contentType, team = null) {
  const bucket = team ? 'chat-equipo' : 'chat';
  const path = `${team ? team + '/' : ''}${uid}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage.from(bucket).upload(path, blob, { cacheControl: '31536000', contentType, upsert: false });
  if (error) throw error;
  if (team) return PRIVATE + path;
  return supabase.storage.from('chat').getPublicUrl(path).data.publicUrl;
}

function useMediaUrl(raw) {
  const priv = raw?.startsWith(PRIVATE);
  const [url, setUrl] = useState(priv ? null : raw);
  useEffect(() => {
    if (!priv) { setUrl(raw); return undefined; }
    let alive = true;
    supabase.storage.from('chat-equipo').createSignedUrl(raw.slice(PRIVATE.length), 6 * 3600)
      .then(({ data }) => { if (alive) setUrl(data?.signedUrl ?? null); }, () => {});
    return () => { alive = false; };
  }, [raw, priv]);
  return url;
}

function Bubble({ m, mine, canDelete, onDelete }) {
  const url = useMediaUrl(m.media_url);
  return (
    <li className={'chat-msg' + (mine ? ' mine' : '')}>
      <div className="chat-meta"><strong>{m.user_name}</strong><span className="faint"> · {hhmm(m.created_at)}</span>
        {canDelete && <button className="chat-del" onClick={() => onDelete(m)} aria-label="Borrar mensaje">×</button>}</div>
      {m.kind === 'texto' && <p>{m.body}</p>}
      {m.kind === 'imagen' && url && <a href={url} target="_blank" rel="noreferrer"><img className="chat-img" src={url === m.media_url ? img(url, 800) : url} alt="Foto del chat" loading="lazy" /></a>}
      {m.kind === 'sticker' && <img className="chat-sticker" src={img(m.media_url, 320)} alt="Sticker" loading="lazy" />}
      {m.kind === 'audio' && url && <audio controls preload="none" src={url} />}
      {m.kind !== 'texto' && m.body && <p>{m.body}</p>}
    </li>
  );
}

export default function SessionChat({ raceId, session }) {
  const { session: auth, me, isAdmin } = useAuth();
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState(false);
  const [stickers, setStickers] = useState([]);
  const [rec, setRec] = useState(null);
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(0);
  const [canal, setCanal] = useState('sesion'); // 'sesion' (público) o 'equipo' (privado)
  const [myTeam, setMyTeam] = useState(me?.role === 'piloto' ? null : me?.team_id ?? null);
  const [teamReady, setTeamReady] = useState(!!me?.team_id && me.role !== 'piloto');
  const lastId = useRef(0);
  const loadingRef = useRef(false);
  const list = useRef(null);
  const recorder = useRef(null);

  // Si se va de la página grabando, se apaga el micrófono y no se manda nada
  useEffect(() => () => { const mr = recorder.current; if (mr?.state === 'recording') { mr.discard = true; mr.stop(); } }, []);

  // Otros botones de la página (por ejemplo el del dashboard) pueden abrir el chat
  useEffect(() => { const h = () => setOpen(true); window.addEventListener('cmsf1-open-chat', h); return () => window.removeEventListener('cmsf1-open-chat', h); }, []);

  // Equipo propio para el canal privado: el perfil del jefe ya lo trae; el del piloto puede venir sin team_id
  useEffect(() => {
    let alive = true;
    if (me?.team_id && me.role !== 'piloto') { setMyTeam(me.team_id); setTeamReady(true); return undefined; }
    if (!me?.driver_id) { setTeamReady(true); return undefined; }
    supabase.from('season_entries').select('team_id, seasons!inner(status)').eq('driver_id', me.driver_id).eq('seasons.status', 'activa').limit(1)
      .then(({ data }) => { if (alive) { setMyTeam(data?.[0]?.team_id ?? null); setTeamReady(true); } }, () => { if (alive) setTeamReady(true); });
    return () => { alive = false; };
  }, [me?.id, me?.role, me?.team_id, me?.driver_id]);

  const canalTeam = canal === 'equipo' ? myTeam : null;
  const load = useCallback(async () => {
    if (!raceId || !session || loadingRef.current) return;
    if (canal === 'equipo' && !canalTeam) return;
    loadingRef.current = true;
    try {
      let q = supabase.from('session_chat').select('*').eq('race_id', raceId).eq('session', session);
      q = canalTeam ? q.eq('team_id', canalTeam) : q.is('team_id', null);
      const { data, error } = lastId.current
        ? await q.gt('id', lastId.current).order('id').limit(100)
        : await q.order('id', { ascending: false }).limit(80).then((r) => ({ data: (r.data ?? []).reverse(), error: r.error }));
      if (error) {
        return; // corte de red: se vuelve a pedir en el próximo refresco
      }
      if (data?.length) {
        lastId.current = Math.max(lastId.current, data[data.length - 1].id);
        // Dedupe por id: el envío pide la lista de nuevo y el refresco automático puede traer lo mismo
        setMsgs((old) => {
          const seenIds = new Set(old.map((m) => m.id));
          const fresh = data.filter((m) => !seenIds.has(m.id));
          return fresh.length ? [...old, ...fresh].slice(-300) : old;
        });
      }
    } finally { loadingRef.current = false; }
  }, [raceId, session, canal, canalTeam]);

  useEffect(() => {
    lastId.current = 0; setMsgs([]); setSeen(0);
    // Con el WebSocket de la transmisión, el aviso de mensaje nuevo llega solo; el chat de equipo sigue preguntando
    let at = 0, soon = null;
    const ask = () => { at = Date.now(); return load(); };
    const stop = poll(() => (at && canal !== 'equipo' && anyFresh() && Date.now() - at < 60000 ? null : ask()), 7000);
    const off = canal === 'equipo' ? null : onChat(() => { clearTimeout(soon); soon = setTimeout(ask, 200 + Math.random() * 600); });
    return () => { stop(); off?.(); clearTimeout(soon); };
  }, [load]);

  useEffect(() => { const el = list.current; if (el) el.scrollTop = el.scrollHeight; }, [msgs.length, open]);
  // Mientras está abierto, todo lo que llega queda leído; cerrado, cuenta los mensajes nuevos de los demás
  useEffect(() => { if (open && msgs.length) setSeen(msgs[msgs.length - 1].id); }, [open, msgs]);
  useEffect(() => { if (!seen && msgs.length) setSeen(msgs[msgs.length - 1].id); }, [msgs, seen]);
  const unread = open ? 0 : msgs.filter((m) => m.id > seen && m.user_id !== auth?.user?.id).length;

  const loadStickers = useCallback(async () => {
    const { data } = await supabase.from('chat_stickers').select('*').order('id', { ascending: false }).limit(60);
    setStickers(data ?? []);
  }, []);
  useEffect(() => { if (panel) loadStickers(); }, [panel, loadStickers]);

  const send = async (row) => {
    setBusy(true); setErr(null);
    const { error } = await supabase.from('session_chat').insert({ race_id: raceId, session, user_id: me?.id ?? auth?.user?.id, team_id: canalTeam, ...row });
    setBusy(false);
    if (error) { setErr(error.message); return false; }
    await load();
    return true;
  };
  const sendText = async (e) => {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    if (await send({ kind: 'texto', body })) setText('');
  };
  const sendImage = async (file) => {
    if (!file) return;
    try {
      setBusy(true);
      const blob = await shrink(file, 1280);
      const url = await uploadChat(auth.user.id, blob, 'jpg', 'image/jpeg', canalTeam);
      await send({ kind: 'imagen', media_url: url });
    } catch (x) { setErr(x.message); setBusy(false); }
  };
  const makeSticker = async (file) => {
    if (!file) return;
    try {
      setBusy(true);
      const blob = await shrink(file, 512, { square: true, type: 'image/webp', quality: 0.9 });
      const url = await uploadChat(auth.user.id, blob, 'webp', 'image/webp');
      const { error } = await supabase.from('chat_stickers').insert({ url, name: file.name.replace(/\.[^.]+$/, '').slice(0, 30) || 'Sticker', created_by: auth.user.id });
      if (error) throw error;
      await loadStickers();
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  const toggleRec = async () => {
    if (rec) { recorder.current?.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = ['audio/webm', 'audio/mp4', 'audio/ogg'].find((m) => window.MediaRecorder?.isTypeSupported?.(m)) ?? '';
      const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const chunks = [];
      mr.ondataavailable = (ev) => chunks.push(ev.data);
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        clearTimeout(mr.timer);
        if (mr.discard) return;
        setRec(null);
        const type = (mr.mimeType || 'audio/webm').split(';')[0];
        const blob = new Blob(chunks, { type });
        if (blob.size < 800) return;
        try {
          setBusy(true);
          const url = await uploadChat(auth.user.id, blob, type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm', type, canalTeam);
          await send({ kind: 'audio', media_url: url });
        } catch (x) { setErr(x.message); setBusy(false); }
      };
      mr.start();
      mr.timer = setTimeout(() => mr.state === 'recording' && mr.stop(), 60000);
      recorder.current = mr;
      setRec(true);
    } catch { setErr('No se pudo acceder al micrófono.'); }
  };
  const del = async (m) => {
    const { error } = await supabase.from('session_chat').delete().eq('id', m.id);
    if (!error) setMsgs((old) => old.filter((x) => x.id !== m.id));
  };
  const delSticker = async (s) => {
    if (!confirm('¿Borrar este sticker?')) return;
    const { error } = await supabase.from('chat_stickers').delete().eq('id', s.id);
    if (!error) setStickers((old) => old.filter((x) => x.id !== s.id));
  };

  if (!raceId || !session) return null;
  return (
    <>
    <button type="button" className={'chat-fab' + (open ? ' on' : '')} onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? 'Cerrar el chat' : `Abrir el chat${unread ? ` (${unread} sin leer)` : ''}`}>
      <span aria-hidden="true">{open ? '×' : '💬'}</span>
      {unread > 0 && <b className="chat-unread">{unread > 99 ? '99+' : unread}</b>}
    </button>
    {open && (
    <section className="chat panel chat-float" aria-label="Chat de la sesión">
      <h2 className="h3 chat-title">Chat</h2>
      {teamReady && myTeam && (
        <div className="seg chat-canal" role="tablist" aria-label="Canal del chat">
          <button type="button" role="tab" aria-selected={canal === 'sesion'} className={canal === 'sesion' ? 'on' : ''} onClick={() => setCanal('sesion')}>Sesión</button>
          <button type="button" role="tab" aria-selected={canal === 'equipo'} className={canal === 'equipo' ? 'on' : ''} onClick={() => setCanal('equipo')}>Mi equipo</button>
        </div>
      )}
      <ul className="chat-list" ref={list} aria-live="polite">
        {!msgs.length && <li className="faint chat-empty">{canal === 'equipo' ? 'El canal privado de tu equipo está vacío. Acá solo los ven ustedes.' : 'Todavía no escribió nadie. Rompé el hielo.'}</li>}
        {msgs.map((m) => <Bubble key={m.id} m={m} mine={m.user_id === auth?.user?.id} canDelete={isAdmin || m.user_id === auth?.user?.id} onDelete={del} />)}
      </ul>
      {err && <div className="msg err" role="alert">{err}</div>}
      {!auth ? (
        <p className="chat-login"><Link to="/cuenta">Iniciá sesión</Link> para chatear.</p>
      ) : (
        <>
          {panel && (
            <div className="chat-stickers" role="group" aria-label="Stickers">
              <label className="btn small dark" style={{ cursor: 'pointer' }}>
                Crear sticker<input type="file" accept="image/*" className="sr-only" onChange={(e) => { makeSticker(e.target.files?.[0]); e.target.value = ''; }} />
              </label>
              {stickers.map((s) => (
                <span key={s.id} className="st">
                  <button type="button" onClick={async () => { if (await send({ kind: 'sticker', media_url: s.url })) setPanel(false); }} aria-label={`Enviar sticker ${s.name}`}><img src={s.url} alt={s.name} loading="lazy" /></button>
                  {(isAdmin || s.created_by === auth.user.id) && <button type="button" className="x" onClick={() => delSticker(s)} aria-label="Borrar sticker">×</button>}
                </span>
              ))}
              {!stickers.length && <span className="faint">Todavía no hay stickers: subí una imagen y queda para todos.</span>}
            </div>
          )}
          <form className="chat-form" onSubmit={sendText}>
            <label className="chat-btn" title="Foto" aria-label="Enviar foto">📷<input type="file" accept="image/*" className="sr-only" onChange={(e) => { sendImage(e.target.files?.[0]); e.target.value = ''; }} /></label>
            <button type="button" className="chat-btn" onClick={() => setPanel(!panel)} aria-expanded={panel} aria-label="Stickers">🙂</button>
            <button type="button" className={'chat-btn' + (rec ? ' rec' : '')} onClick={toggleRec} aria-label={rec ? 'Detener y enviar audio' : 'Grabar audio'}>{rec ? '■' : '🎤'}</button>
            <input value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder="Escribí un mensaje…" aria-label="Mensaje" />
            <button className="btn small" disabled={busy || !text.trim()}>Enviar</button>
          </form>
        </>
      )}
    </section>
    )}
    </>
  );
}
