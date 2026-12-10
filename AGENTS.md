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
  - `src/sim/live.js` — **motor de simulación** (determinista). Después de tocarlo: `npm run sync:engine`.
  - `public/tracks/` — circuitos en 3D (`tracks.json` + `sakhir.glb`). Scripts para agregar otro: `scripts/circuito-3d/LEEME.md`.
  - `public/models/` — modelo 3D del auto y plantilla de livery.
  - `public/sounds/engine/` — sonido de motor real (V8). Ver `LEEME.md` ahí: `engine.json` + loops `.ogg`.
- `supabase/migrations/` — migraciones SQL numeradas (la última es `20261210000083_noticias_de_sesion.sql`, **pendiente de aplicar en Supabase** al 10/12 junto con la 78 a la 82: verificado en vivo que ninguna de las dos últimas tandas quedó aplicada).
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

## Estado actual (9/12/2026)
- Mercado: 24 pilotos libres en subasta (abrió el 8/12 a las 21:00 ARG). Las subastas no tienen cierre automático:
  las cierra un admin con "Cerrar y adjudicar" (opcionalmente crea el cobro). Al adjudicar, hay que pasar el piloto
  al equipo a mano en Admin → Pilotos. Los jefes ponen precio a sus pilotos actuales (`set_market_price`).
- Valoraciones de los pilotos que estaban en 70: calculadas como 66 + 2,4 × puntos por carrera (menos de 8 carreras
  se acerca a 66; techo 90).
- Bahréin (Sakhir) tiene circuito 3D real alineado. El resto usa la pista simple.
- Sonido del motor: **grabación real de un F1 V8** (CC0, Freesound 181187 de Ears68) recortada en cuatro loops
  (`web/public/sounds/engine/`, 6700/9000/11000/13000 RPM). `engineSound.js` los usa si están; si falta alguno,
  vuelve al motor sintetizado.
- Sugerencias de los pilotos: `/mi-piloto` (piloto) y "Mi equipo → Sugerencias de los pilotos" (jefe). Al aprobar, el
  jefe reutiliza `save_session_plan` / `set_strategy` / `set_custom_strategy`: no se tocó el motor.
- Expedientes: los carga un admin en Panel → Expedientes, se publican en `/expedientes` y el archivo sale de un bucket
  privado con URL firmada de 2 minutos. Archivar, no borrar.
- Comunidad: `/comunidad` con posteos de los jefes (foto/video/texto), me gusta, favoritos y comentarios de cualquier
  usuario registrado. Bucket público `social-media`.
- **Las tres migraciones del 9/12 (`75`, `76`, `77`) todavía hay que aplicarlas en Supabase** (SQL editor o
  `supabase db push`). Sin eso, esas tres pantallas avisan que falta la tabla.

## Pendientes pedidos
- Overlay opcional de sectores en el mapa 3D (que el usuario elija verlo).
- Multiviewer: ver dos onboards o dos cámaras TV a la vez.
- Ver `PENDIENTES.md` para el resto.

## Cómo trabajar
- Leer el archivo antes de editarlo; cambios chicos y probados. `npm run build` tiene que pasar.
- Para probar como un usuario en SQL: transacción con `set_config('request.jwt.claims', ...)` + `set local role authenticated`,
  que termine con un error/rollback para no dejar datos.
- Al terminar, explicar en criollo qué se cambió, qué se probó y qué falta.
