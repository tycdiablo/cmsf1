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
- ~~Órdenes de equipo en vivo~~ → hecho (7/12): rebufo en prácticas/qualy y «dejá pasar a tu compañero» en carrera (`input.features.team_orders`).
- Arranque desde el pitlane por romper parc fermé (hoy sólo queda registrado como sanción).
- Tests de pre y post temporada con circuitos y tiempos personalizados.
- ~~Aplicar automáticamente al resultado las sanciones de tiempo y de posiciones~~ → hecho (7/12): al aplicar o revocar una sanción «tiempo» o «posiciones_carrera» de una carrera ya corrida se reordena el resultado y se recalculan los puntos. El premio en plata ya pagado no se toca. Multas y puntos siguen a mano.
- Choques: ~~rotura de piezas~~ → hecho (7/12): cada accidente en carrera le saca 40 puntos de estado a las piezas montadas del equipo. Falta gravedad/choques múltiples/reparación proporcional.
- Los atributos del motor (potencia, durabilidad, etc.) se guardan y se muestran, pero todavía no modifican el auto en la simulación.
- Radios de equipo por IA dentro de la transmisión (el campo `radio_style` y la función `ai-assist` `radio` ya están listos).

## Reparaciones y contratos (8/12)
- Admin → Reparaciones: después de cada carrera se arma un informe por cada rotura, accidente, toque o pinchazo (precio de referencia: 30 % del costo de la pieza en I+D). Al aprobar suma la unidad de potencia gastada (team_finances.pu_used) y propone el cobro con el sistema de cobros de siempre (lo aprueba el otro admin). Botón para copiar el texto de WhatsApp por equipo.
- Mi equipo → Contratos: los jefes suben los contratos (archivo privado); Admin → Contratos para verlos y aprobarlos.

## Sugerencias de los pilotos (9/12) — falta aplicar la migración
- **Aplicar** `supabase/migrations/20261209000075_sugerencias_de_pilotos.sql` (Supabase → SQL editor o `supabase db push`).
  Hay un archivo con las tres migraciones de esta fecha pegadas: `docs/aplicar-migraciones-20261209.sql`.
- `/mi-piloto` (sólo rol piloto): propone plan de salidas (tandas, momento, vueltas, neumático, rebufo) o estrategia de
  carrera (largada + paradas, juego nuevo/usado). El jefe la aprueba o la rechaza desde Mi equipo; al aprobar, se guarda
  con las mismas funciones que usa el equipo (`save_session_plan`, `set_strategy`, `set_custom_strategy`), así que no
  hubo que tocar el motor.
- Para probar: `select id, session, status from race_sims where status = 'en_vivo';` antes de desplegar (no se tocan
  funciones de Edge, pero por las dudas).

## Expedientes (9/12) — falta aplicar la migración
- **Aplicar** `supabase/migrations/20261209000076_expedientes.sql`. Crea el bucket privado `expedientes` (20 MB).
- Admin → Expedientes: cargar el documento (PDF, imagen, Word o texto), el resumen, el texto y las relaciones
  (temporada, equipo, piloto, carrera). Lo publicado se ve en `/expedientes`; lo archivado deja de mostrarse pero no se
  borra. El archivo se abre con una URL firmada de 2 minutos: nunca queda público.
- Referencia automática `EXP-AAAA-0001` (secuencia `expedientes_ref_seq`); se puede escribir a mano.

## Comunidad de equipos (9/12) — falta aplicar la migración
- **Aplicar** `supabase/migrations/20261209000077_comunidad_de_equipos.sql`. Crea el bucket público `social-media` (50 MB).
- `/comunidad`: los jefes publican texto, foto o video en nombre de su equipo; cualquier usuario registrado puede dar me
  gusta, guardar y comentar. Perfil público de cada equipo en `/comunidad/equipos/<slug>`.
- Los contadores (`like_count`, `comment_count`) los mantienen triggers: el navegador no los puede tocar a mano.
- Pendiente: moderación (reportes de posteos), y avisar si hay que moderar comentarios con IA.

## Sonido del motor (9/12)
- Ya no es sintetizado: `web/public/sounds/engine/` tiene cuatro loops de una grabación real de un F1 V8 (CC0, Freesound
  181187 de Ears68). `engine.json` los referencia por RPM (6700/9000/11000/13000) y `engineSound.js` los cruza según las
  RPM del auto; si falta un archivo, vuelve al motor sintetizado.
- Falta: grabar el sonido desde adentro (onboard) para differentiating el cockpit de la cámara TV.


## Parc fermé (7/12)
- Arranca 5 minutos antes de la clasificación. Bloquea: instalar, prender o apagar mejoras, montar o sacar piezas y el setup.
- Permite: diseñar mejoras nuevas (y cancelarlas), fabricar piezas y cambiar la estrategia de carrera hasta que se arma la carrera (3 min antes de largar).

## Mapa en vivo de los tests de pretemporada
- Aplicar la migración `supabase/migrations/20261203000021_mapa_tests.sql` (Supabase → SQL editor o `supabase db push`). Sin ella la transmisión del test funciona igual (tabla, minuto a minuto), pero el mapa no puede mostrar los autos en vivo (la web avisa debajo del mapa). No hace falta volver a desplegar ninguna función ni cambiar el motor.
- El mapa de los tests usa el SVG del circuito si lo tiene cargado en Panel → Circuitos; si no, un trazado de referencia incluido en `web/src/lib/trackLayouts.js` (se regenera con `node web/scripts/gen-track-layouts.mjs`). Sin trazado de referencia (Juan Manuel Fangio, Callejero de Buenos Aires) se usa el provisorio.
- Los autos salen de boxes en tandas (vuelta de salida, vueltas lanzadas, vuelta de regreso), reconstruidas a partir de las vueltas ya reveladas por el servidor. La vuelta de regreso es sólo visual.

