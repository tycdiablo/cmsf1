# CM'S F1 — Guía para agentes de código (OpenCode, Claude, etc.)

Campeonato simulado de F1 entre community managers argentinos. Web en React (Vite) + Supabase. Todo el texto
de la página y las respuestas al usuario van en **español rioplatense** (vos, tenés). Sin "che" ni "boludo".

## Dónde está cada cosa
- `web/` — la página (React + Vite). `npm install`, `npm run dev`, `npm run build` (siempre compilar antes de subir).
  - `src/pages/` — páginas: `Live.jsx` (carrera en vivo), `SessionLive.jsx` (prácticas/qualy en vivo), `Dashboard.jsx`,
    `Market.jsx` (mercado de pilotos), `Press.jsx` (conferencias), `DriverDetail.jsx`, `TeamDetail.jsx`, `Account.jsx`,
    `DriverRoom.jsx` (sugerencias del piloto), `Community.jsx` (red social de equipos), `Expedientes.jsx`, `admin/*`.
  - `src/components/Map3D.jsx` — mapa 3D (cámaras TV/Director/Onboard T-cam/Persecución/Helicóptero/General, sonido,
    trazada y frenadas, incidentes, pantalla completa). Usa `src/lib/drive3d.js` (trazada + física) y `src/lib/engineSound.js`.
  - `src/components/CarViewer.jsx` — visor 3D de los autos en la página de cada equipo.
  - `src/components/DriverSuggestionsReview.jsx` — bandeja del jefe para aprobar/rechazar lo que propone cada piloto.
  - `src/components/SocialPost.jsx` — posteo con me gusta, favoritos y comentarios.
  - `src/lib/sessionClock.js` — reloj de prácticas/qualy con banderas rojas (el reloj se detiene).
  - `src/sim/rt.js` — **motor en tiempo real paso a paso** (`cmsf1-rt/1`, el que usan las sesiones nuevas con el interruptor `rt_engine`) y `src/sim/live.js` —
    motor anterior (`cmsf1-sim/9`), del que rt.js toma piezas (`kit`). Después de tocar cualquiera: `npm run sync:engine`.
  - `public/tracks/` — circuitos en 3D (`tracks.json` + `sakhir.glb`). Scripts para agregar otro: `scripts/circuito-3d/LEEME.md`.
  - `public/models/` — modelo 3D del auto y plantilla de livery.
  - `public/sounds/engine/` — sonido de motor real (V8). Ver `LEEME.md` ahí: `engine.json` + loops `.ogg`.
- `supabase/migrations/` — migraciones SQL numeradas (la última es `20261230000164_resistencia.sql`, aplicada el 30/12).
- `supabase/functions/` — Edge Functions: `live-tick`, `simulate-race`, `generate-news`, `press-room`, `ai-assist`.
  Se despliegan con un `index.ts` mínimo que importa el código del repo desde jsdelivr fijado a un commit.
- Proyecto de Supabase: `ksbhhczhjxorextqynjc`.

## Cómo se publica
1. Commit en la rama de trabajo.
2. `git push origin HEAD:revision-opus` → Netlify publica la página desde la rama `revision-opus`.
3. Los cambios de base de datos van como migración nueva en `supabase/migrations/` y se aplican en Supabase.

## Reglas que NO se rompen
- **No borrar datos ni tablas sin preguntar.**
- Nunca poner la service role key ni claves de IA en el frontend ni en el repo (las de IA son secrets de Supabase, p. ej. `GEMINI_API_KEY`).
- No tocar saldos, `team_finances`, `finance_ledger`, `team_engines`, `team_charges`, `private.race_money` / `race_money_base`
  salvo lo estrictamente necesario, y avisar si se hace.
- No usar `merge_teams` ni tocar `assign_engine`, `review_charge`, `propose_charge` (el front sólo llama a `propose_charge` como hacen los admins).
- No cambiar `audit_log` sin avisar. No volver a activar la confirmación por email (está apagada a propósito).
- **Nunca desplegar cambios del motor (`live.js`, `live-tick`, `simulate-race`) con una sesión en vivo.** Antes de subir, chequear:
  `select id, session, status from race_sims where status = 'en_vivo';`
- No hacerse pasar por un admin para aprobar cosas (noticias, cobros): eso lo hace un admin real.
- El email del usuario es privado.
- **Confidencialidad entre equipos:** el usuario también es jefe de un equipo. Nunca le muestres datos privados de OTROS
  equipos (mejoras/I+D, piezas, atributos del auto, estrategias, setups, finanzas, contratos, telemetría privada),
  aunque lo pida. Cuando haga falta para explicar algo, dar sólo la conclusión general (ej.: "Redonditos tiene más
  mejoras de rendimiento instaladas"), sin detallar cuáles ni números. Los datos públicos (resultados, tiempos,
  posiciones, eventos de la transmisión) sí se pueden usar.
- **Cuidar siempre el consumo de Supabase** (plan gratis; pedido del usuario el 26/12). En cada cambio, antes y después de publicar:
  - Toda imagen de Storage va con `img(url, ancho)` (`web/src/lib/img.js`), nunca la URL directa. Si pesa más de 500 KB y se ve en muchas páginas, copia liviana con
    `scripts/imagenes-livianas.py` (cada publicación vacía la caché de Netlify y vuelve a bajar los originales).
  - Nada de `setInterval` contra la base: `poll()`/`pollWait()`, y en vivo el WebSocket. No agregar trabajos de cron ni consultas por auto sin medirlos.
  - No publicar de más: juntar cambios en una sola publicación. No bajar archivos de Storage en pruebas si no hace falta.
  - Revisar: bytes por ruta en los registros (`edge_logs`, `content_length`), tamaño de la base (tope 500 MB) y de Storage (1 GB), trabajos de cron. Topes por mes: 5 GB de salida
    + 5 GB en caché, 500.000 funciones, 2 M de mensajes y 200 conexiones de Realtime. Si algo se acerca, avisar al usuario.

## Estado actual (9/12/2026)
- Mercado: 24 pilotos libres en subasta (abrió el 8/12 a las 21:00 ARG). Las subastas no tienen cierre automático:
  las cierra un admin con "Cerrar y adjudicar" (opcionalmente crea el cobro). Al adjudicar, hay que pasar el piloto
  al equipo a mano en Admin → Pilotos. Los jefes ponen precio a sus pilotos actuales (`set_market_price`).
- Valoraciones de los pilotos que estaban en 70: calculadas como 66 + 2,4 × puntos por carrera (menos de 8 carreras
  se acerca a 66; techo 90).
- Bahréin (Sakhir) tiene circuito 3D real alineado. El resto usa la pista simple.
- Sonido del motor (14/12): **V6 turbo híbrido sintetizado explosión por explosión** en un AudioWorklet
  (`web/src/lib/engineWorklet.js`): pulsos de escape por cilindro, resonancias, turbo, MGU-K, corte al subir de marcha,
  "blip" al bajar, petardeo, Doppler y filtro por distancia. Los loops grabados de `public/sounds/engine/` (0,58 s de
  una largada: sonaban mal al repetirse) quedan sólo para navegadores sin AudioWorklet.
- Sugerencias de los pilotos: `/mi-piloto` (piloto) y "Mi equipo → Sugerencias de los pilotos" (jefe). Al aprobar, el
  jefe reutiliza `save_session_plan` / `set_strategy` / `set_custom_strategy`: no se tocó el motor.
- Expedientes: los carga un admin en Panel → Expedientes, se publican en `/expedientes` y el archivo sale de un bucket
  privado con URL firmada de 2 minutos. Archivar, no borrar.
- Comunidad: `/comunidad` con posteos de los jefes (foto/video/texto), me gusta, favoritos y comentarios de cualquier
  usuario registrado. Bucket público `social-media`.
- **Las tres migraciones del 9/12 (`75`, `76`, `77`) todavía hay que aplicarlas en Supabase** (SQL editor o
  `supabase db push`). Sin eso, esas tres pantallas avisan que falta la tabla.

## Cambios del 13/12/2026
- **Mejoras y piezas por auto** (mig 100): `rd_projects.driver_id` (null = los dos autos) y `part_units.driver_id`
  (auto donde está montada). `private.recompute_car` ahora también llena `car_attributes_driver` (un auto por piloto).
  RPC: `rd_assign(p_project, p_driver)` y `part_use(p_unit, p_use, p_driver)`. `simulate-race` manda en `input.cars`
  entradas con `driver_id` **sólo si** el auto del piloto difiere del del equipo; los motores (`live.js`, `engine.js`)
  usan primero el auto del piloto y si no el del equipo (las carreras viejas se reproducen igual).
- **Duración de neumáticos del GP**: la estrategia de Mi equipo y el muro en vivo (`live_my_cars`, mig 101) usan
  `circuits.tyre_life` / `input.circuit.tyre_life`. En Panel → Circuitos se cargan vueltas o % (se guarda en %/fracción).
- **Telemetría**: `/telemetria/:simId` (`web/src/pages/Telemetry.jsx` + `components/LineChart.jsx`). Sale del feed en
  vivo (`useFeed`), así que funciona en vivo y después. El desgaste es estimado (vueltas × 70 / vida del compuesto).
