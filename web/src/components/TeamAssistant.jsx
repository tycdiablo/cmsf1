import { useState } from 'react';
import { img } from '../lib/img';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useQuery, must, invalidate } from '../lib/useQuery';
import { ai } from '../lib/ai';

const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
async function uploadTeamPhoto(slug, file) {
  const ext = TYPES[file.type];
  if (!ext) throw new Error(`${file.name}: subila en JPG, PNG, WEBP o GIF.`);
  if (file.size > 8 * 1024 * 1024) throw new Error(`${file.name}: pesa más de 8 MB.`);
  const path = `teams/${slug}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage.from('media').upload(path, file, { cacheControl: '31536000', contentType: file.type });
  if (error) throw error;
  return supabase.storage.from('media').getPublicUrl(path).data.publicUrl;
}

/** Al final de "Mi equipo": sugerencias de la IA y galería de fotos del equipo. */
export default function TeamAssistant({ team }) {
  const { me } = useAuth();
  const [tips, setTips] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const photos = useQuery(`mine:photos:${team.id}`, async () => supabase.from('team_photos').select('*').eq('team_id', team.id).order('sort').then(must), [team.id]);
  const ask = async () => {
    setBusy(true); setErr(null);
    try { setTips((await ai({ kind: 'team_tips', team_id: me.role === 'admin' ? team.id : undefined })).tips); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const add = async (files) => {
    setBusy(true); setErr(null);
    try {
      let i = photos.data?.length ?? 0;
      for (const f of files) {
        const url = await uploadTeamPhoto(team.slug, f);
        const r = await supabase.from('team_photos').insert({ team_id: team.id, url, sort: i++ });
        if (r.error) throw r.error;
      }
      invalidate(); photos.reload();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const del = async (p) => { if (confirm('¿Borrar la foto?') && !(await supabase.from('team_photos').delete().eq('id', p.id)).error) { invalidate(); photos.reload(); } };
  return (
    <>
      <section className="section">
        <h2 className="h2">Galería del equipo</h2>
        <p className="muted">Estas fotos aparecen en el perfil público de {team.name}.</p>
        <div className="gallery">
          {(photos.data ?? []).map((p) => (
            <div key={p.id} style={{ position: 'relative' }}>
              <img src={img(p.url, 800)} alt={p.caption ?? ''} style={{ aspectRatio: '4/3', objectFit: 'cover' }} loading="lazy" />
              <button className="btn small dark" style={{ position: 'absolute', top: 6, right: 6 }} onClick={() => del(p)}>Borrar</button>
            </div>
          ))}
        </div>
        <label className="btn small dark" style={{ cursor: 'pointer', marginTop: 10, display: 'inline-flex' }}>
          {busy ? 'Subiendo…' : 'Subir fotos'}<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" disabled={busy} multiple className="sr-only" onChange={(e) => { add([...e.target.files]); e.target.value = ''; }} />
        </label>
      </section>
      <section className="section">
        <h2 className="h2">Sugerencias de la IA</h2>
        <p className="muted">Mira tu equipo, el campeonato y la plata, y te sugiere qué hacer. Son ideas: decidís vos.</p>
        <button className="btn" onClick={ask} disabled={busy}>{busy ? 'Pensando…' : tips ? 'Pedir de nuevo' : 'Pedir sugerencias'}</button>
        {err && <div className="msg err" role="alert" style={{ marginTop: 10 }}>{err}</div>}
        {tips && <ul className="panel pad ai-box" style={{ marginTop: 12, paddingLeft: 30 }}>{tips.map((t, i) => <li key={i} style={{ margin: '6px 0' }}>{t}</li>)}</ul>}
      </section>
    </>
  );
}
