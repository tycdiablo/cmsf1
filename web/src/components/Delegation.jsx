import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { must, useQuery } from '../lib/useQuery';
import { fmtDateTime } from '../lib/format';
import { DRIVER_PERMS, TEAM_PERMS, WALL, allPerms, countPerms } from '../lib/deleg';
import { Loading } from './ui';

const DAYS = [['', 'Hasta que se lo saque'], ['1', '1 día'], ['3', '3 días (un fin de semana)'], ['7', '1 semana'], ['30', '1 mes']];
const KIND = { box: 'parada', cancel_box: 'canceló una parada', pace: 'ritmo', plan: 'plan de paradas', auto: 'pasó a automático', manual: 'pasó a «Lo decido yo»', go: 'salida a pista', ers: 'batería', tow: 'rebufo', let_pass: 'dejar pasar', defend: 'defender', radio: 'radio', retire: 'retiró el auto' };
const SES = { carrera: 'carrera', sprint: 'sprint', clasificacion: 'clasificación', clasificacion_sprint: 'clasificación sprint' };

/** Casilleros de permisos: cada piloto por separado y los del equipo */
function PermsEditor({ value, onChange, drivers, prefix }) {
  const has = (id, k) => !!value.d?.[id]?.includes(k);
  const setD = (id, list) => onChange({ ...value, d: { ...value.d, [id]: list } });
  const flip = (id, k) => setD(id, has(id, k) ? value.d[id].filter((x) => x !== k) : [...(value.d?.[id] ?? []), k]);
  const flipT = (k) => onChange({ ...value, team: value.team?.includes(k) ? value.team.filter((x) => x !== k) : [...(value.team ?? []), k] });
  const row = (id, on, fn, label, hint) => (
    <label key={id} className="check" htmlFor={id} style={{ alignItems: 'flex-start', margin: '8px 0' }}>
      <input id={id} type="checkbox" checked={on} onChange={fn} style={{ flex: 'none', marginTop: 2 }} />
      <span>{label}<small className="faint" style={{ display: 'block', fontWeight: 400 }}>{hint}</small></span>
    </label>
  );
  return (
    <>
      <div className="btn-row" style={{ margin: '10px 0' }}>
        <button type="button" className="btn small" onClick={() => onChange(allPerms(drivers.map((x) => x.id)))}>Dar todos los permisos</button>
        <button type="button" className="btn small ghost" onClick={() => onChange({ d: {}, team: [] })}>Borrar todo</button>
      </div>
      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
        {drivers.map((x) => {
          const wall = DRIVER_PERMS.filter(([k]) => WALL.includes(k)), rest = DRIVER_PERMS.filter(([k]) => !WALL.includes(k));
          const noWall = !WALL.some((k) => has(x.id, k));
          return (
            <fieldset key={x.id} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '6px 12px', minWidth: 0 }}>
              <legend style={{ fontWeight: 700, padding: '0 6px' }}>Auto de {x.name}</legend>
              <p className="kicker" style={{ margin: '4px 0' }}>Muro de boxes{noWall ? ': no lo ve ni lo toca' : ''}</p>
              {wall.map(([k, l, h]) => row(`${prefix}-${x.id}-${k}`, has(x.id, k), () => flip(x.id, k), l, h))}
              <p className="kicker" style={{ margin: '10px 0 4px' }}>Antes de la sesión</p>
              {rest.map(([k, l, h]) => row(`${prefix}-${x.id}-${k}`, has(x.id, k), () => flip(x.id, k), l, h))}
            </fieldset>
          );
        })}
        <fieldset style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '6px 12px', minWidth: 0 }}>
          <legend style={{ fontWeight: 700, padding: '0 6px' }}>Equipo</legend>
          {TEAM_PERMS.map(([k, l, h]) => row(`${prefix}-t-${k}`, !!value.team?.includes(k), () => flipT(k), l, h))}
        </fieldset>
      </div>
    </>
  );
}

/** Resumen de permisos en palabras */
export function PermsText({ perms, name }) {
  const L = Object.fromEntries([...DRIVER_PERMS, ...TEAM_PERMS].map(([k, l]) => [k, l.toLowerCase()]));
  return (
    <ul style={{ margin: '6px 0', paddingLeft: 18 }}>
      {Object.entries(perms?.d ?? {}).filter(([, l]) => l.length).map(([id, l]) => <li key={id}><strong>{name(id)}</strong>: {l.map((k) => L[k]).join(', ')}.</li>)}
      {perms?.team?.length > 0 && <li><strong>Equipo</strong>: {perms.team.map((k) => L[k]).join(', ')}.</li>}
    </ul>
  );
}