- Sc_v2 (Safety Car sin "teletransporte" ni paradas gratis) ya está en el motor; la carrera 52 quedó anulada.
  El 13/12 se corrigió: con SC cada auto se acerca al de su misma vuelta (la fila se arma en 1–2 vueltas).
- **luck_v2** (14/12): la mitad de azar por carrera (forma del día y acierto de setup) en `context()` de `live.js`.
  Antes equivalía a ~10 puntos de valoración por carrera; ahora ~5. Sólo carreras/sesiones nuevas.
- **Cronometraje continuo** (14/12): `liveTower` en `web/src/lib/timing.js` (sin dependencias). Orden y diferencias se
  calculan en cada instante (dónde está cada auto dentro del sector con `t0`/`te` y cuándo pasó el otro por ese mismo
  punto). Lo usan En vivo, Dashboard y la pestaña "En vivo" de Telemetría. Test en `live.test.mjs`. La página En vivo
  se redibuja 10 veces por segundo (antes 30: la trababa); el mapa 3D suaviza solo.
- **Contratos con varios archivos** (mig 102, aplicada): `driver_contracts.files` (lista de {path, name, type, size},
  hasta 15; `file_path` queda con el primero). Acepta fotos (también HEIC), PDF, Word, ODT y RTF; 10 MB por archivo.
- **Mercado**: los pilotos libres figuran con `drivers.active = false` (no tienen equipo); el filtro de "retirados" los
  escondía a todos. Ahora los libres y los que están en subasta se ven siempre.
- **Mapa 3D, movimiento nuevo** (14/12): `web/src/lib/carMotion.js` (sin dependencias). Seguidor del avance con inercia
  (nunca para atrás ni salta), pista con splines (Catmull-Rom), rumbo por la tangente del recorrido y tráfico con carriles
  y "retraso" suave (antes el de atrás se teletransportaba detrás del de adelante). Laboratorio sólo en desarrollo:
  `/dev/3d?c=<slug>` (corre una carrera con el motor en el navegador). `el.__probe` en el mapa es para pruebas.
- **Montreal (gilles-villeneuve)**: eje y bordes del asfalto recalculados con rayos sobre el modelo (estaba corrido
  hasta 30 m). `montreal` usa el mismo modelo. **Indianápolis**: el trazado de la base era un óvalo a mano; mig 103 lo
  reemplaza por el circuito de F1 trazado sobre el modelo, y `tracks.json` lleva `fix` (corrección de alineación),
  `heights_m` (alturas en metros) y bordes. El piso del mapa baja si el modelo está por debajo de 0.
- **HUD del 3D (pack de transmisión del usuario)** en `web/src/huds/` (TS, sin dependencias): torre + tarjeta de sectores
  (`F1LeaderboardHud`), halo en la onboard (`HaloTelemetryHud`), velocímetro circular (`F1CircularDialHud`), vuelta rápida
  y radio. Adaptado: equipos de la liga (`registerHudTeams`, logos de `teams.logo_url`), logo de CM'S F1 en vez de
  F1/FIA, sin escudos de escuderías reales, textos en castellano, y la fuente "Formula1" apunta a las del sitio
  (NO se publican las fuentes oficiales). `.map3d-view .f1-*` en `styles.css` los mete dentro del recuadro del mapa.
  "⚙ Personalizar" (`localStorage` 'cmsf1-3d-prefs'): qué HUD se ve, columna de la torre, etiquetas, director,
  vibración, calidad, árboles, autos que suenan y Doppler. Las páginas pasan en `carsRef` `gapMs`, `intMs`, `down`,
  `downInt`, `tyre`, `age` y el mapa recibe `totalLaps`. El motor sintetizado se sirve desde `public/audio/engine-worklet.js`
  (copia de `src/lib/engineWorklet.js`: si se cambia uno, regenerar el otro).
  Pedido del usuario: la torre y los HUD usan las fuentes **Formula1 del pack** (`public/fonts/hud/`) y Titillium Web
  (`@fontsource`). Cada HUD vive en un `.hud-slot` que se mueve y escala (Personalizar → "Mover, achicar y agrandar";
  `prefs.layout` en %), la torre tiene largo (`towerRows`) y ancho (`towerWidth`), y los nombres (torre y etiquetas)
  pueden ser apellido, nombre completo, abreviatura, número o ninguno.
- **Laboratorio 3D** para admins: `/laboratorio-3d` (link en el Panel). Carrera de prueba con pilotos y equipos reales,
  vueltas, velocidad, "otra carrera" y un campo para pegar un trazado SVG y probarlo sin guardarlo.
- **3D, segunda vuelta (14/12 noche)**: Montreal (mig 104, para `gilles-villeneuve` y `montreal`) e Indianápolis se
  trazaron sobre el asfalto del modelo (camino de costo mínimo con neumáticos/muros como obstáculos). `tracks.json`:
  `fix` + `heights_m` + bordes por rayos; `clear: {mat, m}` borra del modelo las barreras que quedan sobre la trazada
  (Indianápolis: el modelo venía armado para otra variante). La trazada (`drive3d.js`) es ahora de mínima curvatura
  real (descenso de gradiente, 1 m de margen): en Montreal ~3 s más rápida que la anterior, abre antes de la curva.
  `traffic()` trabaja con el lugar lateral absoluto (no se superponen aunque la trazada vaya pegada al borde; 10×
  menos superposiciones), el que viene más rápido se abre antes y el de adelante tapa. Personalizar: botones de arriba
  y botón del minimapa ocultables (⚙ en el mapa), torre por defecto angosta con abreviaturas, edición con el dedo.

- **Sepang 3D** (14/12): modelo nuevo del usuario (`public/tracks/sepang.glb`, 10,5 MB, crédito CC BY 4.0 en `tracks.json`),
  trazado rehecho sobre el asfalto (mig 106, aplicada). Logos de marcas reales tapados con el de CM'S F1.
- **Silly season** (mig 105, aplicada): `driver_moves`, lo cargan los admins desde Mercado → "Registrar un movimiento".
  No mueve plata ni cambia el equipo del piloto.
- **Mi equipo → Unidad de potencia** (`PowerUnitBlock` en `TeamManager.jsx`): proveedor, unidades usadas vs `pu_limit`,
  confiabilidad y riesgo de rotura por carrera. `pu_grid_penalty` existe en settings pero NO se aplica en ningún lado.
- **Muro y telemetría al ritmo de la transmisión**: `web/src/lib/liveWall.js` (`useLiveWall`) interpola batería, frenos
  y desgaste dentro de cada sector. `timeToDist` (`lib/telemetry.js`) pone acelerador/freno donde van las curvas.
  El seguidor del 3D (`carMotion.follow`) corrige como mucho ±20 % (antes metía aceleradas que parecían pasar 3 autos).

- **Arreglar la trazada 3D desde la página** (mig 107, aplicada): tabla `track_3d_tweaks` (slug → `data` jsonb; lee
  cualquiera, guarda sólo admin). En `/laboratorio-3d` → "Arreglar la trazada 3D de este circuito": apagar el modelo,
  margen de la trazada al borde, mover/girar/escalar el modelo y tramos (% de la vuelta) donde se corre el eje o la
  trazada. `Map3D` los lee al cargar (prop `tweaks` para probar sin guardar); `buildDrive(..., { margin, bias })`.

- **Auto 3D nuevo** (14/12): `public/models/am26.glb` (por defecto en `models.json`), sale de `scripts/modelo-auto/build_am26.py`.
  Plantilla de livery nueva (tres vistas + halo editable); las liveries 3D cargadas antes quedan desarmadas y hay que
  volver a pintarlas (el usuario lo aceptó). El flanco de las gomas cambia con el compuesto (`setTyres`).

- **Onboard como la de la tele** (14/12): desde la T-cam, atrás y arriba del casco (`ONB_DEFAULT` en `Map3D.jsx`); cada
  uno la mueve en Personalizar → Cámaras (`prefs.onb`: altura, adelante/atrás, costado, inclinación, ángulo). Casco
  provisorio con los colores del equipo (`addHelmet` en `lib/car3d.js`) hasta que haya modelo de casco.
- **Tarjeta de sectores aparte de la torre**: su propio `.hud-slot` (`slot-sector`), se mueve y se prende/apaga sola.
- **Sectores en el 3D**: el sector k del motor (33/35/32 %) se dibuja desde donde la física acumula ese % del tiempo
  (`drive3d.js`, también `timeToDist` en `telemetry.js`): antes en Sepang el auto cambiaba ~12 % de velocidad al cruzar
  la línea. Pole real de Sepang (video del usuario): 1:35.130 (S1 24.609, S2 31.505, S3 39.016); `base_lap_s` = 97.

- **Casco 3D** (mig 108, aplicada): `public/models/helmet.glb` («Helmet Redbull - Max Verstappen», Maubian, CC BY 4.0, sin
  su diseño; `scripts/modelo-auto/build_helmet.py`). `drivers.helmet_3d_url` (Admin → Pilotos → "Casco 3D", plantilla en
  `public/models/casco/`). Sin imagen va con el color del equipo. Las páginas pasan `helmet3d` en `info`.
- **Rumbo de los autos**: tangente centrada (medio paso atrás y adelante); en las horquillas de Sepang iban de costado.

