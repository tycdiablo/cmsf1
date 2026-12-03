# Pendientes y placeholders

Cosas que la web ya soporta pero que faltan cargar o confirmar.

## Para confirmar
- Nombre del equipo de TyC Diablo: quedó **Inferno Diablo** (como en el sitio viejo). Si tiene que llamarse "TyC Diablo", se cambia desde Admin → Equipos.
- La temporada nueva quedó como **Temporada 4** (la 3 es la de FGC suspendida antes de Italia).
- Temporada 2: quedó marcada como suspendida, sin campeón decretado (se muestra "líder al suspenderse"). Si hubo campeones decretados, avisar.
- TyC Boludo figura en la tabla de pilotos de la T3 con 0 puntos pero sin equipo ni carreras.
- Piloto del día marcado como "Al-Driver" en FGC (Francia y Alemania de la T3): quedó vacío.
- Los totales de T1/T2 recalculados con los resultados no coinciden con los oficiales; se muestran los oficiales. En la T3 se cargaron los totales oficiales de pilotos y constructores de FGC.

## Contenido a cargar (Admin)
- Logos de Speed Pasión y Redonditos F1 Team: llegaron como imagen en el chat pero no como archivo. Subirlos desde Panel → Equipos (o reenviarlos como archivo). Historias, colores definitivos y sponsors de los equipos.
- Logo de Cheto Legacy (el de Cheto Racing quedó para la T1).
- Redonditos F1 Team: jefe de equipo y patrocinador principal (los cinco sponsors están cargados sin logo).
- SyA Speed: confirmar si corre la T4.
- Liveries, buzos y fotos de los equipos.
- Pilotos de la Temporada 4 (número, foto, rating inicial) y sus equipos.
- Calendario de la Temporada 4 (fechas, horarios, vueltas).
- SVG de los circuitos (trazado, DRS, curvas, pits) — hoy no hay ninguno.

## Configuración
- Supabase → Authentication → URL Configuration: poner la URL de Netlify como Site URL y en Redirect URLs (para los mails de confirmación y de reset de contraseña).
- Noticias con IA (Gemini): cargar la clave como secret de Supabase con el nombre `GEMINI_API_KEY` (Edge Functions → Secrets). Opcional: `GEMINI_MODEL` para elegir otro modelo (por defecto `gemini-flash-latest`). Sin clave, al terminar cada carrera se arma un borrador de crónica sin IA.
- Plantillas de placas para redes (después de definir las plantillas).
- Bot de WhatsApp: sólo investigado, no implementado hasta tener el OK.

## Sitio anterior
- `index.html` de la raíz es el sitio viejo; se usó como fuente de datos. No se borró: decidir si se elimina o se mueve a `legacy/`.

## Simulación (etapa 2)
- Datos de cada circuito para el motor (Panel → Circuitos): vueltas reales, vuelta base, tipo, dificultad de adelantar, pérdida en boxes, curvas con nombre y el SVG del trazado. Sin SVG se usa un trazado provisorio.
- Pilotos y valoraciones de la T4 (Panel → Pilotos) y la parrilla de cada equipo.
- Cada sesión se puede programar sola (Panel → Simulación → "Sola"): se sella unos minutos antes de su horario.
- Clasificación: se muestra resumida (Q1/Q2/Q3 con tiempos), 5 minutos antes de largar.
- Supabase → Authentication: activar la protección de contraseñas filtradas (aviso del asesor de seguridad).
- Bot automático de WhatsApp: sólo investigado (ver informe de la etapa 2).

## I+D y presupuesto (etapa 3)
- Montos por defecto (presupuesto inicial 60 M, premios por posición, costo de reparaciones, límite de unidades de potencia): revisarlos en Panel → Reglamento → Economía antes de la T4.
- Premio de fin de temporada: se paga solo al terminar la última carrera (o desde Panel → Reglamento) y cada equipo lo cobra al abrir la temporada siguiente.
- Los jefes de equipo necesitan cuenta con rol "jefe" asignada a su equipo (Panel → Invitaciones) para ver Mi equipo.
