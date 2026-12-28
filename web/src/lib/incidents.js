/** Cuenta de incidentes por equipo o por piloto (página «Incidentes»). Sin dependencias: lo usa también la prueba. */
export const INC_COLS = [
  ['choque', 'Choques', 'Terminó contra las barreras'],
  ['toque', 'Toques', 'Contactos con otro auto (cuenta para los dos)'],
  ['trompo', 'Trompos y errores', 'Trompos y salidas de pista, sin chocar'],
  ['rotura', 'Roturas', 'Se le rompió algo y no pudo seguir'],
  ['pinchazo', 'Pinchazos', 'Pinchazos, haya podido seguir o no'],
  ['bloqueo', 'Bloqueos', 'Bloqueó en una frenada'],
];
export const groupOf = (ses) => (ses.startsWith('practica') ? 'practicas' : ses.startsWith('clasif') ? 'clasificacion' : 'carreras');
/** Tipo de incidente de un evento de la transmisión. `null` = no es del auto (el jefe lo retiró). */
export function typeOf(e) {
  if (e.k === 'crash') return 'choque';
  if (e.k === 'collision') return 'toque';
  if (e.k === 'spin' || e.k === 'error') return 'trompo';
  if (e.k === 'lockup') return 'bloqueo';
  if (e.k === 'incident') return 'pinchazo';
  if (/pincha/.test(e.x)) return 'pinchazo';
  return /decisión del equipo/.test(e.x) ? null : 'rotura';
}
/** Quedó afuera de la sesión por esto: choque, rotura o pinchazo sin llegar a boxes. */
export const isOut = (e) => e.k === 'crash' || e.k === 'dnf';

export function countIncidents(data, group, by) {
  const ses = new Map(data.sessions.map((s) => [s.id, s])), rows = new Map(), n = data.sessions.filter((s) => group === 'todo' || groupOf(s.ses) === group).length;
  for (const e of data.events) {
    const s = ses.get(e.s), type = typeOf(e);
    if (!s || !type || (group !== 'todo' && groupOf(s.ses) !== group)) continue;
    // Un toque entre dos autos del mismo equipo cuenta una sola vez para el equipo
    for (const id of new Set(e.w.map(([driver, team]) => (by === 'equipos' ? team : driver)))) {
      if (id == null) continue;
      if (!rows.has(id)) rows.set(id, { id, fuera: 0, list: [] });
      const r = rows.get(id); r[type] = (r[type] ?? 0) + 1; if (isOut(e)) r.fuera += 1; r.list.push({ ...e, type, ses: s });
    }
  }
  return { rows, sessions: n };
}