## Cambios del 15/12/2026
- **Motor `realism_v1`** (sólo carreras nuevas, ya desplegado): DRS desde la vuelta 3 y dos vueltas después de cada
  relargada (evento `drs`), tren de DRS (si el de adelante también lo tiene, casi no gana), aire sucio según lo pegado
  que va y el tipo de circuito (`lento` más, `velocidad` menos), bloqueos (`lockup`: plano en la goma) y más errores con
  presión (lo atacaron y no pudo pasar), goma gastada y vueltas finales.
- **Sanción por unidad de potencia** (mig 110): al aprobar un informe de reparación con `pu_part`, si ese auto pasa
  `settings.pu_limit` (la original cuenta como 1) se carga `grid_penalties` con `driver_id` (sólo ese piloto) y
  `pu_grid_penalty` lugares. Trigger diferido en `repair_reports`; no escribe `team_finances`.
- **HUD pack v4 alfa** en `web/src/huds/v4/` (Chromatic Studios - Gael Graff, crédito visible bajo el mapa): semáforo
  (prop `lightsOutAt`, pitidos sintetizados), neumáticos del auto seguido, ganador con foto (`drivers.photo_url`),
  vuelta rápida al final de la carrera / violeta en la clasificación (nunca en prácticas), sectores de la clasificación
  con diferencia (SessionMap → `qs` en `carsRef` + prop `quali`; `liveSplits` en `lib/sim.js`). CSS: `huds-v4.css`
  generado con sólo las reglas nuevas (scoped con `.f1v4`). Sin logo de DHL ni sonidos del pack (box box y radio no).
- **3D**: `traffic()` mira dónde está dibujado cada auto (`latNow`) para no encimarse (de ~12 % a ~2 % de pares
  cercanos) y el defensor no tapa al que ya lo pasó. Boxes: en prácticas/qualy va por la calle de boxes sólo al final
  de la vuelta de entrada (antes toda la vuelta, metido en paredes) y al ir al garaje sigue 6 s hasta su box.
  **Safety Car** 3D (`public/models/safety-car.glb`, kevin CC BY 4.0, sin interior ni insignias; `scripts/modelo-auto/
  build_safety_car.mjs`): 80 m delante del líder con bandera `sc`, luces que titilan, al terminar se va a boxes.
  Laboratorio: `?sc=1` simula un Safety Car.
- **Destacados** (Dashboard → pestaña "Destacados", sesiones terminadas; `components/Highlights.jsx`): largada, toques,
  trompos, SC, sanciones, adelantamientos del principio y del final, vuelta rápida y llegada; ▶ salta 7 s antes en la
  repetición siguiendo al protagonista, "Ver todos" los encadena. Link desde En vivo terminada (`?tab=destacados`).
- **Fantasma de la pole** (`components/PoleGhost.jsx`, Dashboard de prácticas/qualy terminadas): mejor vuelta de un
  piloto contra la de la pole a la vez, con sus parciales; el de la pole va transparente (`kind: 'ghost'`, fuera del
  tráfico) y se ve la diferencia en vivo.
- **Sala de prensa** (`press-room`): cada persona va con sus datos (largó/terminó, ganadas, paradas, toques, compañero)
  y un ángulo que rota; prohibidas las fórmulas gastadas y se le pasan las últimas preguntas para no repetirlas. Sin IA,
  banco de preguntas con los datos de cada uno.

- **Mi equipo en secciones** (`pages/MyTeam.jsx`, `TEAM_TABS`; `TeamManager` acepta `section`): Resumen, Fin de semana,
  Setups, Desarrollo, Motor, Finanzas, Contratos, Asistente (se recuerda y va en el `#` de la dirección).
- **Unidades de potencia por auto** (mig 111): cada auto = 1 + reparaciones aprobadas de ese piloto + mejoras de PU
  montadas en ese auto o en los dos. La sanción (`private.pu_penalty_on_repair`) cuenta por auto.
- **Automático y gomas** (mig 112, interruptor `auto_tyres` en feature_flags; `auto_tyres_v1` en el motor): sin
  aprobación del jefe (`auto_tyre_approvals`, Mi equipo → Fin de semana) el automático no estrena juegos nuevos; en
  prácticas sin usados se queda en boxes, en qualy estrena igual y lo avisa. `team_session_prefs.default_mode`:
  los equipos en «Lo decido yo» arrancan cada sesión así (simulate-race inserta la orden `manual` a los 0 ms).
- **Animaciones** (`lib/anim.js`, `components/AnimPrefs.jsx`): por sección (página, tarjetas, listas, chat, botones,
  en vivo, menú), en el pie y en Mi cuenta. En las páginas en vivo las filas no se animan (cambian de lugar).
- **Mapa 2D de la transmisión** (`Live.jsx` → `TrackMap`, ⚙ arriba a la derecha, `localStorage` 'cmsf1-2d-prefs'):
  DRS (mig 113: `live_positions` trae `drs`), diferencia, ▲▼, cronómetro de boxes, aro azul con bandera azul, Safety
  Car, tramo amarillo, carteles de dirección, última vuelta, color de goma (apagado) y viento (apagado).
  Segunda tanda: box de cada equipo, sectores del auto elegido, calle de boxes limitada, zoom al auto (🔍) y a la meta,
  girar (⟳), números de curva aproximados (por curvatura), color por velocidad, dónde sale si para, barra del stint
  (sólo los autos del equipo de quien mira), modo muro, daltónicos y grilla antes de la largada. Abajo del mapa
  (`components/Map2DExtras.jsx`): clima por vuelta, mejores sectores, gráfico de diferencias, comparar dos autos,
  compartir como PNG y GIF de la última vuelta (`gifenc`, sólo carrera terminada). Dashboard: ⏪ 30 s, ◀ Vuelta ▶ y
  línea de tiempo de eventos que se tocan.

- **3D, giro fluido** (15/12): la trazada (`roff`) se sigue exacta y sólo el desvío (carril para pasar, boxes) va con
  "volante" (`sm.lane`, velocidad lateral según la velocidad y aceleración limitada, en S). El rumbo sale de la trazada
  ±hasta 8 m y la velocidad de giro cambia suave sin atraso (`sm.yr`). Medido en Sepang: el auto apunta a 1° de hacia
  donde va (antes 2,2°; el 95 % pasó de 12° a 3,7°). Script de medición: `turn.cjs` (cuadro a cuadro por `__probe`).
- **Celular**: `.live-grid > *`, `.dash-layout > *`, `.grid.side > *` con `min-width: 0` (la tira del clima de una
  carrera larga estiraba la transmisión a más de 1000 px).

## Cambios del 16/12/2026
- **Motor** (sólo sesiones nuevas): `limp_pass_v1` (al auto pinchado se lo pasa siempre; en Malasia Diablo quedó atrapado detrás de
  Real), `auto_tyres_v2` (sin aprobación el automático sale y usa gomas nuevas como siempre; la aprobación es sólo un límite),
  `cancel_v2` (cancelar parada también en prácticas/qualy, botón en el muro), `life_v2` (en prácticas/qualy el desgaste sale de
  Panel → Circuitos; antes 18 vueltas fijas para el duro). El interruptor `auto_tyres` quedó APAGADO el 16/12 (con v1 nadie
  salía en la FP1); con v2 desplegado se puede volver a prender.
- **Regla de mojado** (`rt.js`, 27/12): si la pista llega a pedir goma de lluvia (`wx.moj`, mojado > 0.2) en cualquier momento de la carrera, no es
  obligatorio parar ni usar dos compuestos y nadie recibe los +30 s. En seco sigue igual.
- **Elección de gomas del finde** (mig 114, aplicada): `tyre_choices`, `set_tyre_choice`, `my_tyre_choices`; total = secos de
  `settings.tyre_allocation`, mínimos en `settings.tyre_choice` (Panel → Reglas). Mi equipo → Fin de semana. Se cierra 20 min antes
  de la primera sesión. simulate-race usa lo elegido si el piloto todavía no corrió en ese finde.
- **Merchandising** (mig 115, aplicada): `merch_items` (team_id null = liga), `merch_wants` («Lo quiero»), bucket público `merch`.
  `/tienda` (`pages/Merch.jsx`), editor en Mi equipo → Merchandising y para la liga en la Tienda (admins) (`components/MerchEditor.jsx`),
  visor `components/MerchViewer.jsx` (logo adelante, nombre y número atrás, o diseño completo sobre la plantilla). Modelos y
  plantillas en `web/public/models/merch/` (scripts en `scripts/merch/`). No mueve plata.
- **Estrategia de la sprint** (mig 117, aplicada; `sprint_strat_v1` en el motor): `race_strategies.sprint_plan/sprint_custom`,
  `set_strategy`/`set_custom_strategy` con `p_session` ('carrera' por defecto); cada una se bloquea cuando se arma SU sesión
  (antes la sprint bloqueaba la de la carrera). En la sprint se puede ir sin parar; sin estrategia, medios sin parar como antes.
  simulate-race pasa en la sprint la duración de gomas escalada (antes el duro duraba un tercio). Mi equipo → selector Sprint/Carrera.
- Muro (mig 116): `live_my_cars` usa el desgaste real del motor (`wear`/`wearRate`).
- Tabla del campeonato: en la temporada en juego cada piloto figura con su equipo actual (`useStandings`).
- Panel y Mi equipo: flechas para correr las pestañas (`components/ScrollTabs.jsx`).
- Pendiente de la lista general: simulador LibreCorsa (sumar reconocimiento de pista hasta 0,5 %), personal, informes post carrera,
  ánimo del piloto, cláusulas, desobedecer órdenes desde la cuenta del piloto, premios + TV, tope con auditoría, reclamos en la página,
  superlicencia, entrevistas previas, resumen de carrera, power ranking, autos de temporadas anteriores y liveries especiales por GP.