/** Mi equipo → Permisos: el jefe crea el código, ve quién lo usó y lo saca cuando quiere */
export default function Delegation({ drivers }) {
  const q = useQuery('deleg-list', () => supabase.rpc('deleg_list').then(must), []);
  const [perms, setPerms] = useState({ d: {}, team: [] });
  const [days, setDays] = useState('');
  const [token, setToken] = useState(null);
  const [copied, setCopied] = useState(false);
  const [edit, setEdit] = useState(null); // { id, perms }
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const name = (id) => drivers.find((x) => x.id === Number(id))?.name ?? 'Otro piloto';

  const run = async (fn, ok) => {
    setBusy(true); setMsg(null);
    const { data, error } = await fn();
    setBusy(false);
    if (error) { setMsg({ err: true, t: error.message }); return null; }
    if (ok) setMsg({ t: ok });
    q.reload();
    return data ?? true;
  };
  const create = async () => {
    const t = await run(() => supabase.rpc('deleg_create', { p_perms: perms, p_days: days ? Number(days) : null }));
    if (typeof t === 'string') { setToken(t); setCopied(false); setPerms({ d: {}, team: [] }); }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(token); setCopied(true); } catch { setMsg({ err: true, t: 'No se pudo copiar: anotalo a mano.' }); } };
  const list = q.data ?? [];

  return (
    <section className="section" style={{ paddingTop: 8 }} aria-labelledby="dg-h">
      <h2 id="dg-h" className="h2">Permisos para tus pilotos</h2>
      <p className="muted" style={{ marginTop: 0 }}>Si no podés estar en una carrera, pasale un código a uno de tus pilotos: lo carga en «Mi piloto» y maneja sólo lo que marques acá. Vos seguís pudiendo hacer todo; si los dos dan una orden, vale la última. El mercado, los contratos y este panel son siempre tuyos.</p>
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}

      {token && (
        <div className="panel pad" role="status" style={{ marginBottom: 16 }}>
          <p className="kicker" style={{ margin: 0 }}>Código para tu piloto</p>
          <p style={{ fontSize: '1.8rem', fontWeight: 700, letterSpacing: '0.08em', margin: '6px 0', userSelect: 'all' }}>{token}</p>
          <p className="muted" style={{ marginTop: 0 }}>Se muestra una sola vez, sirve para un solo piloto y vence en 7 días si no lo usa. Pasáselo en privado.</p>
          <div className="btn-row"><button className="btn small" onClick={copy}>{copied ? 'Copiado' : 'Copiar código'}</button><button className="btn small ghost" onClick={() => setToken(null)}>Ya lo pasé</button></div>
        </div>
      )}

      {q.loading && !q.data ? <Loading rows={2} /> : list.length > 0 && (
        <div className="grid" style={{ gap: 12, marginBottom: 16 }}>
          {list.map((g) => (
            <article key={g.id} className="panel pad">
              <strong>{g.redeemed_name ?? 'Código sin usar'}</strong>{' '}
              <span className={'tag ' + (g.redeemed_at ? 'ok' : '')}>{g.redeemed_at ? 'Activo' : 'Esperando al piloto'}</span>
              <p className="faint" style={{ margin: '4px 0', fontSize: '0.85rem' }}>
                {g.redeemed_at ? `Desde el ${fmtDateTime(g.redeemed_at)}. ${g.expires_at ? `Vence el ${fmtDateTime(g.expires_at)}.` : 'Sin vencimiento.'}` : `El código vence el ${fmtDateTime(g.token_expires_at)}. ${g.days ? `Dura ${g.days} ${g.days === 1 ? 'día' : 'días'} desde que lo cargue.` : 'Después queda hasta que lo saques.'}`}
              </p>
              {edit?.id === g.id ? (
                <>
                  <PermsEditor value={edit.perms} onChange={(p) => setEdit({ id: g.id, perms: p })} drivers={drivers} prefix={'e' + g.id} />
                  <div className="btn-row" style={{ marginTop: 10 }}>
                    <button className="btn small" disabled={busy || !countPerms(edit.perms)} onClick={async () => { if (await run(() => supabase.rpc('deleg_update', { p_id: g.id, p_perms: edit.perms }), 'Permisos actualizados: valen desde ahora.')) setEdit(null); }}>Guardar</button>
                    <button className="btn small ghost" onClick={() => setEdit(null)}>Cancelar</button>
                  </div>
                </>
              ) : (
                <>
                  <PermsText perms={g.perms} name={name} />
                  {g.orders?.length > 0 && (
                    <details><summary>Últimas órdenes que dio desde el muro ({g.orders.length})</summary>
                      <ul style={{ margin: '6px 0', paddingLeft: 18 }}>{g.orders.map((o, i) => <li key={i}>{o.race}, {SES[o.session] ?? o.session.replace('practica', 'práctica ')}, minuto {Math.floor(o.t_ms / 60000)}: {name(o.driver_id)}, {KIND[o.kind] ?? o.kind}</li>)}</ul>
                    </details>
                  )}
                  <div className="btn-row" style={{ marginTop: 8 }}>
                    <button className="btn small ghost" disabled={busy} onClick={() => setEdit({ id: g.id, perms: g.perms })}>Cambiar permisos</button>
                    <button className="btn small ghost" disabled={busy} onClick={() => confirm(g.redeemed_at ? `¿Sacarle los permisos a ${g.redeemed_name}? Vale en el momento.` : '¿Anular este código?') && run(() => supabase.rpc('deleg_revoke', { p_id: g.id }), g.redeemed_at ? 'Permisos sacados.' : 'Código anulado.')}>{g.redeemed_at ? 'Sacar permisos' : 'Anular código'}</button>
                  </div>
                </>
              )}
            </article>
          ))}
        </div>
      )}

      <div className="panel pad">
        <h3 className="h3" style={{ marginTop: 0 }}>Crear un código</h3>
        <PermsEditor value={perms} onChange={setPerms} drivers={drivers} prefix="n" />
        <p className="faint" style={{ fontSize: '0.85rem' }}>Con el parc fermé cerrado, cambiar el setup, el motor o las piezas manda ese auto a largar desde boxes: con esos permisos, el piloto también puede hacerlo.</p>
        <div className="field" style={{ maxWidth: 300 }}><label htmlFor="dg-days">Cuánto dura</label>
          <select id="dg-days" value={days} onChange={(e) => setDays(e.target.value)}>{DAYS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
        <button className="btn" style={{ marginTop: 12 }} disabled={busy || !countPerms(perms)} onClick={create}>Crear código</button>
      </div>
    </section>
  );
}

