export const SESSION_LABEL = {
  practica1: 'Práctica 1', practica2: 'Práctica 2', practica3: 'Práctica 3', practica4: 'Práctica 4', practica5: 'Práctica 5',
  clasificacion: 'Clasificación', clasificacion_sprint: 'Clasificación sprint', carrera: 'Carrera', sprint: 'Sprint',
};

export const SUGGESTION_STATUS = {
  pendiente: 'Pendiente', aprobada: 'Aprobada', rechazada: 'Rechazada', retirada: 'Retirada',
};

export const TYRE_LABEL = { S: 'blando', M: 'medio', H: 'duro' };

/** Resumen legible tanto para la bandeja del jefe como para el historial del piloto. */
export function suggestionLines(s) {
  const p = s?.payload ?? {};
  if (s?.kind === 'plan') {
    const out = [p.mode === 'manual' ? 'Plan de salidas manual' : 'Salidas decididas por los ingenieros (automático)'];
    if (p.mode === 'manual') {
      if (!p.runs?.length) out.push('Sin salidas cargadas: las tandas quedan en manos de la IA.');
      for (const [i, r] of (p.runs ?? []).entries()) {
        out.push(`Salida ${i + 1}: ${Math.round(Number(r.at) * 100)} %${s.session.startsWith('clasificacion') ? ` de Q${r.seg}` : ' de la sesión'} · ${TYRE_LABEL[r.tyre] ?? r.tyre}${s.session.startsWith('practica') ? ` · ${r.laps} vuelta${Number(r.laps) === 1 ? '' : 's'}` : ''}`);
      }
    }
    if (p.tow_for) out.push(`Ofrece rebufo al compañero en Q${p.tow_seg ?? 3}.`);
    return out;
  }
  if (p.mode === 'auto') return ['Estrategia decidida por los ingenieros (automática).'];
  const out = [`Largada con ${TYRE_LABEL[p.start] ?? p.start} (${p.start_set === 'used' ? 'usado' : 'nuevo'}).`];
  for (const [i, stop] of (p.stops ?? []).entries()) {
    out.push(`Parada ${i + 1}: ${Math.round(Number(stop.pct) * 100)} % de la carrera · ${TYRE_LABEL[stop.tyre] ?? stop.tyre} (${stop.set === 'used' ? 'usado' : 'nuevo'}).`);
  }
  return out;
}