## Cambios del 17/12/2026
- Mig 118 (parc fermé por sesión, `parc_ferme_info`), 119 (radar con la vuelta real del líder, `in_laps`) aplicadas.
- Motor `pit_defer_v1`: la parada en el fin de sector ya no depende de cómo se corta el avance en vivo (la carrera 91
  quedó trabada porque el resultado recalculado no coincidía con la transmisión). `live-tick` ya no se traba si no
  coinciden: guarda el resultado completo y avisa con `live_error`. Se usó el orden de la transmisión como oficial.
- Mig 120: valoraciones + atributos de Little Saint James por fórmula (la IA no generó propuestas para Japón, Malasia ni
  LSJ; Japón y Malasia siguen sin aplicar). Atributos: todos se mueven con la general + ±1 por eventos de la transmisión.
- **Valoraciones por bloques de 3 carreras** (mig 122, interruptor `block_ratings` PRENDIDO; reemplaza la fórmula por
  carrera y la propuesta de la IA): `private.rating_block_eval(carreras, base)` mueve cada atributo ±1 por evidencia en
  pista (compañero, clasificación aparte, pasadas, vuelta 1, lluvia, errores, bloqueos; fallas y pinchazos no cuentan),
  máx. 4 atributos, general = media ponderada con decimales (`drivers.rating_exact`, `rating` = redondeo) y topes por
  nivel. Al cerrar la fecha 3, 6, 9… `after_race_hooks` crea la propuesta (`rating_proposals.kind = 'bloque'`);
  Panel → Valoraciones la muestra con el motivo de cada cambio y un admin la aprueba (`review_rating_proposal`).
  Botón "Calcular el último bloque" = `request_block_proposal()`. Quedó pendiente una propuesta `recalculo` de la
  temporada 3 (bloques 1 y 2 desde la valoración de antes de la fecha 1): si se aprueba, reemplaza todo lo de la temporada.

## Cambios del 21/12/2026
- **Previa de la carrera** (`components/Previa.jsx`, botón "🎬 Ver previa" en En vivo): intro en video (`public/previa/intro.mp4`,
  de la liga, con los sponsors de los equipos tal cual), cartel del GP con el mapa que se dibuja, el circuito con sus datos y la
  grilla de largada (`sim.input.grid`, con sanciones) presentada piloto por piloto. Relato con voces generadas con IA en
  `public/previa/<voz>/` (`voces.json` + `manifest.json` de cada voz; guion y nombres de archivo en `entregas/previa/guion.md`,
  que está en .gitignore). Archivos: `apertura/bienvenida.mp3`, `gp/<slug del circuito>-titulo|intro.mp3`,
  `grilla/presentacion(-sprint).mp3`, `grilla/posicion-NN.mp3` / `posicion-ultimo.mp3`, `pilotos/<id>(-titulo).mp3`,
  `equipos/<id>.mp3`. Si falta un audio, la pantalla espera un rato y sigue. Primera voz: Tornello (59 audios).
  Música de fondo desde el cartel del GP (`public/previa/musica.mp3`, tema oficial de la F1 a pedido del usuario; tiene
  derechos: si hay reclamo, reemplazar ese archivo). Baja cuando habla el relator y se apaga al cerrar.
  El sonido va por Web Audio (`lib/previaAudio.js`, se desbloquea con el toque en "Ver previa"): en iPhone el volumen de
  `<audio>` no se respeta. Archivos normalizados: voz −16 LUFS, música −24 LUFS. La grilla no nombra los equipos.

- **Previa automática** (`Live.jsx`: `PREVIA_FROM`, `useAutoPrevia`): en `/vivo` se abre sola 3 min 50 s antes de la largada y termina antes del último
  minuto (vuelta de formación); el que entra tarde la agarra desde el cartel, el circuito o la grilla. Si el navegador no deja sonar, sigue muda
  con botón «Activar sonido». Se apaga con la casilla de esa pantalla (`cmsf1-previa-auto`). La carrera tiene que estar armada 4+ min antes
  (`lead_minutes`). Además `/vivo` abierta detecta sola (cada 20 s) cuando se arma o reanuda una sesión.

- **I+D: los niveles se suman** (mig 125): `rd_install_core` ya no cancela el nivel anterior de la misma pieza (el catálogo
  tiene rendimientos decrecientes por nivel y el reemplazo dejaba peor al que llegaba al IV). Se devolvieron los 30 niveles
  anulados de la temporada 3 (7 equipos) y se recalcularon los autos. Las piezas de repuesto (`part_use`) siguen reemplazando.

- **Desgaste de la unidad de potencia** (mig 126, aplicada): `pu_units` (un registro por componente montado en cada auto:
  motor de combustión, turbo, ERS (MGU-K), batería; `wear` en %, `origin` original/rotura/mejora/cambio, `fitted_at`,
  `fitted_race_id`, `retired_at`). Se gasta en cada sesión (`private.pu_add_wear`, desde `after_race_hooks`, una vez por sim
  en `private.pu_wear_log`): carrera 12 · sprint 4 · clasificación 1,5 · práctica 1, × componente (ERS 0,9, batería 0,75) ×
  proveedor (1,25 − durabilidad/200). El jefe cambia un componente con `pu_replace(p_driver, p_part)` (cobra
  `settings.pu_unit_price` = 1,5 M y sanciona si pasa `pu_limit`); las roturas aprobadas y las mejoras de I+D de motor
  montan uno nuevo por disparador. Interruptor `pu_wear` (PRENDIDO el 21/12): con él, simulate-race manda `input.pu_wear` y el motor
  (`pu_wear_v1` en live.js) multiplica el riesgo de rotura (desde 60 %; al 100 % el doble). Mi equipo → Motor («Qué hay
  que cambiar») y pestaña nueva «Desgaste del motor» (detalle por auto, explicación e historial con fecha y carrera).

- **Desgaste del chasis y la aerodinámica** (mig 127, aplicada): `chassis_units` (alerón delantero, alerón trasero, piso, difusor,
  suspensión delantera/trasera por auto; arrancaron todas en 0 % el 21/12). Se gastan en cada sesión (`private.chassis_add_wear`
  desde `after_race_hooks`: carrera 10 · sprint 3,5 · clasif 1,5 · práctica 1, × pieza) y +15 al alerón delantero por cada
  `collision`. No se rompen: desde el 40 % `recompute_car` le resta al auto de ese piloto (`car_attributes_driver`) lo de
  `private.chassis_loss` (al 100 %: alerones/piso/difusor carga y agarre, suspensiones agarre y cuidado de gomas). Interruptor
  `chassis_wear` (PRENDIDO). `chassis_replace(p_driver, p_part)` cobra `settings.chassis_part_price` (0,6 M, ledger
  'fabricación', sin límite); las reparaciones aprobadas y las mejoras de I+D de esa pieza la dejan nueva. No se tocó el motor.
  Mi equipo → Motor («Qué hay que cambiar en el chasis») y pestaña «Desgaste» (antes «Desgaste del motor»).

- **Romper el parc fermé** (mig 128, aplicada; interruptor `parc_break`, se prende recién con el motor desplegado): con el parc fermé
  cerrado se puede cambiar setup, motor, chasis, piezas y mejoras pasando `p_break = true`; ese auto queda en `pit_starts` y larga
  desde la calle de boxes la sesión que protege el parc fermé (sprint o carrera, `private.parc_session`). Puerta única:
  `private.parc_break`. Con la sesión ya armada no se toca nada. Pasarse de `pu_limit` con el finde empezado (`private.weekend_race`)
  también es boxes; entre fechas o por rotura siguen los lugares. Motor `pit_start_v1` (`input.pit_start`): último en la grilla y +7 s
  en el primer sector. `Live.jsx` → `startGrid` arma la misma grilla que el motor.
- **Componentes usados** (mig 128): `pu_reuse(p_unit, p_break)` y `chassis_reuse` vuelven a montar uno retirado: gratis y sin contar para
  el límite. Los reemplazados por rotura quedan `broken` y no sirven. `mounted_at` = cuándo se volvió a montar (para el desgaste).

- **Paradas con la carrera ya armada** (mig 129, aplicada): el neumático de largada queda fijo y el jefe cambia las paradas que faltan
  (`components/SealedStrategy.jsx`, en Mi equipo → Estrategia y en el muro) antes de largar o en carrera. `my_race_plan(p_sim)` da el plan
  vigente de sus autos y `update_race_plan(p_sim, p_driver, p_stops, p_auto)` lo cambia con la orden `plan` del motor (que ahora respeta
  `set: 'used'`). `live-tick` guarda el plan sellado en `private.sim_plans` (`live_plans_pending` / `live_save_plans`).

- **Consultas repetidas** (`web/src/lib/poll.js`): el 21/12 la base se saturó en plena carrera (Indianápolis) y la transmisión avanzó a
  tirones. Lo que consulta cada tanto usa `poll()` / `pollWait()`: no encima pedidos, se frena si la base está lenta y pide menos con la
  pestaña tapada. No usar `setInterval` para consultar la base en las páginas en vivo.

