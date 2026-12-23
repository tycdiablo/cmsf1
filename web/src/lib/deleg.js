// Permisos de jefe prestados a un piloto (mig 135). Acá sólo se decide qué se MUESTRA: el control de verdad está en la base.
export const DRIVER_PERMS = [
  ['pista', 'Prácticas y clasificación', 'Cuándo sale a pista, con qué goma, cuántas vueltas y cuándo entra'],
  ['boxes', 'Paradas en carrera', 'Cuándo para, qué goma pone y el plan de paradas'],
  ['ritmo', 'Ritmo y batería', 'Atacar, cuidar gomas y modo del ERS'],
  ['equipo', 'Órdenes de equipo y radio', 'Rebufo, dejar pasar, defender y mensajes'],
  ['retirar', 'Retirar el auto', 'Abandonar la carrera'],
  ['estrategia', 'Estrategia y neumáticos (Mi equipo)', 'Estrategia, elección de gomas, plan de salidas y sugerencias'],
  ['setup', 'Setup', 'Cambiar el setup de ese auto'],
];
export const WALL = ['pista', 'boxes', 'ritmo', 'equipo', 'retirar'];
export const TEAM_PERMS = [
  ['mejoras', 'Mejoras y piezas', 'Desarrollar, instalar y fabricar. Gasta plata del equipo'],
  ['motor', 'Motor y chasis', 'Cambiar componentes de los dos autos. Gasta plata y puede traer sanciones'],
  ['finanzas', 'Ver las finanzas', 'Saldo, tope y movimientos'],
];
export const isBoss = (me) => !!me?.team_id && ['jefe', 'admin'].includes(me.role);
export const teamOf = (me) => (isBoss(me) ? me.team_id : me?.deleg?.team_id ?? null);
/** ¿Puede? perm de equipo: sin driver. perm de piloto: con driver, o sin driver = sobre alguno. */
export function can(me, perm, driver = null) {
  if (isBoss(me)) return true;
  const p = me?.deleg?.perms;
  if (!p) return false;
  if (TEAM_PERMS.some(([k]) => k === perm)) return !!p.team?.includes(perm);
  return driver == null ? Object.values(p.d ?? {}).some((l) => l.includes(perm)) : !!p.d?.[driver]?.includes(perm);
}
export const canAny = (me, perms, driver = null) => perms.some((k) => can(me, k, driver));
/** Pilotos de la sesión sobre los que tiene alguno de esos permisos (para el muro y el setup en vivo) */
export const simDrivers = (me, sim, perms) => {
  const t = teamOf(me);
  return t ? sim.input.drivers.filter((d) => d.team_id === t && canAny(me, perms, d.id)).map((d) => ({ id: d.id, name: d.name })) : [];
};
/** Todos los permisos sobre esos pilotos */
export const allPerms = (ids) => ({ d: Object.fromEntries(ids.map((id) => [id, DRIVER_PERMS.map(([k]) => k)])), team: TEAM_PERMS.map(([k]) => k) });
export const countPerms = (p) => Object.values(p?.d ?? {}).reduce((a, l) => a + l.length, 0) + (p?.team?.length ?? 0);
