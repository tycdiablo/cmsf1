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

## Etapa 4 (esta entrega) — para poner en marcha
- Aplicar la migración `supabase/migrations/20261203000019_motores_sanciones_chat_y_mas.sql` (Supabase → SQL editor o `supabase db push`).
- Desplegar la función nueva: `supabase functions deploy ai-assist` y volver a desplegar `simulate-race` (ahora usa los atributos de los pilotos).
- Secrets de Supabase para la IA: `GEMINI_API_KEY` (ya existe) y, para fotos de stock, `PEXELS_API_KEY` (gratis en pexels.com/api) o `UNSPLASH_ACCESS_KEY`.
- Bucket `chat` (lo crea la migración) para fotos, stickers y audios del chat.
- Cargar la cuenta de Claude como jefe de Turbo Tech: ver `docs/CLAUDE-JEFE-DE-EQUIPO.md`.
- Panel → Historia y datos → Opciones: activar/desactivar banderas del calendario y el chat.

## Todavía NO implementado (requiere cambios en el motor de simulación, v8)
Ver `docs/RECOMENDACIONES-SIMULACION.md` para el diseño de cada punto.
- Out lap / cooldown lap en prácticas, clasificación y post carrera; mapa 2D en las sesiones que no son carrera.
- Choques en clasificación que neutralicen la sesión; errores visibles en clasificación; autos más separados en pista.
- Gravedad de los choques (Safety Car según gravedad y rapidez para retirar el auto), choques múltiples, descripción detallada de cada choque y reparación proporcional al daño.
- Adelantamientos y simulación más realistas; paradas en boxes realistas (limitador, malas paradas, radios en criollo).
- Más incidentes con lluvia y en circuitos como Jeddah / Mónaco; más probabilidad e intensidad de lluvia en Interlagos.
- Órdenes de equipo en vivo; arranque desde el pitlane por romper parc fermé (hoy sólo queda registrado como sanción).
- Tests de pre y post temporada con circuitos y tiempos personalizados.
- Aplicar automáticamente al resultado las sanciones de tiempo y de posiciones en carrera (hoy quedan registradas y se aplican a mano).
- Los atributos del motor (potencia, durabilidad, etc.) se guardan y se muestran, pero todavía no modifican el auto en la simulación.
- Radios de equipo por IA dentro de la transmisión (el campo `radio_style` y la función `ai-assist` `radio` ya están listos).

## Mapa en vivo de los tests de pretemporada
- Aplicar la migración `supabase/migrations/20261203000021_mapa_tests.sql` (Supabase → SQL editor o `supabase db push`). Sin ella la transmisión del test funciona igual (tabla, minuto a minuto), pero el mapa no puede mostrar los autos en vivo (la web avisa debajo del mapa). No hace falta volver a desplegar ninguna función ni cambiar el motor.
- El mapa de los tests usa el SVG del circuito si lo tiene cargado en Panel → Circuitos; si no, un trazado de referencia incluido en `web/src/lib/trackLayouts.js` (se regenera con `node web/scripts/gen-track-layouts.mjs`). Sin trazado de referencia (Juan Manuel Fangio, Callejero de Buenos Aires) se usa el provisorio.
- Los autos salen de boxes en tandas (vuelta de salida, vueltas lanzadas, vuelta de regreso), reconstruidas a partir de las vueltas ya reveladas por el servidor. La vuelta de regreso es sólo visual.