- **Menos carga** (mig 130) y **reanudar una carrera** (mig 131, aplicadas): `private.schedule_resume(sim, corte_ms, vuelta, hora, motivo, quién)`
  anula la carrera terminada (no la borra), devuelve puntos y premios (asientos 'ajuste'), descarta sus informes de reparación pendientes y la deja
  programada; a la hora, `live-tick` rearma el estado exacto (`live_resume_pending` / `live_resume_store`) y sigue en vivo con
  `input.resume = {at, seed, lap}`: original hasta `at`, semilla nueva después. El desgaste (motor, chasis, piezas) no se vuelve a sumar.
  `live_kick` no encima llamadas (`private.live_kick_guard`). `parc_break` apagado hasta que termine Indianápolis reanudada.

- **Boxes sin repetir** (22/12, `box_v2` en el motor + mig 132 `private.box_guard`): cancelar vale hasta que el auto dobla hacia los boxes
  (antes, en el último sector el muro decía «Parada cancelada» y paraba igual; si el jefe volvía a pedirla, paraba dos veces: Nachoklz y
  Pancho en Indianápolis). Otra orden mientras para cambia el neumático; una segunda parada seguida pide confirmación (`again`). En el
  muro, «Box, box» y «Cancelar parada» son dos botones fijos.

- **Atraso de la transmisión: de 13 a 7 s** (22/12, `web/src/lib/broadcast.js` + mig 133): `BROADCAST_DELAY_MS` ahora es una variable viva. La
  página pide las posiciones justo después de cada guardado del motor (aprende el momento) y, si los datos llegan tarde, el atraso se
  estira solo hasta 15 s (el reloj va más lento, nunca para atrás) y después vuelve. Para bajar de ahí hace falta Realtime y un servidor más grande.

- **Registro público sin datos privados** (23/12, mig 134): Transparencia lee la vista `audit_public` (lista cerrada de tablas, sin desarrollo,
  finanzas, estrategias ni `race_sims.input`). `audit_log` guarda todo igual, pero ya no lo lee nadie desde la página: una tabla nueva queda privada
  hasta que se la agregue a la vista.

- **Permisos prestados a un piloto** (23/12, mig 135, aplicada): `team_delegations` (código de un solo uso, se guarda el hash). El jefe los crea, cambia y
  saca en Mi equipo → Permisos (`components/Delegation.jsx`); el piloto carga el código en `/mi-piloto`. Por auto: `pista`, `boxes`, `ritmo`, `equipo`,
  `retirar`, `estrategia`, `setup`; de equipo: `mejoras`, `motor`, `finanzas`. El control está en la base: `private.my_team_season(permiso, piloto)` en las RPC
  (la versión sin argumentos sigue siendo sólo del jefe), `private.can_order` para las órdenes en vivo y políticas "piloto con permiso" para leer. Una RPC nueva
  de Mi equipo tiene que elegir una de las dos. En el front: `lib/deleg.js` (`can`, `teamOf`, `simDrivers`); no usar `me.role` a mano para eso.

- **Setup ideal por circuito** (23/12, mig 136, aplicada; desde Portugal, race 70): `private.setup_circuit_base` (tabla a mano por circuito, si no por tipo; se ve en
  el editor como «Recomendado para…», RPC `setup_circuit`) + gusto del piloto ±10 (fijo entre pistas) + ajuste de la fecha ±10. Antes era un número al azar.
  Mónaco y lo anterior no cambian. El premio sigue entre −4 y +3 (`setup_bonus`). No se tocó el motor.

- **Mónaco caído** (23/12, mig 137, aplicada): la base se ahogó con sólo ~6 pedidos por segundo. `can_order` (mig 135) corría por cada auto: `my_race_plan` tardaba 60 ms
  (150 un piloto con permisos) y ahora ~1–3. Regla: en lo que se consulta en vivo, calcular los autos propios una vez con `private.sim_drivers_for(sim, permisos)`, nunca
  `can_order` por fila, y preferir plpgsql a SQL `security definer` (guarda el plan). En la página: `useQuery` conserva lo que ya estaba en pantalla si un refresco falla
  (antes un solo timeout desmontaba la transmisión y todos recargaban), reintenta solo y comparte pedidos iguales; `me` no se vuelve a pedir al cambiar de pestaña.

## Cambios del 24/12/2026
- **Automático inteligente** (`auto_brain_v1` en `live.js`, sólo sesiones nuevas): sin estrategia del jefe calcula el plan óptimo con el desgaste real (`bestRest`), con Safety Car / VSC
  para sólo si gana tiempo, cambia antes de que reviente la goma y reparte los juegos (`brainSet`): en práctica usa los usados y guarda blandos para la Q3 (`KEEP_NEW`). En «Lo decido yo», si
  nadie sacó el auto y no tiene tiempo en el segmento, sale solo al final. Respeta la estrategia del jefe y el límite de gomas nuevas.
- **Jefe IA completo** (mig 138): `private.ai_boss_manage()` (cron `cmsf1-ai-boss-manage`, 3 veces por hora, nunca con una sesión en vivo) actúa con la cuenta de jefe de `private.ai_bosses.user_id`
  por las RPC normales: gomas del finde, motor y chasis gastados (sin pasar `pu_limit`), hasta 3 proyectos de I+D. Diario en `private.ai_boss_log` (privado del equipo: no mostrarlo). El setup sigue en
  `ai_boss_tick`. Gasta plata de ese equipo. Para frenarlo: `update private.ai_bosses set enabled = false`.
- **Transmisión por WebSocket** (mig 139, interruptor `realtime`, PRENDIDO: probado el 24/12 en una práctica real de la temporada oculta, 30 mensajes sin huecos e iguales a la consulta): `live-tick` manda cada guardado al canal privado `live:<sim>` (sólo lectura, los mismos datos
  públicos de `live_positions` + `live_feed`; si se cambia una, cambiar `publicPositions`). En la página: `lib/liveChannel.js` + `lib/feedMerge.js`; si falta un mensaje o se corta, vuelve a consultar.
  Límites del plan gratis: 200 conexiones, 100 mensajes/s, 2 M por mes. El muro va por su propio canal (mig 149, abajo).
- **Antes de largar** (`lib/prerace.js` + `components/PreRace.jsx`, igual en En vivo y en el Dashboard): a T−4:10 se abre sola la previa (intro → cartel → circuito → grilla → **datos**:
  vueltas que dura cada goma, boxes, DRS, clima), a T−1:00 se corta y va la vuelta de formación con los autos en el mapa 2D (`formationCars`), semáforo y largada. La hora programada es la de largada.
  El que entra tarde se engancha en la pantalla que toca (`previaStage`). Audio opcional nuevo: `datos/<slug>.mp3` o `datos/presentacion.mp3`. «En vivo» del menú y la portada aparecen 6 min antes (`useLiveRace`, `previa: true`).
  El Dashboard también tiene lluvia (`RainOverlay`, `RainAlert`), en vivo y en repetición. El 3D no muestra la vuelta de formación.
- **Placas** (Panel → Placas, `pages/admin/PlacasAdmin.jsx` + `lib/placas.js`): 12 gráficos para redes en 4 formatos, dibujados en un canvas propio (inspirado en f1tools.app, sin copiar nada de ese sitio);
  con la carrera elegida se completan solos. No guarda nada: se descarga o se comparte; la foto no se sube.
- **Placas «Estilo F1»** (`pages/admin/PlacasF1.jsx` + `lib/placasF1.js`, grupo aparte; las 12 de arriba no se tocan): 35 composiciones iguales a las de las cuentas de la F1 (dibujo propio, logo de la liga,
  sin fotos ni logos de F1/FIA), 1080 × 1350, títulos en inglés o español (`ES`). Se completan con resultados, clasificación, campeonato, votos, calendario, vida de gomas y paradas (`live_feed`).
  **Fotos de los pilotos** (mig 140, `drivers.placa_photos`, `PlacasFotos.jsx`): cuerpo, cabeza, izquierda y derecha (hacia dónde mira), recortes en `media/placas/`. Cada placa pide la que le queda
  mejor (`side` en `person()`, `ORDER` en `placasF1.js`) y si falta usa otra; el fondo liso se saca solo al cargar (`wipe`). Sin fotos se dibuja con casco y buzo del equipo.

- **Privacidad entre equipos** (mig 141, aplicada):
  `race_sims.input` ya no publica autos, estrategias, planes, desgaste ni órdenes, tampoco al terminar (quedan en `private.race_sim_secrets.hidden`), y se eliminó Verificar. Un dato nuevo por equipo en
  la entrada del motor va en `SECRET` de `simulate-race`. Setup ideal con clave al azar en `private.app_secrets`. Chat de equipo: archivos en el bucket privado `chat-equipo` (`equipo:<ruta>` en
  `media_url`). Gemini compartido en `supabase/functions/_shared/gemini.ts` (con tope de tiempo total; orden hydrogen → flash → flash-lite → helium; `ai-assist` con `kind: 'models'` lista los modelos de la clave y con `probe` los prueba).