## Etapa 5 — funciones nuevas (cada una se prende/apaga en Panel → Funciones)
Para ponerlas en marcha:
- Aplicar la migración `supabase/migrations/20261203000022_funciones_manager.sql` (Supabase → SQL editor o `supabase db push`).
- Volver a desplegar la función: `supabase functions deploy simulate-race` (motor v8: planes de sesión, rebufo, estrategia a medida y setups).
- `cd web && npm install` (se agregó `three` para la cámara delantera) y `npm run sync:engine` si tocás el motor.
- Modelos 3D de los autos: ver `web/public/models/LEEME.md`.

Qué hay (todas con interruptor propio):
- **Tiempos de sector** (tests, prácticas y clasificaciones): tocá un piloto en la tabla de tiempos. Violeta / verde / amarillo.
- **Dashboard** (`/dashboard/<id de la sesión>`, botón al pie de cada sesión y de la carrera): mapa con microsectores, nombres, radios, incidentes, boxes y límites de pista (cada uno se muestra u oculta), repetición con velocidad y barra de tiempo. Al elegir un piloto: **telemetría**, **sectores** y **cámara delantera 3D** con colisión entre autos.
- **Zoom y seguimiento** en el mapa 2D de las sesiones (rueda / botones / arrastrar / "Seguir a").
- **Mejoras con interruptor** y **piezas fabricadas** (Mi equipo → Gestión del equipo).
- **Presupuesto editable** con aprobación de dos admins (Panel → Presupuestos).
- **Identidad por temporada** de cada equipo (Panel → Identidad por temporada).
- **Setup** por piloto (se congela al arrancar la clasificación), **salidas a pista** (o automático), **rebufo** y **estrategia de carrera a medida** (o automática) — sólo para jefes de equipo.
- **Valoración dinámica**: después de cada carrera cada piloto sube o baja como mucho 2 puntos, y nunca más de 5 en tres carreras seguidas.
- **Pilotos de la tabla**: Panel → Pilotos, casilla "En la tabla" en cada piloto.
- **Arreglo del túnel de viento**: las horas se volvían a llenar cada vez que se empezaba un proyecto (`open_finances` las reasignaba siempre). Ahora sólo se asignan al abrir las finanzas y después de cada carrera.

Notas:
- Los parciales de sector, los microsectores y la telemetría se **reconstruyen** del tiempo de vuelta y del trazado (el motor no guarda parciales): siempre dan lo mismo para la misma vuelta y suman el tiempo oficial.
- Los autos del dashboard salen del mismo cálculo de posiciones del mapa 2D.
- Sin SVG de circuito se usa el trazado de referencia/provisorio, y también en la vista 3D.

## CMS F1 Simulador (Libre Corsa) — estado al 7/12/2026
- Hecho: página /simulador, paquete CMS F1 (web/public/paquete-simulador/cmsf1-pack.zip) con las 20 pinturas del LC26
  generadas por scripts/simulador/build-pack.cjs (re-generar cuando cambien equipos, colores o números:
  actualizar scripts/simulador/drivers.json desde season_entries+teams+drivers y volver a comprimir el .zip).
- Límite: la versión web oficial (librecorsa.org) no acepta mods; el paquete se usa en la app de escritorio.
- Hecho (7/12): simulador PROPIO integrado en /simulador (web/src/components/SimGame.jsx): carrera vista desde arriba
  sobre el trazado real de cada circuito, física de F1 (la misma de la telemetría), IA con los 20 pilotos de la liga.
- Libre Corsa no se puede meter en la página: librecorsa.org no deja mostrarse en marcos (frame-ancestors 'self' y un
  cartel que manda al sitio) y una copia propia no trae autos ni circuitos (están cifrados en su R2). Para integrarlo
  en 3D hace falta que el creador pase los archivos del LC26 y de los circuitos (o la clave del contenido) o que
  permita mostrarlo en el dominio de CM'S F1.
- Siguiente paso (con eso): versión propia "CMS F1 Simulador" en 3D (fork AGPL de github.com/librecorsa/librecorsa,
  publicado con su código) con las pinturas incluidas de fábrica y los nombres de los pilotos de la liga en los autos
  de la IA. Es un proyecto aparte (Next.js + Cloudflare, ~150 MB, contenido de pistas alojado aparte).

## Seguridad — estado al 7/12/2026
- Revisadas las funciones que la web puede llamar (avisos "SECURITY DEFINER" del asesor de Supabase): todas controlan
  permisos adentro (admin, jefe del equipo, piloto propio) o sólo devuelven datos públicos. No hay tablas sin RLS.
- CSP en web/public/_headers en MODO INFORME (no bloquea nada). Mirar la consola del navegador unos días: si no hay
  avisos "Content Security Policy", cambiar `Content-Security-Policy-Report-Only` por `Content-Security-Policy`.
- Para hacer a mano en Supabase (no se puede desde el código):
  - Authentication → Passwords: activar "Leaked password protection" (revisa contraseñas filtradas). La confirmación
    de mail sigue apagada a propósito.
  - El aviso "pg_net en el esquema public" no se puede mover (la extensión no lo permite); no es un riesgo práctico.