/** Mi piloto: cargar el código del jefe y ver qué permisos tiene */
export function RedeemDelegation({ name }) {
  const { me, refreshMe } = useAuth();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const g = me?.deleg;
  useEffect(() => { refreshMe(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (fn, ok) => {
    setBusy(true); setMsg(null);
    const { error } = await fn();
    setBusy(false);
    setMsg(error ? { err: true, t: error.message } : { t: ok });
    if (!error) { setCode(''); refreshMe(); }
  };
  return (
    <section className="panel pad" style={{ margin: '16px 0' }} aria-labelledby="rd-h">
      <h2 id="rd-h" className="h3" style={{ marginTop: 0 }}>Permisos de tu jefe</h2>
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
      {g && (
        <>
          <p style={{ margin: 0 }}>{g.from} te dejó manejar esto{g.expires_at ? ` hasta el ${fmtDateTime(g.expires_at)}` : ''}:</p>
          <PermsText perms={g.perms} name={name} />
          <p className="muted">El muro de boxes te aparece en <a href="/vivo">En vivo</a> durante cada sesión. Lo demás está en <a href="/mi-equipo">Mi equipo</a>. Tus órdenes quedan registradas con tu nombre.</p>
          <button className="btn small ghost" disabled={busy} onClick={() => confirm('¿Dejar estos permisos? Para volver a tenerlos, tu jefe te tiene que pasar otro código.') && run(() => supabase.rpc('deleg_revoke', { p_id: g.id }), 'Dejaste los permisos.')}>Dejar los permisos</button>
        </>
      )}
      <form className="btn-row" style={{ marginTop: g ? 12 : 0, alignItems: 'end' }} onSubmit={(e) => { e.preventDefault(); run(() => supabase.rpc('deleg_redeem', { p_token: code }), 'Listo: ya tenés los permisos.'); }}>
        <div className="field"><label htmlFor="rd-c">{g ? 'Cargar otro código (reemplaza al actual)' : 'Si tu jefe te pasó un código, cargalo acá'}</label>
          <input id="rd-c" value={code} onChange={(e) => setCode(e.target.value)} placeholder="ABCDE-FGHJK" autoComplete="off" autoCapitalize="characters" /></div>
        <button className="btn small" disabled={busy || code.replace(/[^a-z0-9]/gi, '').length !== 10}>Activar</button>
      </form>
    </section>
  );
}