- **Motor en tiempo real paso a paso** (migs 142 y 143, interruptor `rt_engine`; `web/src/sim/rt.js`): 20 tramos por vuelta (~4,5 s). NADA se decide antes: el azar
  se sortea en el momento (`cryptoRnd`), no hay semilla de carrera ni recálculo final (lo transmitido es el resultado). Cambian en cada tramo goma (desgaste y °C, `tt`), frenos,
  batería y clima; las órdenes valen desde el tramo siguiente. El automático maneja ritmo, batería, relevo con el compañero y cuándo parar. Pasadas, errores, abandonos y SC están **calibrados para dar
  lo mismo que el motor anterior** (`TUNE.pass`/`reach`): si se toca algo de ritmo, volver a comparar con muchas carreras. `plan_seed` (la semilla guardada) sólo fija el pronóstico inicial y el plan del
  automático, para que coincidan con lo mostrado antes de largar. Se publica `tr` (camino real de cada auto) en `live_positions` y en el WebSocket; la página lo usa en `lib/timing.js` (`trailAt`, `keepTrails`).
  Muro: `live_wall` (= `live_my_cars` + `tyre_c` + `at_ms`). Reanudar una carrera usa la foto guardada por vuelta (`private.live_snapshots`, 10 días). Volver atrás: apagar `rt_engine` (vale para las
  sesiones que se armen después). Pruebas: `node src/sim/rt.test.mjs`. Contrato para el visor de Unreal: `MOTOR-TIEMPO-REAL.md`.

- **Un solo cobro por reparación** (mig 144): si los dos admins aprobaban el mismo informe con la lista vieja en pantalla, salían dos cobros. `review_repair` ahora rechaza un informe ya aprobado
  (sólo deja anotarle su `charge_id`, una vez). Los tres duplicados de Mónaco (#116, #118 y #121) se devolvieron con asientos 'ajuste'.

- **Auditoría, fases 2, 3 y 4** (24/12). Migraciones 145 a 148, aplicadas el 24/12 (como reemplazos sobre la función vigente, verificadas iguales al archivo): 145 reglas y permisos, 146 piezas y sanciones por auto
  (`sanctions.effective_team_id`; el repuesto y el choque sólo tocan el auto de ese piloto; la sanción de grilla sólo a ese piloto), 147 subastas, reloj y estadísticas, 148 valoraciones por bloque.
  Antes de aplicar una migración que redefine una función, compararla con la de producción (sin espacios ni comentarios): la 148 casi borra el tipo 'ajuste' de la 124.
- **Posiciones del Dashboard**: `replayPositions` + `liveTower` para carreras y `sessionTower` para prácticas y clasificación (cada eliminado con su tanda); En vivo y repetición usan el mismo cálculo. En el motor, los
  eliminados de la Q1 (y la Q2 en el viejo) se clasificaban por número de id: ahora por tiempo. Los resultados viejos no se tocaron.
- **Páginas por partes** (`lib/lazyPage.js`): una página nueva va con `lazyPage(() => import(...))` en `App.jsx`; si se publica con la pestaña abierta, se recarga sola una vez. No importar cosas sueltas desde una página pesada
  (para eso `lib/carAttrs.js`, `components/PressLink.jsx`). `components/PageBoundary.jsx` muestra un aviso si una página falla. `useQuery` ya no muestra datos de la clave anterior y sólo vale la última respuesta.

- **Muro de boxes por WebSocket** (24/12, mig 149): canal privado `muro:<sim>:<autos>:<versión>` con sólo los autos propios. La página abre con `live_wall_open` (autos + canal; repetirlo cada
  minuto avisa que sigue mirando, `private.wall_watch`), `live-tick` manda lo de `live_wall_cast` y sólo a los canales que alguien mira. Quién escucha: `private.can_hear_wall` (mismos permisos que
  `live_wall`); al cambiar un permiso cambia la versión y el canal viejo deja de recibir. Si se corta, `useLiveWall` vuelve a preguntar cada 3 s. Nunca poner datos del muro en `live:<sim>`.
- **Auditoría, fase 5** (24/12): textos y colores de los HUD escapados (`escapeAttr`, `safeColor` en `huds/f1TeamLogos.ts`), arreglos en `web/src/lib/` y `scripts/`. Por pedido del usuario NO se tocó
  nada que se vea o se escuche en el 3D: quedan pendientes los sonidos que faltan en `hudAudio.ts`, unificar los dos `leaderboardMath.ts`, sus textos y los ids de SVG repetidos.

- **Previa nueva en 3D** (24/12, `web/src/lib/previa3d/`, reemplaza los carteles de `Previa.jsx`): después del video, cartel del GP → globo con las fechas → maqueta del circuito (sectores, DRS, detección, curvas) →
  neumáticos → «Grilla de largada» y las filas de a dos, **del último a la pole**. Es la puesta de f1tools.app/race-intro-video hecha con código y dibujos propios (logo de la liga, textos en castellano). Cada escena es una
  función del tiempo (`frame(t, D, ui, W, H)`) y `Previa.jsx` la maneja con la duración del relato. Mapas reales de 30 circuitos en `public/previa/mapas/` (`scripts/previa-3d/LEEME.md`); el resto se arma con el trazado.
  Crédito de OpenStreetMap obligatorio en esa escena. Retratos: `placa_photos` (o casco y buzo del equipo). Sin WebGL va una versión plana. Horarios de entrada tarde en `PREVIA_FROM`. Audios de Portimão: `gp/portimao-*.mp3`.

- **Previa más liviana** (24/12): `previa3d/index.js` elige cuántos píxeles dibuja (`Q`) y baja sola si los cuadros llegan tarde (`pace`, se recuerda en `cmsf1-previa-q`); tope de 60 cuadros. `prepare()` dibuja un cuadro de verdad por adelantado.
  En `util.js`, franjas, tramas y textos con sombra se dibujan una vez y se estampan sin reescalar (`paste`). Mientras está abierta, `lib/cover.js` oculta la página de atrás y baja su reloj a 2 por segundo.
- **Placas**: «Breaking» usa las medidas de poodrig.github.io/ImageCreator (la que pidió el usuario): dos colores lisos, foto cortada en diagonal, franjas `BREAKING`, «R» cuadrada (`R_ALT`, ss04) y textos a la derecha en 1040. Sin foto propia, el piloto va sobre un gris de estudio. Cada foto tiene encuadre (`FRAMES`), tamaño y recorte, que se recuerdan por placa y piloto en el navegador; `accent` cambia el color
  del logo (y de las líneas en «Ganador»). Foto nueva `brazos` en `placa_photos`: es la que usa la grilla de la previa (`retrato`).

- **Relato de neumáticos**: `datos/portimao.mp3` (15,7 s). La previa automática abre 3 min 16 s antes de la vuelta de formación (`PREVIA_MS`), para que entren 11 filas de grilla.

- **Fotos de las noticias con IA** (24/12, `supabase/functions/_shared/newsImage.ts`): toda nota generada sale con foto del auto del equipo protagonista (livery de referencia, por el CDN de Netlify a 500 px) en el circuito
  (`LOOK` describe cada uno; un circuito nuevo se agrega ahí). FLUX.2 klein de Cloudflare (9b y de respaldo 4b), gratis hasta 10.000 neuronas por día; secrets `CLOUDFLARE_ACCOUNT_ID` y `CLOUDFLARE_API_TOKEN`. Gemini no tiene
  cupo gratis de imágenes. Sin IA queda la foto de la livery. Panel → Noticias → «Foto IA» / «Otra foto IA» (`photo_for`). Mínimo pedido por el usuario: 3 fotos por día. Las hechas con IA llevan el aviso en la nota.

- **Orden de las noticias** (24/12): destacada primero y el resto por `newsDate` (`lib/data.js`): las de IA por cuándo se escribieron (al terminar la sesión), no por cuándo se aprobaron. La fecha que se muestra es la misma.

- **Fin del Safety Car y del VSC** (24/12, `ending()` en `rt.js`): cuando el líder empieza la última vuelta neutralizada sale `sc_end` («se va en esta vuelta»); con el VSC, `vsc_end` al 65 % de esa vuelta. Al 70 % el SC
  entra a boxes (`restart`): el líder junta la fila, elige al azar dónde acelerar (`flag.go`) y nadie pasa hasta la bandera verde en la línea. Son tipos nuevos: el que mire banderas (`sc`, `vsc`, `red`, `green`) tiene que decidir qué hace con ellos.
  Comparado en 300 carreras: mismas pasadas, abandonos y tiempos que antes.

- **Simulador manejable** (24/12): copia adaptada de LibreCorsa (AGPL-3.0) en `web/public/simulador-juego/`, que se genera con `simulador/` (leer `simulador/LEEME.md` antes de tocar nada: nombre propio, sello «Powered by LibreCorsa» visible y código
  publicado son obligaciones de la licencia). **No editar a mano lo que hay en `public/simulador-juego/`** ni tocar la física: es idéntica a la original y se comprueba. Única ayuda propia: `simulador/codigo/estabilidad.ts` (control de estabilidad del jugador, sólo con las ayudas al máximo; frena por rueda y corta el acelerador, **nunca toca la dirección**). Mods: habilitados también en la página (`adaptar.py`); cada uno importa su `.zip` y queda en su navegador, no publicar pistas ni autos de Assetto Corsa sin permiso del autor. Los circuitos se arman con `simulador/pistas/` desde los mapas de la previa. `/simulador`
  (`pages/Simulator.jsx`) elige piloto y circuito y abre `/simulador-juego/play?track=…&livery=liga_<cod>` como página completa (necesita COOP/COEP, en `netlify.toml`). Al cambiar equipos o pilotos: `liga.json` → `preparar.sh … sin-pistas`.

- **Límite a la opinión del piloto** (24/12, mig 150): `setup_feedback` da una por auto por cada práctica ya arrancada (`private.setup_opinions`; las no usadas se acumulan, repetir con el mismo setup no gasta, sin consultas
  devuelve la última con `limite: true`). El jefe IA ajusta el setup con esa misma cuenta. Pedido por el usuario: no volver a dejarlo sin límite.

- **Récords del simulador** (25/12, mig 151): `simulador/codigo/records.ts` manda cada vuelta válida a `sim_lap` con la sesión de la página (misma dirección); sin cuenta o sin internet espera en `localStorage` 14 días. Mejor
  vuelta por usuario, circuito, auto y piso; `sim_board()` la lee cualquiera y `sim_record_remove` (admin) saca una sin borrarla. Un circuito nuevo necesita su fila en `private.sim_tracks` (tiempo mínimo creíble). `components/SimRecords.jsx`.
- **Pistas de otros** (`simulador/pistas/externas/`, `"externa": true` en `circuitos.json`): sólo con permiso escrito del autor, anotado en su `LEEME.md`. Primera: callejero de Buenos Aires, de CTF9000. Los zips sin permiso se usan como mod.
- **Trazadas abiertas y pistas con permiso** (26/12, migs 152 y 153): `simulador/pistas/abrir.sh <copia> <python> <registros> <id>` arma la trazada afuera-adentro-afuera (`abierta.py`), la afina y la prueba con la física; después `planes.sh`. El buscador
  de LibreCorsa solo (`trazadas.sh`) se quedaba pegado adentro. Oficiales nuevas: `galvez_jotracks`, `spa_kunos`, `monza_pyyer`, `silverstone_pyyer`, `suzuka_pyyer`, `interlagos_pyyer`, `monaco_pyyer`, `termas_hannii22`; las nuestras de esos circuitos llevan `"aparte": true` («Versiones anteriores»). Una extensión de un mod
  (Pyyer) necesita además el permiso del autor de la pista de abajo; los permisos están anotados en `externas/LEEME.md`.
- **Once pistas más con permiso** (26/12, mig 154): Sakhir, Austin (Fenryr), Istanbul (EuroRacers), Mar del Plata 2013 (Facundo Galella; circuito distinto al nuestro, que sigue) y Bakú, Jeddah, Las Vegas, México, Montreal, Sepang y Singapur (Pyyer). Los `.glb` de más de 15 MB se publican comprimidos con gzip y el mismo nombre (`publicar.sh`; los abre `gltf-loader.ts`): para usarlos fuera del juego, `gzip -dc`.
- **Gatillos del simulador** (26/12, en `adaptar.py`): `padTuning.throttleFull` / `brakeFull` (0,4 a 1), con cuánto recorrido el gatillo ya vale 100 %. Ajustes → Controles → Joystick.
- **Auto de VRC y batería** (26/12): Fórmula 1 2026 de VRC Modding Team (con permiso, `simulador/autos/LEEME.md`), paquete fijo `cmsf1.vrc-2026` en `public/simulador-juego/mods/`; récords como `vrc-2026`; su sonido lo usan también los autos de la liga. `/simulador` elige el modelo (`&car=`). Manejando solo (sin rivales, sala ni clasificación) la batería queda al 100 % (`bateriaLlena`, en `adaptar.py`).
- **Más autos con permiso** (26/12): Ford Mustang TC 2026, Ferrari F2002 y McLaren MP4/4 como paquetes `cmsf1.*` (récords propios) y decoraciones de los 10 equipos en el auto de VRC (`liga_*`; `/simulador` → «Decoración» la deja elegida en `librecorsa.carSkins`). Leer `simulador/autos/LEEME.md`: faltan los textos de los permisos y el Mustang no se puede usar para campeonatos sin autorización.
- **Consumo de Supabase** (26/12): los logos de 4 MB gastaban ~1 GB por día; 42 imágenes tienen copia liviana en `public/liviana/` (`lib/livianas.json`) y lo que se sube desde el Panel se achica en el navegador (`lighter` en `admin/shared.jsx`).
- **`pg_net` manda en fila** (26/12): una llamada larga (`generate-news`, 15 s) frena los avisos de `live-tick` hasta que termina. No pedir nada largo por `net.http_post` con una sesión en vivo ni correr dos sesiones a la vez.
  Mig 155: la temporada oculta ya no genera noticias.

- **Mapa 3D fluido** (26/12, `web/src/lib/glide.js`, prueba `glide.test.mjs`): el mapa ya no estima la posición con lo que redibuja React. Cada página le pasa `clock` (ms de sesión y velocidad) y en cada auto `at(t)` = su
  camino exacto (`smoothTrail` en vivo, `lapPath` en la repetición), y `Map3D` lo lee en cada cuadro; `follow()` queda de respaldo. Con el 3D abierto la página se redibuja 5 veces por segundo. Las cámaras se atan al auto y se suaviza
  sólo lo relativo: nunca volver a `lerp(…, dt * k)` contra un auto en movimiento (con cuadros irregulares tiembla). `traffic()`: retraso con aceleración limitada (antes el de atrás temblaba). `samplePath` limpia los trazados que retroceden
  (`cleanLoop`; pasaba en 24 circuitos sin modelo 3D). Calidad «Automática»: baja la resolución si llegan menos de ~48 cuadros por segundo y vuelve si no ayuda.

- **Sólo el equipo actual** (26/12, mig 156): `season_entries` guarda TODOS los equipos por los que pasó un piloto en la temporada (historia y puntos), así que no sirve para permisos: el jefe anterior podía elegirle gomas, estrategia,
  setup y piezas al piloto que ya se fue. En la base usar `private.current_entries` (o `private.my_driver_check`); en la página, filtrar además por `drivers.team_id`.

- **Tope de gasto** (27/12): `team_finances.spent` = motor del proveedor (desde la mig 157, por disparador en `team_engines`) + I+D + fabricación/chasis + componentes de motor sueltos + reparación por abandono − reintegros (comprobado contra `finance_ledger` en los 10 equipos: coincide). Los traspasos y los ajustes NO cuentan. Mi equipo → Finanzas lo desglosa (`inCap` en `MyTeam.jsx`: si se agrega un tipo de gasto, sumarlo ahí) y muestra todos los movimientos (antes, sólo los últimos 60).
- **Boost del joystick** (27/12, `adaptar.py`): `padTuning.boostToggle`, mantener o alternar (Ajustes → Controles → Joystick); usa el mismo `boostLatch` que la tecla B.
- **Trazados sin tironcitos en el 2D** (27/12, `trackFor` en `lib/track.js`): 24 circuitos tenían piquitos donde la línea retrocede y el puntito se frenaba un instante (en Portimão, al 5 % de su velocidad). `respace()` (`lib/glide.js`) rehace
  la curva por los mismos puntos y la usan el 2D y el 3D; la base no se tocó. `sampleD()` reemplaza a `getPointAtLength` (muy lento) en los trazados con comandos M/L/C/Z.

- **Motor siempre prendido** (27/12, mig 158, interruptor `live_loop`): Portugal se trabó porque la base se ahogó (de 30 ms a 5–40 s por consulta, con 6 personas mirando) y el motor la necesitaba 9 veces por paso.
  Ahora `live-tick` con `{loop:true}` queda prendido ~2 min (`LIFE_MS`; el tope de Supabase es 150 s desde que arranca el proceso) con la carrera en memoria: transmite primero por un WebSocket propio (`sender`) y guarda después, en
  segundo plano. Si la base no contesta sigue hasta 45 s sin guardar (`HOLD_MS`). Un solo motor a la vez (`live_claim`/`live_sync`/`live_release`, turno en `private.live_kick_guard`) y al terminar llama al siguiente.
  Cada mensaje repite las vueltas y eventos de los últimos ~30 s (`from`): un corte corto no toca la base. El reloj del motor corre cada 3 s sólo desde 35 min antes de una sesión (`private.live_pace`); el resto, una vez por minuto.
  Página: con el WebSocket andando no se vuelve a pedir la sesión cada 15 s, el chat avisa por el mismo canal (`chat_ping`) y al volver a la pestaña `poll()` pide sólo si ya tocaba. Volver atrás: apagar `live_loop`.
  Medir cortes: `node web/scripts/escuchar-transmision.mjs <sim> <segundos> [inicio]` (no consulta la base).

- **Parar con Safety Car o VSC** (28/12, `SC_PIT` en `rt.js`, sólo motor `rt`): es una oportunidad, no una obligación. Con menos de 20 % de desgaste el automático nunca para por eso; si no, compara tiempos y exige más ganancia
  con goma joven y por cada auto que lo pasaría y no va a parar (`scTraffic`). Si hay estrategia del jefe (`bossPlan`), sólo puede adelantar SU próxima parada con SUS gomas (`earlyGain`), nunca agregar otra (en Portugal a TyC Real le
  cambió duros de 4 vueltas). Siguen aparte: pinchazo, lluvia, bandera roja y goma por encima del 70 % sin parada prevista. Medido: 0,3 puestos mejor que el automático anterior (~500 carreras).

- **Incidentes** (28/12, mig 159): `/incidentes` (`pages/Incidents.jsx`, cuentas en `lib/incidents.js`, prueba `incidents.test.mjs`): choques, toques, trompos, roturas, pinchazos y bloqueos por equipo o piloto, con cada caso. RPC pública
  `season_incidents(p_season)`: sólo eventos ya transmitidos de sesiones terminadas, con el equipo de ese día (~40 ms). Si el motor suma un tipo de evento o cambia los textos de `dnf`, revisar `typeOf`.

- **Gomas con lluvia** (29/12, `rainPlan` y `RAIN_PIT` en `rt.js`, sólo motor `rt`): el automático estima el agua de cada vuelta que falta con las nubes que ya muestra el radar y compara seguir contra parar (costo de la parada, Safety Car,
  puestos). Antes cambiaba por el agua del momento: en la sprint de Reino Unido 9 autos pasaron blando → intermedio → lluvia casi seguido. No vuelve a parar enseguida salvo que gane más de 12 s. Medido en ~1.500 carreras de lluvia:
  unos 7 puestos mejor que el anterior.

- **«Lo decido yo» es del jefe** (29/12, `leaveTime` en `rt.js`): en clasificación el auto ya no sale solo a último momento si el equipo dio alguna orden en la sesión (`bossHere`); sólo avisa una vez que sigue sin tiempo. Si no hay nadie
  en el muro sale como antes, pero con blandos usados si tiene. Pasar a manual durante una bandera roja ahora también frena la salida que tenía prevista el automático. El muro muestra el juego puesto aparte de «Nuevos» y «Usados».
  A TyC Pancho se le devolvió un blando nuevo en `tyre_usage` (sprint de Reino Unido, sim 136): lo había estrenado solo en la Q1.

- **Miniatura de YouTube «onboard pole lap»** (29/12, `onboard` y `onboard0` en `lib/placasF1.js`): copia del PSD del usuario en 1920 × 1080, con y sin piloto; con la sesión Sprint usa la variante sprint. Una placa puede tener su medida
  (`w`, `h`) y `both` deja arrastrar por separado la captura y el piloto. El renglón verde son letras dibujadas (`TECH`): la fuente del PSD es de prueba y no se publica.

- **Copia permanente de las imágenes en Netlify** (29/12, `web/netlify/functions/foto.mjs`): `img()` ya no pide a Supabase; el CDN de imágenes lee `/foto/<bucket>/<ruta>`, que guarda cada original en Netlify Blobs (almacén `fotos`,
  no se vacía al publicar). Supabase lo entrega una sola vez. Al borrar un archivo público, llamar también a `forgetImgs(bucket, rutas)`. Los nombres de archivo no se reutilizan nunca (la copia no se actualiza). Los videos y el chat
  siguen yendo directo.

- **Infraestructura (túnel, simulador, fábrica)** (29/12): se aplica en `private.rd_start_core` al EMPEZAR un proyecto. Desde la mig 160, instalar un nivel de
  fábrica acorta también lo que falta fabricar de los proyectos en marcha (`private.rd_factory_speedup`); túnel y simulador, no. La fábrica acorta sólo la fabricación (no el diseño, el costo ni los
  repuestos de `part_make`). Mi equipo → Desarrollo muestra los días y el riesgo ya con eso (antes mostraba los del catálogo).

- **Estrategia sin guardar** (29/12, `StrategyBlock`): sin nada guardado el editor se abría en «La armo yo» con medio → duro y parecía guardado (a TyC Diablo en Reino Unido le corrió la automática, con blandos). Ahora abre en
  «Automática» y, si lo que se ve no es lo guardado, lo avisa en rojo arriba del botón.

- **45 placas «Estilo F1» más** (29/12, `lib/placasF1mas.js`: registro `PLACAS_MAS`, textos `ES_MAS` y dibujos `dibujosMas`, que reciben las herramientas de `drawPlacaF1`): sprint, previa, estadísticas, retro y transmisión, agrupadas en el selector. Composición
  vista en plantillas de Discord, dibujo propio (sin PSD ni sus fuentes); los créditos pedidos por los autores están al principio del archivo. Marcas del registro: `pair` (compañero), `mine` (datos del piloto elegido), `next`, `sprint`, `qual`, `photos`. Sin foto, las de
  transmisión salen con fondo transparente. En la fuente `F1` negrita los dos puntos se ven como un punto: las horas van con peso 400 o con `F1 Display`.

- **Buscadores** (30/12): `/sitemap.xml` lo arma `web/netlify/functions/sitemap.mjs` (páginas fijas + noticias, pilotos, equipos y carreras públicas; 6 h en el CDN) y `public/robots.txt` deja afuera las páginas privadas. Título, descripción (sale de `.lede`),
  dirección canónica y `noindex` los pone `lib/title.js`; una página que no se deba guardar lleva `data-noindex`. Una página pública nueva se suma a `PAGES` del sitemap y una privada a `PRIVATE` y a robots. Google se verifica por «Prefijo de la URL» (el DNS de netlify.app no es nuestro).
- **Supabase Pro** (30/12): la organización pasó a Pro (tope de gasto prendido) y la base a Micro. El usuario piensa volver al plan gratis cerca del 10/2/2027: seguir cuidando el consumo como si fuera el plan gratis.
- **Pasadas en las frenadas reales** (30/12, `PASS` en `rt.js`): cada circuito tiene sus tres sectores de pasada, los de sus frenadas más fuertes medidas en la pista 3D; el que no está en la lista usa los de su tipo. Al sumar un circuito, agregarlo ahí.
- **Temporadas 1, 2 y 3 completas** (30/12, mig 161, exportación de Formula Game Companion): grillas, tiempos, sprints que faltaban, piloto del día y sanciones en las notas. Tablas nuevas de sólo lectura: `historic_quali`, `historic_race_info` (tiempos de
  pole y vuelta rápida) y `historic_numbers`. La clasificación histórica NO va en `race_results` (muchas consultas no filtran la sesión). Se ven en la carrera, Historia y el perfil del piloto. No se importaron las nacionalidades (eran banderas en broma) ni la clasificación de China T2 (mal cargada en la app).

- **Cara a cara** (30/12): `/comparar` (`pages/Compare.jsx`, cuentas en `lib/h2h.js`, prueba `h2h.test.mjs`; reemplaza al comparador de Herramientas). Dos pilotos con `?a=slug&b=slug&temporada=id` y «Compañeros de equipo»
  (`ver=companeros`). Sólo datos públicos. En el duelo de carrera, si uno abandona gana el que llegó; si abandonan los dos no cuenta. La temporada 2 no tiene clasificación: usa la grilla. Un piloto puede tener dos equipos en una temporada
  (`season_entries`): para saber con quién corrió, mirar `race_results.team_id`.

- **Resistencia** (30/12, mig 164): `/resistencia` y `/resistencia/:slug` (`pages/Endurance.jsx`, `components/EnduroMap.jsx` y `EnduroWall.jsx`, `lib/enduro.js`, `enduro.css`); Panel → Resistencia. Carreras de 24 h reales (Daytona, Le Mans, Nürburgring), campeonato aparte: no toca nada
  de la F1. Motor propio `web/src/sim/endurance.js` (pasos de 1 s, tiempo en segundos; el azar viaja en el estado: si se corta, recalcula lo mismo; `npm run sync:engine` después de tocarlo, prueba `endurance.test.mjs [circuito] [carreras]`). Está calibrado contra carreras reales
  (Daytona ~780–800 vueltas del ganador, Le Mans ~370–385 con ~45 min en boxes, Nürburgring ~160 de GT3): si se toca el ritmo, volver a comparar. Lo corre la Edge Function `endurance-tick` (se encadena sola cada ~2 min; si se corta, el cron `cmsf1-endurance` la prende en menos de un minuto); canal `enduro:<id>` con
  una foto pública cada 5 s, y la base se escribe cada 15 s. **No desplegar funciones ni cambiar ese motor con una carrera de resistencia en vivo** (`select slug, status from endurance_races where status = 'en_vivo'`). Nafta, desgaste, plan y ritmo cargado de cada auto son privados (`endurance_wall`, sólo su equipo o quien cargó el código del auto).
  **Duración de los procesos** (30/12): un proceso de Edge Functions vive 150 s en el plan gratis y 400 s en Pro, y en Pro recibe el pedido siguiente en el mismo proceso. `lifeEnd()` (en `live-tick` y `endurance-tick`) sirve para los dos planes: no volver a cortar por «150 s desde que arrancó».
  Trazados reales en `public/resistencia/*.json`, sacados de OpenStreetMap (crédito obligatorio).

## Pendientes pedidos
- Overlay opcional de sectores en el mapa 3D (que el usuario elija verlo).
- Multiviewer: ver dos onboards o dos cámaras TV a la vez.
- Ver `PENDIENTES.md` para el resto.

## Cómo trabajar
- Leer el archivo antes de editarlo; cambios chicos y probados. `npm run build` tiene que pasar.
- Para probar como un usuario en SQL: transacción con `set_config('request.jwt.claims', ...)` + `set local role authenticated`,
  que termine con un error/rollback para no dejar datos.
- Al terminar, explicar en criollo qué se cambió, qué se probó y qué falta.
